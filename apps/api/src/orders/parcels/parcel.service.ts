import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  APP_IDS,
  DELIVERY_JOB_STATUSES,
  type DeliveryJobStatus,
  DELIVERY_STOP_STATUSES,
  DELIVERY_STOP_TYPES,
  PARCEL_SIZES,
} from '@org/constants';
import {
  and,
  deliveryJobs,
  deliveryProofs,
  deliveryStops,
  deliveryTrackingEvents,
  desc,
  eq,
  getDb,
  isNull,
  mobilityPartnerProfiles,
  ne,
  partnerAvailability,
  partnerVehicles,
  user,
} from '@org/database';
import { calculateTrackedDistanceKm, canTransitionDeliveryJob } from '@org/domain';
import { getServerEnv } from '@org/env';
import { createMockOrProviderPaymentIntent } from '@org/payments';
import type { AuthenticatedIdentity, GeoPoint } from '@org/types';
import { haversineDistanceKm, roundMoney, toMoneyString } from '@org/utils';
import { z } from 'zod';
import { EventBusService } from '../../events/event-bus.interface.js';
import { RealtimeService } from '../../notifications/realtime.service.js';
import { WalletService } from '../../wallet/wallet.service.js';
import { scopeIdempotencyKey } from '../idempotency.util.js';
import {
  createParcelSchema,
  parcelEstimateSchema,
  parcelHandoverProofSchema,
  rateParcelSchema,
  triggerRtoSchema,
} from './parcel.schema.js';

const MAX_PARCEL_DISTANCE_KM = 50;
const MAX_PARCEL_DROPOFF_STOPS = 5;
const PLATFORM_PARCEL_GSTIN = '29AABCA1234F1Z5';
const GST_RATE = 0.18;

const PARCEL_SIZE_MULTIPLIER: Record<string, number> = {
  [PARCEL_SIZES.DOCUMENT]: 1.0,
  [PARCEL_SIZES.SMALL]: 1.15,
  [PARCEL_SIZES.MEDIUM]: 1.4,
  [PARCEL_SIZES.LARGE]: 1.8,
};

const PARCEL_SIZE_FREE_WEIGHT_KG: Record<string, number> = {
  [PARCEL_SIZES.DOCUMENT]: 1,
  [PARCEL_SIZES.SMALL]: 5,
  [PARCEL_SIZES.MEDIUM]: 12,
  [PARCEL_SIZES.LARGE]: 25,
};

export interface ParcelFareRow {
  key: string;
  label: string;
  amount: number;
  tone?: 'discount' | 'fee' | 'tax' | 'total';
  hint?: string;
}

interface ResolvedDropoffStop {
  address: string;
  latitude: number;
  longitude: number;
  recipientName?: string;
  recipientPhone?: string;
}

export interface ParcelQuoteBreakdown {
  distanceKm: number;
  estimatedMinutes: number;
  baseDistanceFare: number;
  weightSurcharge: number;
  billableWeightKg: number;
  helperFee: number;
  insuranceFee: number;
  extraStopsFee: number;
  extraStopCount: number;
  subtotal: number;
  gstAmount: number;
  fee: number;
  totalAmount: number;
  driverPayout: number;
  rows: ParcelFareRow[];
}

function generatePublicTrackingToken(): string {
  return `trk_${randomBytes(16).toString('hex')}`;
}

function computeWeightSurcharge(
  packageSize: string,
  weightKg?: number | null,
  lengthCm?: number | null,
  widthCm?: number | null,
  heightCm?: number | null,
): { billableWeightKg: number; weightSurcharge: number } {
  const actualKg = weightKg && weightKg > 0 ? weightKg : 0;
  const volumetricKg = lengthCm && widthCm && heightCm ? (lengthCm * widthCm * heightCm) / 5000 : 0;
  const billableWeightKg = roundMoney(Math.max(actualKg, volumetricKg));
  const freeLimit = PARCEL_SIZE_FREE_WEIGHT_KG[packageSize] ?? 5;
  if (billableWeightKg <= freeLimit) {
    return { billableWeightKg, weightSurcharge: 0 };
  }
  const excessKg = billableWeightKg - freeLimit;
  return {
    billableWeightKg,
    weightSurcharge: roundMoney(excessKg * 8),
  };
}

function computeParcelFee(
  distanceKm: number,
  input: {
    packageSize: string;
    weightKg?: number;
    lengthCm?: number;
    widthCm?: number;
    heightCm?: number;
    declaredValue?: number;
    helperCount?: number;
    loadingFloor?: number;
    unloadingFloor?: number;
    hasLift?: boolean;
    dropoffStopCount?: number;
  },
): ParcelQuoteBreakdown {
  const safeDist = Math.max(0.5, Number(distanceKm.toFixed(2)));
  const multiplier = PARCEL_SIZE_MULTIPLIER[input.packageSize] ?? 1.15;
  const baseDistanceFare = roundMoney((30 + safeDist * 12) * multiplier);
  const { billableWeightKg, weightSurcharge } = computeWeightSurcharge(
    input.packageSize,
    input.weightKg,
    input.lengthCm,
    input.widthCm,
    input.heightCm,
  );

  const helperCount = Math.max(0, input.helperCount ?? 0);
  const loadingFloor = Math.max(0, input.loadingFloor ?? 0);
  const unloadingFloor = Math.max(0, input.unloadingFloor ?? 0);
  const hasLift = input.hasLift ?? true;
  const floorCarryFee = hasLift ? 0 : (loadingFloor + unloadingFloor) * 25;
  const helperFee = roundMoney(helperCount * 150 + floorCarryFee);

  const declaredValue = Math.max(0, input.declaredValue ?? 0);
  const insuranceFee =
    declaredValue > 0 ? roundMoney(Math.max(10, Math.min(declaredValue * 0.015, 2500))) : 0;

  const extraStopCount = Math.max(0, (input.dropoffStopCount ?? 1) - 1);
  const extraStopsFee = roundMoney(extraStopCount * 25);

  const subtotal = roundMoney(
    baseDistanceFare + weightSurcharge + helperFee + insuranceFee + extraStopsFee,
  );
  const gstAmount = roundMoney(subtotal * GST_RATE);
  const fee = roundMoney(subtotal + gstAmount);
  const driverPayout = roundMoney(
    Math.max(25, (baseDistanceFare + weightSurcharge + extraStopsFee) * 0.8 + helperFee * 0.9),
  );
  const estimatedMinutes = Math.max(12, Math.round(safeDist * 4 + 8 + extraStopCount * 6));

  const rows: ParcelFareRow[] = [
    {
      key: 'base_distance',
      label: 'Base & Distance Fare',
      hint: `${safeDist.toFixed(1)} km`,
      amount: baseDistanceFare,
      tone: 'fee',
    },
  ];
  if (weightSurcharge > 0) {
    rows.push({
      key: 'weight_surcharge',
      label: 'Weight & Dimensions Surcharge',
      hint: `${billableWeightKg.toFixed(1)} kg`,
      amount: weightSurcharge,
      tone: 'fee',
    });
  }
  if (helperFee > 0) {
    rows.push({
      key: 'helpers_floors',
      label: 'Helpers & Floor Handling',
      hint: `${helperCount} helper(s)${hasLift ? '' : ', no lift'}`,
      amount: helperFee,
      tone: 'fee',
    });
  }
  if (insuranceFee > 0) {
    rows.push({
      key: 'insurance',
      label: 'Transit Insurance',
      hint: `Declared ₹${declaredValue.toFixed(0)}`,
      amount: insuranceFee,
      tone: 'fee',
    });
  }
  if (extraStopsFee > 0) {
    rows.push({
      key: 'extra_stops',
      label: 'Extra Dropoff Stops',
      hint: `${extraStopCount} extra`,
      amount: extraStopsFee,
      tone: 'fee',
    });
  }
  rows.push({
    key: 'gst',
    label: 'GST (18%)',
    amount: gstAmount,
    tone: 'tax',
  });

  return {
    distanceKm: safeDist,
    estimatedMinutes,
    baseDistanceFare,
    weightSurcharge,
    billableWeightKg,
    helperFee,
    insuranceFee,
    extraStopsFee,
    extraStopCount,
    subtotal,
    gstAmount,
    fee,
    totalAmount: fee,
    driverPayout,
    rows,
  };
}

function resolveDropoffStops(params: {
  dropoffAddress?: string;
  dropoffLatitude: number;
  dropoffLongitude: number;
  stops?: Array<{
    address?: string;
    latitude: number;
    longitude: number;
    recipientName?: string;
    recipientPhone?: string;
  }>;
}): ResolvedDropoffStop[] {
  const primary: ResolvedDropoffStop = {
    address: params.dropoffAddress?.trim() || 'Dropoff 1',
    latitude: params.dropoffLatitude,
    longitude: params.dropoffLongitude,
  };
  if (!params.stops || params.stops.length === 0) {
    return [primary];
  }

  const first = params.stops[0]!;
  const firstMatchesPrimary =
    Math.abs(first.latitude - params.dropoffLatitude) < 1e-4 &&
    Math.abs(first.longitude - params.dropoffLongitude) < 1e-4;

  const normalized = params.stops.map((stop, idx) => ({
    address: stop.address?.trim() || `Dropoff ${idx + 1}`,
    latitude: stop.latitude,
    longitude: stop.longitude,
    recipientName: stop.recipientName,
    recipientPhone: stop.recipientPhone,
  }));

  const resolved = firstMatchesPrimary ? normalized : [primary, ...normalized];
  if (resolved.length > MAX_PARCEL_DROPOFF_STOPS) {
    throw new BadRequestException(
      `Maximum ${MAX_PARCEL_DROPOFF_STOPS} dropoff stops are supported per parcel`,
    );
  }
  return resolved;
}

function computeRouteDistanceKm(
  pickup: GeoPoint,
  dropoffs: readonly ResolvedDropoffStop[],
): number {
  const points: GeoPoint[] = [
    pickup,
    ...dropoffs.map((stop) => ({ latitude: stop.latitude, longitude: stop.longitude })),
  ];
  return calculateTrackedDistanceKm(points);
}

@Injectable()
export class ParcelService {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly walletService: WalletService = new WalletService(),
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  async estimateParcel(body: z.infer<typeof parcelEstimateSchema>) {
    const dropoffStops = resolveDropoffStops({
      dropoffLatitude: body.dropoffLatitude,
      dropoffLongitude: body.dropoffLongitude,
      stops: body.stops,
    });
    const distKm = computeRouteDistanceKm(
      { latitude: body.pickupLatitude, longitude: body.pickupLongitude },
      dropoffStops,
    );
    if (distKm > MAX_PARCEL_DISTANCE_KM) {
      throw new BadRequestException(
        `Parcel distance (${distKm.toFixed(1)} km) exceeds maximum supported range (${MAX_PARCEL_DISTANCE_KM} km)`,
      );
    }
    const quote = computeParcelFee(distKm, {
      packageSize: body.packageSize,
      weightKg: body.weightKg,
      lengthCm: body.lengthCm,
      widthCm: body.widthCm,
      heightCm: body.heightCm,
      declaredValue: body.declaredValue,
      helperCount: body.helperCount,
      loadingFloor: body.loadingFloor,
      unloadingFloor: body.unloadingFloor,
      hasLift: body.hasLift,
      dropoffStopCount: dropoffStops.length,
    });
    return {
      ...quote,
      packageSize: body.packageSize,
      estimatedFee: toMoneyString(quote.fee),
      currency: 'INR',
      dropoffStopCount: dropoffStops.length,
    };
  }

  async requestParcelDelivery(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof createParcelSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    if (!body.imageUrl?.trim()) {
      throw new BadRequestException('Parcel image (imageUrl) is required');
    }
    if (body.restrictedItemsConfirmed === false) {
      throw new BadRequestException(
        'You must confirm the parcel contains no restricted or hazardous items',
      );
    }

    const customerId = identity.customerProfile.id;
    const db = getDb();
    const env = getServerEnv();
    const dropoffStops = resolveDropoffStops({
      dropoffAddress: body.dropoffAddress,
      dropoffLatitude: body.dropoffLatitude,
      dropoffLongitude: body.dropoffLongitude,
      stops: body.stops,
    });

    const distKm = computeRouteDistanceKm(
      { latitude: body.pickupLatitude, longitude: body.pickupLongitude },
      dropoffStops,
    );
    if (distKm > MAX_PARCEL_DISTANCE_KM) {
      throw new BadRequestException(
        `Parcel distance (${distKm.toFixed(1)} km) exceeds maximum supported range (${MAX_PARCEL_DISTANCE_KM} km)`,
      );
    }

    const scopedKey = body.idempotencyKey
      ? scopeIdempotencyKey(customerId, body.idempotencyKey)
      : undefined;

    if (scopedKey) {
      const [existingJob] = await db
        .select()
        .from(deliveryJobs)
        .where(eq(deliveryJobs.idempotencyKey, scopedKey))
        .limit(1);
      if (existingJob) {
        if (existingJob.customerId !== customerId) {
          throw new ForbiddenException('Parcel does not belong to you');
        }
        const quoteFallback = computeParcelFee(distKm, {
          packageSize: body.packageSize,
          weightKg: body.weightKg,
          lengthCm: body.lengthCm,
          widthCm: body.widthCm,
          heightCm: body.heightCm,
          declaredValue: body.declaredValue,
          helperCount: body.helperCount,
          loadingFloor: body.loadingFloor,
          unloadingFloor: body.unloadingFloor,
          hasLift: body.hasLift,
          dropoffStopCount: dropoffStops.length,
        });
        return {
          deliveryJob: existingJob,
          estimatedFee: existingJob.feeAmount ?? toMoneyString(quoteFallback.fee),
          estimatedMinutes: quoteFallback.estimatedMinutes,
          packageSize: body.packageSize,
          currency: existingJob.currency,
          publicTrackingToken: existingJob.publicTrackingToken ?? null,
          breakdown: quoteFallback,
          provider:
            existingJob.paymentMethod === 'online'
              ? env.PAYMENT_PROVIDER
              : (existingJob.paymentMethod ?? null),
          providerTransactionId: null,
          paymentStatus: existingJob.paymentStatus ?? null,
          checkoutPayload: null,
          clientSecret: null,
        };
      }
    }

    const quote = computeParcelFee(distKm, {
      packageSize: body.packageSize,
      weightKg: body.weightKg,
      lengthCm: body.lengthCm,
      widthCm: body.widthCm,
      heightCm: body.heightCm,
      declaredValue: body.declaredValue,
      helperCount: body.helperCount,
      loadingFloor: body.loadingFloor,
      unloadingFloor: body.unloadingFloor,
      hasLift: body.hasLift,
      dropoffStopCount: dropoffStops.length,
    });

    const paymentResult =
      body.paymentMethod === 'wallet'
        ? this.createWalletPaymentResult(body.idempotencyKey, scopedKey, quote.fee)
        : body.paymentMethod === 'cod'
          ? {
              provider: 'cod',
              providerTransactionId: `cod_pcl_${customerId.slice(0, 6)}_${Date.now()}`,
              status: 'pending' as const,
              amount: quote.fee,
              currency: 'INR',
              clientSecret: undefined,
              checkoutPayload: undefined,
            }
          : await createMockOrProviderPaymentIntent(env.PAYMENT_PROVIDER, {
              amount: quote.fee,
              referenceId: `PCL_${customerId.slice(0, 6)}`,
              idempotencyKey: scopedKey ?? `pcl_${customerId}_${Date.now()}`,
              customerUserId: identity.userId,
            });
    if (paymentResult.status === 'failed') {
      throw new BadRequestException('Parcel payment failed');
    }

    const trackingToken = generatePublicTrackingToken();
    const scheduledAtDate = body.scheduledAt ? new Date(body.scheduledAt) : null;
    if (scheduledAtDate && Number.isNaN(scheduledAtDate.getTime())) {
      throw new BadRequestException('Invalid scheduledAt timestamp');
    }

    const lastDropoff = dropoffStops[dropoffStops.length - 1]!;

    const created = await db.transaction(async (tx) => {
      if (body.paymentMethod === 'wallet') {
        await this.walletService.debitUser(
          {
            userId: identity.userId,
            amountPaise: Math.round(quote.fee * 100),
            idempotencyKey: `debit:parcel:${customerId}:${body.idempotencyKey}`,
            description: 'Payment for parcel delivery',
            referenceType: 'parcel',
            referenceId: scopedKey,
          },
          tx,
        );
      }

      const [job] = await tx
        .insert(deliveryJobs)
        .values({
          customerId,
          status: DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT,
          pickupLatitude: body.pickupLatitude,
          pickupLongitude: body.pickupLongitude,
          dropoffLatitude: lastDropoff.latitude,
          dropoffLongitude: lastDropoff.longitude,
          estimatedDistanceKm: quote.distanceKm,
          feeAmount: toMoneyString(quote.fee),
          paymentMethod: body.paymentMethod,
          paymentStatus: paymentResult.status,
          recipientName: body.recipientName,
          recipientPhone: body.recipientPhone,
          idempotencyKey: scopedKey ?? null,
          payoutAmount: toMoneyString(quote.driverPayout),
          currency: 'INR',
          weightKg: body.weightKg !== undefined ? body.weightKg.toFixed(2) : null,
          lengthCm: body.lengthCm ?? null,
          widthCm: body.widthCm ?? null,
          heightCm: body.heightCm ?? null,
          goodsCategory: body.goodsCategory ?? null,
          isFragile: body.isFragile ?? false,
          restrictedItemsConfirmed: body.restrictedItemsConfirmed ?? false,
          declaredValue:
            body.declaredValue !== undefined ? toMoneyString(body.declaredValue) : null,
          insuranceFee: toMoneyString(quote.insuranceFee),
          helperCount: body.helperCount ?? 0,
          loadingFloor: body.loadingFloor ?? 0,
          unloadingFloor: body.unloadingFloor ?? 0,
          hasLift: body.hasLift ?? true,
          helperFee: toMoneyString(quote.helperFee),
          payerRole: body.payerRole ?? 'sender',
          pickupProofUrl: body.pickupProofUrl?.trim() || null,
          publicTrackingToken: trackingToken,
          scheduledAt: scheduledAtDate,
        })
        .returning();

      const stopValues = [
        {
          deliveryJobId: job.id,
          stopType: DELIVERY_STOP_TYPES.PICKUP,
          sequence: 1,
          addressLabel: `Parcel Pickup (${body.packageSize}): ${body.pickupAddress}`,
          latitude: body.pickupLatitude,
          longitude: body.pickupLongitude,
          status: DELIVERY_STOP_STATUSES.PENDING,
        },
        ...dropoffStops.map((stop, idx) => ({
          deliveryJobId: job.id,
          stopType: DELIVERY_STOP_TYPES.DROPOFF,
          sequence: idx + 2,
          addressLabel:
            dropoffStops.length > 1
              ? `Parcel Dropoff ${idx + 1}: ${stop.address}`
              : `Parcel Dropoff: ${stop.address}`,
          latitude: stop.latitude,
          longitude: stop.longitude,
          status: DELIVERY_STOP_STATUSES.PENDING,
        })),
      ];

      await tx.insert(deliveryStops).values(stopValues);

      await tx.insert(deliveryTrackingEvents).values({
        deliveryJobId: job.id,
        status: DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT,
        latitude: body.pickupLatitude,
        longitude: body.pickupLongitude,
        note: `parcel_size:${body.packageSize}|image:${body.imageUrl.trim()}|${body.packageDescription ?? ''}`,
      });

      return job;
    });

    try {
      await this.realtime.notifyUser({
        userId: identity.userId,
        appId: APP_IDS.CUSTOMER,
        eventType: 'parcel.requested',
        title: 'Parcel Delivery Requested',
        body: `Finding a nearby AllGo partner for your ${body.packageSize} parcel to ${body.dropoffAddress}.`,
        payload: {
          deliveryJobId: created.id,
          estimatedFee: toMoneyString(quote.fee),
          estimatedMinutes: quote.estimatedMinutes,
          publicTrackingToken: created.publicTrackingToken,
        },
      });

      await this.realtime.broadcastToOnlinePartners({
        eventType: 'delivery.available',
        title: 'New Parcel Delivery Available',
        body: `${body.packageSize.toUpperCase()} parcel (${quote.distanceKm.toFixed(1)} km) • Payout ₹${toMoneyString(quote.driverPayout)}`,
        payload: {
          deliveryJobId: created.id,
          type: 'parcel',
          estimatedDistanceKm: quote.distanceKm,
        },
      });
    } catch {
      // Post-commit notification failure must not fail parcel creation.
    }

    this.eventBus?.publish({
      entityType: 'parcel',
      entityId: created.id,
      eventType: 'parcel.requested',
      status: created.status,
      previousStatus: null,
      payload: {
        deliveryJobId: created.id,
        estimatedFee: toMoneyString(quote.fee),
        packageSize: body.packageSize,
      },
      audience: {
        userIds: [identity.userId],
        customerIds: [customerId],
        broadcastDrivers: true,
        broadcastAdmins: true,
      },
    });

    return {
      deliveryJob: created,
      estimatedFee: toMoneyString(quote.fee),
      estimatedMinutes: quote.estimatedMinutes,
      packageSize: body.packageSize,
      currency: 'INR',
      publicTrackingToken: created.publicTrackingToken ?? trackingToken,
      breakdown: quote,
      provider: paymentResult.provider,
      providerTransactionId: paymentResult.providerTransactionId,
      paymentStatus: paymentResult.status,
      checkoutPayload: paymentResult.checkoutPayload ?? null,
      clientSecret: paymentResult.clientSecret ?? null,
    };
  }

  async listMyParcels(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      return [];
    }
    const db = getDb();
    const jobs = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(
          eq(deliveryJobs.customerId, identity.customerProfile.id),
          isNull(deliveryJobs.orderId),
          isNull(deliveryJobs.bundleId),
        ),
      )
      .orderBy(desc(deliveryJobs.createdAt))
      .limit(25);

    const results = [];
    for (const job of jobs) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const rawStops = await db
        .select()
        .from(deliveryStops)
        .where(eq(deliveryStops.deliveryJobId, job.id));
      const stops = rawStops.toSorted((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

      let driver: {
        name: string;
        latitude: number | null;
        longitude: number | null;
      } | null = null;

      if (job.partnerId) {
        // oxlint-disable-next-line eslint/no-await-in-loop
        const [partner] = await db
          .select({
            name: mobilityPartnerProfiles.fullName,
            latitude: partnerAvailability.currentLatitude,
            longitude: partnerAvailability.currentLongitude,
          })
          .from(mobilityPartnerProfiles)
          .leftJoin(
            partnerAvailability,
            eq(partnerAvailability.partnerId, mobilityPartnerProfiles.id),
          )
          .where(eq(mobilityPartnerProfiles.id, job.partnerId))
          .limit(1);
        if (partner) {
          driver = {
            name: partner.name,
            latitude: isTerminalParcelStatus(job.status, job.rtoStatus)
              ? null
              : (partner.latitude ?? null),
            longitude: isTerminalParcelStatus(job.status, job.rtoStatus)
              ? null
              : (partner.longitude ?? null),
          };
        }
      }

      const dropoffStops = stops.filter((s) => s.stopType === DELIVERY_STOP_TYPES.DROPOFF);
      results.push({
        id: job.id,
        status: job.status,
        rtoStatus: job.rtoStatus ?? null,
        rtoFee: job.rtoFee ?? '0',
        estimatedDistanceKm: job.estimatedDistanceKm,
        feeAmount: job.feeAmount,
        paymentMethod: job.paymentMethod ?? null,
        paymentStatus: job.paymentStatus,
        recipientName: job.recipientName,
        recipientPhone: job.recipientPhone,
        payoutAmount: job.payoutAmount,
        currency: job.currency,
        publicTrackingToken: job.publicTrackingToken ?? null,
        scheduledAt: job.scheduledAt ? job.scheduledAt.toISOString() : null,
        customerRating: job.customerRating ?? null,
        customerReview: job.customerReview ?? null,
        goodsCategory: job.goodsCategory ?? null,
        isFragile: job.isFragile ?? false,
        helperCount: job.helperCount ?? 0,
        payerRole: job.payerRole ?? 'sender',
        pickupAddress:
          stops.find((s) => s.stopType === DELIVERY_STOP_TYPES.PICKUP)?.addressLabel ?? '',
        dropoffAddress: dropoffStops[dropoffStops.length - 1]?.addressLabel ?? '',
        stops,
        createdAt: job.createdAt.toISOString(),
        driver,
      });
    }

    return results;
  }

  async getParcelById(identity: AuthenticatedIdentity, id: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(eq(deliveryJobs.id, id), isNull(deliveryJobs.orderId), isNull(deliveryJobs.bundleId)),
      )
      .limit(1);

    if (!job) {
      throw new NotFoundException('Parcel delivery not found');
    }
    if (job.customerId !== identity.customerProfile.id) {
      throw new ForbiddenException('Parcel does not belong to you');
    }

    const rawStops = await db
      .select()
      .from(deliveryStops)
      .where(eq(deliveryStops.deliveryJobId, job.id));
    const stops = rawStops.toSorted((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

    const trackingEvents = await db
      .select()
      .from(deliveryTrackingEvents)
      .where(eq(deliveryTrackingEvents.deliveryJobId, job.id))
      .orderBy(desc(deliveryTrackingEvents.createdAt));

    let driver: {
      id: string;
      name: string;
      phone: string | null;
      vehicleType: string | null;
      vehicleNumber: string | null;
      latitude: number | null;
      longitude: number | null;
    } | null = null;
    if (job.partnerId) {
      const [partner] = await db
        .select({
          id: mobilityPartnerProfiles.id,
          name: mobilityPartnerProfiles.fullName,
          phone: user.phoneNumber,
          latitude: partnerAvailability.currentLatitude,
          longitude: partnerAvailability.currentLongitude,
        })
        .from(mobilityPartnerProfiles)
        .innerJoin(user, eq(mobilityPartnerProfiles.userId, user.id))
        .leftJoin(
          partnerAvailability,
          eq(partnerAvailability.partnerId, mobilityPartnerProfiles.id),
        )
        .where(eq(mobilityPartnerProfiles.id, job.partnerId))
        .limit(1);
      if (partner) {
        const [vehicle] = await db
          .select({
            vehicleType: partnerVehicles.vehicleType,
            registrationNumber: partnerVehicles.registrationNumber,
          })
          .from(partnerVehicles)
          .where(eq(partnerVehicles.partnerId, job.partnerId))
          .limit(1);
        const terminal = isTerminalParcelStatus(job.status, job.rtoStatus);
        driver = {
          id: partner.id,
          name: partner.name,
          phone: partner.phone ?? null,
          vehicleType: vehicle?.vehicleType ?? null,
          vehicleNumber: vehicle?.registrationNumber ?? null,
          latitude: terminal ? null : (partner.latitude ?? null),
          longitude: terminal ? null : (partner.longitude ?? null),
        };
      }
    }

    const dropoffStops = stops.filter((s) => s.stopType === DELIVERY_STOP_TYPES.DROPOFF);
    return {
      ...job,
      pickupAddress:
        stops.find((s) => s.stopType === DELIVERY_STOP_TYPES.PICKUP)?.addressLabel ?? '',
      dropoffAddress: dropoffStops[dropoffStops.length - 1]?.addressLabel ?? '',
      stops,
      driver,
      trackingEvents,
    };
  }

  async trackByToken(token: string) {
    const cleanToken = token.trim();
    if (!cleanToken || cleanToken.length < 8) {
      throw new NotFoundException('Tracking link not found');
    }

    const db = getDb();
    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(
          eq(deliveryJobs.publicTrackingToken, cleanToken),
          isNull(deliveryJobs.orderId),
          isNull(deliveryJobs.bundleId),
        ),
      )
      .limit(1);

    if (!job) {
      throw new NotFoundException('Tracking link not found');
    }

    if (isTerminalParcelStatus(job.status, job.rtoStatus)) {
      throw new GoneException('This tracking link is no longer active');
    }

    const rawStops = await db
      .select()
      .from(deliveryStops)
      .where(eq(deliveryStops.deliveryJobId, job.id));
    const stops = rawStops.toSorted((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

    const trackingEvents = await db
      .select()
      .from(deliveryTrackingEvents)
      .where(eq(deliveryTrackingEvents.deliveryJobId, job.id))
      .orderBy(desc(deliveryTrackingEvents.createdAt));

    let vehicle: {
      vehicleType: string | null;
      vehicleNumberMasked: string | null;
      partnerFirstName: string | null;
    } | null = null;
    let driverLocation: { latitude: number; longitude: number } | null = null;

    if (job.partnerId) {
      const [partner] = await db
        .select({
          name: mobilityPartnerProfiles.fullName,
          latitude: partnerAvailability.currentLatitude,
          longitude: partnerAvailability.currentLongitude,
        })
        .from(mobilityPartnerProfiles)
        .leftJoin(
          partnerAvailability,
          eq(partnerAvailability.partnerId, mobilityPartnerProfiles.id),
        )
        .where(eq(mobilityPartnerProfiles.id, job.partnerId))
        .limit(1);

      const [partnerVehicle] = await db
        .select({
          vehicleType: partnerVehicles.vehicleType,
          registrationNumber: partnerVehicles.registrationNumber,
        })
        .from(partnerVehicles)
        .where(eq(partnerVehicles.partnerId, job.partnerId))
        .limit(1);

      if (partner || partnerVehicle) {
        const reg = partnerVehicle?.registrationNumber?.trim() ?? '';
        const masked = reg.length > 4 ? `****${reg.slice(-4)}` : reg ? '****' : null;
        vehicle = {
          vehicleType: partnerVehicle?.vehicleType ?? null,
          vehicleNumberMasked: masked,
          partnerFirstName: partner?.name ? partner.name.split(' ')[0] || null : null,
        };
      }
      if (
        partner &&
        typeof partner.latitude === 'number' &&
        typeof partner.longitude === 'number'
      ) {
        driverLocation = {
          latitude: partner.latitude,
          longitude: partner.longitude,
        };
      }
    }

    const totalDistanceKm = Math.max(0.5, job.estimatedDistanceKm ?? 1);
    const remainingDistanceKm = driverLocation
      ? haversineDistanceKm(driverLocation, {
          latitude: job.dropoffLatitude,
          longitude: job.dropoffLongitude,
        })
      : totalDistanceKm;
    const estimatedMinutes = Math.max(5, Math.round(remainingDistanceKm * 4 + 4));

    let dropoffIdx = 0;
    const sanitizedStops = stops.map((stop, idx) => {
      const isPickup = stop.stopType === DELIVERY_STOP_TYPES.PICKUP;
      if (!isPickup) dropoffIdx += 1;
      const stopEtaMinutes =
        stop.status === DELIVERY_STOP_STATUSES.COMPLETED
          ? 0
          : Math.max(3, Math.round((estimatedMinutes / Math.max(1, stops.length)) * (idx + 1)));
      return {
        sequence: stop.sequence,
        stopType: stop.stopType,
        status: stop.status,
        label: isPickup ? 'Pickup Hub' : `Dropoff Stop ${dropoffIdx}`,
        arrivedAt: stop.arrivedAt ? stop.arrivedAt.toISOString() : null,
        completedAt: stop.completedAt ? stop.completedAt.toISOString() : null,
        etaMinutes: stopEtaMinutes,
      };
    });

    return {
      trackingToken: cleanToken,
      status: job.status,
      rtoStatus: job.rtoStatus ?? null,
      scheduledAt: job.scheduledAt ? job.scheduledAt.toISOString() : null,
      estimatedDistanceKm: job.estimatedDistanceKm,
      estimatedMinutes,
      vehicle,
      driverLocation,
      stops: sanitizedStops,
      timeline: trackingEvents.map((evt) => ({
        status: evt.status,
        createdAt:
          evt.createdAt instanceof Date ? evt.createdAt.toISOString() : String(evt.createdAt),
      })),
    };
  }

  async triggerRto(
    identity: AuthenticatedIdentity,
    id: string,
    body: z.infer<typeof triggerRtoSchema> = {},
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(eq(deliveryJobs.id, id), isNull(deliveryJobs.orderId), isNull(deliveryJobs.bundleId)),
      )
      .limit(1);

    if (!job) {
      throw new NotFoundException('Parcel delivery not found');
    }
    if (job.customerId !== identity.customerProfile.id) {
      throw new ForbiddenException('Parcel does not belong to you');
    }
    if (
      job.status === DELIVERY_JOB_STATUSES.DELIVERED ||
      job.status === DELIVERY_JOB_STATUSES.CANCELLED
    ) {
      throw new BadRequestException(`Return-to-Origin cannot be triggered from "${job.status}"`);
    }
    if (
      job.rtoStatus === 'rto_initiated' ||
      job.rtoStatus === 'rto_in_transit' ||
      job.rtoStatus === 'rto_completed'
    ) {
      throw new BadRequestException('Return-to-Origin has already been triggered for this parcel');
    }
    if (
      job.status !== DELIVERY_JOB_STATUSES.PICKED_UP &&
      job.status !== DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER &&
      job.status !== DELIVERY_JOB_STATUSES.FAILED
    ) {
      throw new BadRequestException(
        'Return-to-Origin can only be triggered after the parcel has been picked up',
      );
    }

    const baseFee = Number.parseFloat(job.feeAmount ?? job.payoutAmount ?? '0') || 50;
    const rtoFee = roundMoney(Math.max(25, baseFee * 0.5));

    const existingStops = await db
      .select()
      .from(deliveryStops)
      .where(eq(deliveryStops.deliveryJobId, job.id));
    const maxSeq = existingStops.reduce((max, s) => Math.max(max, s.sequence ?? 0), 0);
    const pickupAddressLabel =
      existingStops.find((s) => s.stopType === DELIVERY_STOP_TYPES.PICKUP)?.addressLabel ??
      'Origin';

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(deliveryJobs)
        .set({
          rtoStatus: 'rto_initiated',
          rtoFee: toMoneyString(rtoFee),
        })
        .where(
          and(
            eq(deliveryJobs.id, job.id),
            ne(deliveryJobs.status, DELIVERY_JOB_STATUSES.DELIVERED),
            ne(deliveryJobs.status, DELIVERY_JOB_STATUSES.CANCELLED),
          ),
        )
        .returning();

      if (!row) {
        throw new BadRequestException('Parcel status changed concurrently; unable to trigger RTO');
      }

      await tx.insert(deliveryStops).values({
        deliveryJobId: job.id,
        stopType: DELIVERY_STOP_TYPES.DROPOFF,
        sequence: maxSeq + 1,
        addressLabel: `Return to Origin (RTO): ${pickupAddressLabel}`,
        latitude: job.pickupLatitude,
        longitude: job.pickupLongitude,
        status: DELIVERY_STOP_STATUSES.PENDING,
      });

      await tx.insert(deliveryTrackingEvents).values({
        deliveryJobId: job.id,
        status: 'rto_initiated',
        latitude: job.dropoffLatitude,
        longitude: job.dropoffLongitude,
        note: body.reason ? `RTO initiated: ${body.reason}` : 'Return-to-Origin leg triggered',
      });

      return row;
    });

    try {
      await this.realtime.notifyUser({
        userId: identity.userId,
        appId: APP_IDS.CUSTOMER,
        eventType: 'parcel.rto_initiated',
        title: 'Return-to-Origin Triggered',
        body: `Your parcel will be returned to the pickup origin. RTO charge: ₹${toMoneyString(rtoFee)}.`,
        payload: { deliveryJobId: job.id, rtoStatus: 'rto_initiated', rtoFee },
      });
      if (job.partnerId) {
        const [partner] = await db
          .select({ userId: mobilityPartnerProfiles.userId })
          .from(mobilityPartnerProfiles)
          .where(eq(mobilityPartnerProfiles.id, job.partnerId))
          .limit(1);
        if (partner) {
          await this.realtime.notifyUser({
            userId: partner.userId,
            appId: APP_IDS.DRIVER,
            eventType: 'parcel.rto_initiated',
            title: 'Parcel Return-to-Origin Requested',
            body: 'Return this parcel to the pickup origin stop.',
            payload: { deliveryJobId: job.id, rtoStatus: 'rto_initiated' },
          });
        }
      }
    } catch {
      // Non-fatal post-commit notification
    }

    this.eventBus?.publish({
      entityType: 'parcel',
      entityId: job.id,
      eventType: 'parcel.rto_initiated',
      status: updated.status,
      previousStatus: job.status,
      payload: { deliveryJobId: job.id, rtoStatus: 'rto_initiated', rtoFee },
      audience: {
        userIds: [identity.userId],
        customerIds: job.customerId ? [job.customerId] : [],
        partnerIds: job.partnerId ? [job.partnerId] : [],
        broadcastAdmins: true,
      },
    });

    return {
      deliveryJob: updated,
      rtoStatus: updated.rtoStatus,
      rtoFee,
      currency: updated.currency,
    };
  }

  async getParcelInvoice(identity: AuthenticatedIdentity, id: string, gstin?: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const cleanGstin = gstin?.trim().toUpperCase();
    if (cleanGstin && !/^[A-Z0-9]{5,20}$/.test(cleanGstin)) {
      throw new BadRequestException('Invalid GSTIN format');
    }

    const db = getDb();
    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(eq(deliveryJobs.id, id), isNull(deliveryJobs.orderId), isNull(deliveryJobs.bundleId)),
      )
      .limit(1);

    if (!job) {
      throw new NotFoundException('Parcel delivery not found');
    }
    if (job.customerId !== identity.customerProfile.id) {
      throw new ForbiddenException('Parcel does not belong to you');
    }

    const stops = await db
      .select()
      .from(deliveryStops)
      .where(eq(deliveryStops.deliveryJobId, job.id));

    const regularDropoffs = stops.filter(
      (s) =>
        s.stopType === DELIVERY_STOP_TYPES.DROPOFF &&
        !(s.addressLabel ?? '').startsWith('Return to Origin (RTO):'),
    );
    const extraStopCount = Math.max(0, regularDropoffs.length - 1);
    const extraStopsFee = roundMoney(extraStopCount * 25);
    const helperFee = roundMoney(Number.parseFloat(job.helperFee ?? '0') || 0);
    const insuranceFee = roundMoney(Number.parseFloat(job.insuranceFee ?? '0') || 0);
    const rtoFee = roundMoney(Number.parseFloat(job.rtoFee ?? '0') || 0);
    const { weightSurcharge } = computeWeightSurcharge(
      PARCEL_SIZES.SMALL,
      job.weightKg ? Number.parseFloat(job.weightKg) : undefined,
      job.lengthCm,
      job.widthCm,
      job.heightCm,
    );

    const totalBookingFee = roundMoney(
      Number.parseFloat(job.feeAmount ?? job.payoutAmount ?? '0') || 0,
    );
    const bookingPreGst = roundMoney(totalBookingFee / (1 + GST_RATE));
    const bookingGst = roundMoney(totalBookingFee - bookingPreGst);
    const baseDistanceFare = Math.max(
      0,
      roundMoney(bookingPreGst - weightSurcharge - helperFee - insuranceFee - extraStopsFee),
    );
    const rtoGst = rtoFee > 0 ? roundMoney(rtoFee * GST_RATE) : 0;
    const gstAmount = roundMoney(bookingGst + rtoGst);

    const rows: ParcelFareRow[] = [
      {
        key: 'base_distance',
        label: 'Base & Distance Fare',
        hint: `${(job.estimatedDistanceKm ?? 1).toFixed(1)} km`,
        amount: baseDistanceFare,
        tone: 'fee',
      },
    ];
    if (weightSurcharge > 0) {
      rows.push({
        key: 'weight_surcharge',
        label: 'Weight & Dimensions Surcharge',
        amount: weightSurcharge,
        tone: 'fee',
      });
    }
    if (helperFee > 0) {
      rows.push({
        key: 'helpers_floors',
        label: 'Helpers & Floor Handling',
        hint: `${job.helperCount ?? 0} helper(s)${job.hasLift === false ? ', no lift' : ''}`,
        amount: helperFee,
        tone: 'fee',
      });
    }
    if (insuranceFee > 0) {
      rows.push({
        key: 'insurance',
        label: 'Transit Insurance',
        amount: insuranceFee,
        tone: 'fee',
      });
    }
    if (extraStopsFee > 0) {
      rows.push({
        key: 'extra_stops',
        label: 'Extra Dropoff Stops',
        hint: `${extraStopCount} extra`,
        amount: extraStopsFee,
        tone: 'fee',
      });
    }
    if (rtoFee > 0) {
      rows.push({
        key: 'rto',
        label: 'Return-To-Origin (RTO)',
        amount: rtoFee,
        tone: 'fee',
      });
    }
    rows.push({
      key: 'gst',
      label: 'GST (18%)',
      amount: gstAmount,
      tone: 'tax',
    });

    const totalAmount = roundMoney(rows.reduce((sum, row) => sum + row.amount, 0));

    return {
      invoiceNumber: `INV-PCL-${job.id.slice(0, 8).toUpperCase()}`,
      orderNumber: `PCL-${job.id.slice(0, 8).toUpperCase()}`,
      issuedAt:
        job.createdAt instanceof Date ? job.createdAt.toISOString() : new Date().toISOString(),
      sellerName: 'AllGo Express Logistics Pvt. Ltd.',
      gstin: PLATFORM_PARCEL_GSTIN,
      ...(cleanGstin ? { buyerGstin: cleanGstin } : {}),
      rows,
      totalAmount,
      currency: job.currency ?? 'INR',
    };
  }

  async rateParcel(
    identity: AuthenticatedIdentity,
    id: string,
    body: z.infer<typeof rateParcelSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(eq(deliveryJobs.id, id), isNull(deliveryJobs.orderId), isNull(deliveryJobs.bundleId)),
      )
      .limit(1);

    if (!job) {
      throw new NotFoundException('Parcel delivery not found');
    }
    if (job.customerId !== identity.customerProfile.id) {
      throw new ForbiddenException('Parcel does not belong to you');
    }
    if (job.status !== DELIVERY_JOB_STATUSES.DELIVERED && job.rtoStatus !== 'rto_completed') {
      throw new BadRequestException('You can rate a parcel once delivery is completed');
    }
    if (job.customerRating !== null && job.customerRating !== undefined) {
      throw new BadRequestException('This parcel delivery has already been rated');
    }

    const formattedReview = body.tags?.length
      ? `[${body.tags.join(', ')}]${body.review?.trim() ? ` ${body.review.trim()}` : ''}`
      : (body.review?.trim() ?? null);

    const [updated] = await db
      .update(deliveryJobs)
      .set({
        customerRating: body.rating,
        customerReview: formattedReview,
      })
      .where(and(eq(deliveryJobs.id, job.id), isNull(deliveryJobs.customerRating)))
      .returning();

    if (!updated) {
      throw new BadRequestException('This parcel delivery has already been rated');
    }

    return {
      id: updated.id,
      customerRating: updated.customerRating,
      customerReview: updated.customerReview,
      tags: body.tags ?? [],
    };
  }

  async recordHandoverProof(
    identity: AuthenticatedIdentity,
    id: string,
    body: z.infer<typeof parcelHandoverProofSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(eq(deliveryJobs.id, id), isNull(deliveryJobs.orderId), isNull(deliveryJobs.bundleId)),
      )
      .limit(1);

    if (!job) {
      throw new NotFoundException('Parcel delivery not found');
    }
    if (job.customerId !== identity.customerProfile.id) {
      throw new ForbiddenException('Parcel does not belong to you');
    }

    await db.transaction(async (tx) => {
      if (body.mode === 'pickup' && body.photoUrl) {
        await tx
          .update(deliveryJobs)
          .set({ pickupProofUrl: body.photoUrl })
          .where(eq(deliveryJobs.id, job.id));
      } else if (body.mode === 'delivery') {
        await tx
          .insert(deliveryProofs)
          .values({
            deliveryJobId: job.id,
            photoUrl: body.photoUrl ?? null,
            recipientName: body.recipientName,
            otpVerified: body.otpCode?.trim() ? 'customer_confirmed' : null,
            notes: body.notes ?? null,
          })
          .onConflictDoNothing();
      }

      await tx.insert(deliveryTrackingEvents).values({
        deliveryJobId: job.id,
        status: `${body.mode}_handover_confirmed`,
        latitude: body.mode === 'pickup' ? job.pickupLatitude : job.dropoffLatitude,
        longitude: body.mode === 'pickup' ? job.pickupLongitude : job.dropoffLongitude,
        note: `Customer ${body.mode} handover confirmed by ${body.recipientName}`,
      });
    });

    return {
      deliveryJobId: job.id,
      mode: body.mode,
      recorded: true,
    };
  }

  async cancelParcel(identity: AuthenticatedIdentity, id: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(
        and(eq(deliveryJobs.id, id), isNull(deliveryJobs.orderId), isNull(deliveryJobs.bundleId)),
      )
      .limit(1);

    if (!job) {
      throw new NotFoundException('Parcel delivery not found');
    }
    if (job.customerId !== identity.customerProfile.id) {
      throw new ForbiddenException('Parcel does not belong to you');
    }
    if (
      !canTransitionDeliveryJob(job.status as DeliveryJobStatus, DELIVERY_JOB_STATUSES.CANCELLED)
    ) {
      throw new BadRequestException(`Parcel cannot be cancelled from status "${job.status}"`);
    }

    const walletPayment = job.paymentMethod === 'wallet' && job.paymentStatus === 'captured';
    const refundPending = job.paymentMethod !== 'wallet' && job.paymentStatus === 'captured';
    const [cancelled] = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(deliveryJobs)
        .set({
          status: DELIVERY_JOB_STATUSES.CANCELLED,
          ...(walletPayment
            ? { paymentStatus: 'wallet_credited' }
            : refundPending
              ? { paymentStatus: 'refund_pending' }
              : {}),
        })
        .where(and(eq(deliveryJobs.id, job.id), eq(deliveryJobs.status, job.status)))
        .returning();

      if (!updated) {
        throw new BadRequestException('Parcel status changed concurrently; please refresh');
      }

      if (walletPayment) {
        await this.walletService.creditUser(
          {
            userId: identity.userId,
            amountPaise: Math.round(Number.parseFloat(job.feeAmount ?? '0') * 100),
            type: 'credit_refund',
            idempotencyKey: `refund:parcel:${job.id}`,
            description: 'Refund for cancelled parcel delivery',
            referenceType: 'parcel',
            referenceId: job.id,
          },
          tx,
        );
      }

      await tx.insert(deliveryTrackingEvents).values({
        deliveryJobId: job.id,
        status: DELIVERY_JOB_STATUSES.CANCELLED,
        latitude: job.pickupLatitude,
        longitude: job.pickupLongitude,
        note: walletPayment
          ? 'Cancelled by customer (wallet refund credited)'
          : refundPending
            ? 'Cancelled by customer (refund pending)'
            : 'Cancelled by customer',
      });

      return [updated];
    });

    if (job.partnerId) {
      try {
        const [partner] = await db
          .select({ userId: mobilityPartnerProfiles.userId })
          .from(mobilityPartnerProfiles)
          .where(eq(mobilityPartnerProfiles.id, job.partnerId))
          .limit(1);
        if (partner) {
          await this.realtime.notifyUser({
            userId: partner.userId,
            appId: APP_IDS.DRIVER,
            eventType: 'parcel.cancelled',
            title: 'Parcel Delivery Cancelled',
            body: 'The customer cancelled this parcel delivery.',
            payload: { deliveryJobId: job.id },
          });
        }
      } catch {
        // Post-commit notification failure must not fail parcel cancellation.
      }
    }

    this.eventBus?.publish({
      entityType: 'parcel',
      entityId: cancelled.id,
      eventType: 'parcel.cancelled',
      status: cancelled.status,
      previousStatus: job.status,
      payload: { deliveryJobId: cancelled.id },
      audience: {
        userIds: [identity.userId],
        customerIds: cancelled.customerId ? [cancelled.customerId] : [],
        partnerIds: job.partnerId ? [job.partnerId] : [],
        broadcastAdmins: true,
      },
    });

    return cancelled;
  }

  private createWalletPaymentResult(
    idempotencyKey: string | undefined,
    scopedKey: string | undefined,
    amount: number,
  ) {
    if (!idempotencyKey || !scopedKey) {
      throw new BadRequestException('An idempotency key is required for wallet payments');
    }
    return {
      provider: 'wallet',
      providerTransactionId: `wallet_${scopedKey}`,
      status: 'captured' as const,
      amount,
      currency: 'INR',
      clientSecret: undefined,
      checkoutPayload: undefined,
    };
  }
}

function isTerminalParcelStatus(status: string, rtoStatus?: string | null) {
  return (
    status === DELIVERY_JOB_STATUSES.DELIVERED ||
    status === DELIVERY_JOB_STATUSES.CANCELLED ||
    status === DELIVERY_JOB_STATUSES.FAILED ||
    rtoStatus === 'rto_completed' ||
    status === 'rto_completed'
  );
}
