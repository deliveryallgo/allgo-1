import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  APP_IDS,
  DELIVERY_JOB_STATUSES,
  PARTNER_CAPABILITIES,
  PAYMENT_STATUSES,
  RIDE_STATUSES,
  type RideStatus,
} from '@org/constants';
import {
  and,
  asc,
  customerProfiles,
  deliveryJobs,
  desc,
  eq,
  getDb,
  gte,
  inArray,
  isNull,
  lte,
  mobilityPartnerProfiles,
  offers,
  orderBundles,
  orders,
  partnerAvailability,
  partnerEarnings,
  partnerLocationUpdates,
  partnerRatings,
  partnerServiceCapabilities,
  partnerVehicles,
  platformStaffProfiles,
  rideAssignments,
  rideCancellations,
  rideCategories,
  rideFares,
  rideLostItems,
  ridePayments,
  rideQuotes,
  rideRequests,
  rideSafetyEvents,
  rideStatusHistory,
  rideTrips,
  rideWaypoints,
  sql,
  user,
} from '@org/database';
import {
  calculateRideFare,
  calculateTrackedDistanceKm,
  canTransitionRideStatus,
  isRideHandoffWindowActive,
} from '@org/domain';
import { calculateRoadAdjustedDistanceKm, estimateTravelMinutes } from '@org/location';
import { getServerEnv } from '@org/env';
import { calculateCommissionBreakdown, createMockOrProviderPaymentIntent } from '@org/payments';
import { assertCustomerOwnership, assertPartnerOwnership } from '@org/permissions';
import type { AuthenticatedIdentity, RideQuoteSummary, RideTripSummary } from '@org/types';
import { roundMoney, toMoneyString } from '@org/utils';
import {
  completeRideTripSchema,
  rateRideTripSchema,
  recordRideChargesSchema,
  reportRideLostItemSchema,
  rideEstimateSchema,
  rideHandoffRequestSchema,
  rideHandoffRespondSchema,
  rideRequestSchema,
  startRideTripSchema,
  tipRideTripSchema,
} from '@org/validation';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { EventBusService } from '../events/event-bus.interface.js';
import { RealtimeService } from '../notifications/realtime.service.js';
import { WalletService } from '../wallet/wallet.service.js';

const safetyEventSchema = z.object({
  eventType: z.enum(['sos', 'route_deviation', 'support_alert']),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  notes: z.string().max(500).optional(),
});

const ACTIVE_RIDE_STATUSES = [
  RIDE_STATUSES.REQUESTED,
  RIDE_STATUSES.HANDOFF_OFFERED,
  RIDE_STATUSES.SEARCHING_PARTNER,
  RIDE_STATUSES.PARTNER_ASSIGNED,
  RIDE_STATUSES.PARTNER_ARRIVING,
  RIDE_STATUSES.PARTNER_ARRIVED,
  RIDE_STATUSES.IN_PROGRESS,
] as const;

const ACTIVE_PARTNER_TRIP_STATUSES = [
  RIDE_STATUSES.PARTNER_ASSIGNED,
  RIDE_STATUSES.PARTNER_ARRIVING,
  RIDE_STATUSES.PARTNER_ARRIVED,
  RIDE_STATUSES.IN_PROGRESS,
] as const;

async function lockEntityInTx(tx: unknown, entityKey: string) {
  const txWithExec = tx as { execute?: (query: unknown) => Promise<unknown> };
  if (typeof txWithExec.execute === 'function') {
    await txWithExec.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${entityKey}))`);
  }
}

export function computeRideCancellationFee(status: string, estimatedFare: string): number {
  if (status === RIDE_STATUSES.PARTNER_ARRIVING || status === RIDE_STATUSES.PARTNER_ARRIVED) {
    const fare = Number.parseFloat(estimatedFare);
    const pct = Number.isFinite(fare) ? fare * 0.1 : 25;
    return Math.round(Math.min(50, Math.max(20, pct)) * 100) / 100;
  }
  return 0;
}

const MAX_SURGE_MULTIPLIER = 2.5;

export function calculateSurgeMultiplier(
  activeRequests: number,
  onlinePartners: number,
  maxCap = MAX_SURGE_MULTIPLIER,
): number {
  if (!Number.isFinite(activeRequests) || activeRequests <= 0) {
    return 1;
  }
  const safeSupply = Math.max(1, Number.isFinite(onlinePartners) ? onlinePartners : 0);
  const ratio = activeRequests / safeSupply;
  if (ratio <= 1) {
    return 1;
  }
  const raw = 1 + (ratio - 1) * 0.35;
  return Math.round(Math.min(maxCap, Math.max(1, raw)) * 100) / 100;
}

function calculateMultiStopRouteMetrics(
  pickup: { latitude: number; longitude: number },
  dropoff: { latitude: number; longitude: number },
  waypoints?: ReadonlyArray<{ latitude: number; longitude: number }>,
): { distanceKm: number; durationMin: number } {
  const ordered = [pickup, ...(waypoints ?? []), dropoff];
  let distanceKm = 0;
  for (let i = 0; i < ordered.length - 1; i++) {
    const from = ordered[i]!;
    const to = ordered[i + 1]!;
    distanceKm += calculateRoadAdjustedDistanceKm(from, to);
  }
  distanceKm = Math.round(distanceKm * 100) / 100;
  const stopBufferMin = (waypoints?.length ?? 0) * 3;
  const durationMin = estimateTravelMinutes(distanceKm, 28) + stopBufferMin;
  return { distanceKm, durationMin };
}

async function resolveDynamicSurgeMultiplier(
  db: ReturnType<typeof getDb>,
  scheduledAt?: string,
): Promise<number> {
  if (scheduledAt) {
    const scheduledTime = Date.parse(scheduledAt);
    if (Number.isFinite(scheduledTime) && scheduledTime - Date.now() > 30 * 60 * 1000) {
      return 1;
    }
  }
  try {
    const [demandRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(rideRequests)
      .where(
        inArray(rideRequests.status, [RIDE_STATUSES.REQUESTED, RIDE_STATUSES.SEARCHING_PARTNER]),
      )
      .limit(1);
    const [supplyRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(partnerAvailability)
      .where(eq(partnerAvailability.isOnline, true))
      .limit(1);
    const activeRequests = Number(demandRow?.count ?? 0);
    const onlinePartners = Number(supplyRow?.count ?? 0);
    if (!Number.isFinite(activeRequests) || activeRequests <= 0) {
      return 1;
    }
    return calculateSurgeMultiplier(activeRequests, onlinePartners, MAX_SURGE_MULTIPLIER);
  } catch {
    return 1;
  }
}

async function resolveRidePromoOffer(
  db: ReturnType<typeof getDb>,
  couponCode?: string,
): Promise<typeof offers.$inferSelect | null> {
  const normalized = couponCode?.trim().toUpperCase();
  if (!normalized) return null;
  const now = new Date();
  const [offer] = await db
    .select()
    .from(offers)
    .where(
      and(
        eq(offers.scope, 'platform'),
        eq(offers.code, normalized),
        eq(offers.isActive, true),
        lte(offers.startsAt, now),
        gte(offers.endsAt, now),
      ),
    )
    .limit(1);
  if (!offer) {
    throw new BadRequestException('Invalid or expired promo coupon code');
  }
  return offer;
}

function applySurgeAndDiscountToFare(
  baseResult: ReturnType<typeof calculateRideFare>,
  surgeMultiplier: number,
  commissionPercent: number,
  offer: typeof offers.$inferSelect | null,
  throwOnMinOrder = false,
) {
  const clampedSurge = Math.min(MAX_SURGE_MULTIPLIER, Math.max(1, surgeMultiplier));
  const surgeFare = clampedSurge > 1 ? roundMoney(baseResult.totalFare * (clampedSurge - 1)) : 0;
  const surgedTotal = roundMoney(baseResult.totalFare + surgeFare);

  let discountAmount = 0;
  if (offer) {
    const minOrder = offer.minOrderAmount ? Number.parseFloat(offer.minOrderAmount) : 0;
    if (surgedTotal < minOrder) {
      if (throwOnMinOrder) {
        throw new BadRequestException(
          `Minimum ride fare of ${toMoneyString(minOrder)} required for coupon ${offer.code ?? ''}`,
        );
      }
    } else {
      const discountVal = Number.parseFloat(offer.discountValue) || 0;
      discountAmount =
        offer.discountType === 'percentage'
          ? roundMoney(Math.min(surgedTotal, surgedTotal * (discountVal / 100)))
          : roundMoney(Math.min(surgedTotal, discountVal));
    }
  }

  const totalFare = roundMoney(Math.max(0, surgedTotal - discountAmount));
  const breakdown = calculateCommissionBreakdown(totalFare, commissionPercent);

  return {
    ...baseResult,
    surgeMultiplier: clampedSurge,
    surgeFare,
    discountAmount,
    couponCode: discountAmount > 0 && offer?.code ? offer.code : null,
    totalFare,
    platformCommission: breakdown.platformCommission,
    partnerEarnings: breakdown.netPayableAmount,
  };
}

async function safeSelectWaypoints(db: ReturnType<typeof getDb>, rideRequestId: string) {
  try {
    const query = db.select().from(rideWaypoints);
    if (!query || typeof query.where !== 'function') return [];
    const whereRes = query.where(eq(rideWaypoints.rideRequestId, rideRequestId));
    if (!whereRes || typeof whereRes.orderBy !== 'function') return [];
    const rows = await whereRes.orderBy(asc(rideWaypoints.sequence));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function safeSelectRideFare(db: ReturnType<typeof getDb>, tripId: string) {
  try {
    const query = db.select().from(rideFares);
    if (!query || typeof query.where !== 'function') return null;
    const whereRes = query.where(eq(rideFares.rideTripId, tripId));
    if (!whereRes || typeof whereRes.limit !== 'function') return null;
    const rows = await whereRes.limit(1);
    return Array.isArray(rows) ? (rows[0] ?? null) : null;
  } catch {
    return null;
  }
}

async function safeSelectLostItems(db: ReturnType<typeof getDb>, tripId: string) {
  try {
    const query = db.select().from(rideLostItems);
    if (!query || typeof query.where !== 'function') return [];
    const whereRes = query.where(eq(rideLostItems.tripId, tripId));
    if (!whereRes || typeof whereRes.orderBy !== 'function') return [];
    const rows = await whereRes.orderBy(desc(rideLostItems.createdAt));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export interface RideInvoiceReceiptData {
  invoiceNumber: string;
  orderNumber: string;
  issuedAt: string;
  sellerName: string;
  gstin: string;
  rows: Array<{
    key: string;
    label: string;
    amount: number;
    tone?: 'discount' | 'fee' | 'tax' | 'total';
    hint?: string;
  }>;
  totalAmount: number;
  currency: string;
  tripId: string;
  paymentMethod: string;
  paymentStatus: string;
  breakdown: {
    baseFare: number;
    distanceFare: number;
    timeFare: number;
    surgeMultiplier: number;
    surgeFare: number;
    waitTimeMinutes: number;
    waitTimeFee: number;
    tollFee: number;
    discountAmount: number;
    tipAmount: number;
    totalAmount: number;
  };
}

const cancelRideSchema = z.object({
  reason: z.string().min(2).max(300),
});
@Injectable()
export class RidesService {
  constructor(
    private readonly realtime: RealtimeService,
    @Optional() private readonly walletService?: WalletService,
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  async listCategories() {
    const db = getDb();
    return db.select().from(rideCategories).where(eq(rideCategories.isActive, true));
  }

  async estimateFares(body: z.infer<typeof rideEstimateSchema>) {
    const db = getDb();
    const [categories, surgeMultiplier, offer] = await Promise.all([
      db.select().from(rideCategories).where(eq(rideCategories.isActive, true)),
      resolveDynamicSurgeMultiplier(db, body.scheduledAt),
      resolveRidePromoOffer(db, body.couponCode),
    ]);

    const { distanceKm, durationMin } = calculateMultiStopRouteMetrics(
      { latitude: body.pickupLatitude, longitude: body.pickupLongitude },
      { latitude: body.dropoffLatitude, longitude: body.dropoffLongitude },
      body.waypoints,
    );

    return categories.map((cat) => {
      const commissionPct = Number.parseFloat(cat.platformCommissionPercent);
      const baseFare = calculateRideFare(
        {
          categoryId: cat.id,
          categoryName: cat.name,
          vehicleType: cat.vehicleType,
          baseFare: Number.parseFloat(cat.baseFare),
          perKmRate: Number.parseFloat(cat.perKmRate),
          perMinuteRate: Number.parseFloat(cat.perMinuteRate),
          minimumFare: Number.parseFloat(cat.minimumFare),
          platformCommissionPercent: commissionPct,
          waitingChargePerMinute: Number.parseFloat(cat.waitingChargePerMinute),
          currency: cat.currency,
        },
        distanceKm,
        durationMin,
      );
      return applySurgeAndDiscountToFare(baseFare, surgeMultiplier, commissionPct, offer, false);
    });
  }

  async createQuotes(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof rideEstimateSchema>,
  ): Promise<
    Array<
      RideQuoteSummary & {
        surgeMultiplier: number;
        discountAmount: string;
      }
    >
  > {
    const db = getDb();
    const [categories, surgeMultiplier, offer] = await Promise.all([
      db.select().from(rideCategories).where(eq(rideCategories.isActive, true)),
      resolveDynamicSurgeMultiplier(db, body.scheduledAt),
      resolveRidePromoOffer(db, body.couponCode),
    ]);

    const { distanceKm, durationMin } = calculateMultiStopRouteMetrics(
      { latitude: body.pickupLatitude, longitude: body.pickupLongitude },
      { latitude: body.dropoffLatitude, longitude: body.dropoffLongitude },
      body.waypoints,
    );
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    return Promise.all(
      categories.map(async (cat) => {
        const commissionPct = Number.parseFloat(cat.platformCommissionPercent);
        const baseFare = calculateRideFare(
          {
            categoryId: cat.id,
            categoryName: cat.name,
            vehicleType: cat.vehicleType,
            baseFare: Number.parseFloat(cat.baseFare),
            perKmRate: Number.parseFloat(cat.perKmRate),
            perMinuteRate: Number.parseFloat(cat.perMinuteRate),
            minimumFare: Number.parseFloat(cat.minimumFare),
            platformCommissionPercent: commissionPct,
            waitingChargePerMinute: Number.parseFloat(cat.waitingChargePerMinute),
            currency: cat.currency,
          },
          distanceKm,
          durationMin,
        );
        const fare = applySurgeAndDiscountToFare(
          baseFare,
          surgeMultiplier,
          commissionPct,
          offer,
          false,
        );

        const [inserted] = await db
          .insert(rideQuotes)
          .values({
            customerId: identity.customerProfile?.id ?? null,
            categoryId: cat.id,
            distanceKm,
            estimatedDurationMin: durationMin,
            totalFare: toMoneyString(fare.totalFare),
            surgeMultiplier: toMoneyString(fare.surgeMultiplier),
            expiresAt,
          })
          .returning();

        return {
          id: inserted.id,
          categoryId: cat.id,
          categoryName: cat.name,
          vehicleType: cat.vehicleType,
          distanceKm,
          estimatedDurationMin: durationMin,
          totalFare: inserted.totalFare,
          surgeMultiplier: fare.surgeMultiplier,
          discountAmount: toMoneyString(fare.discountAmount),
          currency: fare.currency,
          expiresAt: inserted.expiresAt.toISOString(),
        };
      }),
    );
  }

  async requestRide(identity: AuthenticatedIdentity, body: z.infer<typeof rideRequestSchema>) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();

    let scheduledAtDate: Date | null = null;
    if (body.scheduledAt) {
      scheduledAtDate = new Date(body.scheduledAt);
      if (Number.isNaN(scheduledAtDate.getTime())) {
        throw new BadRequestException('Invalid scheduledAt timestamp');
      }
      if (scheduledAtDate.getTime() < Date.now() - 60_000) {
        throw new BadRequestException('Scheduled ride time must be in the future');
      }
    }

    const scopedKey = `${customerId}:${body.idempotencyKey}`;
    const [existing] = await db
      .select()
      .from(rideRequests)
      .where(
        and(eq(rideRequests.customerId, customerId), eq(rideRequests.idempotencyKey, scopedKey)),
      )
      .limit(1);

    if (existing) {
      return existing;
    }

    const [activeRequest] = await db
      .select({ id: rideRequests.id, status: rideRequests.status })
      .from(rideRequests)
      .where(
        and(
          eq(rideRequests.customerId, customerId),
          inArray(rideRequests.status, [...ACTIVE_RIDE_STATUSES]),
        ),
      )
      .limit(1);

    if (activeRequest) {
      throw new BadRequestException('You already have an active ride request');
    }

    const [category] = await db
      .select()
      .from(rideCategories)
      .where(and(eq(rideCategories.id, body.categoryId), eq(rideCategories.isActive, true)))
      .limit(1);

    if (!category) {
      throw new NotFoundException('Ride category not found');
    }

    const [surgeMultiplier, offer] = await Promise.all([
      resolveDynamicSurgeMultiplier(db, body.scheduledAt),
      resolveRidePromoOffer(db, body.couponCode),
    ]);

    const { distanceKm, durationMin } = calculateMultiStopRouteMetrics(
      { latitude: body.pickupLatitude, longitude: body.pickupLongitude },
      { latitude: body.dropoffLatitude, longitude: body.dropoffLongitude },
      body.waypoints,
    );
    const commissionPct = Number.parseFloat(category.platformCommissionPercent);
    const baseFare = calculateRideFare(
      {
        categoryId: category.id,
        categoryName: category.name,
        vehicleType: category.vehicleType,
        baseFare: Number.parseFloat(category.baseFare),
        perKmRate: Number.parseFloat(category.perKmRate),
        perMinuteRate: Number.parseFloat(category.perMinuteRate),
        minimumFare: Number.parseFloat(category.minimumFare),
        platformCommissionPercent: commissionPct,
      },
      distanceKm,
      durationMin,
    );
    const fare = applySurgeAndDiscountToFare(baseFare, surgeMultiplier, commissionPct, offer, true);

    const { request, waypoints, isDuplicate } = await db.transaction(async (tx) => {
      await lockEntityInTx(tx, `ride_request:customer:${customerId}`);

      const [txExisting] = await tx
        .select()
        .from(rideRequests)
        .where(
          and(eq(rideRequests.customerId, customerId), eq(rideRequests.idempotencyKey, scopedKey)),
        )
        .limit(1);

      if (txExisting) {
        return { request: txExisting, waypoints: [], isDuplicate: true };
      }

      const [txActive] = await tx
        .select({ id: rideRequests.id, status: rideRequests.status })
        .from(rideRequests)
        .where(
          and(
            eq(rideRequests.customerId, customerId),
            inArray(rideRequests.status, [...ACTIVE_RIDE_STATUSES]),
          ),
        )
        .limit(1);

      if (txActive) {
        throw new BadRequestException('You already have an active ride request');
      }

      const [inserted] = await tx
        .insert(rideRequests)
        .values({
          idempotencyKey: scopedKey,
          customerId,
          categoryId: category.id,
          pickupAddress: body.pickupAddress,
          pickupLatitude: body.pickupLatitude,
          pickupLongitude: body.pickupLongitude,
          dropoffAddress: body.dropoffAddress,
          dropoffLatitude: body.dropoffLatitude,
          dropoffLongitude: body.dropoffLongitude,
          estimatedDistanceKm: distanceKm,
          estimatedDurationMin: durationMin,
          estimatedFare: toMoneyString(fare.totalFare),
          surgeMultiplier: toMoneyString(fare.surgeMultiplier),
          scheduledAt: scheduledAtDate,
          couponCode: offer?.code ?? null,
          discountAmount: toMoneyString(fare.discountAmount),
          guestName: body.guestName ?? null,
          guestPhone: body.guestPhone ?? null,
          paymentMethod: body.paymentMethod,
          status: RIDE_STATUSES.SEARCHING_PARTNER,
        })
        .returning();

      let insertedWaypoints: Array<typeof rideWaypoints.$inferSelect> = [];
      if (body.waypoints && body.waypoints.length > 0) {
        const waypointValues = body.waypoints.map((wp, idx) => ({
          rideRequestId: inserted.id,
          sequence: wp.sequence ?? idx + 1,
          address: wp.address,
          latitude: wp.latitude,
          longitude: wp.longitude,
        }));
        const res = await tx.insert(rideWaypoints).values(waypointValues).returning?.();
        insertedWaypoints = Array.isArray(res) ? res : [];
      }

      return { request: inserted, waypoints: insertedWaypoints, isDuplicate: false };
    });

    if (isDuplicate) {
      return request;
    }

    try {
      await this.realtime.broadcastToOnlinePartners({
        eventType: 'ride.available',
        title: `New ${category.name} Ride Request`,
        body: `New ${category.name} ride request available (Est. ₹${toMoneyString(fare.totalFare)})`,
        payload: {
          rideRequestId: request.id,
          categoryId: category.id,
          estimatedFare: toMoneyString(fare.totalFare),
        },
      });
    } catch {
      // Post-commit notification failure must not fail ride creation.
    }

    this.eventBus?.publish({
      entityType: 'ride',
      entityId: request.id,
      eventType: 'ride.requested',
      status: request.status,
      previousStatus: null,
      payload: {
        rideRequestId: request.id,
        categoryId: category.id,
        estimatedFare: toMoneyString(fare.totalFare),
      },
      audience: {
        customerIds: [customerId],
        broadcastDrivers: true,
        broadcastAdmins: true,
      },
    });

    return { request, fareEstimate: fare, waypoints };
  }

  async requestRideHandoff(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof rideHandoffRequestSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();

    const scopedKey = `${customerId}:${body.idempotencyKey}`;
    const [existing] = await db
      .select()
      .from(rideRequests)
      .where(
        and(eq(rideRequests.customerId, customerId), eq(rideRequests.idempotencyKey, scopedKey)),
      )
      .limit(1);

    if (existing) {
      return existing;
    }

    const [activeRequest] = await db
      .select({ id: rideRequests.id, status: rideRequests.status })
      .from(rideRequests)
      .where(
        and(
          eq(rideRequests.customerId, customerId),
          inArray(rideRequests.status, [...ACTIVE_RIDE_STATUSES]),
        ),
      )
      .limit(1);

    if (activeRequest) {
      throw new BadRequestException('You already have an active ride request');
    }

    const [job] = await db
      .select()
      .from(deliveryJobs)
      .where(eq(deliveryJobs.id, body.deliveryJobId))
      .limit(1);

    if (!job || job.status !== DELIVERY_JOB_STATUSES.DELIVERED) {
      throw new BadRequestException('Delivery must be completed before requesting a ride handoff');
    }

    if (job.orderId) {
      const [ord] = await db.select().from(orders).where(eq(orders.id, job.orderId)).limit(1);
      if (!ord) throw new NotFoundException('Order not found');
      assertCustomerOwnership(identity, ord.customerId);
    } else if (job.bundleId) {
      const [bnd] = await db
        .select()
        .from(orderBundles)
        .where(eq(orderBundles.id, job.bundleId))
        .limit(1);
      if (!bnd) throw new NotFoundException('Order bundle not found');
      assertCustomerOwnership(identity, bnd.customerId);
    } else if (job.customerId) {
      assertCustomerOwnership(identity, job.customerId);
    } else {
      throw new ForbiddenException('Delivery job has no customer owner');
    }

    const now = new Date();
    if (
      !job.rideHandoffEligible ||
      !job.partnerId ||
      !isRideHandoffWindowActive(job.rideHandoffExpiresAt, now)
    ) {
      throw new BadRequestException('The 3-minute post-delivery ride handoff window has expired');
    }

    const [category] = await db
      .select()
      .from(rideCategories)
      .where(and(eq(rideCategories.id, body.categoryId), eq(rideCategories.isActive, true)))
      .limit(1);

    if (!category) {
      throw new NotFoundException('Ride category not found');
    }

    const distanceKm = calculateRoadAdjustedDistanceKm(
      { latitude: job.dropoffLatitude, longitude: job.dropoffLongitude },
      { latitude: body.dropoffLatitude, longitude: body.dropoffLongitude },
    );
    const durationMin = estimateTravelMinutes(distanceKm, 28);
    const fare = calculateRideFare(
      {
        categoryId: category.id,
        categoryName: category.name,
        vehicleType: category.vehicleType,
        baseFare: Number.parseFloat(category.baseFare),
        perKmRate: Number.parseFloat(category.perKmRate),
        perMinuteRate: Number.parseFloat(category.perMinuteRate),
        minimumFare: Number.parseFloat(category.minimumFare),
        platformCommissionPercent: Number.parseFloat(category.platformCommissionPercent),
      },
      distanceKm,
      durationMin,
    );

    const [partner] = await db
      .select()
      .from(mobilityPartnerProfiles)
      .where(eq(mobilityPartnerProfiles.id, job.partnerId))
      .limit(1);

    const { request, isDuplicate } = await db.transaction(async (tx) => {
      await lockEntityInTx(tx, `ride_request:customer:${customerId}`);

      const [txExisting] = await tx
        .select()
        .from(rideRequests)
        .where(
          and(eq(rideRequests.customerId, customerId), eq(rideRequests.idempotencyKey, scopedKey)),
        )
        .limit(1);

      if (txExisting) {
        return { request: txExisting, isDuplicate: true };
      }

      const [txActive] = await tx
        .select({ id: rideRequests.id, status: rideRequests.status })
        .from(rideRequests)
        .where(
          and(
            eq(rideRequests.customerId, customerId),
            inArray(rideRequests.status, [...ACTIVE_RIDE_STATUSES]),
          ),
        )
        .limit(1);

      if (txActive) {
        throw new BadRequestException('You already have an active ride request');
      }

      const [inserted] = await tx
        .insert(rideRequests)
        .values({
          idempotencyKey: scopedKey,
          customerId,
          categoryId: category.id,
          sourceDeliveryJobId: job.id,
          preferredPartnerId: job.partnerId,
          handoffExpiresAt: job.rideHandoffExpiresAt,
          pickupAddress: 'Delivery dropoff location',
          pickupLatitude: job.dropoffLatitude,
          pickupLongitude: job.dropoffLongitude,
          dropoffAddress: body.dropoffAddress,
          dropoffLatitude: body.dropoffLatitude,
          dropoffLongitude: body.dropoffLongitude,
          estimatedDistanceKm: distanceKm,
          estimatedDurationMin: durationMin,
          estimatedFare: toMoneyString(fare.totalFare),
          paymentMethod: body.paymentMethod,
          status: RIDE_STATUSES.HANDOFF_OFFERED,
        })
        .returning();

      return { request: inserted, isDuplicate: false };
    });

    if (isDuplicate) {
      return request;
    }

    if (partner) {
      try {
        await this.realtime.notifyUser({
          userId: partner.userId,
          appId: APP_IDS.DRIVER,
          eventType: 'ride.handoff.offered',
          title: 'Ride continuation offer',
          body: `Customer wants a ride to ${body.dropoffAddress}. Accept within 3 minutes.`,
          payload: {
            rideRequestId: request.id,
            deliveryJobId: job.id,
            estimatedFare: toMoneyString(fare.totalFare),
          },
        });
      } catch {
        // Post-commit notification failure must not fail handoff creation.
      }
    }

    this.eventBus?.publish({
      entityType: 'ride',
      entityId: request.id,
      eventType: 'ride.handoff_offered',
      status: request.status,
      previousStatus: null,
      payload: {
        rideRequestId: request.id,
        deliveryJobId: job.id,
        estimatedFare: toMoneyString(fare.totalFare),
      },
      audience: {
        customerIds: [customerId],
        partnerIds: job.partnerId ? [job.partnerId] : [],
        broadcastAdmins: true,
      },
    });

    return { request, fareEstimate: fare };
  }

  async respondToRideHandoff(
    identity: AuthenticatedIdentity,
    requestId: string,

    body: z.infer<typeof rideHandoffRespondSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const partnerId = identity.mobilityPartner.id;
    const db = getDb();

    const [reqRow] = await db
      .select()
      .from(rideRequests)
      .where(eq(rideRequests.id, requestId))
      .limit(1);

    if (!reqRow) {
      throw new NotFoundException('Ride request not found');
    }
    if (reqRow.preferredPartnerId !== partnerId) {
      throw new ForbiddenException('This ride handoff offer belongs to another partner');
    }
    if (reqRow.status !== RIDE_STATUSES.HANDOFF_OFFERED) {
      throw new BadRequestException('Ride handoff offer is no longer pending');
    }

    const now = new Date();
    const withinWindow = isRideHandoffWindowActive(reqRow.handoffExpiresAt, now);

    if (!body.accept || !withinWindow) {
      return db
        .transaction(async (tx) => {
          const [fallbackReq] = await tx
            .update(rideRequests)
            .set({ status: RIDE_STATUSES.SEARCHING_PARTNER })
            .where(
              and(
                eq(rideRequests.id, reqRow.id),
                eq(rideRequests.status, RIDE_STATUSES.HANDOFF_OFFERED),
              ),
            )
            .returning();

          if (!fallbackReq) {
            throw new BadRequestException('Ride handoff offer is no longer pending');
          }

          await tx.insert(rideAssignments).values({
            rideRequestId: reqRow.id,
            partnerId,
            status: withinWindow ? 'declined' : 'expired',
            respondedAt: now,
          });

          return { accepted: false, fallbackToPool: true, request: fallbackReq };
        })
        .then((res) => {
          this.eventBus?.publish({
            entityType: 'ride',
            entityId: res.request.id,
            eventType: 'ride.searching_partner',
            status: res.request.status,
            previousStatus: RIDE_STATUSES.HANDOFF_OFFERED,
            payload: { rideRequestId: res.request.id },
            audience: {
              customerIds: [res.request.customerId],
              broadcastDrivers: true,
              broadcastAdmins: true,
            },
          });
          return res;
        });
    }

    return db
      .transaction(async (tx) => {
        await lockEntityInTx(tx, `ride_accept:partner:${partnerId}`);

        const [existingActive] = await tx
          .select({ id: rideTrips.id })
          .from(rideTrips)
          .where(
            and(
              eq(rideTrips.partnerId, partnerId),
              inArray(rideTrips.status, [...ACTIVE_PARTNER_TRIP_STATUSES]),
            ),
          )
          .limit(1);

        if (existingActive) {
          throw new BadRequestException(
            'Complete or cancel your active ride before accepting another',
          );
        }

        const claimRes = await tx.execute(
          sql`SELECT claim_partner(${partnerId}::uuid, 'ride', ${requestId}::uuid) AS ok`,
        );
        const claimed = Boolean((claimRes.rows?.[0] as { ok?: boolean } | undefined)?.ok);
        if (!claimed) {
          throw new BadRequestException(
            'You are currently busy on another delivery, laundry, or ride job',
          );
        }

        const [updatedReq] = await tx
          .update(rideRequests)
          .set({ status: RIDE_STATUSES.PARTNER_ASSIGNED })
          .where(
            and(
              eq(rideRequests.id, reqRow.id),
              eq(rideRequests.status, RIDE_STATUSES.HANDOFF_OFFERED),
            ),
          )
          .returning();

        if (!updatedReq) {
          throw new BadRequestException('Ride handoff offer is no longer available');
        }

        await tx.insert(rideAssignments).values({
          rideRequestId: reqRow.id,
          partnerId,
          status: 'accepted',
          respondedAt: now,
        });

        const startPin = String(Math.floor(1000 + Math.random() * 9000));
        const [trip] = await tx
          .insert(rideTrips)
          .values({
            rideRequestId: reqRow.id,
            customerId: reqRow.customerId,
            partnerId,
            categoryId: reqRow.categoryId,
            status: RIDE_STATUSES.PARTNER_ARRIVED,
            startPin,
            shareToken: randomBytes(16).toString('hex'),
          })
          .returning();

        await tx
          .update(partnerAvailability)
          .set({ activeCapability: PARTNER_CAPABILITIES.RIDE })
          .where(eq(partnerAvailability.partnerId, partnerId));

        await tx.insert(rideStatusHistory).values({
          rideTripId: trip.id,
          fromStatus: RIDE_STATUSES.HANDOFF_OFFERED,
          toStatus: RIDE_STATUSES.PARTNER_ARRIVED,
          changedByUserId: identity.userId,
        });

        return { accepted: true, trip };
      })
      .then((res) => {
        this.eventBus?.publish({
          entityType: 'ride',
          entityId: res.trip.id,
          eventType: 'ride.arrived',
          status: res.trip.status,
          previousStatus: RIDE_STATUSES.HANDOFF_OFFERED,
          payload: { rideRequestId: res.trip.rideRequestId, tripId: res.trip.id },
          audience: {
            customerIds: [res.trip.customerId],
            partnerIds: [partnerId],
            broadcastAdmins: true,
          },
        });
        return res;
      });
  }

  async getPartnerActiveRide(identity: AuthenticatedIdentity) {
    if (!identity.mobilityPartner) {
      return { activeTrip: null, handoffOffers: [] };
    }
    const partnerId = identity.mobilityPartner.id;
    const db = getDb();

    const activeStatuses = [
      RIDE_STATUSES.PARTNER_ASSIGNED,
      RIDE_STATUSES.PARTNER_ARRIVING,
      RIDE_STATUSES.PARTNER_ARRIVED,
      RIDE_STATUSES.IN_PROGRESS,
    ];

    const [trip] = await db
      .select()
      .from(rideTrips)
      .where(and(eq(rideTrips.partnerId, partnerId), inArray(rideTrips.status, activeStatuses)))
      .orderBy(desc(rideTrips.createdAt))
      .limit(1);

    let activeTrip: Record<string, unknown> | null = null;
    if (trip) {
      const [reqRow] = await db
        .select()
        .from(rideRequests)
        .where(eq(rideRequests.id, trip.rideRequestId))
        .limit(1);
      const [cust] = await db
        .select({
          fullName: user.name,
          phone: user.phoneNumber,
        })
        .from(customerProfiles)
        .innerJoin(user, eq(customerProfiles.userId, user.id))
        .where(eq(customerProfiles.id, trip.customerId))
        .limit(1);

      const waypoints = await safeSelectWaypoints(db, trip.rideRequestId);

      activeTrip = {
        id: trip.id,
        rideRequestId: trip.rideRequestId,
        status: trip.status,
        currency: trip.currency,
        startedAt: trip.startedAt ? trip.startedAt.toISOString() : null,
        createdAt: trip.createdAt.toISOString(),
        pickupAddress: reqRow?.pickupAddress ?? '',
        dropoffAddress: reqRow?.dropoffAddress ?? '',
        pickupLatitude: reqRow?.pickupLatitude ?? null,
        pickupLongitude: reqRow?.pickupLongitude ?? null,
        dropoffLatitude: reqRow?.dropoffLatitude ?? null,
        dropoffLongitude: reqRow?.dropoffLongitude ?? null,
        estimatedDistanceKm: reqRow?.estimatedDistanceKm ?? 0,
        estimatedDurationMin: reqRow?.estimatedDurationMin ?? 0,
        estimatedFare: reqRow?.estimatedFare ?? '0.00',
        surgeMultiplier: reqRow?.surgeMultiplier ?? '1.00',
        scheduledAt: reqRow?.scheduledAt ? reqRow.scheduledAt.toISOString() : null,
        guestName: reqRow?.guestName ?? null,
        guestPhone: reqRow?.guestPhone ?? null,
        waitTimeMinutes: trip.waitTimeMinutes ?? 0,
        tollFee: trip.tollFee ?? '0.00',
        waypoints: waypoints.map((wp) => ({
          id: wp.id,
          sequence: wp.sequence,
          address: wp.address,
          latitude: wp.latitude,
          longitude: wp.longitude,
          arrivedAt: wp.arrivedAt ? wp.arrivedAt.toISOString() : null,
        })),
        paymentMethod: reqRow?.paymentMethod ?? 'cash',
        passenger: cust ? { name: cust.fullName, phone: cust.phone ?? null } : null,
      };
    }

    const now = new Date();
    const rawOffers = await db
      .select()
      .from(rideRequests)
      .where(
        and(
          eq(rideRequests.preferredPartnerId, partnerId),
          eq(rideRequests.status, RIDE_STATUSES.HANDOFF_OFFERED),
        ),
      )
      .orderBy(desc(rideRequests.createdAt))
      .limit(5);

    const handoffOffers = rawOffers.filter((r) =>
      isRideHandoffWindowActive(r.handoffExpiresAt, now),
    );

    return { activeTrip, handoffOffers };
  }

  async listAvailableRideRequests(identity: AuthenticatedIdentity) {
    if (!identity.mobilityPartner) {
      return [];
    }
    if (identity.mobilityPartner.verificationStatus !== 'approved') {
      return [];
    }
    const db = getDb();
    const [partnerRow] = await db
      .select({ status: mobilityPartnerProfiles.status })
      .from(mobilityPartnerProfiles)
      .where(eq(mobilityPartnerProfiles.id, identity.mobilityPartner.id))
      .limit(1);
    if (!partnerRow || partnerRow.status !== 'active') {
      return [];
    }
    const [rideCap] = await db
      .select({ id: partnerServiceCapabilities.id })
      .from(partnerServiceCapabilities)
      .where(
        and(
          eq(partnerServiceCapabilities.partnerId, identity.mobilityPartner.id),
          eq(partnerServiceCapabilities.capability, PARTNER_CAPABILITIES.RIDE),
          eq(partnerServiceCapabilities.isEnabled, true),
        ),
      )
      .limit(1);
    if (!rideCap) {
      return [];
    }
    const rows = await db
      .select()
      .from(rideRequests)
      .where(eq(rideRequests.status, RIDE_STATUSES.SEARCHING_PARTNER))
      .orderBy(desc(rideRequests.createdAt))
      .limit(20);

    return Promise.all(
      rows.map(async (row) => {
        const waypoints = await safeSelectWaypoints(db, row.id);
        return Object.assign({}, row, {
          guestPhone: undefined,
          waypoints: waypoints.map((wp) => ({
            id: wp.id,
            sequence: wp.sequence,
            address: wp.address,
            latitude: wp.latitude,
            longitude: wp.longitude,
          })),
        });
      }),
    );
  }

  async acceptRideRequest(identity: AuthenticatedIdentity, requestId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    if (identity.mobilityPartner.verificationStatus !== 'approved') {
      throw new BadRequestException('Partner account must be approved by admin');
    }
    const partnerId = identity.mobilityPartner.id;
    const db = getDb();
    const [partnerRow] = await db
      .select({ status: mobilityPartnerProfiles.status })
      .from(mobilityPartnerProfiles)
      .where(eq(mobilityPartnerProfiles.id, partnerId))
      .limit(1);
    if (!partnerRow || partnerRow.status !== 'active') {
      throw new ForbiddenException('Partner account is not active');
    }
    const [rideCap] = await db
      .select({ id: partnerServiceCapabilities.id })
      .from(partnerServiceCapabilities)
      .where(
        and(
          eq(partnerServiceCapabilities.partnerId, partnerId),
          eq(partnerServiceCapabilities.capability, PARTNER_CAPABILITIES.RIDE),
          eq(partnerServiceCapabilities.isEnabled, true),
        ),
      )
      .limit(1);
    if (!rideCap) {
      throw new ForbiddenException('Ride capability is not enabled for this partner');
    }

    return db
      .transaction(async (tx) => {
        await lockEntityInTx(tx, `ride_accept:partner:${partnerId}`);

        const [existingActive] = await tx
          .select({ id: rideTrips.id })
          .from(rideTrips)
          .where(
            and(
              eq(rideTrips.partnerId, partnerId),
              inArray(rideTrips.status, [...ACTIVE_PARTNER_TRIP_STATUSES]),
            ),
          )
          .limit(1);
        if (existingActive) {
          throw new BadRequestException(
            'Complete or cancel your active ride before accepting another',
          );
        }

        const claimRes = await tx.execute(
          sql`SELECT claim_partner(${partnerId}::uuid, 'ride', ${requestId}::uuid) AS ok`,
        );
        const claimed = Boolean((claimRes.rows?.[0] as { ok?: boolean } | undefined)?.ok);
        if (!claimed) {
          throw new BadRequestException(
            'You are currently busy on another delivery, laundry, or ride job',
          );
        }

        const [reqRow] = await tx
          .update(rideRequests)
          .set({ status: RIDE_STATUSES.PARTNER_ASSIGNED })
          .where(
            and(
              eq(rideRequests.id, requestId),
              eq(rideRequests.status, RIDE_STATUSES.SEARCHING_PARTNER),
            ),
          )
          .returning();

        if (!reqRow) {
          throw new BadRequestException('Ride request is no longer available');
        }

        await tx.insert(rideAssignments).values({
          rideRequestId: reqRow.id,
          partnerId,
          status: 'accepted',
          respondedAt: new Date(),
        });

        const startPin = String(Math.floor(1000 + Math.random() * 9000));
        const [trip] = await tx
          .insert(rideTrips)
          .values({
            rideRequestId: reqRow.id,
            customerId: reqRow.customerId,
            partnerId,
            categoryId: reqRow.categoryId,
            status: RIDE_STATUSES.PARTNER_ASSIGNED,
            startPin,
            shareToken: randomBytes(16).toString('hex'),
          })
          .returning();

        await tx.insert(rideStatusHistory).values({
          rideTripId: trip.id,
          fromStatus: RIDE_STATUSES.SEARCHING_PARTNER,
          toStatus: RIDE_STATUSES.PARTNER_ASSIGNED,
          changedByUserId: identity.userId,
        });

        return trip;
      })
      .then(async (trip) => {
        const [cust] = await db
          .select({ userId: customerProfiles.userId })
          .from(customerProfiles)
          .where(eq(customerProfiles.id, trip.customerId))
          .limit(1);
        if (cust) {
          const driverName = identity.mobilityPartner?.fullName ?? 'Your AllGo driver';
          await this.realtime.notifyUser({
            userId: cust.userId,
            appId: APP_IDS.CUSTOMER,
            eventType: 'ride.accepted',
            title: 'Ride Confirmed!',
            body: `${driverName} is on the way. Start PIN: ${trip.startPin}`,
            payload: { tripId: trip.id, startPin: trip.startPin, status: trip.status },
          });
        }
        this.eventBus?.publish({
          entityType: 'ride',
          entityId: trip.id,
          eventType: 'ride.accepted',
          status: trip.status,
          previousStatus: RIDE_STATUSES.SEARCHING_PARTNER,
          payload: { rideRequestId: trip.rideRequestId, tripId: trip.id },
          audience: {
            customerIds: [trip.customerId],
            partnerIds: [partnerId],
            broadcastAdmins: true,
          },
        });
        return trip;
      });
  }

  async arriveAtPickup(identity: AuthenticatedIdentity, tripId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip || !trip.partnerId) {
      throw new NotFoundException('Trip not found');
    }
    assertPartnerOwnership(identity, trip.partnerId);

    if (!canTransitionRideStatus(trip.status as RideStatus, RIDE_STATUSES.PARTNER_ARRIVED)) {
      throw new BadRequestException(`Cannot mark arrived from status "${trip.status}"`);
    }

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(rideTrips)
        .set({ status: RIDE_STATUSES.PARTNER_ARRIVED })
        .where(and(eq(rideTrips.id, trip.id), eq(rideTrips.status, trip.status)))
        .returning();
      if (!row) {
        throw new BadRequestException('Trip status changed concurrently; please refresh');
      }

      await tx
        .update(rideRequests)
        .set({ status: RIDE_STATUSES.PARTNER_ARRIVED })
        .where(eq(rideRequests.id, trip.rideRequestId));

      await tx.insert(rideStatusHistory).values({
        rideTripId: trip.id,
        fromStatus: trip.status,
        toStatus: RIDE_STATUSES.PARTNER_ARRIVED,
        changedByUserId: identity.userId,
      });

      return row;
    });

    const [cust] = await db
      .select({ userId: customerProfiles.userId })
      .from(customerProfiles)
      .where(eq(customerProfiles.id, trip.customerId))
      .limit(1);
    if (cust) {
      await this.realtime.notifyUser({
        userId: cust.userId,
        appId: APP_IDS.CUSTOMER,
        eventType: 'ride.arrived',
        title: 'Driver Arrived at Pickup',
        body: `Your driver is waiting at the pickup point. Share PIN ${trip.startPin} to begin.`,
        payload: { tripId: trip.id, status: RIDE_STATUSES.PARTNER_ARRIVED },
      });
    }

    this.eventBus?.publish({
      entityType: 'ride',
      entityId: trip.id,
      eventType: 'ride.arrived',
      status: RIDE_STATUSES.PARTNER_ARRIVED,
      previousStatus: trip.status,
      payload: { rideRequestId: trip.rideRequestId, tripId: trip.id },
      audience: {
        customerIds: [trip.customerId],
        partnerIds: trip.partnerId ? [trip.partnerId] : [],
        broadcastAdmins: true,
      },
    });

    return updated;
  }

  async startTrip(
    identity: AuthenticatedIdentity,
    tripId: string,

    body: z.infer<typeof startRideTripSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);

    if (!trip || !trip.partnerId) {
      throw new NotFoundException('Trip not found');
    }
    assertPartnerOwnership(identity, trip.partnerId);

    const canStart =
      trip.status === RIDE_STATUSES.PARTNER_ASSIGNED ||
      trip.status === RIDE_STATUSES.PARTNER_ARRIVING ||
      canTransitionRideStatus(trip.status as RideStatus, RIDE_STATUSES.IN_PROGRESS);
    if (!canStart) {
      throw new BadRequestException('Trip cannot be started from current status');
    }
    if (trip.startPin !== body.startPin) {
      throw new BadRequestException('Invalid start PIN');
    }

    const [updated] = await db
      .update(rideTrips)
      .set({
        status: RIDE_STATUSES.IN_PROGRESS,
        startedAt: new Date(),
      })
      .where(
        and(
          eq(rideTrips.id, trip.id),
          inArray(rideTrips.status, [
            RIDE_STATUSES.PARTNER_ASSIGNED,
            RIDE_STATUSES.PARTNER_ARRIVING,
            RIDE_STATUSES.PARTNER_ARRIVED,
          ]),
        ),
      )
      .returning();

    if (!updated) {
      throw new BadRequestException('Trip was already started or status changed');
    }

    await db
      .update(rideRequests)
      .set({ status: RIDE_STATUSES.IN_PROGRESS })
      .where(eq(rideRequests.id, trip.rideRequestId));

    await db.insert(rideStatusHistory).values({
      rideTripId: trip.id,
      fromStatus: trip.status,
      toStatus: RIDE_STATUSES.IN_PROGRESS,
      changedByUserId: identity.userId,
    });

    const [cust] = await db
      .select({ userId: customerProfiles.userId })
      .from(customerProfiles)
      .where(eq(customerProfiles.id, trip.customerId))
      .limit(1);
    if (cust) {
      await this.realtime.notifyUser({
        userId: cust.userId,
        appId: APP_IDS.CUSTOMER,
        eventType: 'ride.started',
        title: 'Ride Started',
        body: 'Your AllGo trip is now in progress. Have a safe journey!',
        payload: { tripId: trip.id, status: RIDE_STATUSES.IN_PROGRESS },
      });
    }

    this.eventBus?.publish({
      entityType: 'ride',
      entityId: trip.id,
      eventType: 'ride.started',
      status: RIDE_STATUSES.IN_PROGRESS,
      previousStatus: trip.status,
      payload: { rideRequestId: trip.rideRequestId, tripId: trip.id },
      audience: {
        customerIds: [trip.customerId],
        partnerIds: trip.partnerId ? [trip.partnerId] : [],
        broadcastAdmins: true,
      },
    });

    return updated;
  }

  async completeTrip(
    identity: AuthenticatedIdentity,
    tripId: string,

    body?: z.infer<typeof completeRideTripSchema> & {
      cashCollected?: boolean;
      providerTransactionId?: string;
    },
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);

    if (!trip || !trip.partnerId) {
      throw new NotFoundException('Trip not found');
    }
    assertPartnerOwnership(identity, trip.partnerId);

    if (!canTransitionRideStatus(trip.status as RideStatus, RIDE_STATUSES.COMPLETED)) {
      throw new BadRequestException('Trip must be in progress to complete');
    }

    const [reqRow] = await db
      .select()
      .from(rideRequests)
      .where(eq(rideRequests.id, trip.rideRequestId))
      .limit(1);

    const [category] = await db
      .select()
      .from(rideCategories)
      .where(eq(rideCategories.id, trip.categoryId))
      .limit(1);

    if (!reqRow || !category) {
      throw new NotFoundException('Ride metadata missing');
    }

    const locationPoints = await db
      .select({
        latitude: partnerLocationUpdates.latitude,
        longitude: partnerLocationUpdates.longitude,
      })
      .from(partnerLocationUpdates)
      .where(
        and(
          eq(partnerLocationUpdates.activeJobType, 'ride'),
          eq(partnerLocationUpdates.activeJobId, trip.id),
        ),
      )
      .orderBy(asc(partnerLocationUpdates.recordedAt))
      .limit(500);

    const trackedDistanceKm = calculateTrackedDistanceKm(locationPoints);
    const actualDistanceKm = trackedDistanceKm > 0 ? trackedDistanceKm : reqRow.estimatedDistanceKm;

    const actualDurationMin = trip.startedAt
      ? Math.max(1, Math.round((Date.now() - trip.startedAt.getTime()) / 60000))
      : (body?.actualDurationMin ?? reqRow.estimatedDurationMin);

    const waitingMinutes = body?.waitingMinutes ?? trip.waitTimeMinutes ?? 0;
    const waitingFare =
      Math.round(
        Math.max(0, waitingMinutes) * Number.parseFloat(category.waitingChargePerMinute) * 100,
      ) / 100;
    const tollFee = roundMoney(
      Math.max(0, body?.tollFee ?? (Number.parseFloat(trip.tollFee ?? '0') || 0)),
    );
    const surgeMultiplier = Math.min(
      MAX_SURGE_MULTIPLIER,
      Math.max(1, Number.parseFloat(reqRow.surgeMultiplier ?? '1.00') || 1),
    );
    const rawDiscount = Math.max(0, Number.parseFloat(reqRow.discountAmount ?? '0.00') || 0);
    const commissionPct = Number.parseFloat(category.platformCommissionPercent);

    const baseFareResult = calculateRideFare(
      {
        categoryId: category.id,
        categoryName: category.name,
        vehicleType: category.vehicleType,
        baseFare: Number.parseFloat(category.baseFare),
        perKmRate: Number.parseFloat(category.perKmRate),
        perMinuteRate: Number.parseFloat(category.perMinuteRate),
        minimumFare: Number.parseFloat(category.minimumFare),
        platformCommissionPercent: commissionPct,
        waitingChargePerMinute: Number.parseFloat(category.waitingChargePerMinute),
        currency: category.currency,
      },
      actualDistanceKm,
      actualDurationMin,
      waitingMinutes,
    );

    const surgeFare =
      surgeMultiplier > 1 ? roundMoney(baseFareResult.totalFare * (surgeMultiplier - 1)) : 0;
    const grossBeforeDiscount = roundMoney(baseFareResult.totalFare + surgeFare + tollFee);
    const discountAmount = roundMoney(Math.min(grossBeforeDiscount, rawDiscount));
    const finalTotalFare = roundMoney(Math.max(0, grossBeforeDiscount - discountAmount));
    const commissionBreakdown = calculateCommissionBreakdown(finalTotalFare, commissionPct);

    const fare = {
      ...baseFareResult,
      surgeMultiplier,
      surgeFare,
      waitingFare,
      tollFee,
      discountAmount,
      totalFare: finalTotalFare,
      platformCommission: commissionBreakdown.platformCommission,
      partnerEarnings: commissionBreakdown.netPayableAmount,
    };

    return db
      .transaction(async (tx) => {
        const [updated] = await tx
          .update(rideTrips)
          .set({
            status: RIDE_STATUSES.COMPLETED,
            completedAt: new Date(),
            actualDistanceKm,
            actualDurationMin,
            waitTimeMinutes: Math.round(Math.max(0, waitingMinutes)),
            tollFee: toMoneyString(tollFee),
            finalFare: toMoneyString(fare.totalFare),
          })
          .where(and(eq(rideTrips.id, trip.id), eq(rideTrips.status, RIDE_STATUSES.IN_PROGRESS)))
          .returning();

        if (!updated) {
          throw new BadRequestException('Trip was already completed or status changed');
        }

        await tx
          .update(rideRequests)
          .set({ status: RIDE_STATUSES.COMPLETED })
          .where(eq(rideRequests.id, reqRow.id));

        await tx.insert(rideStatusHistory).values({
          rideTripId: trip.id,
          fromStatus: trip.status,
          toStatus: RIDE_STATUSES.COMPLETED,
          changedByUserId: identity.userId,
        });

        await tx.insert(rideFares).values({
          rideTripId: trip.id,
          baseFare: toMoneyString(fare.baseFare),
          distanceFare: toMoneyString(fare.distanceFare),
          timeFare: toMoneyString(fare.timeFare),
          waitingFare: toMoneyString(waitingFare),
          surgeMultiplier: toMoneyString(surgeMultiplier),
          surgeFare: toMoneyString(surgeFare),
          waitTimeMinutes: Math.round(Math.max(0, waitingMinutes)),
          waitTimeFee: toMoneyString(waitingFare),
          tollFee: toMoneyString(tollFee),
          discountAmount: toMoneyString(discountAmount),
          tipAmount: '0.00',
          platformCommission: toMoneyString(fare.platformCommission),
          partnerEarnings: toMoneyString(fare.partnerEarnings),
          totalFare: toMoneyString(fare.totalFare),
          currency: fare.currency,
        });

        let paymentStatus: string = PAYMENT_STATUSES.PENDING;
        let providerTransactionId: string | null = null;

        if (reqRow.paymentMethod === 'cash') {
          paymentStatus =
            body?.cashCollected === true ? PAYMENT_STATUSES.CAPTURED : PAYMENT_STATUSES.PENDING;
        } else if (reqRow.paymentMethod === 'wallet') {
          if (this.walletService) {
            const [cust] = await tx
              .select({ userId: customerProfiles.userId })
              .from(customerProfiles)
              .where(eq(customerProfiles.id, trip.customerId))
              .limit(1);
            if (!cust) {
              paymentStatus = PAYMENT_STATUSES.FAILED;
            } else {
              try {
                const ledgerEntry = await this.walletService.debitUser(
                  {
                    userId: cust.userId,
                    amountPaise: Math.round(fare.totalFare * 100),
                    idempotencyKey: `ride-trip-wallet:${trip.id}`,
                    description: `AllGo Ride ${trip.id}`,
                    referenceType: 'ride_trip',
                    referenceId: trip.id,
                  },
                  tx as never,
                );
                paymentStatus = PAYMENT_STATUSES.CAPTURED;
                providerTransactionId = ledgerEntry.id;
              } catch (err) {
                if (err instanceof BadRequestException || err instanceof NotFoundException) {
                  paymentStatus = PAYMENT_STATUSES.FAILED;
                } else {
                  throw err;
                }
              }
            }
          } else {
            paymentStatus = PAYMENT_STATUSES.PENDING;
          }
        } else if (reqRow.paymentMethod === 'online') {
          paymentStatus = PAYMENT_STATUSES.PENDING;
        }

        const paymentValues = {
          rideTripId: trip.id,
          paymentMethod: reqRow.paymentMethod,
          amount: toMoneyString(fare.totalFare),
          status: paymentStatus,
          providerTransactionId,
        };
        await tx.insert(ridePayments).values(paymentValues);

        if (paymentStatus === PAYMENT_STATUSES.CAPTURED) {
          await tx.insert(partnerEarnings).values({
            partnerId: trip.partnerId!,
            sourceType: 'ride',
            sourceId: trip.id,
            grossAmount: toMoneyString(fare.totalFare),
            platformCommission: toMoneyString(fare.platformCommission),
            netAmount: toMoneyString(fare.partnerEarnings),
            currency: fare.currency,
          });
        }

        return { trip: updated, fare, payment: paymentValues };
      })
      .then(async (result) => {
        const [cust] = await db
          .select({ userId: customerProfiles.userId })
          .from(customerProfiles)
          .where(eq(customerProfiles.id, trip.customerId))
          .limit(1);
        if (cust) {
          await this.realtime.notifyUser({
            userId: cust.userId,
            appId: APP_IDS.CUSTOMER,
            eventType: 'ride.completed',
            title: 'Ride Completed',
            body: `You have arrived! Final fare: ${toMoneyString(result.fare.totalFare)} ${trip.currency}.`,
            payload: {
              tripId: trip.id,
              status: RIDE_STATUSES.COMPLETED,
              finalFare: toMoneyString(result.fare.totalFare),
              paymentStatus: result.payment.status,
            },
          });
        }
        this.eventBus?.publish({
          entityType: 'ride',
          entityId: trip.id,
          eventType: 'ride.completed',
          status: RIDE_STATUSES.COMPLETED,
          previousStatus: trip.status,
          payload: {
            rideRequestId: trip.rideRequestId,
            tripId: trip.id,
            finalFare: toMoneyString(result.fare.totalFare),
            paymentStatus: result.payment.status,
          },
          audience: {
            customerIds: [trip.customerId],
            partnerIds: trip.partnerId ? [trip.partnerId] : [],
            broadcastAdmins: true,
          },
        });
        let checkout: Awaited<ReturnType<typeof createMockOrProviderPaymentIntent>> | null = null;
        if (reqRow.paymentMethod === 'online' && result.fare.totalFare > 0) {
          const env = getServerEnv();
          checkout = await createMockOrProviderPaymentIntent(
            env.PAYMENT_PROVIDER as 'mock' | 'stripe' | 'razorpay',
            {
              referenceId: trip.id,
              amount: result.fare.totalFare,
              currency: result.fare.currency ?? 'INR',
              idempotencyKey: `ride-trip:${trip.id}:attempt:1`,
              customerUserId: identity.userId,
              metadata: {
                rideTripId: trip.id,
                customerId: trip.customerId,
                type: 'ride',
              },
            },
          );
          await db
            .update(ridePayments)
            .set({ providerTransactionId: checkout.providerTransactionId })
            .where(eq(ridePayments.rideTripId, trip.id));
          result.payment.providerTransactionId = checkout.providerTransactionId;
        }

        return { ...result, checkout };
      });
  }

  async createOnlinePaymentIntent(identity: AuthenticatedIdentity, tripId: string) {
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }
    if (trip.status !== RIDE_STATUSES.COMPLETED) {
      throw new BadRequestException('Payment intent can only be created for completed rides');
    }

    const isCustomer = identity.customerProfile?.id === trip.customerId;
    const isAdmin = identity.role === 'admin' || identity.platformStaff?.status === 'active';
    if (!isCustomer && !isAdmin) {
      throw new ForbiddenException('You are not authorized to pay for this trip');
    }

    const [payment] = await db
      .select()
      .from(ridePayments)
      .where(eq(ridePayments.rideTripId, trip.id))
      .limit(1);

    if (!payment) {
      throw new NotFoundException('Ride payment record not found');
    }
    if (payment.paymentMethod !== 'online') {
      throw new BadRequestException('Payment intent is only available for online ride payments');
    }
    if (payment.status === PAYMENT_STATUSES.CAPTURED) {
      return { payment, alreadyCaptured: true, checkout: null };
    }

    const amount = Number.parseFloat(payment.amount);
    const env = getServerEnv();
    const attemptKey =
      payment.status === PAYMENT_STATUSES.FAILED
        ? `ride-trip:${trip.id}:retry:${payment.providerTransactionId ?? '1'}`
        : `ride-trip:${trip.id}:attempt:1`;

    const checkout = await createMockOrProviderPaymentIntent(
      env.PAYMENT_PROVIDER as 'mock' | 'stripe' | 'razorpay',
      {
        referenceId: trip.id,
        amount,
        currency: trip.currency ?? 'INR',
        idempotencyKey: attemptKey,
        customerUserId: identity.userId,
        metadata: {
          rideTripId: trip.id,
          customerId: trip.customerId,
          type: 'ride',
        },
      },
    );

    if (payment.providerTransactionId !== checkout.providerTransactionId) {
      await db
        .update(ridePayments)
        .set({ providerTransactionId: checkout.providerTransactionId })
        .where(eq(ridePayments.id, payment.id));
    }

    return {
      payment: { ...payment, providerTransactionId: checkout.providerTransactionId },
      alreadyCaptured: false,
      checkout,
    };
  }

  async confirmRidePayment(
    identity: AuthenticatedIdentity,
    tripId: string,
    body?: { cashCollected?: boolean; providerTransactionId?: string },
  ) {
    const db = getDb();

    return db.transaction(async (tx) => {
      await lockEntityInTx(tx, `ride_payment:${tripId}`);

      const [trip] = await tx.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);

      if (!trip) {
        throw new NotFoundException('Trip not found');
      }

      if (trip.status !== RIDE_STATUSES.COMPLETED) {
        throw new BadRequestException('Payment can only be confirmed for completed rides');
      }

      const isCustomer = identity.customerProfile?.id === trip.customerId;
      const isPartner = Boolean(trip.partnerId && identity.mobilityPartner?.id === trip.partnerId);
      const isAdmin = identity.role === 'admin' || identity.platformStaff?.status === 'active';
      if (!isCustomer && !isPartner && !isAdmin) {
        throw new ForbiddenException('You are not authorized to confirm payment for this trip');
      }

      const [payment] = await tx
        .select()
        .from(ridePayments)
        .where(eq(ridePayments.rideTripId, trip.id))
        .limit(1);

      if (!payment) {
        throw new NotFoundException('Ride payment record not found');
      }

      if (payment.status === PAYMENT_STATUSES.CAPTURED) {
        return { payment, alreadyCaptured: true };
      }

      let resolvedProviderTxId = payment.providerTransactionId ?? null;

      if (payment.paymentMethod === 'cash') {
        if (!isPartner && !isAdmin) {
          throw new ForbiddenException(
            'Only the assigned driver or admin can confirm cash collection',
          );
        }
        if (body?.cashCollected !== true) {
          throw new BadRequestException(
            'Cash collection confirmation (cashCollected: true) is required',
          );
        }
      } else if (payment.paymentMethod === 'online') {
        throw new BadRequestException(
          'Online ride payment must be confirmed via verified payment provider webhook',
        );
      } else if (payment.paymentMethod === 'wallet') {
        if (!this.walletService) {
          throw new BadRequestException('Wallet service is unavailable');
        }
        const [cust] = await tx
          .select({ userId: customerProfiles.userId })
          .from(customerProfiles)
          .where(eq(customerProfiles.id, trip.customerId))
          .limit(1);
        if (!cust) {
          throw new NotFoundException('Customer profile not found');
        }
        const amountPaise = Math.round(Number.parseFloat(payment.amount) * 100);
        const ledgerEntry = await this.walletService.debitUser(
          {
            userId: cust.userId,
            amountPaise,
            idempotencyKey: `ride-trip-wallet:${trip.id}`,
            description: `AllGo Ride ${trip.id}`,
            referenceType: 'ride_trip',
            referenceId: trip.id,
          },
          tx as never,
        );
        resolvedProviderTxId = ledgerEntry.id;
      } else {
        throw new BadRequestException(`Unsupported payment method: ${payment.paymentMethod}`);
      }

      const [updatedPayment] = await tx
        .update(ridePayments)
        .set({
          status: PAYMENT_STATUSES.CAPTURED,
          providerTransactionId: resolvedProviderTxId,
        })
        .where(
          and(
            eq(ridePayments.id, payment.id),
            inArray(ridePayments.status, [
              PAYMENT_STATUSES.PENDING,
              PAYMENT_STATUSES.AUTHORIZED,
              PAYMENT_STATUSES.FAILED,
            ]),
          ),
        )
        .returning();

      if (!updatedPayment) {
        throw new BadRequestException('Ride payment status changed concurrently');
      }

      if (trip.partnerId) {
        const [fareRow] = await tx
          .select()
          .from(rideFares)
          .where(eq(rideFares.rideTripId, trip.id))
          .limit(1);

        const [existingEarning] = await tx
          .select({ id: partnerEarnings.id })
          .from(partnerEarnings)
          .where(and(eq(partnerEarnings.sourceType, 'ride'), eq(partnerEarnings.sourceId, trip.id)))
          .limit(1);

        if (fareRow && !existingEarning) {
          await tx.insert(partnerEarnings).values({
            partnerId: trip.partnerId,
            sourceType: 'ride',
            sourceId: trip.id,
            grossAmount: fareRow.totalFare,
            platformCommission: fareRow.platformCommission,
            netAmount: fareRow.partnerEarnings,
            currency: fareRow.currency,
          });
        }
      }

      return { payment: updatedPayment, alreadyCaptured: false };
    });
  }

  async cancelTripByPartner(
    identity: AuthenticatedIdentity,
    tripId: string,

    body: z.infer<typeof cancelRideSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip || !trip.partnerId) {
      throw new NotFoundException('Trip not found');
    }
    assertPartnerOwnership(identity, trip.partnerId);

    if (!canTransitionRideStatus(trip.status as RideStatus, RIDE_STATUSES.CANCELLED_BY_PARTNER)) {
      throw new BadRequestException(`Trip cannot be cancelled from status "${trip.status}"`);
    }

    const cancelled = await db.transaction(async (tx) => {
      const [updatedTrip] = await tx
        .update(rideTrips)
        .set({ status: RIDE_STATUSES.CANCELLED_BY_PARTNER })
        .where(and(eq(rideTrips.id, trip.id), eq(rideTrips.status, trip.status)))
        .returning();
      if (!updatedTrip) {
        throw new BadRequestException('Trip status changed concurrently; please refresh');
      }

      await tx
        .update(rideRequests)
        .set({ status: RIDE_STATUSES.CANCELLED_BY_PARTNER })
        .where(eq(rideRequests.id, trip.rideRequestId));

      await tx.insert(rideStatusHistory).values({
        rideTripId: trip.id,
        fromStatus: trip.status,
        toStatus: RIDE_STATUSES.CANCELLED_BY_PARTNER,
        changedByUserId: identity.userId,
      });

      await tx.insert(rideCancellations).values({
        rideRequestId: trip.rideRequestId,
        cancelledByRole: 'partner',
        reason: body.reason,
        cancellationFee: '0.00',
      });

      return updatedTrip;
    });

    try {
      const [cust] = await db
        .select({ userId: customerProfiles.userId })
        .from(customerProfiles)
        .where(eq(customerProfiles.id, trip.customerId))
        .limit(1);
      if (cust) {
        await this.realtime.notifyUser({
          userId: cust.userId,
          appId: APP_IDS.CUSTOMER,
          eventType: 'ride.cancelled',
          title: 'Ride Cancelled by Driver',
          body: body.reason
            ? `Your driver cancelled the ride: ${body.reason}`
            : 'Your driver had to cancel the ride. Please book another driver.',
          payload: {
            rideRequestId: trip.rideRequestId,
            tripId: trip.id,
            status: RIDE_STATUSES.CANCELLED_BY_PARTNER,
          },
        });
      }
    } catch {
      // Non-fatal notification failure
    }

    this.eventBus?.publish({
      entityType: 'ride',
      entityId: cancelled.id,
      eventType: 'ride.cancelled',
      status: RIDE_STATUSES.CANCELLED_BY_PARTNER,
      previousStatus: trip.status,
      payload: { rideRequestId: cancelled.rideRequestId, tripId: cancelled.id },
      audience: {
        customerIds: [cancelled.customerId],
        partnerIds: cancelled.partnerId ? [cancelled.partnerId] : [],
        broadcastAdmins: true,
      },
    });

    return cancelled;
  }

  async cancelRide(
    identity: AuthenticatedIdentity,
    requestId: string,

    body: z.infer<typeof cancelRideSchema>,
  ) {
    const db = getDb();
    const [reqRow] = await db
      .select()
      .from(rideRequests)
      .where(eq(rideRequests.id, requestId))
      .limit(1);

    if (!reqRow) {
      throw new NotFoundException('Ride request not found');
    }
    assertCustomerOwnership(identity, reqRow.customerId);

    if (
      !canTransitionRideStatus(reqRow.status as RideStatus, RIDE_STATUSES.CANCELLED_BY_CUSTOMER)
    ) {
      throw new BadRequestException(`Ride cannot be cancelled from status "${reqRow.status}"`);
    }

    const cancellationFee = computeRideCancellationFee(reqRow.status, reqRow.estimatedFare);

    const { updated, trip } = await db.transaction(async (tx) => {
      const [existingCancel] = await tx
        .select({ id: rideCancellations.id })
        .from(rideCancellations)
        .where(eq(rideCancellations.rideRequestId, reqRow.id))
        .limit(1);

      if (existingCancel) {
        throw new BadRequestException('Ride request has already been cancelled');
      }

      const [cancelledReq] = await tx
        .update(rideRequests)
        .set({ status: RIDE_STATUSES.CANCELLED_BY_CUSTOMER })
        .where(and(eq(rideRequests.id, reqRow.id), eq(rideRequests.status, reqRow.status)))
        .returning();

      if (!cancelledReq) {
        throw new BadRequestException('Ride status changed concurrently; please refresh');
      }

      const [tripRow] = await tx
        .select()
        .from(rideTrips)
        .where(eq(rideTrips.rideRequestId, reqRow.id))
        .limit(1);

      if (tripRow) {
        if (
          !canTransitionRideStatus(
            tripRow.status as RideStatus,
            RIDE_STATUSES.CANCELLED_BY_CUSTOMER,
          )
        ) {
          throw new BadRequestException(
            `Ride trip cannot be cancelled from status "${tripRow.status}"`,
          );
        }
        await tx
          .update(rideTrips)
          .set({ status: RIDE_STATUSES.CANCELLED_BY_CUSTOMER })
          .where(eq(rideTrips.id, tripRow.id));

        await tx.insert(rideStatusHistory).values({
          rideTripId: tripRow.id,
          fromStatus: tripRow.status,
          toStatus: RIDE_STATUSES.CANCELLED_BY_CUSTOMER,
          changedByUserId: identity.userId,
        });
      }

      await tx.insert(rideCancellations).values({
        rideRequestId: reqRow.id,
        cancelledByRole: 'customer',
        reason: body.reason,
        cancellationFee: toMoneyString(cancellationFee),
      });

      return { updated: cancelledReq, trip: tripRow ?? null };
    });

    if (trip?.partnerId) {
      try {
        const [partner] = await db
          .select({ userId: mobilityPartnerProfiles.userId })
          .from(mobilityPartnerProfiles)
          .where(eq(mobilityPartnerProfiles.id, trip.partnerId))
          .limit(1);
        if (partner) {
          await this.realtime.notifyUser({
            userId: partner.userId,
            appId: APP_IDS.DRIVER,
            eventType: 'ride.cancelled',
            title: 'Ride Cancelled by Customer',
            body: body.reason ? `Cancelled: ${body.reason}` : 'Customer cancelled the ride.',
            payload: {
              rideRequestId: updated.id,
              tripId: trip.id,
              cancellationFee: toMoneyString(cancellationFee),
            },
          });
        }
      } catch {
        // Post-commit notification failure must not fail cancellation.
      }
    }

    this.eventBus?.publish({
      entityType: 'ride',
      entityId: trip?.id ?? updated.id,
      eventType: 'ride.cancelled',
      status: RIDE_STATUSES.CANCELLED_BY_CUSTOMER,
      previousStatus: reqRow.status,
      payload: {
        rideRequestId: updated.id,
        tripId: trip?.id ?? null,
        cancellationFee: toMoneyString(cancellationFee),
      },
      audience: {
        customerIds: [updated.customerId],
        partnerIds: trip?.partnerId ? [trip.partnerId] : [],
        broadcastAdmins: true,
      },
    });

    return {
      ...updated,
      cancellationFee: toMoneyString(cancellationFee),
    };
  }

  async reportSafetyEvent(
    identity: AuthenticatedIdentity,
    tripId: string,

    body: z.infer<typeof safetyEventSchema>,
  ) {
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }
    const isCustomer = identity.customerProfile?.id === trip.customerId;
    const isPartner = Boolean(trip.partnerId && identity.mobilityPartner?.id === trip.partnerId);
    if (!isCustomer && !isPartner) {
      throw new ForbiddenException('You are not a participant of this trip');
    }

    const [event] = await db
      .insert(rideSafetyEvents)
      .values({
        rideTripId: tripId,
        reportedByUserId: identity.userId,
        eventType: body.eventType,
        latitude: body.latitude ?? null,
        longitude: body.longitude ?? null,
        notes: body.notes ?? null,
      })
      .returning();

    try {
      const activeStaff = await db
        .select({ userId: platformStaffProfiles.userId })
        .from(platformStaffProfiles)
        .where(eq(platformStaffProfiles.status, 'active'))
        .limit(20);
      await Promise.all(
        activeStaff.map((staff) =>
          this.realtime.notifyUser({
            userId: staff.userId,
            appId: APP_IDS.ADMIN,
            eventType: 'ride.safety_event',
            title: `URGENT Safety Alert (${body.eventType.toUpperCase()})`,
            body: `Safety event reported on trip ${tripId}. Coordinates: ${body.latitude ?? 'N/A'}, ${body.longitude ?? 'N/A'}`,
            payload: {
              safetyEventId: event.id,
              tripId,
              eventType: body.eventType,
              latitude: body.latitude ?? null,
              longitude: body.longitude ?? null,
            },
          }),
        ),
      );
    } catch {
      // Do not fail SOS persistence if admin alert delivery fails.
    }

    return event;
  }

  async getTrip(identity: AuthenticatedIdentity, tripId: string): Promise<RideTripSummary> {
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }
    const isCustomer = identity.customerProfile?.id === trip.customerId;
    const isPartner = Boolean(trip.partnerId && identity.mobilityPartner?.id === trip.partnerId);
    if (!isCustomer && !isPartner) {
      throw new ForbiddenException('You are not a participant of this trip');
    }

    const [reqRow] = await db
      .select()
      .from(rideRequests)
      .where(eq(rideRequests.id, trip.rideRequestId))
      .limit(1);

    const terminalStatuses = [
      RIDE_STATUSES.COMPLETED,
      RIDE_STATUSES.CANCELLED_BY_CUSTOMER,
      RIDE_STATUSES.CANCELLED_BY_PARTNER,
      RIDE_STATUSES.CANCELLED_BY_SYSTEM,
    ];
    const isTerminal =
      terminalStatuses.includes(trip.status as (typeof terminalStatuses)[number]) ||
      Boolean(
        reqRow && terminalStatuses.includes(reqRow.status as (typeof terminalStatuses)[number]),
      );

    let partner: RideTripSummary['partner'] = null;
    if (trip.partnerId) {
      const [[profile], [vehicle]] = await Promise.all([
        db
          .select({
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
          .where(eq(mobilityPartnerProfiles.id, trip.partnerId))
          .limit(1),
        db
          .select({
            vehicleType: partnerVehicles.vehicleType,
            vehicleNumber: partnerVehicles.registrationNumber,
          })
          .from(partnerVehicles)
          .where(eq(partnerVehicles.partnerId, trip.partnerId))
          .limit(1),
      ]);
      if (profile) {
        partner = {
          name: profile.name,
          phone: profile.phone ?? null,
          vehicleType: vehicle?.vehicleType ?? null,
          vehicleNumber: vehicle?.vehicleNumber ?? null,
          latitude: isTerminal ? null : (profile.latitude ?? null),
          longitude: isTerminal ? null : (profile.longitude ?? null),
        };
      }
    }

    const [waypoints, fareRow, lostItems] = await Promise.all([
      safeSelectWaypoints(db, trip.rideRequestId),
      safeSelectRideFare(db, trip.id),
      safeSelectLostItems(db, trip.id),
    ]);

    const summary: RideTripSummary & Record<string, unknown> = {
      id: trip.id,
      rideRequestId: trip.rideRequestId,
      customerId: trip.customerId,
      partnerId: trip.partnerId,
      categoryId: trip.categoryId,
      status: trip.status as RideStatus,
      pickupAddress: reqRow?.pickupAddress ?? '',
      dropoffAddress: reqRow?.dropoffAddress ?? '',
      pickupLatitude: reqRow?.pickupLatitude ?? 0,
      pickupLongitude: reqRow?.pickupLongitude ?? 0,
      dropoffLatitude: reqRow?.dropoffLatitude ?? 0,
      dropoffLongitude: reqRow?.dropoffLongitude ?? 0,
      partner,
      estimatedFare: reqRow?.estimatedFare ?? '0.00',
      finalFare: trip.finalFare,
      currency: trip.currency,
      rating: trip.rating ?? null,
      reviewComment: trip.reviewComment ?? null,
      feedbackTags: trip.feedbackTags ?? [],
      surgeMultiplier: reqRow?.surgeMultiplier ?? fareRow?.surgeMultiplier ?? '1.00',
      scheduledAt: reqRow?.scheduledAt ? reqRow.scheduledAt.toISOString() : null,
      couponCode: reqRow?.couponCode ?? null,
      discountAmount: reqRow?.discountAmount ?? fareRow?.discountAmount ?? '0.00',
      guestName: reqRow?.guestName ?? null,
      waitTimeMinutes: fareRow?.waitTimeMinutes ?? trip.waitTimeMinutes ?? 0,
      waitTimeFee: fareRow?.waitTimeFee ?? fareRow?.waitingFare ?? '0.00',
      tollFee: fareRow?.tollFee ?? trip.tollFee ?? '0.00',
      tipAmount: fareRow?.tipAmount ?? trip.tipAmount ?? '0.00',
      shareToken: isTerminal ? null : (trip.shareToken ?? null),
      waypoints: waypoints.map((wp) => ({
        id: wp.id,
        sequence: wp.sequence,
        address: wp.address,
        latitude: wp.latitude,
        longitude: wp.longitude,
        arrivedAt: wp.arrivedAt ? wp.arrivedAt.toISOString() : null,
      })),
      lostItems,
      createdAt: trip.createdAt.toISOString(),
    };
    return summary;
  }

  async rateTrip(
    identity: AuthenticatedIdentity,
    tripId: string,
    body: z.infer<typeof rateRideTripSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }

    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }

    assertCustomerOwnership(identity, trip.customerId);

    if (trip.status !== RIDE_STATUSES.COMPLETED) {
      throw new BadRequestException('Only completed rides can be rated');
    }

    const normalizedComment = body.reviewComment ?? null;
    const normalizedTags = body.tags ?? [];
    if (trip.rating !== null && trip.rating !== undefined) {
      if (trip.rating === body.rating && (trip.reviewComment ?? null) === normalizedComment) {
        return { ...trip, alreadyRated: true };
      }
      throw new ConflictException('This ride trip has already been rated');
    }

    return db.transaction(async (tx) => {
      await lockEntityInTx(tx, `ride_rate:${trip.id}`);

      const [updated] = await tx
        .update(rideTrips)
        .set({
          rating: body.rating,
          reviewComment: normalizedComment,
          feedbackTags: normalizedTags,
        })
        .where(
          and(
            eq(rideTrips.id, trip.id),
            eq(rideTrips.status, RIDE_STATUSES.COMPLETED),
            isNull(rideTrips.rating),
          ),
        )
        .returning();

      if (!updated) {
        const [existing] = await tx
          .select()
          .from(rideTrips)
          .where(eq(rideTrips.id, trip.id))
          .limit(1);
        if (
          existing &&
          existing.rating === body.rating &&
          (existing.reviewComment ?? null) === normalizedComment
        ) {
          return { ...existing, alreadyRated: true };
        }
        throw new ConflictException('This ride trip has already been rated');
      }

      if (updated.partnerId) {
        const feedbackCombined =
          normalizedTags.length > 0
            ? [normalizedComment, `[${normalizedTags.join(', ')}]`].filter(Boolean).join(' ')
            : normalizedComment;
        await tx.insert(partnerRatings).values({
          partnerId: updated.partnerId,
          sourceType: 'ride',
          sourceId: updated.id,
          rating: body.rating,
          feedback: feedbackCombined,
        });

        const [agg] = await tx
          .select({
            avgRating: sql<number>`coalesce(avg(${partnerRatings.rating}), 0)::float`,
            totalCount: sql<number>`count(*)::int`,
          })
          .from(partnerRatings)
          .where(eq(partnerRatings.partnerId, updated.partnerId));

        if (agg) {
          await tx
            .update(mobilityPartnerProfiles)
            .set({
              ratingAverage: Math.round(agg.avgRating * 100) / 100,
              ratingCount: agg.totalCount,
            })
            .where(eq(mobilityPartnerProfiles.id, updated.partnerId));
        }
      }

      return { ...updated, alreadyRated: false };
    });
  }

  async getRideRequest(identity: AuthenticatedIdentity, requestId: string) {
    const db = getDb();
    const [request] = await db
      .select()
      .from(rideRequests)
      .where(eq(rideRequests.id, requestId))
      .limit(1);
    if (!request) {
      throw new NotFoundException('Ride request not found');
    }

    const [trip] = await db
      .select()
      .from(rideTrips)
      .where(eq(rideTrips.rideRequestId, request.id))
      .limit(1);
    const isCustomer = identity.customerProfile?.id === request.customerId;
    const isPartner = Boolean(trip?.partnerId && identity.mobilityPartner?.id === trip.partnerId);
    if (!isCustomer && !isPartner) {
      throw new ForbiddenException('You are not a participant of this ride request');
    }

    const terminalStatuses = [
      RIDE_STATUSES.COMPLETED,
      RIDE_STATUSES.CANCELLED_BY_CUSTOMER,
      RIDE_STATUSES.CANCELLED_BY_PARTNER,
      RIDE_STATUSES.CANCELLED_BY_SYSTEM,
    ];
    const isTerminal =
      terminalStatuses.includes(request.status as (typeof terminalStatuses)[number]) ||
      Boolean(trip && terminalStatuses.includes(trip.status as (typeof terminalStatuses)[number]));

    let driver: {
      id: string;
      name: string;
      phone: string | null;
      vehicleType: string | null;
      vehicleNumber: string | null;
      latitude: number | null;
      longitude: number | null;
    } | null = null;

    if (trip?.partnerId) {
      const [[profile], [vehicle]] = await Promise.all([
        db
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
          .where(eq(mobilityPartnerProfiles.id, trip.partnerId))
          .limit(1),
        db
          .select({
            vehicleType: partnerVehicles.vehicleType,
            vehicleNumber: partnerVehicles.registrationNumber,
          })
          .from(partnerVehicles)
          .where(eq(partnerVehicles.partnerId, trip.partnerId))
          .limit(1),
      ]);
      if (profile) {
        driver = {
          id: profile.id,
          name: profile.name,
          phone: profile.phone ?? null,
          vehicleType: vehicle?.vehicleType ?? null,
          vehicleNumber: vehicle?.vehicleNumber ?? null,
          latitude: isTerminal ? null : (profile.latitude ?? null),
          longitude: isTerminal ? null : (profile.longitude ?? null),
        };
      }
    }

    const safetyEvents = trip
      ? await db
          .select()
          .from(rideSafetyEvents)
          .where(eq(rideSafetyEvents.rideTripId, trip.id))
          .orderBy(desc(rideSafetyEvents.createdAt))
      : [];

    const waypoints = await safeSelectWaypoints(db, request.id);

    return {
      id: trip?.id ?? request.id,
      rideRequestId: request.id,
      tripId: trip?.id ?? null,
      customerId: request.customerId,
      partnerId: trip?.partnerId ?? null,
      categoryId: request.categoryId,
      status: (trip?.status ?? request.status) as RideStatus,
      pickupAddress: request.pickupAddress,
      dropoffAddress: request.dropoffAddress,
      pickupLatitude: request.pickupLatitude,
      pickupLongitude: request.pickupLongitude,
      dropoffLatitude: request.dropoffLatitude,
      dropoffLongitude: request.dropoffLongitude,
      estimatedDistanceKm: request.estimatedDistanceKm,
      estimatedDurationMin: request.estimatedDurationMin,
      estimatedFare: request.estimatedFare,
      finalFare: trip?.finalFare ?? null,
      currency: trip?.currency ?? 'INR',
      createdAt: request.createdAt.toISOString(),
      rideRequest: request,
      trip: trip ?? null,
      driver,
      partner: driver,
      safetyEvents,
      waypoints: waypoints.map((wp) => ({
        id: wp.id,
        sequence: wp.sequence,
        address: wp.address,
        latitude: wp.latitude,
        longitude: wp.longitude,
        arrivedAt: wp.arrivedAt ? wp.arrivedAt.toISOString() : null,
      })),
    };
  }

  async listCustomerRides(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      return [];
    }
    const db = getDb();
    const rows = await db
      .select()
      .from(rideRequests)
      .where(eq(rideRequests.customerId, identity.customerProfile.id))
      .orderBy(desc(rideRequests.createdAt))
      .limit(30);

    return Promise.all(
      rows.map(async (reqRow) => {
        const [trip] = await db
          .select()
          .from(rideTrips)
          .where(eq(rideTrips.rideRequestId, reqRow.id))
          .limit(1);

        let driver: {
          name: string;
          phone: string | null;
          vehicleType: string | null;
          vehicleNumber: string | null;
          latitude: number | null;
          longitude: number | null;
        } | null = null;

        if (trip?.partnerId) {
          const [partner] = await db
            .select({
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
            .where(eq(mobilityPartnerProfiles.id, trip.partnerId))
            .limit(1);
          const [vehicle] = await db
            .select({
              vehicleType: partnerVehicles.vehicleType,
              registrationNumber: partnerVehicles.registrationNumber,
            })
            .from(partnerVehicles)
            .where(eq(partnerVehicles.partnerId, trip.partnerId))
            .limit(1);
          if (partner) {
            driver = {
              name: partner.name,
              phone: partner.phone ?? null,
              vehicleType: vehicle?.vehicleType ?? null,
              vehicleNumber: vehicle?.registrationNumber ?? null,
              latitude: partner.latitude ?? null,
              longitude: partner.longitude ?? null,
            };
          }
        }

        const waypoints = await safeSelectWaypoints(db, reqRow.id);

        return Object.assign({}, reqRow, {
          tripId: trip?.id ?? null,
          startPin: trip?.startPin ?? null,
          finalFare: trip?.finalFare ?? null,
          tipAmount: trip?.tipAmount ?? '0.00',
          shareToken: trip?.shareToken ?? null,
          waypoints: waypoints.map((wp) => ({
            id: wp.id,
            sequence: wp.sequence,
            address: wp.address,
            latitude: wp.latitude,
            longitude: wp.longitude,
          })),
          driver,
        });
      }),
    );
  }

  async createOrGetShareLink(identity: AuthenticatedIdentity, tripId: string) {
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }
    assertCustomerOwnership(identity, trip.customerId);

    const isActiveTrip = ACTIVE_PARTNER_TRIP_STATUSES.includes(
      trip.status as (typeof ACTIVE_PARTNER_TRIP_STATUSES)[number],
    );
    if (!isActiveTrip) {
      throw new BadRequestException('Share links are only available for active rides');
    }

    let shareToken = trip.shareToken;
    if (!shareToken) {
      shareToken = randomBytes(16).toString('hex');
      await db.update(rideTrips).set({ shareToken }).where(eq(rideTrips.id, trip.id));
    }

    return {
      tripId: trip.id,
      shareToken,
      sharePath: `/api/rides/share/${shareToken}`,
    };
  }

  async getShareTripByToken(shareToken: string) {
    const trimmed = shareToken.trim();
    if (!trimmed) {
      throw new NotFoundException('Shared trip not found');
    }
    const db = getDb();
    const [trip] = await db
      .select()
      .from(rideTrips)
      .where(eq(rideTrips.shareToken, trimmed))
      .limit(1);
    if (!trip) {
      throw new NotFoundException('Shared trip not found');
    }

    const isActiveTrip = ACTIVE_PARTNER_TRIP_STATUSES.includes(
      trip.status as (typeof ACTIVE_PARTNER_TRIP_STATUSES)[number],
    );
    if (!isActiveTrip) {
      throw new GoneException('This shared trip link has expired because the trip has ended');
    }

    const [reqRow] = await db
      .select({
        estimatedDistanceKm: rideRequests.estimatedDistanceKm,
        estimatedDurationMin: rideRequests.estimatedDurationMin,
        pickupLatitude: rideRequests.pickupLatitude,
        pickupLongitude: rideRequests.pickupLongitude,
        dropoffLatitude: rideRequests.dropoffLatitude,
        dropoffLongitude: rideRequests.dropoffLongitude,
      })
      .from(rideRequests)
      .where(eq(rideRequests.id, trip.rideRequestId))
      .limit(1);

    let driverFirstName: string | null = null;
    let driverLocation: { latitude: number; longitude: number } | null = null;
    let vehicle: {
      vehicleType: string;
      make: string;
      model: string;
      color: string | null;
      registrationNumber: string;
    } | null = null;

    if (trip.partnerId) {
      const [[profile], [vehicleRow]] = await Promise.all([
        db
          .select({
            fullName: mobilityPartnerProfiles.fullName,
            latitude: partnerAvailability.currentLatitude,
            longitude: partnerAvailability.currentLongitude,
          })
          .from(mobilityPartnerProfiles)
          .leftJoin(
            partnerAvailability,
            eq(partnerAvailability.partnerId, mobilityPartnerProfiles.id),
          )
          .where(eq(mobilityPartnerProfiles.id, trip.partnerId))
          .limit(1),
        db
          .select({
            vehicleType: partnerVehicles.vehicleType,
            make: partnerVehicles.make,
            model: partnerVehicles.model,
            color: partnerVehicles.color,
            registrationNumber: partnerVehicles.registrationNumber,
          })
          .from(partnerVehicles)
          .where(eq(partnerVehicles.partnerId, trip.partnerId))
          .limit(1),
      ]);

      if (profile) {
        driverFirstName = profile.fullName.trim().split(/\s+/)[0] || null;
        if (
          profile.latitude !== null &&
          profile.latitude !== undefined &&
          profile.longitude !== null &&
          profile.longitude !== undefined
        ) {
          driverLocation = { latitude: profile.latitude, longitude: profile.longitude };
        }
      }
      if (vehicleRow) {
        vehicle = {
          vehicleType: vehicleRow.vehicleType,
          make: vehicleRow.make,
          model: vehicleRow.model,
          color: vehicleRow.color ?? null,
          registrationNumber: vehicleRow.registrationNumber,
        };
      }
    }

    let etaMinutes: number | null = reqRow?.estimatedDurationMin ?? null;
    if (driverLocation && reqRow) {
      const target =
        trip.status === RIDE_STATUSES.IN_PROGRESS
          ? { latitude: reqRow.dropoffLatitude, longitude: reqRow.dropoffLongitude }
          : { latitude: reqRow.pickupLatitude, longitude: reqRow.pickupLongitude };
      const remainingKm = calculateRoadAdjustedDistanceKm(driverLocation, target);
      etaMinutes = estimateTravelMinutes(remainingKm, 28);
    }

    return {
      tripId: trip.id,
      status: trip.status,
      startedAt: trip.startedAt ? trip.startedAt.toISOString() : null,
      etaMinutes,
      estimatedDistanceKm: reqRow?.estimatedDistanceKm ?? null,
      driverFirstName,
      vehicle,
      driverLocation,
    };
  }

  async recordTripCharges(
    identity: AuthenticatedIdentity,
    tripId: string,
    body: z.infer<typeof recordRideChargesSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip || !trip.partnerId) {
      throw new NotFoundException('Trip not found');
    }
    assertPartnerOwnership(identity, trip.partnerId);

    if (
      trip.status !== RIDE_STATUSES.PARTNER_ARRIVED &&
      trip.status !== RIDE_STATUSES.IN_PROGRESS
    ) {
      throw new BadRequestException(
        'Wait time and toll charges can only be recorded while arrived or in progress',
      );
    }

    const patch: Partial<typeof rideTrips.$inferInsert> = {};
    if (body.waitingMinutes !== undefined) {
      patch.waitTimeMinutes = body.waitingMinutes;
    }
    if (body.tollFee !== undefined) {
      patch.tollFee = toMoneyString(body.tollFee);
    }
    if (Object.keys(patch).length === 0) {
      return trip;
    }

    const [updated] = await db
      .update(rideTrips)
      .set(patch)
      .where(eq(rideTrips.id, trip.id))
      .returning();
    return updated ?? trip;
  }

  async tipTrip(
    identity: AuthenticatedIdentity,
    tripId: string,
    body: z.infer<typeof tipRideTripSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const tipAmount = roundMoney(body.tipAmount);

    const txResult = await db.transaction(async (tx) => {
      await lockEntityInTx(tx, `ride_tip:${tripId}`);

      const [trip] = await tx.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
      if (!trip) {
        throw new NotFoundException('Trip not found');
      }
      assertCustomerOwnership(identity, trip.customerId);
      if (trip.status !== RIDE_STATUSES.COMPLETED) {
        throw new BadRequestException('Tips can only be added to completed rides');
      }

      const [fare] = await tx
        .select()
        .from(rideFares)
        .where(eq(rideFares.rideTripId, trip.id))
        .limit(1);

      const existingTip = Number.parseFloat(fare?.tipAmount ?? trip.tipAmount ?? '0') || 0;
      if (existingTip > 0) {
        if (toMoneyString(existingTip) === toMoneyString(tipAmount)) {
          return {
            tripId: trip.id,
            partnerId: trip.partnerId,
            currency: trip.currency,
            tipAmount: toMoneyString(existingTip),
            totalFare: fare?.totalFare ?? trip.finalFare ?? '0.00',
            alreadyTipped: true,
            needsOnlineCheckout: false,
            tipPaymentId: null as string | null,
          };
        }
        throw new ConflictException('A tip has already been recorded for this trip');
      }

      const prevFinalFare = Number.parseFloat(fare?.totalFare ?? trip.finalFare ?? '0') || 0;
      const newTotalFare = roundMoney(prevFinalFare + tipAmount);

      await tx
        .update(rideTrips)
        .set({
          tipAmount: toMoneyString(tipAmount),
          finalFare: toMoneyString(newTotalFare),
        })
        .where(eq(rideTrips.id, trip.id));

      if (fare) {
        const prevPartnerEarnings = Number.parseFloat(fare.partnerEarnings) || 0;
        await tx
          .update(rideFares)
          .set({
            tipAmount: toMoneyString(tipAmount),
            totalFare: toMoneyString(newTotalFare),
            partnerEarnings: toMoneyString(prevPartnerEarnings + tipAmount),
          })
          .where(eq(rideFares.id, fare.id));
      }

      const [payment] = await tx
        .select()
        .from(ridePayments)
        .where(eq(ridePayments.rideTripId, trip.id))
        .orderBy(asc(ridePayments.createdAt))
        .limit(1);

      let needsOnlineCheckout = false;
      let tipPaymentId: string | null = null;
      let tipCaptured = false;

      if (payment?.paymentMethod === 'wallet') {
        if (!this.walletService) {
          throw new BadRequestException('Wallet service is unavailable');
        }
        const [cust] = await tx
          .select({ userId: customerProfiles.userId })
          .from(customerProfiles)
          .where(eq(customerProfiles.id, trip.customerId))
          .limit(1);
        if (!cust) {
          throw new NotFoundException('Customer profile not found');
        }
        const ledgerEntry = await this.walletService.debitUser(
          {
            userId: cust.userId,
            amountPaise: Math.round(tipAmount * 100),
            idempotencyKey: `ride-trip-tip-wallet:${trip.id}`,
            description: `Driver tip for ride ${trip.id}`,
            referenceType: 'ride_trip_tip',
            referenceId: trip.id,
          },
          tx as never,
        );
        const [insertedTipPay] = await tx
          .insert(ridePayments)
          .values({
            rideTripId: trip.id,
            paymentMethod: 'wallet',
            amount: toMoneyString(tipAmount),
            status: PAYMENT_STATUSES.CAPTURED,
            providerTransactionId: ledgerEntry.id,
          })
          .returning();
        tipPaymentId = insertedTipPay?.id ?? null;
        tipCaptured = true;
      } else if (payment?.paymentMethod === 'online') {
        if (payment.status === PAYMENT_STATUSES.PENDING) {
          const prevPayAmount = Number.parseFloat(payment.amount) || 0;
          await tx
            .update(ridePayments)
            .set({ amount: toMoneyString(prevPayAmount + tipAmount) })
            .where(eq(ridePayments.id, payment.id));
        } else {
          const [insertedTipPay] = await tx
            .insert(ridePayments)
            .values({
              rideTripId: trip.id,
              paymentMethod: 'online',
              amount: toMoneyString(tipAmount),
              status: PAYMENT_STATUSES.PENDING,
            })
            .returning();
          tipPaymentId = insertedTipPay?.id ?? null;
          needsOnlineCheckout = true;
        }
      } else if (payment?.paymentMethod === 'cash') {
        if (payment.status === PAYMENT_STATUSES.PENDING) {
          const prevPayAmount = Number.parseFloat(payment.amount) || 0;
          await tx
            .update(ridePayments)
            .set({ amount: toMoneyString(prevPayAmount + tipAmount) })
            .where(eq(ridePayments.id, payment.id));
        } else if (payment.status === PAYMENT_STATUSES.CAPTURED) {
          tipCaptured = true;
        }
      }

      if (tipCaptured && trip.partnerId) {
        const [existingEarning] = await tx
          .select()
          .from(partnerEarnings)
          .where(and(eq(partnerEarnings.sourceType, 'ride'), eq(partnerEarnings.sourceId, trip.id)))
          .limit(1);
        if (existingEarning) {
          await tx
            .update(partnerEarnings)
            .set({
              grossAmount: toMoneyString(
                (Number.parseFloat(existingEarning.grossAmount) || 0) + tipAmount,
              ),
              netAmount: toMoneyString(
                (Number.parseFloat(existingEarning.netAmount) || 0) + tipAmount,
              ),
            })
            .where(eq(partnerEarnings.id, existingEarning.id));
        } else {
          await tx.insert(partnerEarnings).values({
            partnerId: trip.partnerId,
            sourceType: 'bonus',
            sourceId: trip.id,
            grossAmount: toMoneyString(tipAmount),
            platformCommission: '0.00',
            netAmount: toMoneyString(tipAmount),
            currency: trip.currency,
          });
        }
      }

      return {
        tripId: trip.id,
        partnerId: trip.partnerId,
        currency: trip.currency,
        tipAmount: toMoneyString(tipAmount),
        totalFare: toMoneyString(newTotalFare),
        alreadyTipped: false,
        needsOnlineCheckout,
        tipPaymentId,
      };
    });

    let checkout: Awaited<ReturnType<typeof createMockOrProviderPaymentIntent>> | null = null;
    if (txResult.needsOnlineCheckout && txResult.tipPaymentId) {
      const env = getServerEnv();
      checkout = await createMockOrProviderPaymentIntent(
        env.PAYMENT_PROVIDER as 'mock' | 'stripe' | 'razorpay',
        {
          referenceId: txResult.tripId,
          amount: tipAmount,
          currency: txResult.currency ?? 'INR',
          idempotencyKey: `ride-trip-tip:${txResult.tripId}:1`,
          customerUserId: identity.userId,
          metadata: {
            rideTripId: txResult.tripId,
            type: 'ride_tip',
          },
        },
      );
      await db
        .update(ridePayments)
        .set({
          providerTransactionId: checkout.providerTransactionId,
          status:
            checkout.status === 'captured' ? PAYMENT_STATUSES.CAPTURED : PAYMENT_STATUSES.PENDING,
        })
        .where(eq(ridePayments.id, txResult.tipPaymentId));

      if (checkout.status === 'captured' && txResult.partnerId) {
        const [existingEarning] = await db
          .select()
          .from(partnerEarnings)
          .where(
            and(
              eq(partnerEarnings.sourceType, 'ride'),
              eq(partnerEarnings.sourceId, txResult.tripId),
            ),
          )
          .limit(1);
        if (existingEarning) {
          await db
            .update(partnerEarnings)
            .set({
              grossAmount: toMoneyString(
                (Number.parseFloat(existingEarning.grossAmount) || 0) + tipAmount,
              ),
              netAmount: toMoneyString(
                (Number.parseFloat(existingEarning.netAmount) || 0) + tipAmount,
              ),
            })
            .where(eq(partnerEarnings.id, existingEarning.id));
        }
      }
    }

    if (!txResult.alreadyTipped && txResult.partnerId) {
      try {
        const [partner] = await db
          .select({ userId: mobilityPartnerProfiles.userId })
          .from(mobilityPartnerProfiles)
          .where(eq(mobilityPartnerProfiles.id, txResult.partnerId))
          .limit(1);
        if (partner) {
          await this.realtime.notifyUser({
            userId: partner.userId,
            appId: APP_IDS.DRIVER,
            eventType: 'ride.tip_received',
            title: 'You received a tip!',
            body: `Passenger tipped ${txResult.currency} ${txResult.tipAmount} for your ride.`,
            payload: { tripId: txResult.tripId, tipAmount: txResult.tipAmount },
          });
        }
      } catch {
        // Non-fatal notification failure
      }
    }

    return {
      tripId: txResult.tripId,
      tipAmount: txResult.tipAmount,
      totalFare: txResult.totalFare,
      alreadyTipped: txResult.alreadyTipped,
      checkout,
    };
  }

  async getTripReceipt(
    identity: AuthenticatedIdentity,
    tripId: string,
  ): Promise<RideInvoiceReceiptData> {
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }
    assertCustomerOwnership(identity, trip.customerId);

    if (trip.status !== RIDE_STATUSES.COMPLETED) {
      throw new BadRequestException('Receipt is only available for completed rides');
    }

    const [[reqRow], [fareRow], [payment], partnerRows] = await Promise.all([
      db.select().from(rideRequests).where(eq(rideRequests.id, trip.rideRequestId)).limit(1),
      db.select().from(rideFares).where(eq(rideFares.rideTripId, trip.id)).limit(1),
      db
        .select()
        .from(ridePayments)
        .where(eq(ridePayments.rideTripId, trip.id))
        .orderBy(asc(ridePayments.createdAt))
        .limit(1),
      trip.partnerId
        ? db
            .select({ fullName: mobilityPartnerProfiles.fullName })
            .from(mobilityPartnerProfiles)
            .where(eq(mobilityPartnerProfiles.id, trip.partnerId))
            .limit(1)
        : Promise.resolve([]),
    ]);

    const partnerName = partnerRows[0]?.fullName ?? null;
    const baseFare = roundMoney(Number.parseFloat(fareRow?.baseFare ?? '0') || 0);
    const distanceFare = roundMoney(Number.parseFloat(fareRow?.distanceFare ?? '0') || 0);
    const timeFare = roundMoney(Number.parseFloat(fareRow?.timeFare ?? '0') || 0);
    const surgeMultiplier =
      Number.parseFloat(fareRow?.surgeMultiplier ?? reqRow?.surgeMultiplier ?? '1.00') || 1;
    const surgeFare = roundMoney(Number.parseFloat(fareRow?.surgeFare ?? '0') || 0);
    const waitTimeMinutes = fareRow?.waitTimeMinutes ?? trip.waitTimeMinutes ?? 0;
    const waitTimeFee = roundMoney(
      Number.parseFloat(fareRow?.waitTimeFee ?? fareRow?.waitingFare ?? '0') || 0,
    );
    const tollFee = roundMoney(Number.parseFloat(fareRow?.tollFee ?? trip.tollFee ?? '0') || 0);
    const discountAmount = roundMoney(
      Number.parseFloat(fareRow?.discountAmount ?? reqRow?.discountAmount ?? '0') || 0,
    );
    const tipAmount = roundMoney(
      Number.parseFloat(fareRow?.tipAmount ?? trip.tipAmount ?? '0') || 0,
    );
    const totalAmount = roundMoney(
      Number.parseFloat(fareRow?.totalFare ?? trip.finalFare ?? reqRow?.estimatedFare ?? '0') || 0,
    );

    const distanceKm = trip.actualDistanceKm ?? reqRow?.estimatedDistanceKm ?? 0;
    const durationMin = trip.actualDurationMin ?? reqRow?.estimatedDurationMin ?? 0;

    const rows: RideInvoiceReceiptData['rows'] = [
      { key: 'base', label: 'Base Fare', amount: baseFare },
      {
        key: 'distance',
        label: 'Distance Fare',
        amount: distanceFare,
        hint: `${distanceKm.toFixed(1)} km`,
      },
      {
        key: 'time',
        label: 'Ride Time Fare',
        amount: timeFare,
        hint: `${durationMin} min`,
      },
    ];

    if (surgeFare > 0 || surgeMultiplier > 1) {
      rows.push({
        key: 'surge',
        label: 'Peak Surge Pricing',
        amount: surgeFare,
        tone: 'fee',
        hint: `${surgeMultiplier.toFixed(2)}x`,
      });
    }
    if (waitTimeFee > 0) {
      rows.push({
        key: 'wait_time',
        label: 'Wait Time Fee',
        amount: waitTimeFee,
        tone: 'fee',
        hint: `${waitTimeMinutes} min`,
      });
    }
    if (tollFee > 0) {
      rows.push({
        key: 'toll',
        label: 'Toll Charges',
        amount: tollFee,
        tone: 'fee',
      });
    }
    if (discountAmount > 0) {
      rows.push({
        key: 'discount',
        label: reqRow?.couponCode ? `Promo (${reqRow.couponCode})` : 'Promo Discount',
        amount: discountAmount,
        tone: 'discount',
      });
    }
    if (tipAmount > 0) {
      rows.push({
        key: 'tip',
        label: 'Driver Tip',
        amount: tipAmount,
        tone: 'fee',
      });
    }

    return {
      invoiceNumber: `RIDE-${trip.id.slice(0, 8).toUpperCase()}`,
      orderNumber: trip.id.slice(0, 8).toUpperCase(),
      issuedAt: (trip.completedAt ?? trip.createdAt).toISOString(),
      sellerName: partnerName ? `AllGo Mobility · ${partnerName}` : 'AllGo Mobility',
      gstin: '29AABCA1234F1Z5',
      rows,
      totalAmount,
      currency: trip.currency,
      tripId: trip.id,
      paymentMethod: payment?.paymentMethod ?? reqRow?.paymentMethod ?? 'cash',
      paymentStatus: payment?.status ?? 'pending',
      breakdown: {
        baseFare,
        distanceFare,
        timeFare,
        surgeMultiplier,
        surgeFare,
        waitTimeMinutes,
        waitTimeFee,
        tollFee,
        discountAmount,
        tipAmount,
        totalAmount,
      },
    };
  }

  async reportLostItem(
    identity: AuthenticatedIdentity,
    tripId: string,
    body: z.infer<typeof reportRideLostItemSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const [trip] = await db.select().from(rideTrips).where(eq(rideTrips.id, tripId)).limit(1);
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }
    assertCustomerOwnership(identity, trip.customerId);

    const [claim] = await db
      .insert(rideLostItems)
      .values({
        tripId: trip.id,
        customerId: trip.customerId,
        category: body.category,
        description: body.description,
        photoUrls: body.photoUrls ?? [],
        status: 'reported',
      })
      .returning();

    if (trip.partnerId) {
      try {
        const [partner] = await db
          .select({ userId: mobilityPartnerProfiles.userId })
          .from(mobilityPartnerProfiles)
          .where(eq(mobilityPartnerProfiles.id, trip.partnerId))
          .limit(1);
        if (partner) {
          await this.realtime.notifyUser({
            userId: partner.userId,
            appId: APP_IDS.DRIVER,
            eventType: 'ride.lost_item_reported',
            title: 'Lost Item Reported',
            body: `Passenger reported a lost item (${body.category}) from a recent ride.`,
            payload: { tripId: trip.id, claimId: claim.id, category: body.category },
          });
        }
      } catch {
        // Non-fatal notification failure
      }
    }

    return claim;
  }
}
