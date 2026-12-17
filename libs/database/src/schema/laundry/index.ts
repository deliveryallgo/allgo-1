import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { stores } from '../merchants';
import { mobilityPartnerProfiles } from '../partners';
import { customerProfiles } from '../users';

export const laundryServices = pgTable(
  'laundry_services',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category').notNull(), // wash_fold | wash_iron | dry_clean | steam_iron | shoe_clean
    unitType: text('unit_type').notNull().default('piece'), // piece | kg | pair
    price: numeric('price', { precision: 10, scale: 2 }).notNull(),
    imageUrl: text('image_url').notNull(),
    description: text('description'),
    estimatedHours: integer('estimated_hours').notNull().default(24),
    isAvailable: boolean('is_available').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('laundry_services_store_idx').on(table.storeId)],
);

export const laundryBookings = pgTable(
  'laundry_bookings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    pickupPartnerId: uuid('pickup_partner_id').references(() => mobilityPartnerProfiles.id, {
      onDelete: 'set null',
    }),
    deliveryPartnerId: uuid('delivery_partner_id').references(() => mobilityPartnerProfiles.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('booking_placed'),
    processingStage: text('processing_stage'), // washing | ironing | ready
    pickupDate: text('pickup_date').notNull(),
    pickupSlot: text('pickup_slot').notNull(),
    pickupWindowStart: timestamp('pickup_window_start', { withTimezone: true }),
    pickupWindowEnd: timestamp('pickup_window_end', { withTimezone: true }),
    deliveryDate: text('delivery_date').notNull(),
    deliverySlot: text('delivery_slot').notNull(),
    deliveryWindowStart: timestamp('delivery_window_start', { withTimezone: true }),
    deliveryWindowEnd: timestamp('delivery_window_end', { withTimezone: true }),
    pickupAddress: text('pickup_address').notNull(),
    instructions: text('instructions'),
    subtotalAmount: numeric('subtotal_amount', { precision: 10, scale: 2 }).notNull(),
    deliveryFee: numeric('delivery_fee', { precision: 10, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 10, scale: 2 }).notNull(),
    actualWeightKg: numeric('actual_weight_kg', { precision: 6, scale: 2 }),
    adjustedTotalAmount: numeric('adjusted_total_amount', { precision: 10, scale: 2 }),
    garmentTagCode: text('garment_tag_code'),
    inspectionPhotoUrls: jsonb('inspection_photo_urls').$type<string[]>().notNull().default([]),
    paymentMethod: text('payment_method').notNull().default('cod'),
    paymentStatus: text('payment_status').notNull().default('pending'),
    rating: integer('rating'),
    reviewComment: text('review_comment'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('laundry_bookings_customer_idx').on(table.customerId),
    index('laundry_bookings_store_idx').on(table.storeId),
    index('laundry_bookings_status_idx').on(table.status),
  ],
);

export const laundryBookingItems = pgTable(
  'laundry_booking_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => laundryBookings.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => laundryServices.id, { onDelete: 'restrict' }),
    serviceName: text('service_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 10, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 10, scale: 2 }).notNull(),
  },
  (table) => [index('laundry_booking_items_booking_idx').on(table.bookingId)],
);
