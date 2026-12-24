import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { MERCHANT_VERTICALS, PARTNER_CAPABILITIES, VERIFICATION_STATUSES } from '@org/constants';
import {
  and,
  customerProfiles,
  desc,
  eq,
  getDb,
  gte,
  inArray,
  isNull,
  laundryBookingItems,
  laundryBookings,
  laundryClaims,
  laundryServices,
  lte,
  mobilityPartnerProfiles,
  ne,
  offers,
  or,
  partnerEarnings,
  partnerServiceCapabilities,
  pricingRules,
  sql,
  storeLocations,
  storeVerticals,
  stores,
} from '@org/database';
import { getServerEnv } from '@org/env';
import { createMockOrProviderPaymentIntent, refundGatewayPayment } from '@org/payments';
import {
  assertCustomerOwnership,
  assertMerchantAccess,
  assertPartnerOwnership,
  assertPlatformPermission,
} from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { formatPaiseAsInr, roundMoney, toMoneyString } from '@org/utils';
import {
  completeLaundryDriverLegSchema,
  createLaundryBookingSchema,
  createLaundryClaimSchema,
  createLaundryServiceSchema,
  intakeLaundryBookingSchema,
  rateLaundryBookingSchema,
  refundLaundryBookingSchema,
  rescheduleLaundryBookingSchema,
  respondLaundryIntakeSchema,
  updateLaundryBookingStatusSchema,
  updateLaundryServiceSchema,
} from '@org/validation';
import { z } from 'zod';
import { EventBusService } from '../events/event-bus.interface.js';
import { WalletService } from '../wallet/wallet.service.js';

@Injectable()
export class LaundryService {
  constructor(
    @Optional() private readonly eventBus?: EventBusService,
    @Optional() private readonly walletService?: WalletService,
  ) {}

  private hashHandoverOtp(bookingId: string, leg: 'pickup' | 'delivery', otp: string): string {
    return createHash('sha256').update(`${bookingId}:${leg}:${otp}`).digest('hex');
  }

  private sanitizeBookingForViewer<T extends typeof laundryBookings.$inferSelect>(booking: T) {
    const { pickupOtpHash, deliveryOtpHash, ...rest } = booking;
    return {
      ...rest,
      pickupOtpRequired: Boolean(pickupOtpHash),
      deliveryOtpRequired: Boolean(deliveryOtpHash),
    };
  }

  private publishLaundryEvent(
    booking: typeof laundryBookings.$inferSelect,
    params: {
      eventType: string;
      previousStatus?: string | null;
      merchantAccountId?: string | null;
      broadcastDrivers?: boolean;
      payload?: Record<string, unknown>;
    },
  ) {
    const partnerIds = [booking.pickupPartnerId, booking.deliveryPartnerId].filter(
      (id): id is string => Boolean(id),
    );
    this.eventBus?.publish({
      entityType: 'laundry',
      entityId: booking.id,
      eventType: params.eventType,
      status: booking.status,
      previousStatus: params.previousStatus ?? null,
      payload: {
        bookingId: booking.id,
        storeId: booking.storeId,
        processingStage: booking.processingStage ?? null,
        ...params.payload,
      },
      audience: {
        customerIds: [booking.customerId],
        storeIds: [booking.storeId],
        merchantAccountIds: params.merchantAccountId ? [params.merchantAccountId] : [],
        partnerIds,
        broadcastDrivers: params.broadcastDrivers ?? false,
        broadcastAdmins: true,
      },
    });
  }
  async listShops() {
    const db = getDb();
    return db
      .select({
        id: stores.id,
        name: stores.name,
        slug: stores.slug,
        description: stores.description,
        isOpen: stores.isOpen,
        coverImageUrl: stores.coverImageUrl,
      })
      .from(stores)
      .innerJoin(
        storeVerticals,
        and(
          eq(storeVerticals.storeId, stores.id),
          eq(storeVerticals.verticalType, MERCHANT_VERTICALS.LAUNDRY),
          eq(storeVerticals.kycStatus, VERIFICATION_STATUSES.APPROVED),
        ),
      )
      .where(isNull(stores.deletedAt));
  }

  async listStoreServices(storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(laundryServices)
      .where(and(eq(laundryServices.storeId, storeId), eq(laundryServices.isAvailable, true)));
  }

  async createService(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof createLaundryServiceSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId ?? null,
    });

    const [created] = await db
      .insert(laundryServices)
      .values({
        storeId: body.storeId,
        name: body.name,
        category: body.category,
        unitType: body.unitType,
        price: toMoneyString(body.price),
        imageUrl: body.imageUrl,
        description: body.description ?? null,
        estimatedHours: body.estimatedHours,
        isAvailable: body.isAvailable,
      })
      .returning();
    return created;
  }

  async updateService(
    identity: AuthenticatedIdentity,
    serviceId: string,
    body: z.infer<typeof updateLaundryServiceSchema>,
  ) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(laundryServices)
      .where(eq(laundryServices.id, serviceId))
      .limit(1);
    if (!existing) {
      throw new NotFoundException('Laundry service not found');
    }
    const [store] = await db.select().from(stores).where(eq(stores.id, existing.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId ?? null,
    });

    const [updated] = await db
      .update(laundryServices)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.unitType !== undefined ? { unitType: body.unitType } : {}),
        ...(body.price !== undefined ? { price: toMoneyString(body.price) } : {}),
        ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.estimatedHours !== undefined ? { estimatedHours: body.estimatedHours } : {}),
        ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
        updatedAt: new Date(),
      })
      .where(eq(laundryServices.id, serviceId))
      .returning();
    return updated;
  }

  async deleteService(identity: AuthenticatedIdentity, serviceId: string) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(laundryServices)
      .where(eq(laundryServices.id, serviceId))
      .limit(1);
    if (!existing) {
      throw new NotFoundException('Laundry service not found');
    }
    const [store] = await db.select().from(stores).where(eq(stores.id, existing.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId ?? null,
    });

    await db.delete(laundryServices).where(eq(laundryServices.id, serviceId));
    return { deleted: true };
  }

  async createBooking(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof createLaundryBookingSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();

    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Laundry store not found');
    }

    const serviceIds = body.items.map((i) => i.serviceId);
    const services = await db
      .select()
      .from(laundryServices)
      .where(
        and(eq(laundryServices.storeId, body.storeId), inArray(laundryServices.id, serviceIds)),
      );

    const serviceMap = new Map(services.map((s) => [s.id, s]));
    let subtotal = 0;
    const lineItems = body.items.map((item) => {
      const svc = serviceMap.get(item.serviceId);
      if (!svc || !svc.isAvailable) {
        throw new BadRequestException(`Laundry service ${item.serviceId} is unavailable`);
      }
      const unitPrice = Number.parseFloat(svc.price);
      const lineTotal = unitPrice * item.quantity;
      subtotal += lineTotal;
      return {
        serviceId: svc.id,
        serviceName: svc.name,
        quantity: item.quantity,
        unitPrice: toMoneyString(unitPrice),
        lineTotal: toMoneyString(lineTotal),
      };
    });

    if (body.paymentMethod === 'wallet' && !this.walletService) {
      throw new BadRequestException('Wallet service unavailable');
    }

    const isExpress = Boolean(body.isExpress);
    const expressFee = isExpress ? roundMoney(Math.max(40, subtotal * 0.25)) : 0;
    const deliveryFee = 30;
    let discountAmount = 0;
    let appliedCouponCode: string | null = null;

    if (body.couponCode?.trim()) {
      const normalizedCode = body.couponCode.trim();
      const now = new Date();
      const [offer] = await db
        .select()
        .from(offers)
        .where(
          and(
            or(eq(offers.storeId, body.storeId), eq(offers.scope, 'platform')),
            eq(offers.code, normalizedCode),
            eq(offers.isActive, true),
            lte(offers.startsAt, now),
            gte(offers.endsAt, now),
          ),
        )
        .limit(1);

      if (!offer) {
        throw new BadRequestException('Invalid or expired coupon code');
      }

      const eligibleBase = subtotal + expressFee;
      const minOrder = offer.minOrderAmount ? Number.parseFloat(offer.minOrderAmount) : 0;
      if (eligibleBase < minOrder) {
        throw new BadRequestException(
          `Minimum order amount of ${minOrder} required for coupon ${offer.code}`,
        );
      }

      if (offer.maxRedemptions !== null) {
        const usedRows = await db
          .select({ id: laundryBookings.id })
          .from(laundryBookings)
          .where(
            and(
              eq(laundryBookings.couponCode, offer.code ?? normalizedCode),
              ne(laundryBookings.status, 'cancelled'),
              ne(laundryBookings.status, 'rejected'),
            ),
          );
        if (usedRows.length >= offer.maxRedemptions) {
          throw new BadRequestException('Coupon redemption limit reached');
        }
      }

      if (offer.maxRedemptionsPerCustomer !== null) {
        const customerUsedRows = await db
          .select({ id: laundryBookings.id })
          .from(laundryBookings)
          .where(
            and(
              eq(laundryBookings.customerId, customerId),
              eq(laundryBookings.couponCode, offer.code ?? normalizedCode),
              ne(laundryBookings.status, 'cancelled'),
              ne(laundryBookings.status, 'rejected'),
            ),
          );
        if (customerUsedRows.length >= offer.maxRedemptionsPerCustomer) {
          throw new BadRequestException('Per-customer coupon redemption limit reached');
        }
      }

      const discountVal = Number.parseFloat(offer.discountValue);
      discountAmount =
        offer.discountType === 'percentage'
          ? roundMoney(eligibleBase * (discountVal / 100))
          : roundMoney(Math.min(eligibleBase, discountVal));
      appliedCouponCode = offer.code ?? normalizedCode;
    }

    const total = roundMoney(Math.max(0, subtotal + deliveryFee + expressFee - discountAmount));

    return db
      .transaction(async (tx) => {
        const bookingId = randomUUID();
        const pickupOtp = String(randomInt(1000, 10000));
        const deliveryOtp = String(randomInt(1000, 10000));
        const pickupOtpHash = this.hashHandoverOtp(bookingId, 'pickup', pickupOtp);
        const deliveryOtpHash = this.hashHandoverOtp(bookingId, 'delivery', deliveryOtp);

        if (body.paymentMethod === 'wallet') {
          await this.walletService!.debitUser(
            {
              userId: identity.userId,
              amountPaise: Math.round(total * 100),
              idempotencyKey: `laundry-booking:${bookingId}`,
              description: `Laundry booking`,
              referenceType: 'laundry_booking',
              referenceId: bookingId,
            },
            tx,
          );
        }

        const [booking] = await tx
          .insert(laundryBookings)
          .values({
            id: bookingId,
            customerId,
            storeId: body.storeId,
            status: 'booking_placed',
            pickupDate: body.pickupDate,
            pickupSlot: body.pickupSlot,
            pickupWindowStart: body.pickupWindowStart ? new Date(body.pickupWindowStart) : null,
            pickupWindowEnd: body.pickupWindowEnd ? new Date(body.pickupWindowEnd) : null,
            deliveryDate: body.deliveryDate,
            deliverySlot: body.deliverySlot,
            deliveryWindowStart: body.deliveryWindowStart
              ? new Date(body.deliveryWindowStart)
              : null,
            deliveryWindowEnd: body.deliveryWindowEnd ? new Date(body.deliveryWindowEnd) : null,
            pickupAddress: body.pickupAddress,
            instructions: body.instructions ?? null,
            stainNotes: body.stainNotes ?? null,
            carePreference: body.carePreference ?? 'fold',
            isExpress,
            expressFee: toMoneyString(expressFee),
            couponCode: appliedCouponCode,
            discountAmount: toMoneyString(discountAmount),
            subtotalAmount: toMoneyString(subtotal),
            deliveryFee: toMoneyString(deliveryFee),
            totalAmount: toMoneyString(total),
            intakeApprovalStatus: 'not_required',
            deltaAmount: '0.00',
            deltaPaymentStatus: 'not_required',
            pickupOtpHash,
            deliveryOtpHash,
            paymentMethod: body.paymentMethod,
            paymentStatus: body.paymentMethod === 'wallet' ? 'captured' : 'pending',
          })
          .returning();

        const insertedItems = await tx
          .insert(laundryBookingItems)
          .values(lineItems.map((li) => Object.assign({}, li, { bookingId: booking.id })))
          .returning();

        return {
          ...this.sanitizeBookingForViewer(booking),
          items: insertedItems,
          pickupOtp,
          deliveryOtp,
        };
      })
      .then((res) => {
        this.publishLaundryEvent(res as unknown as typeof laundryBookings.$inferSelect, {
          eventType: 'laundry.booking_placed',
          previousStatus: null,
          merchantAccountId: store.merchantAccountId,
        });
        return res;
      });
  }

  async listCustomerBookings(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    return db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.customerId, identity.customerProfile.id))
      .orderBy(desc(laundryBookings.createdAt));
  }

  async getBooking(identity: AuthenticatedIdentity, bookingId: string) {
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    const loadDetails = async (includeClaims: boolean) => {
      const items = await db
        .select()
        .from(laundryBookingItems)
        .where(eq(laundryBookingItems.bookingId, booking.id));
      const claims = includeClaims
        ? await db
            .select()
            .from(laundryClaims)
            .where(eq(laundryClaims.bookingId, booking.id))
            .orderBy(desc(laundryClaims.createdAt))
        : undefined;
      return {
        ...this.sanitizeBookingForViewer(booking),
        items,
        ...(claims !== undefined ? { claims } : {}),
      };
    };

    if (identity.customerProfile?.id === booking.customerId) {
      return loadDetails(true);
    }
    if (
      identity.mobilityPartner &&
      (booking.pickupPartnerId === identity.mobilityPartner.id ||
        booking.deliveryPartnerId === identity.mobilityPartner.id)
    ) {
      return loadDetails(false);
    }
    const [store] = await db.select().from(stores).where(eq(stores.id, booking.storeId)).limit(1);
    if (store) {
      assertMerchantAccess(identity, store.merchantAccountId, 'orders:read', {
        storeId: store.id,
        brandId: store.brandId ?? null,
      });
      return loadDetails(true);
    }
    throw new ForbiddenException('Access denied');
  }

  async cancelBooking(identity: AuthenticatedIdentity, bookingId: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    assertCustomerOwnership(identity, booking.customerId);
    if (!['booking_placed', 'accepted'].includes(booking.status)) {
      throw new BadRequestException('Booking cannot be cancelled in its current status');
    }
    const [updated] = await db
      .update(laundryBookings)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(eq(laundryBookings.id, booking.id))
      .returning();
    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, booking.storeId))
      .limit(1);
    this.publishLaundryEvent(updated, {
      eventType: 'laundry.cancelled',
      previousStatus: booking.status,
      merchantAccountId: store?.merchantAccountId ?? null,
    });
    return updated;
  }

  async initiateBookingPayment(identity: AuthenticatedIdentity, bookingId: string) {
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    assertCustomerOwnership(identity, booking.customerId);
    if (booking.paymentMethod !== 'online') {
      throw new BadRequestException('Online payment initiation is only valid for online bookings');
    }
    if (booking.paymentStatus === 'captured') {
      throw new BadRequestException('Booking payment is already captured');
    }
    if (['cancelled', 'rejected'].includes(booking.status)) {
      throw new BadRequestException('Cannot pay for a cancelled or rejected booking');
    }

    const amount = Number(booking.adjustedTotalAmount ?? booking.totalAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Invalid booking payment amount');
    }

    const env = getServerEnv();
    const intent = await createMockOrProviderPaymentIntent(env.PAYMENT_PROVIDER, {
      referenceId: booking.id,
      amount,
      currency: 'INR',
      idempotencyKey: `laundry-pay:${booking.id}`,
      customerUserId: identity.userId,
      metadata: {
        laundryBookingId: booking.id,
        customerId: booking.customerId,
        type: 'laundry',
      },
    });

    if (intent.provider === 'mock' && env.NODE_ENV !== 'production') {
      await db
        .update(laundryBookings)
        .set({ paymentStatus: 'captured', updatedAt: new Date() })
        .where(
          and(eq(laundryBookings.id, booking.id), ne(laundryBookings.paymentStatus, 'captured')),
        );
      return {
        ...intent,
        bookingId: booking.id,
        status: 'captured' as const,
      };
    }

    return {
      ...intent,
      bookingId: booking.id,
      status: 'pending' as const,
    };
  }

  async rateBooking(
    identity: AuthenticatedIdentity,
    bookingId: string,
    body: z.infer<typeof rateLaundryBookingSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    assertCustomerOwnership(identity, booking.customerId);
    if (booking.status !== 'delivered') {
      throw new BadRequestException('Only delivered bookings can be rated');
    }
    const [updated] = await db
      .update(laundryBookings)
      .set({
        rating: body.rating,
        reviewComment: body.reviewComment ?? null,
        updatedAt: new Date(),
      })
      .where(eq(laundryBookings.id, booking.id))
      .returning();
    return updated;
  }

  async listStoreBookings(identity: AuthenticatedIdentity, storeId: string) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'orders:read', {
      storeId: store.id,
      brandId: store.brandId ?? null,
    });
    return db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.storeId, storeId))
      .orderBy(desc(laundryBookings.createdAt));
  }

  async updateBookingStatus(
    identity: AuthenticatedIdentity,
    bookingId: string,
    body: z.infer<typeof updateLaundryBookingStatusSchema>,
  ) {
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    if (
      identity.mobilityPartner &&
      (booking.pickupPartnerId === identity.mobilityPartner.id ||
        booking.deliveryPartnerId === identity.mobilityPartner.id)
    ) {
      const items = await db
        .select()
        .from(laundryBookingItems)
        .where(eq(laundryBookingItems.bookingId, booking.id));
      return { ...booking, items };
    }
    const [store] = await db.select().from(stores).where(eq(stores.id, booking.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'orders:fulfill', {
      storeId: store.id,
      brandId: store.brandId ?? null,
    });

    const [updated] = await db
      .update(laundryBookings)
      .set({
        status: body.status,
        ...(body.processingStage !== undefined ? { processingStage: body.processingStage } : {}),
        updatedAt: new Date(),
      })
      .where(eq(laundryBookings.id, booking.id))
      .returning();
    this.publishLaundryEvent(updated, {
      eventType: 'laundry.status_changed',
      previousStatus: booking.status,
      merchantAccountId: store.merchantAccountId,
      broadcastDrivers: updated.status === 'accepted' || updated.status === 'ready',
    });
    return updated;
  }

  async intakeBooking(
    identity: AuthenticatedIdentity,
    bookingId: string,
    body: z.infer<typeof intakeLaundryBookingSchema>,
  ) {
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, booking.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'orders:fulfill', {
      storeId: store.id,
      brandId: store.brandId ?? null,
    });

    if (['cancelled', 'rejected', 'delivered'].includes(booking.status)) {
      throw new BadRequestException(
        `Hub intake cannot be recorded when booking status is "${booking.status}"`,
      );
    }

    const nextStatus = booking.status === 'picked_up' ? 'processing' : booking.status;

    let deltaPatch: {
      adjustedTotalAmount?: string;
      deltaAmount?: string;
      intakeApprovalStatus?: string;
      deltaPaymentStatus?: string;
    } = {};

    if (body.adjustedTotalAmount !== undefined) {
      const originalTotal = Number.parseFloat(booking.totalAmount);
      const delta = roundMoney(body.adjustedTotalAmount - originalTotal);
      deltaPatch =
        delta !== 0
          ? {
              adjustedTotalAmount: toMoneyString(body.adjustedTotalAmount),
              deltaAmount: toMoneyString(delta),
              intakeApprovalStatus: 'pending_customer',
              deltaPaymentStatus: 'pending',
            }
          : {
              adjustedTotalAmount: toMoneyString(body.adjustedTotalAmount),
              deltaAmount: '0.00',
              intakeApprovalStatus: 'not_required',
              deltaPaymentStatus: 'not_required',
            };
    }

    const [updated] = await db
      .update(laundryBookings)
      .set({
        ...(body.actualWeightKg !== undefined
          ? { actualWeightKg: body.actualWeightKg.toFixed(2) }
          : {}),
        ...deltaPatch,
        ...(body.garmentTagCode !== undefined ? { garmentTagCode: body.garmentTagCode } : {}),
        ...(body.inspectionPhotoUrls !== undefined
          ? { inspectionPhotoUrls: body.inspectionPhotoUrls }
          : {}),
        ...(body.stainNotes !== undefined ? { stainNotes: body.stainNotes } : {}),
        ...(body.carePreference !== undefined ? { carePreference: body.carePreference } : {}),
        ...(body.processingStage !== undefined
          ? { processingStage: body.processingStage }
          : nextStatus === 'processing' && !booking.processingStage
            ? { processingStage: 'washing' }
            : {}),
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(laundryBookings.id, booking.id))
      .returning();

    this.publishLaundryEvent(updated, {
      eventType: 'laundry.intake_recorded',
      previousStatus: booking.status,
      merchantAccountId: store.merchantAccountId,
      payload: {
        actualWeightKg: updated.actualWeightKg,
        adjustedTotalAmount: updated.adjustedTotalAmount,
        deltaAmount: updated.deltaAmount,
        intakeApprovalStatus: updated.intakeApprovalStatus,
        garmentTagCode: updated.garmentTagCode,
        inspectionPhotoUrls: updated.inspectionPhotoUrls,
        stainNotes: updated.stainNotes,
        carePreference: updated.carePreference,
      },
    });

    return this.sanitizeBookingForViewer(updated);
  }

  async respondToIntake(
    identity: AuthenticatedIdentity,
    bookingId: string,
    body: z.infer<typeof respondLaundryIntakeSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const env = getServerEnv();

    const [initial] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!initial) {
      throw new NotFoundException('Laundry booking not found');
    }
    assertCustomerOwnership(identity, initial.customerId);
    if (initial.intakeApprovalStatus !== 'pending_customer') {
      throw new BadRequestException('No pending intake price adjustment to respond to');
    }

    const delta = roundMoney(Number.parseFloat(initial.deltaAmount ?? '0'));
    const effectivePaymentMethod = body.paymentMethod ?? initial.paymentMethod;
    let onlinePaymentIntent: Awaited<ReturnType<typeof createMockOrProviderPaymentIntent>> | null =
      null;

    if (body.decision === 'approve' && delta > 0 && effectivePaymentMethod === 'online') {
      onlinePaymentIntent = await createMockOrProviderPaymentIntent(env.PAYMENT_PROVIDER, {
        referenceId: initial.id,
        amount: delta,
        currency: 'INR',
        idempotencyKey: `laundry-intake-pay:${initial.id}`,
        customerUserId: identity.userId,
        metadata: {
          laundryBookingId: initial.id,
          customerId: initial.customerId,
          type: 'laundry_delta',
        },
      });
      if (onlinePaymentIntent.status === 'failed') {
        throw new BadRequestException('Intake adjustment payment failed');
      }
    }

    const updated = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`laundry-intake:${bookingId}`}))`,
      );
      const [booking] = await tx
        .select()
        .from(laundryBookings)
        .where(eq(laundryBookings.id, bookingId))
        .limit(1);
      if (!booking) {
        throw new NotFoundException('Laundry booking not found');
      }
      assertCustomerOwnership(identity, booking.customerId);
      if (booking.intakeApprovalStatus !== 'pending_customer') {
        throw new BadRequestException('Intake adjustment has already been responded to');
      }

      if (body.decision === 'reject') {
        const [rejectedRow] = await tx
          .update(laundryBookings)
          .set({
            intakeApprovalStatus: 'rejected',
            deltaPaymentStatus: 'not_required',
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(laundryBookings.id, booking.id),
              eq(laundryBookings.intakeApprovalStatus, 'pending_customer'),
            ),
          )
          .returning();
        if (!rejectedRow) {
          throw new BadRequestException('Intake adjustment changed concurrently');
        }
        return rejectedRow;
      }

      let nextDeltaPaymentStatus = 'not_required';
      if (delta > 0) {
        if (effectivePaymentMethod === 'wallet') {
          if (!this.walletService) {
            throw new BadRequestException('Wallet service unavailable');
          }
          await this.walletService.debitUser(
            {
              userId: identity.userId,
              amountPaise: Math.round(delta * 100),
              idempotencyKey: `laundry-intake-delta:${booking.id}`,
              description: 'Laundry intake weight adjustment',
              referenceType: 'laundry_booking',
              referenceId: booking.id,
            },
            tx,
          );
          nextDeltaPaymentStatus = 'captured';
        } else if (effectivePaymentMethod === 'online') {
          nextDeltaPaymentStatus =
            onlinePaymentIntent?.provider === 'mock' && env.NODE_ENV !== 'production'
              ? 'captured'
              : 'pending';
        } else {
          nextDeltaPaymentStatus = 'pending';
        }
      } else if (delta < 0) {
        const shouldRefundWallet =
          booking.paymentStatus === 'captured' || booking.paymentMethod !== 'cod';
        if (shouldRefundWallet) {
          if (!this.walletService) {
            throw new BadRequestException('Wallet service unavailable');
          }
          await this.walletService.creditUser(
            {
              userId: identity.userId,
              amountPaise: Math.round(Math.abs(delta) * 100),
              type: 'credit_refund',
              idempotencyKey: `laundry-intake-refund:${booking.id}`,
              description: 'Laundry intake weight adjustment refund',
              referenceType: 'laundry_booking',
              referenceId: booking.id,
            },
            tx,
          );
          nextDeltaPaymentStatus = 'wallet_credited';
        }
      }

      const [approvedRow] = await tx
        .update(laundryBookings)
        .set({
          intakeApprovalStatus: 'approved',
          deltaPaymentStatus: nextDeltaPaymentStatus,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(laundryBookings.id, booking.id),
            eq(laundryBookings.intakeApprovalStatus, 'pending_customer'),
          ),
        )
        .returning();
      if (!approvedRow) {
        throw new BadRequestException('Intake adjustment changed concurrently');
      }
      return approvedRow;
    });

    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, updated.storeId))
      .limit(1);
    this.publishLaundryEvent(updated, {
      eventType:
        body.decision === 'approve' ? 'laundry.intake_approved' : 'laundry.intake_rejected',
      previousStatus: updated.status,
      merchantAccountId: store?.merchantAccountId ?? null,
      payload: {
        decision: body.decision,
        deltaAmount: updated.deltaAmount,
        deltaPaymentStatus: updated.deltaPaymentStatus,
      },
    });

    return {
      ...this.sanitizeBookingForViewer(updated),
      ...(onlinePaymentIntent ? { paymentIntent: onlinePaymentIntent } : {}),
    };
  }

  async rescheduleBooking(
    identity: AuthenticatedIdentity,
    bookingId: string,
    body: z.infer<typeof rescheduleLaundryBookingSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    assertCustomerOwnership(identity, booking.customerId);

    if (['delivered', 'cancelled', 'rejected'].includes(booking.status)) {
      throw new BadRequestException(`Cannot reschedule a "${booking.status}" booking`);
    }

    const changingPickup =
      body.pickupDate !== undefined ||
      body.pickupSlot !== undefined ||
      body.pickupWindowStart !== undefined ||
      body.pickupWindowEnd !== undefined;
    if (
      changingPickup &&
      !['booking_placed', 'accepted', 'pickup_assigned'].includes(booking.status)
    ) {
      throw new BadRequestException(
        'Pickup slot cannot be rescheduled after garments have been picked up',
      );
    }

    const changingDelivery =
      body.deliveryDate !== undefined ||
      body.deliverySlot !== undefined ||
      body.deliveryWindowStart !== undefined ||
      body.deliveryWindowEnd !== undefined;
    if (changingDelivery && booking.status === 'out_for_delivery') {
      throw new BadRequestException(
        'Delivery slot cannot be rescheduled while rider is out for delivery',
      );
    }

    const [updated] = await db
      .update(laundryBookings)
      .set({
        ...(body.pickupDate !== undefined ? { pickupDate: body.pickupDate } : {}),
        ...(body.pickupSlot !== undefined ? { pickupSlot: body.pickupSlot } : {}),
        ...(body.pickupWindowStart !== undefined
          ? { pickupWindowStart: new Date(body.pickupWindowStart) }
          : {}),
        ...(body.pickupWindowEnd !== undefined
          ? { pickupWindowEnd: new Date(body.pickupWindowEnd) }
          : {}),
        ...(body.deliveryDate !== undefined ? { deliveryDate: body.deliveryDate } : {}),
        ...(body.deliverySlot !== undefined ? { deliverySlot: body.deliverySlot } : {}),
        ...(body.deliveryWindowStart !== undefined
          ? { deliveryWindowStart: new Date(body.deliveryWindowStart) }
          : {}),
        ...(body.deliveryWindowEnd !== undefined
          ? { deliveryWindowEnd: new Date(body.deliveryWindowEnd) }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(laundryBookings.id, booking.id))
      .returning();

    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, booking.storeId))
      .limit(1);
    this.publishLaundryEvent(updated, {
      eventType: 'laundry.rescheduled',
      previousStatus: booking.status,
      merchantAccountId: store?.merchantAccountId ?? null,
      payload: {
        pickupDate: updated.pickupDate,
        pickupSlot: updated.pickupSlot,
        deliveryDate: updated.deliveryDate,
        deliverySlot: updated.deliverySlot,
      },
    });

    return this.sanitizeBookingForViewer(updated);
  }

  async regenerateHandoverOtp(
    identity: AuthenticatedIdentity,
    bookingId: string,
    leg: 'pickup' | 'delivery',
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    if (leg !== 'pickup' && leg !== 'delivery') {
      throw new BadRequestException('Invalid handover leg');
    }
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    assertCustomerOwnership(identity, booking.customerId);
    if (['delivered', 'cancelled', 'rejected'].includes(booking.status)) {
      throw new BadRequestException('Cannot issue handover OTP for a closed booking');
    }

    const otp = String(randomInt(1000, 10000));
    const hash = this.hashHandoverOtp(booking.id, leg, otp);
    await db
      .update(laundryBookings)
      .set({
        ...(leg === 'pickup' ? { pickupOtpHash: hash } : { deliveryOtpHash: hash }),
        updatedAt: new Date(),
      })
      .where(eq(laundryBookings.id, booking.id));

    return {
      bookingId: booking.id,
      leg,
      otp,
    };
  }

  async listAvailableDriverLegs(identity: AuthenticatedIdentity) {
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

    const rows = await db
      .select({
        booking: laundryBookings,
        storeName: stores.name,
        storeAddress: storeLocations.addressLine1,
        storeLatitude: storeLocations.latitude,
        storeLongitude: storeLocations.longitude,
      })
      .from(laundryBookings)
      .innerJoin(stores, eq(laundryBookings.storeId, stores.id))
      .leftJoin(storeLocations, eq(storeLocations.storeId, stores.id))
      .where(
        or(
          and(eq(laundryBookings.status, 'accepted'), isNull(laundryBookings.pickupPartnerId)),
          and(eq(laundryBookings.status, 'ready'), isNull(laundryBookings.deliveryPartnerId)),
        ),
      )
      .orderBy(desc(laundryBookings.createdAt))
      .limit(30);

    return rows.map((r) =>
      Object.assign({}, r.booking, {
        leg: r.booking.status === 'accepted' ? ('pickup' as const) : ('delivery' as const),
        storeName: r.storeName,
        storeAddress: r.storeAddress ?? null,
        storeLatitude: r.storeLatitude ?? null,
        storeLongitude: r.storeLongitude ?? null,
      }),
    );
  }

  async acceptDriverLeg(
    identity: AuthenticatedIdentity,
    bookingId: string,
    leg: 'pickup' | 'delivery',
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    if (identity.mobilityPartner.verificationStatus !== 'approved') {
      throw new BadRequestException('Partner account must be approved by admin');
    }
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }

    const expectedStatus = leg === 'pickup' ? 'accepted' : 'ready';
    const patch =
      leg === 'pickup'
        ? { pickupPartnerId: identity.mobilityPartner.id, status: 'pickup_assigned' }
        : { deliveryPartnerId: identity.mobilityPartner.id, status: 'out_for_delivery' };

    const updated = await db.transaction(async (tx) => {
      const claimRes = await tx.execute(
        sql`SELECT claim_partner(${identity.mobilityPartner!.id}::uuid, 'laundry', ${bookingId}::uuid) AS ok`,
      );
      const claimed = Boolean((claimRes.rows?.[0] as { ok?: boolean } | undefined)?.ok);
      if (!claimed) {
        throw new BadRequestException(
          'You are currently busy on another ride or delivery job',
        );
      }

      const [row] = await tx
        .update(laundryBookings)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(laundryBookings.id, booking.id),
            eq(laundryBookings.status, expectedStatus),
            leg === 'pickup'
              ? isNull(laundryBookings.pickupPartnerId)
              : isNull(laundryBookings.deliveryPartnerId),
          ),
        )
        .returning();

      return row;
    });

    if (!updated) {
      throw new BadRequestException(`Laundry ${leg} leg is no longer available`);
    }
    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, booking.storeId))
      .limit(1);
    this.publishLaundryEvent(updated, {
      eventType: 'laundry.driver_assigned',
      previousStatus: booking.status,
      merchantAccountId: store?.merchantAccountId ?? null,
      payload: { leg, partnerId: identity.mobilityPartner.id },
    });
    return updated;
  }

  async completeDriverLeg(
    identity: AuthenticatedIdentity,
    bookingId: string,
    leg: 'pickup' | 'delivery',
    body?: z.infer<typeof completeLaundryDriverLegSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    if (leg !== 'pickup' && leg !== 'delivery') {
      throw new BadRequestException('Invalid driver leg');
    }
    const db = getDb();
    const submittedOtp = (body?.otp ?? body?.otpCode)?.trim();
    const submittedProofUrl = (body?.proofUrl ?? body?.proofPhotoUrl)?.trim();

    const { updated, previousStatus, partnerId } = await db.transaction(async (tx) => {
      const [booking] = await tx
        .select()
        .from(laundryBookings)
        .where(eq(laundryBookings.id, bookingId))
        .limit(1);
      if (!booking) {
        throw new NotFoundException('Laundry booking not found');
      }
      const assignedPartnerId =
        leg === 'pickup' ? booking.pickupPartnerId : booking.deliveryPartnerId;
      if (!assignedPartnerId) {
        throw new BadRequestException('No driver assigned to this leg');
      }
      assertPartnerOwnership(identity, assignedPartnerId);

      const expectedOtpHash = leg === 'pickup' ? booking.pickupOtpHash : booking.deliveryOtpHash;
      if (expectedOtpHash) {
        if (!submittedOtp) {
          throw new BadRequestException(`Handover OTP is required to complete ${leg} leg`);
        }
        const submittedHash = this.hashHandoverOtp(booking.id, leg, submittedOtp);
        const expectedBuf = Buffer.from(expectedOtpHash, 'hex');
        const actualBuf = Buffer.from(submittedHash, 'hex');
        if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
          throw new BadRequestException('Invalid handover OTP');
        }
        if (!submittedProofUrl) {
          throw new BadRequestException(
            `Handover proof photo URL is required to complete ${leg} leg`,
          );
        }
      }

      const expectedStatus = leg === 'pickup' ? 'pickup_assigned' : 'out_for_delivery';
      const nextStatus = leg === 'pickup' ? 'picked_up' : 'delivered';

      const [updatedRow] = await tx
        .update(laundryBookings)
        .set({
          status: nextStatus,
          ...(submittedProofUrl
            ? leg === 'pickup'
              ? { pickupProofUrl: submittedProofUrl }
              : { deliveryProofUrl: submittedProofUrl }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(laundryBookings.id, booking.id),
            eq(laundryBookings.status, expectedStatus),
            leg === 'pickup'
              ? eq(laundryBookings.pickupPartnerId, assignedPartnerId)
              : eq(laundryBookings.deliveryPartnerId, assignedPartnerId),
          ),
        )
        .returning();

      if (!updatedRow) {
        throw new BadRequestException(
          `Laundry ${leg} leg cannot be completed from status "${booking.status}"`,
        );
      }

      const [specificRule] = await tx
        .select()
        .from(pricingRules)
        .where(and(eq(pricingRules.serviceType, 'laundry'), eq(pricingRules.isActive, true)))
        .limit(1);
      const [activeRule] = specificRule
        ? [specificRule]
        : await tx
            .select()
            .from(pricingRules)
            .where(and(eq(pricingRules.serviceType, 'default'), eq(pricingRules.isActive, true)))
            .limit(1);

      const partnerPayoutBps = Math.min(10000, Math.max(0, activeRule?.partnerPayoutBps ?? 8000));
      const grossRupees = Math.max(15, Number(booking.deliveryFee || 30));
      const grossPaise = Math.round(grossRupees * 100);
      const netPaise = Math.round((grossPaise * partnerPayoutBps) / 10000);
      const commissionPaise = grossPaise - netPaise;

      const sourceType = leg === 'pickup' ? 'laundry_pickup' : 'laundry_delivery';
      const [existingEarning] = await tx
        .select({ id: partnerEarnings.id })
        .from(partnerEarnings)
        .where(
          and(
            eq(partnerEarnings.partnerId, assignedPartnerId),
            eq(partnerEarnings.sourceType, sourceType),
            eq(partnerEarnings.sourceId, booking.id),
          ),
        )
        .limit(1);

      if (!existingEarning) {
        await tx.insert(partnerEarnings).values({
          partnerId: assignedPartnerId,
          sourceType,
          sourceId: booking.id,
          grossAmount: formatPaiseAsInr(grossPaise),
          platformCommission: formatPaiseAsInr(commissionPaise),
          netAmount: formatPaiseAsInr(netPaise),
          currency: 'INR',
        });
      }

      return {
        updated: updatedRow,
        previousStatus: booking.status,
        partnerId: assignedPartnerId,
      };
    });

    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, updated.storeId))
      .limit(1);
    this.publishLaundryEvent(updated, {
      eventType: 'laundry.driver_leg_completed',
      previousStatus,
      merchantAccountId: store?.merchantAccountId ?? null,
      payload: { leg, partnerId },
    });
    return updated;
  }

  async getBookingInvoice(identity: AuthenticatedIdentity, bookingId: string) {
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, booking.storeId)).limit(1);
    const isCustomerOwner = identity.customerProfile?.id === booking.customerId;
    if (!isCustomerOwner && identity.role !== 'admin') {
      if (!store) {
        throw new ForbiddenException('Access denied');
      }
      assertMerchantAccess(identity, store.merchantAccountId, 'orders:read', {
        storeId: store.id,
        brandId: store.brandId ?? null,
      });
    }

    const subtotal = roundMoney(Number.parseFloat(booking.subtotalAmount) || 0);
    const deliveryFee = roundMoney(Number.parseFloat(booking.deliveryFee ?? '0') || 0);
    const expressFee = roundMoney(Number.parseFloat(booking.expressFee ?? '0') || 0);
    const discountAmount = roundMoney(Number.parseFloat(booking.discountAmount ?? '0') || 0);
    const deltaAmount =
      booking.intakeApprovalStatus === 'approved'
        ? roundMoney(Number.parseFloat(booking.deltaAmount ?? '0') || 0)
        : 0;

    const effectiveTotal =
      booking.adjustedTotalAmount !== null &&
      booking.adjustedTotalAmount !== undefined &&
      booking.intakeApprovalStatus !== 'rejected'
        ? roundMoney(Number.parseFloat(booking.adjustedTotalAmount) || 0)
        : roundMoney(Number.parseFloat(booking.totalAmount) || 0);

    const rows: Array<{
      key: string;
      label: string;
      amount: number;
      tone?: 'discount' | 'fee' | 'tax' | 'total';
      hint?: string;
    }> = [
      { key: 'subtotal', label: 'Garment Services Subtotal', amount: subtotal },
      { key: 'delivery', label: 'Pickup & Delivery Fee', amount: deliveryFee, tone: 'fee' },
    ];
    if (expressFee > 0) {
      rows.push({
        key: 'express',
        label: 'Express Turnaround Fee',
        amount: expressFee,
        tone: 'fee',
      });
    }
    if (discountAmount > 0) {
      rows.push({
        key: 'discount',
        label: booking.couponCode ? `Coupon (${booking.couponCode})` : 'Discount',
        amount: discountAmount,
        tone: 'discount',
      });
    }
    if (deltaAmount !== 0) {
      rows.push({
        key: 'intake_delta',
        label: 'Hub Intake Adjustment',
        amount: deltaAmount,
        tone: deltaAmount < 0 ? 'discount' : 'fee',
      });
    }

    return {
      invoiceNumber: `INV-LND-${booking.id.slice(0, 8).toUpperCase()}`,
      orderNumber: booking.id.slice(0, 8).toUpperCase(),
      issuedAt:
        booking.createdAt instanceof Date
          ? booking.createdAt.toISOString()
          : String(booking.createdAt),
      sellerName: store?.name ?? 'AllGo Laundry Hub',
      rows,
      totalAmount: effectiveTotal,
      currency: 'INR',
    };
  }

  async refundBooking(
    identity: AuthenticatedIdentity,
    bookingId: string,
    body?: z.infer<typeof refundLaundryBookingSchema>,
  ) {
    const db = getDb();
    const env = getServerEnv();
    const [initial] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!initial) {
      throw new NotFoundException('Laundry booking not found');
    }

    const isCustomerOwner = identity.customerProfile?.id === initial.customerId;
    if (!isCustomerOwner) {
      if (identity.platformStaff) {
        assertPlatformPermission(identity, 'orders:refund');
      } else {
        const [store] = await db
          .select({
            id: stores.id,
            merchantAccountId: stores.merchantAccountId,
            brandId: stores.brandId,
          })
          .from(stores)
          .where(eq(stores.id, initial.storeId))
          .limit(1);
        if (!store) {
          throw new ForbiddenException('Access denied');
        }
        assertMerchantAccess(identity, store.merchantAccountId, 'orders:refund', {
          storeId: store.id,
          brandId: store.brandId ?? null,
        });
      }
    }

    if (!['cancelled', 'rejected', 'delivered'].includes(initial.status)) {
      throw new BadRequestException(
        'Refunds are only eligible for cancelled, rejected, or delivered bookings',
      );
    }
    if (initial.paymentStatus !== 'captured') {
      throw new BadRequestException('Only bookings with captured payments can be refunded');
    }

    const [customerProfile] = await db
      .select({ userId: customerProfiles.userId })
      .from(customerProfiles)
      .where(eq(customerProfiles.id, initial.customerId))
      .limit(1);
    const customerUserId = customerProfile?.userId ?? (isCustomerOwner ? identity.userId : null);
    if (!customerUserId) {
      throw new NotFoundException('Customer user account not found');
    }

    const maxRefundable = roundMoney(
      Number.parseFloat(initial.adjustedTotalAmount ?? initial.totalAmount),
    );
    const refundAmount = roundMoney(body?.amount ?? maxRefundable);
    if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > maxRefundable) {
      throw new BadRequestException(
        `Refund amount must be between 0.01 and ${toMoneyString(maxRefundable)}`,
      );
    }

    const reason = body?.reason?.trim() || 'Laundry booking refund';
    const payoutMethod =
      body?.payoutMethod ?? (initial.paymentMethod === 'online' ? 'wallet' : 'wallet');

    if (payoutMethod === 'original_source' && initial.paymentMethod !== 'online') {
      throw new BadRequestException(
        'Original source refund requires a captured online payment booking',
      );
    }

    let gatewayRefundStatus: 'processed' | 'pending' | null = null;
    if (
      payoutMethod === 'original_source' &&
      env.PAYMENT_PROVIDER === 'mock' &&
      env.NODE_ENV !== 'production'
    ) {
      const gatewayResult = await refundGatewayPayment('mock', {
        providerTransactionId: `mock_${initial.id}`,
        amount: refundAmount,
        currency: 'INR',
        reason,
        idempotencyKey: `refund:laundry:${initial.id}`,
      });
      if (gatewayResult.status === 'failed') {
        throw new BadRequestException('Payment gateway rejected the refund');
      }
      gatewayRefundStatus = gatewayResult.status;
    }

    const updated = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`laundry-refund:${bookingId}`}))`,
      );
      const [booking] = await tx
        .select()
        .from(laundryBookings)
        .where(eq(laundryBookings.id, bookingId))
        .limit(1);
      if (!booking) {
        throw new NotFoundException('Laundry booking not found');
      }
      if (booking.paymentStatus !== 'captured') {
        throw new BadRequestException(
          'Booking payment has already been refunded or is not captured',
        );
      }

      const nextPaymentStatus =
        payoutMethod === 'original_source'
          ? gatewayRefundStatus === 'processed'
            ? 'refunded'
            : 'refund_pending'
          : 'wallet_credited';

      const [updatedRow] = await tx
        .update(laundryBookings)
        .set({ paymentStatus: nextPaymentStatus, updatedAt: new Date() })
        .where(
          and(eq(laundryBookings.id, booking.id), eq(laundryBookings.paymentStatus, 'captured')),
        )
        .returning();
      if (!updatedRow) {
        throw new BadRequestException('Booking payment status changed concurrently');
      }

      if (payoutMethod === 'wallet') {
        if (!this.walletService) {
          throw new BadRequestException('Wallet service unavailable');
        }
        await this.walletService.creditUser(
          {
            userId: customerUserId,
            amountPaise: Math.round(refundAmount * 100),
            type: 'credit_refund',
            idempotencyKey: `refund:laundry:${booking.id}`,
            description: `Laundry refund: ${reason}`,
            referenceType: 'laundry_booking',
            referenceId: booking.id,
          },
          tx,
        );
      }

      return updatedRow;
    });

    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, updated.storeId))
      .limit(1);
    this.publishLaundryEvent(updated, {
      eventType: 'laundry.refunded',
      previousStatus: updated.status,
      merchantAccountId: store?.merchantAccountId ?? null,
      payload: {
        refundAmount: toMoneyString(refundAmount),
        payoutMethod,
        paymentStatus: updated.paymentStatus,
        reason,
      },
    });

    return {
      bookingId: updated.id,
      amount: toMoneyString(refundAmount),
      payoutMethod,
      paymentStatus: updated.paymentStatus,
      reason,
    };
  }

  async createClaim(
    identity: AuthenticatedIdentity,
    bookingId: string,
    body: z.infer<typeof createLaundryClaimSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [booking] = await db
      .select()
      .from(laundryBookings)
      .where(eq(laundryBookings.id, bookingId))
      .limit(1);
    if (!booking) {
      throw new NotFoundException('Laundry booking not found');
    }
    assertCustomerOwnership(identity, booking.customerId);

    const itemSuffix =
      body.itemIds && body.itemIds.length > 0 ? `\nAffected items: ${body.itemIds.join(', ')}` : '';
    const fullNote = `${body.note?.trim() ?? ''}${itemSuffix}`.trim() || null;

    const [claim] = await db
      .insert(laundryClaims)
      .values({
        bookingId: booking.id,
        customerId: booking.customerId,
        reasons: body.reasons,
        note: fullNote,
        photoUrls: body.photoUrls ?? [],
        status: 'open',
      })
      .returning();

    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, booking.storeId))
      .limit(1);
    this.publishLaundryEvent(booking, {
      eventType: 'laundry.claim_submitted',
      previousStatus: booking.status,
      merchantAccountId: store?.merchantAccountId ?? null,
      payload: {
        claimId: claim.id,
        reasons: claim.reasons,
      },
    });

    return claim;
  }

  async listAllBookingsAdmin(identity: AuthenticatedIdentity) {
    if (identity.role !== 'admin') {
      throw new ForbiddenException('Admin access required');
    }
    const db = getDb();
    return db.select().from(laundryBookings).orderBy(desc(laundryBookings.createdAt));
  }
}
