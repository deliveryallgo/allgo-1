import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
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
  DELIVERY_STOP_STATUSES,
  DELIVERY_STOP_TYPES,
  ORDER_STATUSES,
  PARTNER_CAPABILITIES,
  RIDE_STATUSES,
  RIDE_HANDOFF_WINDOW_SECONDS,
  type DeliveryJobStatus,
} from '@org/constants';
import {
  and,
  asc,
  customerProfiles,
  deliveryAssignments,
  deliveryJobs,
  deliveryProofs,
  deliveryStops,
  deliveryTrackingEvents,
  desc,
  eq,
  getDb,
  inArray,
  mobilityPartnerProfiles,
  ne,
  orderBundles,
  orders,
  orderStatusHistory,
  partnerActiveJobs,
  partnerAvailability,
  partnerDocuments,
  partnerEarnings,
  partnerLocationUpdates,
  partnerPayouts,
  partnerRatings,
  partnerServiceCapabilities,
  partnerVehicleDocuments,
  partnerVehicles,
  rideTrips,
  sql,
  stores,
  userAppAccess,
} from '@org/database';
import { canTransitionDeliveryJob, isRideHandoffWindowActive } from '@org/domain';
import { assertPartnerOwnership } from '@org/permissions';
import type {
  AuthenticatedIdentity,
  PartnerDocumentSummary,
  PartnerPayoutSummary,
  PartnerRatingSummary,
} from '@org/types';
import { toMoneyString } from '@org/utils';
import { sendOtpSms } from '@org/notifications';
import {
  deliveryProofSchema,
  paginationQuerySchema,
  partnerAvailabilitySchema,
  partnerOnboardingSchema,
  requestPayoutSchema,
  uploadPartnerDocumentSchema,
} from '@org/validation';
import { z } from 'zod';
import { EventBusService } from '../events/event-bus.interface.js';
import { RealtimeService } from '../notifications/realtime.service.js';

const locationUpdateSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  heading: z.number().optional(),
  speedKmh: z.number().optional(),
  activeJobType: z.enum(['delivery', 'ride']).optional(),
  activeJobId: z.string().uuid().optional(),
});

const MAX_LOCATION_SPEED_KMH = 200;
const LOCATION_FRESHNESS_WINDOW_MS = 5 * 60_000;
const ACTIVE_DELIVERY_STATUSES = new Set<string>([
  DELIVERY_JOB_STATUSES.ACCEPTED,
  DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT,
  DELIVERY_JOB_STATUSES.PICKED_UP,
  DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
]);

const radians = (value: number) => (value * Math.PI) / 180;

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = radians(bLat - aLat);
  const dLng = radians(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
@Injectable()
export class PartnersService {
  private static readonly MAX_OTP_ATTEMPTS = 5;
  private static readonly OTP_TTL_MS = 30 * 60 * 1000;

  async generateDeliveryOtp(
    jobId: string,
    identity: AuthenticatedIdentity,
  ): Promise<{
    deliveryJobId: string;
    otpIssued: boolean;
    issued: boolean;
    expiresAt: string;
    maskedDestination: string;
    deliveryStatus: string;
  }> {
    const db = getDb();
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);
    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);
    if (
      !canTransitionDeliveryJob(job.status as DeliveryJobStatus, DELIVERY_JOB_STATUSES.DELIVERED)
    ) {
      throw new BadRequestException('Cannot issue delivery OTP from current job state');
    }
    const destinationPhone = job.recipientPhone?.trim();
    if (!destinationPhone) {
      throw new BadRequestException('Delivery recipient phone is unavailable');
    }

    // Invalidate any prior active OTPs for this job
    if (typeof db.update === 'function') {
      await db
        .update(deliveryTrackingEvents)
        .set({ status: 'delivery_otp_superseded' })
        .where(
          and(
            eq(deliveryTrackingEvents.deliveryJobId, jobId),
            eq(deliveryTrackingEvents.status, 'delivery_otp_issued'),
          ),
        );
    }

    const otp = String(randomInt(100000, 999999));
    const hash = createHash('sha256').update(`${jobId}:${otp}`).digest('hex');
    const expiresAt = new Date(Date.now() + PartnersService.OTP_TTL_MS).toISOString();

    await db.insert(deliveryTrackingEvents).values({
      deliveryJobId: jobId,
      status: 'delivery_otp_issued',
      note: JSON.stringify({ hash, expiresAt }),
    });

    const smsResult = await sendOtpSms(destinationPhone, otp);
    if (!smsResult.delivered) {
      throw new BadRequestException(smsResult.error ?? 'Failed to dispatch delivery OTP SMS');
    }

    const maskedDestination =
      destinationPhone.length <= 4
        ? '****'
        : `${destinationPhone.slice(0, 3)}******${destinationPhone.slice(-4)}`;

    return {
      deliveryJobId: jobId,
      otpIssued: true,
      issued: true,
      expiresAt,
      maskedDestination,
      deliveryStatus: smsResult.status,
    };
  }

  async verifyDeliveryOtp(jobId: string, submittedOtp: string): Promise<boolean> {
    const db = getDb();

    type VerificationResult =
      true | 'missing' | 'expired' | 'attempts_exceeded' | 'invalid' | 'consumed';
    const runVerification = async (tx: typeof db): Promise<VerificationResult> => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`delivery-otp:${jobId}`}))`);
      const issuedEvents = await tx
        .select()
        .from(deliveryTrackingEvents)
        .where(
          and(
            eq(deliveryTrackingEvents.deliveryJobId, jobId),
            eq(deliveryTrackingEvents.status, 'delivery_otp_issued'),
          ),
        )
        .orderBy(desc(deliveryTrackingEvents.createdAt))
        .limit(1);

      const issued = issuedEvents[0];
      if (!issued?.note) {
        return 'missing';
      }

      let parsed: { hash?: string; expiresAt?: string };
      try {
        parsed = JSON.parse(issued.note) as { hash?: string; expiresAt?: string };
      } catch {
        return 'missing';
      }

      const expiresAt = parsed.expiresAt ? new Date(parsed.expiresAt).getTime() : Number.NaN;
      if (!parsed.hash || !Number.isFinite(expiresAt)) {
        return 'missing';
      }
      if (Date.now() > expiresAt) {
        return 'expired';
      }

      const failedAttempts = await tx
        .select()
        .from(deliveryTrackingEvents)
        .where(
          and(
            eq(deliveryTrackingEvents.deliveryJobId, jobId),
            eq(deliveryTrackingEvents.status, 'delivery_otp_failed'),
          ),
        );

      if (failedAttempts.length >= PartnersService.MAX_OTP_ATTEMPTS) {
        return 'attempts_exceeded';
      }

      const submittedHash = createHash('sha256').update(`${jobId}:${submittedOtp}`).digest('hex');
      const expectedHash = Buffer.from(parsed.hash, 'hex');
      const actualHash = Buffer.from(submittedHash, 'hex');
      if (expectedHash.length !== actualHash.length || !timingSafeEqual(expectedHash, actualHash)) {
        await tx.insert(deliveryTrackingEvents).values({
          deliveryJobId: jobId,
          status: 'delivery_otp_failed',
          note: 'Invalid delivery OTP attempt',
        });
        return 'invalid';
      }

      // Atomically consume the OTP so concurrent requests cannot both succeed
      const [consumed] = await tx
        .update(deliveryTrackingEvents)
        .set({ status: 'delivery_otp_verified' })
        .where(
          and(
            eq(deliveryTrackingEvents.id, issued.id),
            eq(deliveryTrackingEvents.status, 'delivery_otp_issued'),
          ),
        )
        .returning({ id: deliveryTrackingEvents.id });
      if (!consumed) {
        return 'consumed';
      }

      return true;
    };

    const result = await db.transaction(async (tx) => runVerification(tx as unknown as typeof db));
    if (result === true) return true;
    if (result === 'attempts_exceeded') {
      throw new BadRequestException('Maximum delivery OTP verification attempts exceeded');
    }
    if (result === 'invalid') throw new BadRequestException('Invalid delivery OTP');
    throw new BadRequestException('Delivery OTP is missing or expired, or has already been used');
  }
  constructor(
    private readonly realtime: RealtimeService,
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  private async publishDeliveryStatusEvent(
    job: typeof deliveryJobs.$inferSelect,
    eventType: string,
    previousStatus: string | null,
  ): Promise<void> {
    if (!this.eventBus) return;
    try {
      if (!job.orderId && !job.bundleId) {
        this.eventBus.publish({
          entityType: 'parcel',
          entityId: job.id,
          eventType,
          status: job.status,
          previousStatus,
          payload: { deliveryJobId: job.id, partnerId: job.partnerId ?? null },
          audience: {
            customerIds: job.customerId ? [job.customerId] : [],
            partnerIds: job.partnerId ? [job.partnerId] : [],
            broadcastAdmins: true,
          },
        });
        return;
      }

      const db = getDb();
      const targetOrders = job.orderId
        ? await db.select().from(orders).where(eq(orders.id, job.orderId)).limit(1)
        : job.bundleId
          ? await db.select().from(orders).where(eq(orders.bundleId, job.bundleId))
          : [];

      for (const ord of targetOrders) {
        this.eventBus.publish({
          entityType: 'order',
          entityId: ord.id,
          eventType,
          status: ord.status,
          previousStatus,
          payload: {
            orderId: ord.id,
            orderNumber: ord.orderNumber,
            deliveryJobId: job.id,
            deliveryStatus: job.status,
          },
          audience: {
            customerIds: [ord.customerId],
            storeIds: [ord.storeId],
            merchantAccountIds: [ord.merchantAccountId],
            partnerIds: job.partnerId ? [job.partnerId] : [],
            broadcastAdmins: true,
          },
        });
      }
    } catch {
      // Non-fatal event stream publish
    }
  }

  getMyPartnerProfile(identity: AuthenticatedIdentity) {
    return identity.mobilityPartner;
  }

  async onboardPartner(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof partnerOnboardingSchema>,
  ) {
    if (!body.avatarUrl?.trim() || !body.vehicleImageUrl?.trim() || !body.documents?.length) {
      throw new BadRequestException(
        'Driver profile photo (avatarUrl), vehicle photo (vehicleImageUrl), and verification documents are required',
      );
    }
    const avatarUrl = body.avatarUrl.trim();
    const vehicleImageUrl = body.vehicleImageUrl.trim();
    const db = getDb();
    return db.transaction(async (tx) => {
      const [partner] = await tx
        .insert(mobilityPartnerProfiles)
        .values({
          userId: identity.userId,
          fullName: body.fullName,
          profileImageUrl: avatarUrl,
          city: body.city,
          serviceLatitude: body.serviceLatitude,
          serviceLongitude: body.serviceLongitude,
          verificationStatus: 'pending',
          status: 'active',
        })
        .onConflictDoUpdate({
          target: mobilityPartnerProfiles.userId,
          set: {
            fullName: body.fullName,
            profileImageUrl: avatarUrl,
            city: body.city,
            serviceLatitude: body.serviceLatitude,
            serviceLongitude: body.serviceLongitude,
            verificationStatus: sql`CASE WHEN ${mobilityPartnerProfiles.verificationStatus} = 'rejected' THEN 'pending' ELSE ${mobilityPartnerProfiles.verificationStatus} END`,
          },
        })
        .returning();

      await tx
        .insert(partnerServiceCapabilities)
        .values(
          body.capabilities.map((cap) => ({
            partnerId: partner.id,
            capability: cap,
            isApproved: false,
            isEnabled: true,
          })),
        )
        .onConflictDoNothing();

      const [vehicle] = await tx
        .insert(partnerVehicles)
        .values({
          partnerId: partner.id,
          vehicleType: body.vehicle.vehicleType,
          make: body.vehicle.make,
          model: body.vehicle.model,
          registrationNumber: body.vehicle.registrationNumber.toUpperCase(),
          color: body.vehicle.color ?? null,
          verificationStatus: 'pending',
        })
        .onConflictDoNothing()
        .returning();

      if (vehicle) {
        await tx.insert(partnerVehicleDocuments).values({
          vehicleId: vehicle.id,
          documentType: 'vehicle_photo',
          documentUrl: vehicleImageUrl,
          status: 'pending',
        });
      }

      await tx.insert(partnerDocuments).values(
        body.documents.map((doc) => ({
          partnerId: partner.id,
          documentType: doc.documentType,
          documentNumber: doc.documentNumber ?? null,
          documentUrl: doc.documentUrl.trim(),
          status: 'pending',
        })),
      );

      await tx
        .insert(partnerAvailability)
        .values({
          partnerId: partner.id,
          isOnline: false,
          activeCapability: body.capabilities[0],
          currentLatitude: body.serviceLatitude,
          currentLongitude: body.serviceLongitude,
        })
        .onConflictDoNothing();

      await tx
        .insert(userAppAccess)
        .values({
          userId: identity.userId,
          appId: APP_IDS.DRIVER,
          status: 'active',
          onboardingCompleted: true,
        })
        .onConflictDoUpdate({
          target: [userAppAccess.userId, userAppAccess.appId],
          set: { status: 'active', onboardingCompleted: true },
        });

      return { partner, vehicle };
    });
  }

  async updateAvailability(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof partnerAvailabilitySchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Complete partner onboarding first');
    }
    const db = getDb();
    const [partnerRow] = await db
      .select({
        verificationStatus: mobilityPartnerProfiles.verificationStatus,
        status: mobilityPartnerProfiles.status,
      })
      .from(mobilityPartnerProfiles)
      .where(eq(mobilityPartnerProfiles.id, identity.mobilityPartner.id))
      .limit(1);
    if (!partnerRow || partnerRow.status !== 'active') {
      throw new ForbiddenException('Partner account is not active');
    }
    if (body.isOnline && partnerRow.verificationStatus !== 'approved') {
      throw new ForbiddenException('Partner account must be approved by admin before going online');
    }
    const [updated] = await db
      .update(partnerAvailability)
      .set({
        isOnline: body.isOnline,
        ...(body.activeCapability ? { activeCapability: body.activeCapability } : {}),
        lastHeartbeatAt: new Date(),
      })
      .where(eq(partnerAvailability.partnerId, identity.mobilityPartner.id))
      .returning();

    return updated;
  }

  async recordLocation(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof locationUpdateSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    if (body.activeJobId && !body.activeJobType) {
      throw new BadRequestException('Active job type is required with active job ID');
    }
    if (
      body.speedKmh !== undefined &&
      (body.speedKmh < 0 || body.speedKmh > MAX_LOCATION_SPEED_KMH)
    ) {
      throw new BadRequestException('Reported location speed is invalid');
    }
    const db = getDb();
    const [partner] = await db
      .select({
        status: mobilityPartnerProfiles.status,
        verificationStatus: mobilityPartnerProfiles.verificationStatus,
        isOnline: partnerAvailability.isOnline,
        currentLatitude: partnerAvailability.currentLatitude,
        currentLongitude: partnerAvailability.currentLongitude,
        lastHeartbeatAt: partnerAvailability.lastHeartbeatAt,
      })
      .from(mobilityPartnerProfiles)
      .innerJoin(partnerAvailability, eq(partnerAvailability.partnerId, mobilityPartnerProfiles.id))
      .where(eq(mobilityPartnerProfiles.id, identity.mobilityPartner.id))
      .limit(1);

    if (!partner || partner.status !== 'active') {
      throw new ForbiddenException('Partner account is not active');
    }
    if (partner.verificationStatus !== 'approved') {
      throw new ForbiddenException('Partner account must be approved before updating location');
    }
    if (!partner.isOnline) {
      throw new ForbiddenException('Go online before updating your location');
    }

    if (body.activeJobId && body.activeJobType === 'delivery') {
      const [job] = await db
        .select({ status: deliveryJobs.status })
        .from(deliveryJobs)
        .where(
          and(
            eq(deliveryJobs.id, body.activeJobId),
            eq(deliveryJobs.partnerId, identity.mobilityPartner.id),
          ),
        )
        .limit(1);
      if (!job || !ACTIVE_DELIVERY_STATUSES.has(job.status)) {
        throw new ForbiddenException('Active delivery does not belong to this partner');
      }
    } else if (body.activeJobId && body.activeJobType === 'ride') {
      const [trip] = await db
        .select({ status: rideTrips.status })
        .from(rideTrips)
        .where(
          and(
            eq(rideTrips.id, body.activeJobId),
            eq(rideTrips.partnerId, identity.mobilityPartner.id),
          ),
        )
        .limit(1);
      if (!trip || trip.status === RIDE_STATUSES.COMPLETED || trip.status.startsWith('cancelled')) {
        throw new ForbiddenException('Active ride does not belong to this partner');
      }
    }

    if (
      partner.lastHeartbeatAt &&
      partner.currentLatitude !== null &&
      partner.currentLongitude !== null
    ) {
      const elapsedMs = Date.now() - partner.lastHeartbeatAt.getTime();
      if (elapsedMs > 0 && elapsedMs <= LOCATION_FRESHNESS_WINDOW_MS) {
        const observedSpeed =
          (distanceKm(
            partner.currentLatitude,
            partner.currentLongitude,
            body.latitude,
            body.longitude,
          ) /
            elapsedMs) *
          3_600_000;
        if (observedSpeed > MAX_LOCATION_SPEED_KMH) {
          throw new BadRequestException('Location update exceeds plausible travel speed');
        }
      }
    }

    await db
      .update(partnerAvailability)
      .set({
        currentLatitude: body.latitude,
        currentLongitude: body.longitude,
        lastHeartbeatAt: new Date(),
      })
      .where(eq(partnerAvailability.partnerId, identity.mobilityPartner.id));

    const [loc] = await db
      .insert(partnerLocationUpdates)
      .values({
        partnerId: identity.mobilityPartner.id,
        latitude: body.latitude,
        longitude: body.longitude,
        heading: body.heading ?? null,
        speedKmh: body.speedKmh ?? null,
        activeJobType: body.activeJobType ?? null,
        activeJobId: body.activeJobId ?? null,
      })
      .returning();

    // Push live driver coordinates to customers & merchants with active jobs/rides
    void this.broadcastDriverLocation(identity.mobilityPartner.id, {
      latitude: body.latitude,
      longitude: body.longitude,
      heading: body.heading ?? null,
      speedKmh: body.speedKmh ?? null,
    });

    return loc;
  }

  private async broadcastDriverLocation(
    partnerId: string,
    coords: {
      latitude: number;
      longitude: number;
      heading: number | null;
      speedKmh: number | null;
    },
  ): Promise<void> {
    try {
      const db = getDb();
      const activeJobs = await db
        .select()
        .from(deliveryJobs)
        .where(eq(deliveryJobs.partnerId, partnerId))
        .limit(10);

      await Promise.all(
        activeJobs.map(async (job) => {
          if (
            job.status === DELIVERY_JOB_STATUSES.ACCEPTED ||
            job.status === DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT ||
            job.status === DELIVERY_JOB_STATUSES.PICKED_UP ||
            job.status === DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER
          ) {
            const payload = {
              deliveryJobId: job.id,
              status: job.status,
              ...coords,
              updatedAt: new Date().toISOString(),
            };
            if (job.orderId) {
              await this.realtime.notifyOrderParties({
                orderId: job.orderId,
                eventType: 'driver.location_updated',
                customerTitle: 'Driver Location Updated',
                customerBody: 'Live location updated',
                merchantTitle: 'Driver Location Updated',
                merchantBody: 'Live location updated',
                payload,
                persist: false,
              });
            } else if (job.bundleId) {
              await this.realtime.notifyBundleParties({
                bundleId: job.bundleId,
                eventType: 'driver.location_updated',
                customerTitle: 'Driver Location Updated',
                customerBody: 'Live location updated',
                merchantTitle: 'Driver Location Updated',
                merchantBody: 'Live location updated',
                payload,
                persist: false,
              });
            }
          }
        }),
      );

      const activeTrips = await db
        .select({
          id: rideTrips.id,
          status: rideTrips.status,
          customerUserId: customerProfiles.userId,
        })
        .from(rideTrips)
        .innerJoin(customerProfiles, eq(rideTrips.customerId, customerProfiles.id))
        .where(eq(rideTrips.partnerId, partnerId))
        .limit(5);

      for (const trip of activeTrips) {
        if (trip.status !== 'completed' && !trip.status.startsWith('cancelled')) {
          this.realtime.emitToUser({
            userId: trip.customerUserId,
            appId: APP_IDS.CUSTOMER,
            eventType: 'driver.location_updated',
            title: 'Driver Location Updated',
            body: 'Live ride location updated',
            payload: {
              tripId: trip.id,
              status: trip.status,
              ...coords,
              updatedAt: new Date().toISOString(),
            },
          });
        }
      }
    } catch {
      // Non-fatal telemetry broadcast
    }
  }

  async listActiveDeliveries(identity: AuthenticatedIdentity) {
    if (!identity.mobilityPartner) {
      return [];
    }
    const db = getDb();
    const rows = await db
      .select()
      .from(deliveryJobs)
      .where(eq(deliveryJobs.partnerId, identity.mobilityPartner.id))
      .orderBy(desc(deliveryJobs.createdAt))
      .limit(20);
    const activeJobs = rows.filter(
      (j) =>
        j.status === DELIVERY_JOB_STATUSES.ACCEPTED ||
        j.status === DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT ||
        j.status === DELIVERY_JOB_STATUSES.PICKED_UP ||
        j.status === DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
    );
    const orderIds = Array.from(
      new Set(activeJobs.map((j) => j.orderId).filter((id): id is string => Boolean(id))),
    );
    if (orderIds.length === 0) {
      return activeJobs;
    }

    const linkedOrders = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        paymentMethod: orders.paymentMethod,
        totalAmount: orders.totalAmount,
        deliveryTip: orders.deliveryTip,
        cutleryRequested: orders.cutleryRequested,
        deliveryInstructions: orders.deliveryInstructions,
        recipientName: orders.recipientName,
        recipientPhone: orders.recipientPhone,
      })
      .from(orders)
      .where(inArray(orders.id, orderIds));

    const orderById = new Map(linkedOrders.map((o) => [o.id, o]));
    return activeJobs.map((job) => {
      const linked = job.orderId ? orderById.get(job.orderId) : undefined;
      if (!linked) return job;
      const codCollectAmount =
        linked.paymentMethod === 'cod' ? Number.parseFloat(linked.totalAmount) || 0 : 0;
      return Object.assign({}, job, {
        orderNumber: linked.orderNumber,
        paymentMethod: linked.paymentMethod,
        codCollectAmount,
        deliveryTip: linked.deliveryTip,
        cutleryRequested: linked.cutleryRequested,
        deliveryInstructions: Array.isArray(linked.deliveryInstructions)
          ? linked.deliveryInstructions
          : [],
        recipientName: linked.recipientName,
        recipientPhone: linked.recipientPhone,
      });
    });
  }

  async listAvailableDeliveries(identity: AuthenticatedIdentity) {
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
    const [deliveryCap] = await db
      .select({ id: partnerServiceCapabilities.id })
      .from(partnerServiceCapabilities)
      .where(
        and(
          eq(partnerServiceCapabilities.partnerId, identity.mobilityPartner.id),
          eq(partnerServiceCapabilities.capability, PARTNER_CAPABILITIES.DELIVERY),
          eq(partnerServiceCapabilities.isEnabled, true),
        ),
      )
      .limit(1);
    if (!deliveryCap) {
      return [];
    }

    const declinedRows = await db
      .select({ deliveryJobId: deliveryAssignments.deliveryJobId })
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.partnerId, identity.mobilityPartner.id),
          eq(deliveryAssignments.status, 'declined'),
        ),
      );
    const declinedIds = new Set(declinedRows.map((r) => r.deliveryJobId));

    const openJobs = await db
      .select()
      .from(deliveryJobs)
      .where(eq(deliveryJobs.status, DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT))
      .orderBy(desc(deliveryJobs.createdAt))
      .limit(40);

    return openJobs
      .filter((j) => !declinedIds.has(j.id))
      .slice(0, 25)
      .map((job) => ({
        id: job.id,
        orderId: job.orderId ?? job.bundleId ?? job.id,
        status: job.status,
        estimatedDistanceKm: job.estimatedDistanceKm,
        payoutAmount: job.payoutAmount,
        currency: job.currency,
      }));
  }

  async declineDeliveryJob(identity: AuthenticatedIdentity, jobId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);
    if (!job) {
      throw new NotFoundException('Delivery job not found');
    }
    const [existing] = await db
      .select({ id: deliveryAssignments.id })
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.deliveryJobId, job.id),
          eq(deliveryAssignments.partnerId, identity.mobilityPartner.id),
          eq(deliveryAssignments.status, 'declined'),
        ),
      )
      .limit(1);
    if (!existing) {
      await db.insert(deliveryAssignments).values({
        deliveryJobId: job.id,
        partnerId: identity.mobilityPartner.id,
        status: 'declined',
        respondedAt: new Date(),
      });
    }
    return { declined: true, deliveryJobId: job.id };
  }

  async acceptDeliveryJob(identity: AuthenticatedIdentity, jobId: string) {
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
    const [deliveryCap] = await db
      .select({ id: partnerServiceCapabilities.id })
      .from(partnerServiceCapabilities)
      .where(
        and(
          eq(partnerServiceCapabilities.partnerId, partnerId),
          eq(partnerServiceCapabilities.capability, PARTNER_CAPABILITIES.DELIVERY),
          eq(partnerServiceCapabilities.isEnabled, true),
        ),
      )
      .limit(1);
    if (!deliveryCap) {
      throw new ForbiddenException('Delivery capability is not enabled for this partner');
    }

    return db
      .transaction(async (tx) => {
        const claimRes = await tx.execute(
          sql`SELECT claim_partner(${partnerId}::uuid, 'delivery', ${jobId}::uuid) AS ok`,
        );
        const claimed = Boolean((claimRes.rows?.[0] as { ok?: boolean } | undefined)?.ok);
        if (!claimed) {
          throw new BadRequestException(
            'You are currently busy on another ride or at max concurrent deliveries',
          );
        }

        const [job] = await tx
          .update(deliveryJobs)
          .set({
            partnerId,
            status: DELIVERY_JOB_STATUSES.ACCEPTED,
          })
          .where(
            and(
              eq(deliveryJobs.id, jobId),
              eq(deliveryJobs.status, DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT),
            ),
          )
          .returning();

        if (!job) {
          throw new BadRequestException('Delivery job is no longer available');
        }

        await tx.insert(deliveryAssignments).values({
          deliveryJobId: job.id,
          partnerId,
          status: 'accepted',
          respondedAt: new Date(),
        });

        if (job.orderId) {
          await tx
            .update(orders)
            .set({ status: ORDER_STATUSES.PARTNER_ASSIGNED })
            .where(eq(orders.id, job.orderId));

          await tx.insert(orderStatusHistory).values({
            orderId: job.orderId,
            fromStatus: ORDER_STATUSES.READY_FOR_PICKUP,
            toStatus: ORDER_STATUSES.PARTNER_ASSIGNED,
            changedByUserId: identity.userId,
          });
        } else if (job.bundleId) {
          await tx
            .update(orders)
            .set({ status: ORDER_STATUSES.PARTNER_ASSIGNED })
            .where(eq(orders.bundleId, job.bundleId));
        }

        await tx.insert(deliveryTrackingEvents).values({
          deliveryJobId: job.id,
          status: DELIVERY_JOB_STATUSES.ACCEPTED,
          note: 'Partner accepted delivery job',
        });

        return job;
      })
      .then(async (job) => {
        const driverName = identity.mobilityPartner?.fullName ?? 'Your AllGo partner';
        if (job.orderId) {
          await this.realtime.notifyOrderParties({
            orderId: job.orderId,
            eventType: 'delivery.accepted',
            customerTitle: 'Driver Assigned',
            customerBody: `${driverName} is heading to the store to pick up your order.`,
            merchantTitle: 'Driver Assigned',
            merchantBody: `${driverName} accepted pickup for order #${job.orderId.slice(0, 8)}.`,
            payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.ACCEPTED },
          });
        } else if (job.bundleId) {
          await this.realtime.notifyBundleParties({
            bundleId: job.bundleId,
            eventType: 'delivery.accepted',
            customerTitle: 'Driver Assigned',
            customerBody: `${driverName} is heading to pick up your bundled order.`,
            merchantTitle: 'Driver Assigned',
            merchantBody: `${driverName} accepted bundled pickup.`,
            payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.ACCEPTED },
          });
        }
        await this.publishDeliveryStatusEvent(
          job,
          job.orderId || job.bundleId ? 'order.status_changed' : 'parcel.status_changed',
          DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT,
        );
        return job;
      });
  }

  async arrivedAtMerchant(identity: AuthenticatedIdentity, jobId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);
    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);

    if (
      !canTransitionDeliveryJob(
        job.status as DeliveryJobStatus,
        DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT,
      )
    ) {
      throw new BadRequestException('Cannot mark arrived at merchant from current state');
    }

    const [updated] = await db
      .update(deliveryJobs)
      .set({ status: DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT })
      .where(eq(deliveryJobs.id, job.id))
      .returning();

    await db.insert(deliveryTrackingEvents).values({
      deliveryJobId: job.id,
      status: DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT,
      note: 'Partner arrived at store for pickup',
    });

    const driverName = identity.mobilityPartner.fullName;
    if (job.orderId) {
      await this.realtime.notifyOrderParties({
        orderId: job.orderId,
        eventType: 'delivery.arrived_at_merchant',
        customerTitle: 'Driver at Store',
        customerBody: `${driverName} arrived at the store to collect your order.`,
        merchantTitle: 'Driver Arrived for Pickup',
        merchantBody: `${driverName} is at your store to pick up order #${job.orderId.slice(0, 8)}.`,
        payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT },
      });
    } else if (job.bundleId) {
      await this.realtime.notifyBundleParties({
        bundleId: job.bundleId,
        eventType: 'delivery.arrived_at_merchant',
        customerTitle: 'Driver at Store',
        customerBody: `${driverName} arrived at the store for your bundle.`,
        merchantTitle: 'Driver Arrived for Bundle Pickup',
        merchantBody: `${driverName} arrived at your store for bundled pickup.`,
        payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT },
      });
    }

    await this.publishDeliveryStatusEvent(
      updated,
      updated.orderId || updated.bundleId ? 'order.status_changed' : 'parcel.status_changed',
      job.status,
    );

    return updated;
  }

  async pickupDeliveryJob(identity: AuthenticatedIdentity, jobId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);

    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);

    if (
      !canTransitionDeliveryJob(job.status as DeliveryJobStatus, DELIVERY_JOB_STATUSES.PICKED_UP)
    ) {
      throw new BadRequestException('Cannot mark job picked up from current state');
    }

    return db
      .transaction(async (tx) => {
        const [updated] = await tx
          .update(deliveryJobs)
          .set({
            status: DELIVERY_JOB_STATUSES.PICKED_UP,
            pickedUpAt: new Date(),
          })
          .where(eq(deliveryJobs.id, job.id))
          .returning();

        if (job.orderId) {
          await tx
            .update(orders)
            .set({ status: ORDER_STATUSES.PICKED_UP })
            .where(eq(orders.id, job.orderId));

          await tx.insert(orderStatusHistory).values({
            orderId: job.orderId,
            fromStatus: ORDER_STATUSES.PARTNER_ASSIGNED,
            toStatus: ORDER_STATUSES.PICKED_UP,
            changedByUserId: identity.userId,
          });
        } else if (job.bundleId) {
          await tx
            .update(orders)
            .set({ status: ORDER_STATUSES.PICKED_UP })
            .where(eq(orders.bundleId, job.bundleId));
        }

        await tx.insert(deliveryTrackingEvents).values({
          deliveryJobId: job.id,
          status: DELIVERY_JOB_STATUSES.PICKED_UP,
          note: 'Partner picked up delivery job',
        });

        return updated;
      })
      .then(async (updated) => {
        const driverName = identity.mobilityPartner?.fullName ?? 'Your AllGo partner';
        if (job.orderId) {
          await this.realtime.notifyOrderParties({
            orderId: job.orderId,
            eventType: 'delivery.picked_up',
            customerTitle: 'Order Picked Up',
            customerBody: `${driverName} picked up your order and is on the way!`,
            merchantTitle: 'Order Picked Up',
            merchantBody: `${driverName} picked up order #${job.orderId.slice(0, 8)}.`,
            payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.PICKED_UP },
          });
        } else if (job.bundleId) {
          await this.realtime.notifyBundleParties({
            bundleId: job.bundleId,
            eventType: 'delivery.picked_up',
            customerTitle: 'Bundle Picked Up',
            customerBody: `${driverName} picked up your bundled orders and is heading to you!`,
            merchantTitle: 'Bundle Picked Up',
            merchantBody: `${driverName} picked up bundled order.`,
            payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.PICKED_UP },
          });
        }
        await this.publishDeliveryStatusEvent(
          updated,
          updated.orderId || updated.bundleId ? 'order.status_changed' : 'parcel.status_changed',
          job.status,
        );
        return updated;
      });
  }

  async arrivedAtCustomer(identity: AuthenticatedIdentity, jobId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);
    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);

    if (
      !canTransitionDeliveryJob(
        job.status as DeliveryJobStatus,
        DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
      )
    ) {
      throw new BadRequestException('Cannot mark arrived at customer from current state');
    }

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(deliveryJobs)
        .set({ status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER })
        .where(eq(deliveryJobs.id, job.id))
        .returning();

      if (job.orderId) {
        await tx
          .update(orders)
          .set({ status: ORDER_STATUSES.IN_TRANSIT })
          .where(eq(orders.id, job.orderId));
      } else if (job.bundleId) {
        await tx
          .update(orders)
          .set({ status: ORDER_STATUSES.IN_TRANSIT })
          .where(eq(orders.bundleId, job.bundleId));
      }

      await tx.insert(deliveryTrackingEvents).values({
        deliveryJobId: job.id,
        status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
        note: 'Partner arrived at customer dropoff',
      });

      return row;
    });

    const driverName = identity.mobilityPartner.fullName;
    if (job.orderId) {
      await this.realtime.notifyOrderParties({
        orderId: job.orderId,
        eventType: 'delivery.arrived_at_customer',
        customerTitle: 'Driver Has Arrived',
        customerBody: `${driverName} has arrived at your drop-off location.`,
        payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER },
      });
    } else if (job.bundleId) {
      await this.realtime.notifyBundleParties({
        bundleId: job.bundleId,
        eventType: 'delivery.arrived_at_customer',
        customerTitle: 'Driver Has Arrived',
        customerBody: `${driverName} has arrived with your bundled delivery.`,
        payload: { deliveryJobId: job.id, status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER },
      });
    }

    await this.publishDeliveryStatusEvent(
      updated,
      updated.orderId || updated.bundleId ? 'order.status_changed' : 'parcel.status_changed',
      job.status,
    );

    return updated;
  }

  async completeDeliveryJob(
    identity: AuthenticatedIdentity,
    jobId: string,

    body: z.infer<typeof deliveryProofSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);

    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);

    if (
      !canTransitionDeliveryJob(job.status as DeliveryJobStatus, DELIVERY_JOB_STATUSES.DELIVERED)
    ) {
      throw new BadRequestException('Cannot mark job delivered from current state');
    }

    if (!body.photoUrl && !body.recipientName) {
      throw new BadRequestException('Delivery proof photo or recipient name is required');
    }

    const submittedOtp = body.otpCode?.trim() || body.otpVerified?.trim();
    let verifiedOtp: string | null = null;
    if (submittedOtp && submittedOtp.length > 0) {
      const ok = await this.verifyDeliveryOtp(job.id, submittedOtp);
      verifiedOtp = String(ok);
    } else {
      const issuedEvents = await db
        .select()
        .from(deliveryTrackingEvents)
        .where(
          and(
            eq(deliveryTrackingEvents.deliveryJobId, job.id),
            eq(deliveryTrackingEvents.status, 'delivery_otp_issued'),
          ),
        )
        .limit(1);
      if (issuedEvents.length > 0) {
        throw new BadRequestException('Delivery OTP is required to complete this delivery');
      }
    }

    const [rideCap] = await db
      .select()
      .from(partnerServiceCapabilities)
      .where(
        and(
          eq(partnerServiceCapabilities.partnerId, job.partnerId),
          eq(partnerServiceCapabilities.capability, PARTNER_CAPABILITIES.RIDE),
          eq(partnerServiceCapabilities.isEnabled, true),
        ),
      )
      .limit(1);

    const now = new Date();
    const rideHandoffEligible = Boolean(rideCap);
    const rideHandoffExpiresAt = rideHandoffEligible
      ? new Date(now.getTime() + RIDE_HANDOFF_WINDOW_SECONDS * 1000)
      : null;

    return db
      .transaction(async (tx) => {
        const [updated] = await tx
          .update(deliveryJobs)
          .set({
            status: DELIVERY_JOB_STATUSES.DELIVERED,
            deliveredAt: now,
            rideHandoffEligible,
            rideHandoffExpiresAt,
          })
          .where(and(eq(deliveryJobs.id, job.id), eq(deliveryJobs.status, job.status)))
          .returning();

        if (!updated) {
          throw new BadRequestException('Delivery job was already completed or updated');
        }

        await tx.insert(deliveryProofs).values({
          deliveryJobId: job.id,
          recipientName: body.recipientName ?? null,
          photoUrl: body.photoUrl ?? null,
          otpVerified: verifiedOtp,
          notes: body.notes ?? null,
        });

        if (job.orderId) {
          await tx
            .update(orders)
            .set({ status: ORDER_STATUSES.DELIVERED })
            .where(eq(orders.id, job.orderId));

          await tx.insert(orderStatusHistory).values({
            orderId: job.orderId,
            fromStatus: ORDER_STATUSES.PICKED_UP,
            toStatus: ORDER_STATUSES.DELIVERED,
            changedByUserId: identity.userId,
          });
        } else if (job.bundleId) {
          const bundleOrders = await tx
            .update(orders)
            .set({ status: ORDER_STATUSES.DELIVERED })
            .where(eq(orders.bundleId, job.bundleId))
            .returning({ id: orders.id });

          await tx
            .update(orderBundles)
            .set({ status: ORDER_STATUSES.DELIVERED })
            .where(eq(orderBundles.id, job.bundleId));

          if (bundleOrders.length > 0) {
            await tx.insert(orderStatusHistory).values(
              bundleOrders.map((bo) => ({
                orderId: bo.id,
                fromStatus: ORDER_STATUSES.PICKED_UP,
                toStatus: ORDER_STATUSES.DELIVERED,
                changedByUserId: identity.userId,
              })),
            );
          }
        }

        await tx
          .update(deliveryStops)
          .set({ status: DELIVERY_STOP_STATUSES.COMPLETED, completedAt: now })
          .where(
            and(
              eq(deliveryStops.deliveryJobId, job.id),
              eq(deliveryStops.stopType, DELIVERY_STOP_TYPES.DROPOFF),
            ),
          );

        await tx.insert(deliveryTrackingEvents).values({
          deliveryJobId: job.id,
          status: DELIVERY_JOB_STATUSES.DELIVERED,
          note: body.notes ?? 'Delivery completed',
        });

        await tx.insert(partnerEarnings).values({
          partnerId: job.partnerId!,
          sourceType: 'delivery',
          sourceId: job.id,
          grossAmount: job.payoutAmount,
          platformCommission: '0.00',
          netAmount: job.payoutAmount,
          currency: job.currency,
        });

        await tx
          .delete(partnerActiveJobs)
          .where(
            and(
              eq(partnerActiveJobs.jobType, 'delivery'),
              eq(partnerActiveJobs.jobId, job.id),
            ),
          );

        return updated;
      })
      .then(async (updated) => {
        if (job.orderId) {
          await this.realtime.notifyOrderParties({
            orderId: job.orderId,
            eventType: 'delivery.delivered',
            customerTitle: 'Order Delivered!',
            customerBody: rideHandoffEligible
              ? 'Your order has been delivered. Need a ride with the same driver? Tap within 3 mins!'
              : 'Your AllGo order has been delivered. Enjoy!',
            merchantTitle: 'Order Delivered',
            merchantBody: `Order #${job.orderId.slice(0, 8)} was delivered successfully.`,
            payload: {
              deliveryJobId: job.id,
              status: DELIVERY_JOB_STATUSES.DELIVERED,
              rideHandoffEligible,
              rideHandoffExpiresAt: rideHandoffExpiresAt?.toISOString() ?? null,
            },
          });
        } else if (job.bundleId) {
          await this.realtime.notifyBundleParties({
            bundleId: job.bundleId,
            eventType: 'delivery.delivered',
            customerTitle: 'Bundled Order Delivered!',
            customerBody: 'All items in your bundled delivery have arrived.',
            merchantTitle: 'Bundled Order Delivered',
            merchantBody: 'Bundled order was delivered successfully.',
            payload: {
              deliveryJobId: job.id,
              status: DELIVERY_JOB_STATUSES.DELIVERED,
              rideHandoffEligible,
              rideHandoffExpiresAt: rideHandoffExpiresAt?.toISOString() ?? null,
            },
          });
        }
        await this.publishDeliveryStatusEvent(
          updated,
          updated.orderId || updated.bundleId ? 'order.status_changed' : 'parcel.status_changed',
          job.status,
        );
        return updated;
      });
  }

  async listDeliveryStops(identity: AuthenticatedIdentity, jobId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);
    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);

    const rows = await db
      .select({
        stop: deliveryStops,
        storeName: stores.name,
      })
      .from(deliveryStops)
      .leftJoin(stores, eq(deliveryStops.storeId, stores.id))
      .where(eq(deliveryStops.deliveryJobId, job.id))
      .orderBy(asc(deliveryStops.sequence));

    return rows.map(({ stop, storeName }) =>
      Object.assign({}, stop, {
        stopSequence: stop.sequence,
        storeName: storeName ?? stop.addressLabel,
        orderType: stop.stopType,
      }),
    );
  }

  async completeDeliveryStop(identity: AuthenticatedIdentity, jobId: string, stopId: string) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);
    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);

    const activeJobStatuses: DeliveryJobStatus[] = [
      DELIVERY_JOB_STATUSES.ACCEPTED,
      DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT,
      DELIVERY_JOB_STATUSES.PICKED_UP,
      DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
    ];
    if (!activeJobStatuses.includes(job.status as DeliveryJobStatus)) {
      throw new BadRequestException('Delivery job is not in an active state for stop completion');
    }

    const [stop] = await db
      .select()
      .from(deliveryStops)
      .where(and(eq(deliveryStops.id, stopId), eq(deliveryStops.deliveryJobId, job.id)))
      .limit(1);
    if (!stop) {
      throw new NotFoundException('Delivery stop not found');
    }
    if (stop.status === DELIVERY_STOP_STATUSES.COMPLETED) {
      throw new BadRequestException('Delivery stop is already completed');
    }
    if (stop.status !== DELIVERY_STOP_STATUSES.PENDING) {
      throw new BadRequestException('Delivery stop cannot be completed from its current state');
    }

    const now = new Date();
    return db
      .transaction(async (tx) => {
        const jobStops = await tx
          .select()
          .from(deliveryStops)
          .where(eq(deliveryStops.deliveryJobId, job.id))
          .orderBy(asc(deliveryStops.sequence));

        const hasIncompletePriorStop = jobStops.some(
          (s) => s.sequence < stop.sequence && s.status !== DELIVERY_STOP_STATUSES.COMPLETED,
        );
        if (hasIncompletePriorStop) {
          throw new BadRequestException('Previous delivery stops must be completed first');
        }

        const [updatedStop] = await tx
          .update(deliveryStops)
          .set({
            status: DELIVERY_STOP_STATUSES.COMPLETED,
            completedAt: now,
          })
          .where(
            and(
              eq(deliveryStops.id, stop.id),
              eq(deliveryStops.deliveryJobId, job.id),
              eq(deliveryStops.status, DELIVERY_STOP_STATUSES.PENDING),
            ),
          )
          .returning();

        if (!updatedStop) {
          throw new BadRequestException('Delivery stop has already been completed or updated');
        }

        if (stop.stopType === DELIVERY_STOP_TYPES.PICKUP && stop.orderId) {
          const [updatedOrder] = await tx
            .update(orders)
            .set({ status: ORDER_STATUSES.PICKED_UP })
            .where(and(eq(orders.id, stop.orderId), ne(orders.status, ORDER_STATUSES.PICKED_UP)))
            .returning();

          if (updatedOrder) {
            await tx.insert(orderStatusHistory).values({
              orderId: stop.orderId,
              fromStatus: ORDER_STATUSES.PARTNER_ASSIGNED,
              toStatus: ORDER_STATUSES.PICKED_UP,
              changedByUserId: identity.userId,
            });
          }
        }

        const allPickupsDone = jobStops
          .filter((s) => s.stopType === DELIVERY_STOP_TYPES.PICKUP)
          .every((s) => s.id === stop.id || s.status === DELIVERY_STOP_STATUSES.COMPLETED);

        if (
          allPickupsDone &&
          (job.status === DELIVERY_JOB_STATUSES.ACCEPTED ||
            job.status === DELIVERY_JOB_STATUSES.ARRIVED_AT_MERCHANT)
        ) {
          await tx
            .update(deliveryJobs)
            .set({ status: DELIVERY_JOB_STATUSES.PICKED_UP, pickedUpAt: now })
            .where(and(eq(deliveryJobs.id, job.id), eq(deliveryJobs.status, job.status)));
        }

        return updatedStop;
      })
      .then(async (updatedStop) => {
        if (stop.orderId) {
          await this.realtime.notifyOrderParties({
            orderId: stop.orderId,
            eventType: 'delivery.stop_completed',
            customerTitle:
              stop.stopType === DELIVERY_STOP_TYPES.PICKUP
                ? 'Store Pickup Completed'
                : 'Stop Completed',
            customerBody:
              stop.stopType === DELIVERY_STOP_TYPES.PICKUP
                ? 'Your order has been picked up as part of your bundled delivery.'
                : 'Your delivery stop is complete.',
            merchantTitle: 'Pickup Completed',
            merchantBody: `Driver completed pickup for order #${stop.orderId.slice(0, 8)}.`,
            payload: { deliveryJobId: job.id, stopId: stop.id, stopType: stop.stopType },
          });
        }
        return updatedStop;
      });
  }

  async getRideHandoffEligibility(identity: AuthenticatedIdentity, jobId: string) {
    const db = getDb();
    const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.id, jobId)).limit(1);
    if (!job) {
      throw new NotFoundException('Delivery job not found');
    }

    const isAssignedPartner = Boolean(
      job.partnerId && identity.mobilityPartner?.id === job.partnerId,
    );
    let isOwningCustomer = false;
    if (identity.customerProfile) {
      if (job.orderId) {
        const [ord] = await db.select().from(orders).where(eq(orders.id, job.orderId)).limit(1);
        isOwningCustomer = Boolean(ord && ord.customerId === identity.customerProfile.id);
      } else if (job.bundleId) {
        const [bnd] = await db
          .select()
          .from(orderBundles)
          .where(eq(orderBundles.id, job.bundleId))
          .limit(1);
        isOwningCustomer = Boolean(bnd && bnd.customerId === identity.customerProfile.id);
      } else if (job.customerId) {
        isOwningCustomer = job.customerId === identity.customerProfile.id;
      }
    }
    if (!isAssignedPartner && !isOwningCustomer) {
      throw new NotFoundException('Delivery job not found');
    }

    const now = new Date();
    const active =
      job.status === DELIVERY_JOB_STATUSES.DELIVERED &&
      job.rideHandoffEligible &&
      isRideHandoffWindowActive(job.rideHandoffExpiresAt, now);

    const remainingSeconds =
      active && job.rideHandoffExpiresAt
        ? Math.max(0, Math.floor((job.rideHandoffExpiresAt.getTime() - now.getTime()) / 1000))
        : 0;

    return {
      deliveryJobId: job.id,
      eligible: active,
      partnerId: active ? job.partnerId : null,
      expiresAt: job.rideHandoffExpiresAt ? job.rideHandoffExpiresAt.toISOString() : null,
      remainingSeconds,
      pickupLatitude: job.dropoffLatitude,
      pickupLongitude: job.dropoffLongitude,
    };
  }

  async listEarnings(identity: AuthenticatedIdentity) {
    if (!identity.mobilityPartner) {
      return [];
    }
    const db = getDb();
    return db
      .select()
      .from(partnerEarnings)
      .where(eq(partnerEarnings.partnerId, identity.mobilityPartner.id))
      .orderBy(desc(partnerEarnings.createdAt))
      .limit(50);
  }

  async getEarningsSummary(identity: AuthenticatedIdentity) {
    if (!identity.mobilityPartner) {
      return {
        todayTotal: '0.00',
        weekTotal: '0.00',
        totalEarnings: '0.00',
        totalPayouts: '0.00',
        availableBalance: '0.00',
        currency: 'INR',
        items: [],
      };
    }
    const db = getDb();
    const partnerId = identity.mobilityPartner.id;

    const [items, allEarnings, allPayouts] = await Promise.all([
      db
        .select()
        .from(partnerEarnings)
        .where(eq(partnerEarnings.partnerId, partnerId))
        .orderBy(desc(partnerEarnings.createdAt))
        .limit(50),
      db
        .select({
          netAmount: partnerEarnings.netAmount,
          currency: partnerEarnings.currency,
          createdAt: partnerEarnings.createdAt,
        })
        .from(partnerEarnings)
        .where(eq(partnerEarnings.partnerId, partnerId)),
      db
        .select({
          amount: partnerPayouts.amount,
          status: partnerPayouts.status,
        })
        .from(partnerPayouts)
        .where(and(eq(partnerPayouts.partnerId, partnerId), ne(partnerPayouts.status, 'failed'))),
    ]);

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfWeek = new Date(startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);

    let todaySum = 0;
    let weekSum = 0;
    let totalEarned = 0;
    let currency = 'INR';

    for (const row of allEarnings) {
      const amt = Number.parseFloat(row.netAmount) || 0;
      totalEarned += amt;
      if (row.currency) currency = row.currency;
      if (row.createdAt >= startOfToday) todaySum += amt;
      if (row.createdAt >= startOfWeek) weekSum += amt;
    }

    const totalPayouts = allPayouts.reduce((sum, p) => sum + (Number.parseFloat(p.amount) || 0), 0);
    const availableBalance = Math.max(0, totalEarned - totalPayouts);

    return {
      todayTotal: toMoneyString(todaySum),
      weekTotal: toMoneyString(weekSum),
      totalEarnings: toMoneyString(totalEarned),
      totalPayouts: toMoneyString(totalPayouts),
      availableBalance: toMoneyString(availableBalance),
      currency,
      items,
    };
  }

  async uploadDocument(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof uploadPartnerDocumentSchema>,
  ): Promise<PartnerDocumentSummary> {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [doc] = await db
      .insert(partnerDocuments)
      .values({
        partnerId: identity.mobilityPartner.id,
        documentType: body.documentType,
        documentNumber: body.documentNumber ?? null,
        documentUrl: body.documentUrl,
        status: 'pending',
      })
      .returning();

    return {
      id: doc.id,
      partnerId: doc.partnerId,
      documentType: doc.documentType,
      documentNumber: doc.documentNumber,
      documentUrl: doc.documentUrl,
      status: doc.status,
      createdAt: doc.createdAt.toISOString(),
    };
  }

  async listPayouts(
    identity: AuthenticatedIdentity,

    query: z.infer<typeof paginationQuerySchema>,
  ): Promise<PartnerPayoutSummary[]> {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const rows = await db
      .select()
      .from(partnerPayouts)
      .where(eq(partnerPayouts.partnerId, identity.mobilityPartner.id))
      .orderBy(desc(partnerPayouts.createdAt))
      .limit(query.limit)
      .offset((query.page - 1) * query.limit);

    return rows.map((row) => ({
      id: row.id,
      partnerId: row.partnerId,
      amount: row.amount,
      currency: row.currency,
      status: row.status,
      referenceNumber: row.referenceNumber,
      processedAt: row.processedAt ? row.processedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async requestPayout(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof requestPayoutSchema>,
  ): Promise<PartnerPayoutSummary> {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    if (identity.mobilityPartner.verificationStatus !== 'approved') {
      throw new BadRequestException('Partner account must be approved by admin');
    }
    const partnerId = identity.mobilityPartner.id;
    const db = getDb();
    const payout = await db.transaction(async (tx) => {
      // Serialize concurrent payout requests per partner via advisory transaction lock
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${partnerId}))`);

      const [partnerRow] = await tx
        .select({ status: mobilityPartnerProfiles.status })
        .from(mobilityPartnerProfiles)
        .where(eq(mobilityPartnerProfiles.id, partnerId))
        .limit(1);
      if (!partnerRow || partnerRow.status !== 'active') {
        throw new ForbiddenException('Partner account is not active');
      }

      const [earnedRow] = await tx
        .select({
          total: sql<string>`COALESCE(SUM(${partnerEarnings.netAmount}), 0)`,
        })
        .from(partnerEarnings)
        .where(eq(partnerEarnings.partnerId, partnerId));

      const [paidRow] = await tx
        .select({
          total: sql<string>`COALESCE(SUM(${partnerPayouts.amount}), 0)`,
        })
        .from(partnerPayouts)
        .where(and(eq(partnerPayouts.partnerId, partnerId), ne(partnerPayouts.status, 'failed')));

      const totalEarned = Number.parseFloat(earnedRow?.total ?? '0') || 0;
      const totalCommitted = Number.parseFloat(paidRow?.total ?? '0') || 0;
      const availableBalance = Math.max(0, Math.round((totalEarned - totalCommitted) * 100) / 100);

      if (body.amount > availableBalance) {
        throw new BadRequestException(
          `Requested payout exceeds available balance (${toMoneyString(availableBalance)} ${body.currency ?? 'INR'})`,
        );
      }

      const [created] = await tx
        .insert(partnerPayouts)
        .values({
          partnerId,
          amount: toMoneyString(body.amount),
          currency: body.currency ?? 'INR',
          status: 'pending',
        })
        .returning();

      return created;
    });

    return {
      id: payout.id,
      partnerId: payout.partnerId,
      amount: payout.amount,
      currency: payout.currency,
      status: payout.status,
      referenceNumber: payout.referenceNumber,
      processedAt: payout.processedAt ? payout.processedAt.toISOString() : null,
      createdAt: payout.createdAt.toISOString(),
    };
  }

  async listRatings(identity: AuthenticatedIdentity): Promise<PartnerRatingSummary[]> {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const rows = await db
      .select()
      .from(partnerRatings)
      .where(eq(partnerRatings.partnerId, identity.mobilityPartner.id))
      .orderBy(desc(partnerRatings.createdAt))
      .limit(50);

    return rows.map((row) => ({
      id: row.id,
      partnerId: row.partnerId,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      rating: row.rating,
      feedback: row.feedback,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async getCodLedger(identity: AuthenticatedIdentity) {
    const COD_FLOATING_CASH_LIMIT_INR = 5000;
    if (!identity.mobilityPartner) {
      return {
        floatingCashAmount: 0,
        floatingCashLimit: COD_FLOATING_CASH_LIMIT_INR,
        limitExceeded: false,
        deliveredCodOrdersCount: 0,
        recentCodOrders: [],
        currency: 'INR',
      };
    }

    const db = getDb();
    const rows = await db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        totalAmount: orders.totalAmount,
        deliveredAt: deliveryJobs.deliveredAt,
      })
      .from(deliveryJobs)
      .innerJoin(orders, eq(deliveryJobs.orderId, orders.id))
      .where(
        and(
          eq(deliveryJobs.partnerId, identity.mobilityPartner.id),
          eq(deliveryJobs.status, DELIVERY_JOB_STATUSES.DELIVERED),
          eq(orders.paymentMethod, 'cod'),
        ),
      )
      .orderBy(desc(deliveryJobs.deliveredAt))
      .limit(50);

    const floatingCashAmount =
      Math.round(
        rows.reduce((sum, row) => sum + (Number.parseFloat(row.totalAmount) || 0), 0) * 100,
      ) / 100;

    return {
      floatingCashAmount,
      floatingCashLimit: COD_FLOATING_CASH_LIMIT_INR,
      limitExceeded: floatingCashAmount >= COD_FLOATING_CASH_LIMIT_INR,
      deliveredCodOrdersCount: rows.length,
      recentCodOrders: rows.map((row) => ({
        orderId: row.orderId,
        orderNumber: row.orderNumber,
        totalAmount: Number.parseFloat(row.totalAmount) || 0,
        deliveredAt:
          row.deliveredAt instanceof Date
            ? row.deliveredAt.toISOString()
            : (row.deliveredAt ?? null),
      })),
      currency: 'INR',
    };
  }
}
