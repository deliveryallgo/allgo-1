import {
  BadRequestException,
  ForbiddenException,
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
  deliveryStops,
  deliveryTrackingEvents,
  desc,
  eq,
  getDb,
  isNull,
  mobilityPartnerProfiles,
  partnerAvailability,
  partnerVehicles,
  user,
} from '@org/database';
import { canTransitionDeliveryJob } from '@org/domain';
import { getServerEnv } from '@org/env';
import { createMockOrProviderPaymentIntent } from '@org/payments';
import type { AuthenticatedIdentity } from '@org/types';
import { haversineDistanceKm, roundMoney, toMoneyString } from '@org/utils';
import { z } from 'zod';
import { EventBusService } from '../../events/event-bus.interface';
import { RealtimeService } from '../../notifications/realtime.service';
import { scopeIdempotencyKey } from '../idempotency.util';
import { WalletService } from '../../wallet/wallet.service';
import { createParcelSchema, parcelEstimateSchema } from './parcel.schema';

const MAX_PARCEL_DISTANCE_KM = 50;

const PARCEL_SIZE_MULTIPLIER: Record<string, number> = {
  [PARCEL_SIZES.DOCUMENT]: 1.0,
  [PARCEL_SIZES.SMALL]: 1.15,
  [PARCEL_SIZES.MEDIUM]: 1.4,
  [PARCEL_SIZES.LARGE]: 1.8,
};

function computeParcelFee(
  distanceKm: number,
  packageSize: string,
): {
  distanceKm: number;
  estimatedMinutes: number;
  fee: number;
  driverPayout: number;
} {
  const safeDist = Math.max(0.5, Number(distanceKm.toFixed(2)));
  const multiplier = PARCEL_SIZE_MULTIPLIER[packageSize] ?? 1.15;
  const rawFee = (30 + safeDist * 12) * multiplier;
  const fee = roundMoney(rawFee);
  const driverPayout = roundMoney(Math.max(25, fee * 0.8));
  const estimatedMinutes = Math.max(12, Math.round(safeDist * 4 + 8));
  return { distanceKm: safeDist, estimatedMinutes, fee, driverPayout };
}
@Injectable()
export class ParcelService {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly walletService: WalletService = new WalletService(),
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  async estimateParcel(body: z.infer<typeof parcelEstimateSchema>) {
    const distKm = haversineDistanceKm(
      { latitude: body.pickupLatitude, longitude: body.pickupLongitude },
      { latitude: body.dropoffLatitude, longitude: body.dropoffLongitude },
    );
    if (distKm > MAX_PARCEL_DISTANCE_KM) {
      throw new BadRequestException(
        `Parcel distance (${distKm.toFixed(1)} km) exceeds maximum supported range (${MAX_PARCEL_DISTANCE_KM} km)`,
      );
    }
    const quote = computeParcelFee(distKm, body.packageSize);
    return {
      ...quote,
      packageSize: body.packageSize,
      estimatedFee: toMoneyString(quote.fee),
      currency: 'INR',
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
    const customerId = identity.customerProfile.id;
    const db = getDb();
    const env = getServerEnv();
    const distKm = haversineDistanceKm(
      { latitude: body.pickupLatitude, longitude: body.pickupLongitude },
      { latitude: body.dropoffLatitude, longitude: body.dropoffLongitude },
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
        return {
          deliveryJob: existingJob,
          estimatedFee:
            existingJob.feeAmount ?? toMoneyString(computeParcelFee(distKm, body.packageSize).fee),
          estimatedMinutes: Math.max(15, Math.round(distKm * 3.5 + 10)),
          packageSize: body.packageSize,
          currency: existingJob.currency,
        };
      }
    }

    const quote = computeParcelFee(distKm, body.packageSize);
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
          dropoffLatitude: body.dropoffLatitude,
          dropoffLongitude: body.dropoffLongitude,
          estimatedDistanceKm: quote.distanceKm,
          feeAmount: toMoneyString(quote.fee),
          paymentMethod: body.paymentMethod,
          paymentStatus: paymentResult.status,
          recipientName: body.recipientName,
          recipientPhone: body.recipientPhone,
          idempotencyKey: scopedKey ?? null,
          payoutAmount: toMoneyString(quote.driverPayout),
          currency: 'INR',
        })
        .returning();

      await tx.insert(deliveryStops).values([
        {
          deliveryJobId: job.id,
          stopType: DELIVERY_STOP_TYPES.PICKUP,
          sequence: 1,
          addressLabel: `Parcel Pickup (${body.packageSize}): ${body.pickupAddress}`,
          latitude: body.pickupLatitude,
          longitude: body.pickupLongitude,
          status: DELIVERY_STOP_STATUSES.PENDING,
        },
        {
          deliveryJobId: job.id,
          stopType: DELIVERY_STOP_TYPES.DROPOFF,
          sequence: 2,
          addressLabel: `Parcel Dropoff: ${body.dropoffAddress}`,
          latitude: body.dropoffLatitude,
          longitude: body.dropoffLongitude,
          status: DELIVERY_STOP_STATUSES.PENDING,
        },
      ]);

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
      const stops = await db
        .select()
        .from(deliveryStops)
        .where(eq(deliveryStops.deliveryJobId, job.id));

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
            latitude: isTerminalParcelStatus(job.status) ? null : (partner.latitude ?? null),
            longitude: isTerminalParcelStatus(job.status) ? null : (partner.longitude ?? null),
          };
        }
      }

      results.push({
        id: job.id,
        status: job.status,
        estimatedDistanceKm: job.estimatedDistanceKm,
        feeAmount: job.feeAmount,
        paymentStatus: job.paymentStatus,
        recipientName: job.recipientName,
        recipientPhone: job.recipientPhone,
        payoutAmount: job.payoutAmount,
        currency: job.currency,
        pickupAddress:
          stops.find((s) => s.stopType === DELIVERY_STOP_TYPES.PICKUP)?.addressLabel ?? '',
        dropoffAddress:
          stops.find((s) => s.stopType === DELIVERY_STOP_TYPES.DROPOFF)?.addressLabel ?? '',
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

    const stops = await db
      .select()
      .from(deliveryStops)
      .where(eq(deliveryStops.deliveryJobId, job.id));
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
        driver = {
          id: partner.id,
          name: partner.name,
          phone: partner.phone ?? null,
          vehicleType: vehicle?.vehicleType ?? null,
          vehicleNumber: vehicle?.registrationNumber ?? null,
          latitude: isTerminalParcelStatus(job.status) ? null : (partner.latitude ?? null),
          longitude: isTerminalParcelStatus(job.status) ? null : (partner.longitude ?? null),
        };
      }
    }

    return {
      ...job,
      pickupAddress:
        stops.find((s) => s.stopType === DELIVERY_STOP_TYPES.PICKUP)?.addressLabel ?? '',
      dropoffAddress:
        stops.find((s) => s.stopType === DELIVERY_STOP_TYPES.DROPOFF)?.addressLabel ?? '',
      driver,
      trackingEvents,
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
    };
  }
}

function isTerminalParcelStatus(status: string) {
  return status === DELIVERY_JOB_STATUSES.DELIVERED || status === DELIVERY_JOB_STATUSES.CANCELLED;
}
