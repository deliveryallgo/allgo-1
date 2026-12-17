import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PARTNER_CAPABILITIES } from '@org/constants';
import {
  and,
  desc,
  eq,
  getDb,
  inArray,
  isNull,
  laundryBookingItems,
  laundryBookings,
  laundryServices,
  mobilityPartnerProfiles,
  or,
  partnerServiceCapabilities,
  storeLocations,
  stores,
} from '@org/database';
import {
  assertCustomerOwnership,
  assertMerchantAccess,
  assertPartnerOwnership,
} from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { toMoneyString } from '@org/utils';
import {
  createLaundryBookingSchema,
  createLaundryServiceSchema,
  intakeLaundryBookingSchema,
  rateLaundryBookingSchema,
  updateLaundryBookingStatusSchema,
  updateLaundryServiceSchema,
} from '@org/validation';
import { z } from 'zod';
import { EventBusService } from '../events/event-bus.interface';

@Injectable()
export class LaundryService {
  constructor(@Optional() private readonly eventBus?: EventBusService) {}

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

    const deliveryFee = 30;
    const total = subtotal + deliveryFee;

    return db
      .transaction(async (tx) => {
        const [booking] = await tx
          .insert(laundryBookings)
          .values({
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
            subtotalAmount: toMoneyString(subtotal),
            deliveryFee: toMoneyString(deliveryFee),
            totalAmount: toMoneyString(total),
            paymentMethod: body.paymentMethod,
            paymentStatus: body.paymentMethod === 'cod' ? 'pending' : 'captured',
          })
          .returning();

        const insertedItems = await tx
          .insert(laundryBookingItems)
          .values(lineItems.map((li) => Object.assign({}, li, { bookingId: booking.id })))
          .returning();

        return { ...booking, items: insertedItems };
      })
      .then((res) => {
        this.publishLaundryEvent(res, {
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
    if (identity.customerProfile?.id === booking.customerId) {
      const items = await db
        .select()
        .from(laundryBookingItems)
        .where(eq(laundryBookingItems.bookingId, booking.id));
      return { ...booking, items };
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
    if (store) {
      assertMerchantAccess(identity, store.merchantAccountId, 'orders:read', {
        storeId: store.id,
        brandId: store.brandId ?? null,
      });
      const items = await db
        .select()
        .from(laundryBookingItems)
        .where(eq(laundryBookingItems.bookingId, booking.id));
      return { ...booking, items };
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

    const [updated] = await db
      .update(laundryBookings)
      .set({
        ...(body.actualWeightKg !== undefined
          ? { actualWeightKg: body.actualWeightKg.toFixed(2) }
          : {}),
        ...(body.adjustedTotalAmount !== undefined
          ? { adjustedTotalAmount: toMoneyString(body.adjustedTotalAmount) }
          : {}),
        ...(body.garmentTagCode !== undefined ? { garmentTagCode: body.garmentTagCode } : {}),
        ...(body.inspectionPhotoUrls !== undefined
          ? { inspectionPhotoUrls: body.inspectionPhotoUrls }
          : {}),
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
        garmentTagCode: updated.garmentTagCode,
        inspectionPhotoUrls: updated.inspectionPhotoUrls,
      },
    });

    return updated;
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

    const [updated] = await db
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
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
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
    const partnerId = leg === 'pickup' ? booking.pickupPartnerId : booking.deliveryPartnerId;
    if (!partnerId) {
      throw new BadRequestException('No driver assigned to this leg');
    }
    assertPartnerOwnership(identity, partnerId);

    const nextStatus = leg === 'pickup' ? 'picked_up' : 'delivered';
    const [updated] = await db
      .update(laundryBookings)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(laundryBookings.id, booking.id))
      .returning();
    const [store] = await db
      .select({ merchantAccountId: stores.merchantAccountId })
      .from(stores)
      .where(eq(stores.id, booking.storeId))
      .limit(1);
    this.publishLaundryEvent(updated, {
      eventType: 'laundry.driver_leg_completed',
      previousStatus: booking.status,
      merchantAccountId: store?.merchantAccountId ?? null,
      payload: { leg, partnerId },
    });
    return updated;
  }

  async listAllBookingsAdmin(identity: AuthenticatedIdentity) {
    if (identity.role !== 'admin') {
      throw new ForbiddenException('Admin access required');
    }
    const db = getDb();
    return db.select().from(laundryBookings).orderBy(desc(laundryBookings.createdAt));
  }
}
