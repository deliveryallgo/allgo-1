import {
  boolean,
  decimal,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from '../auth/auth-schema.js';
import { catalogItems, offers, productVariants } from '../catalog/index.js';
import { merchantAccounts, stores } from '../merchants/index.js';
import { customerAddresses, customerProfiles } from '../users/index.js';

export interface SelectedModifierSnapshot {
  groupId: string;
  groupName: string;
  optionId: string;
  optionName: string;
  priceDelta: string;
}

export const shoppingCarts = pgTable(
  'shopping_carts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [uniqueIndex('shopping_carts_customer_store_uidx').on(t.customerId, t.storeId)],
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => shoppingCarts.id, { onDelete: 'cascade' }),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id').references(() => productVariants.id, {
      onDelete: 'set null',
    }),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: decimal('unit_price', { precision: 12, scale: 2 }).notNull(),
    selectedModifiers: jsonb('selected_modifiers')
      .$type<SelectedModifierSnapshot[]>()
      .notNull()
      .default([]),
    notes: text('notes'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('cart_items_cart_idx').on(t.cartId)],
);

export const orderBundles = pgTable(
  'order_bundles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    bundleNumber: text('bundle_number').notNull().unique(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'restrict' }),
    deliveryAddressId: uuid('delivery_address_id').references(() => customerAddresses.id, {
      onDelete: 'set null',
    }),
    deliveryAddressSnapshot: jsonb('delivery_address_snapshot')
      .$type<Record<string, unknown>>()
      .notNull(),
    deliveryLatitude: doublePrecision('delivery_latitude').notNull(),
    deliveryLongitude: doublePrecision('delivery_longitude').notNull(),
    subtotal: decimal('subtotal', { precision: 12, scale: 2 }).notNull(),
    deliveryFee: decimal('delivery_fee', { precision: 12, scale: 2 }).notNull(),
    platformFee: decimal('platform_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxAmount: decimal('tax_amount', { precision: 12, scale: 2 }).notNull(),
    discountAmount: decimal('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    totalAmount: decimal('total_amount', { precision: 12, scale: 2 }).notNull(),
    packagingFee: decimal('packaging_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    deliveryTip: decimal('delivery_tip', { precision: 12, scale: 2 }).notNull().default('0.00'),
    handlingFee: decimal('handling_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    smallCartFee: decimal('small_cart_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    substitutionPreference: text('substitution_preference').notNull().default('call_me'),
    deliverySlotStart: timestamp('delivery_slot_start'),
    deliverySlotEnd: timestamp('delivery_slot_end'),
    cutleryRequested: boolean('cutlery_requested').notNull().default(true),
    deliveryInstructions: jsonb('delivery_instructions').$type<string[]>().notNull().default([]),
    recipientName: text('recipient_name'),
    recipientPhone: text('recipient_phone'),
    estimatedPrepMinutes: integer('estimated_prep_minutes'),
    rejectionReason: text('rejection_reason'),
    currency: text('currency').notNull().default('INR'),
    paymentMethod: text('payment_method').notNull().default('online'),
    paymentStatus: text('payment_status').notNull().default('pending'),
    status: text('status').notNull().default('created'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('order_bundles_customer_idx').on(t.customerId)],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderNumber: text('order_number').notNull().unique(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'restrict' }),
    bundleId: uuid('bundle_id').references(() => orderBundles.id, {
      onDelete: 'set null',
    }),
    merchantAccountId: uuid('merchant_account_id')
      .notNull()
      .references(() => merchantAccounts.id, { onDelete: 'restrict' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    storeNameSnapshot: text('store_name_snapshot').notNull(),
    deliveryAddressId: uuid('delivery_address_id').references(() => customerAddresses.id, {
      onDelete: 'set null',
    }),
    deliveryAddressSnapshot: jsonb('delivery_address_snapshot')
      .$type<Record<string, unknown>>()
      .notNull(),
    deliveryLatitude: doublePrecision('delivery_latitude').notNull(),
    deliveryLongitude: doublePrecision('delivery_longitude').notNull(),
    orderType: text('order_type').notNull(), // food | grocery | product | home_food
    status: text('status').notNull().default('created'),
    version: integer('version').notNull().default(1),
    paymentStatus: text('payment_status').notNull().default('pending'),
    paymentMethod: text('payment_method').notNull().default('online'),
    subtotal: decimal('subtotal', { precision: 12, scale: 2 }).notNull(),
    deliveryFee: decimal('delivery_fee', { precision: 12, scale: 2 }).notNull(),
    taxAmount: decimal('tax_amount', { precision: 12, scale: 2 }).notNull(),
    discountAmount: decimal('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    platformFee: decimal('platform_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    platformCommission: decimal('platform_commission', {
      precision: 12,
      scale: 2,
    })
      .notNull()
      .default('0.00'),
    totalAmount: decimal('total_amount', { precision: 12, scale: 2 }).notNull(),
    packagingFee: decimal('packaging_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    deliveryTip: decimal('delivery_tip', { precision: 12, scale: 2 }).notNull().default('0.00'),
    handlingFee: decimal('handling_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    smallCartFee: decimal('small_cart_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    substitutionPreference: text('substitution_preference').notNull().default('call_me'),
    deliverySlotStart: timestamp('delivery_slot_start'),
    deliverySlotEnd: timestamp('delivery_slot_end'),
    cutleryRequested: boolean('cutlery_requested').notNull().default(true),
    deliveryInstructions: jsonb('delivery_instructions').$type<string[]>().notNull().default([]),
    recipientName: text('recipient_name'),
    recipientPhone: text('recipient_phone'),
    estimatedPrepMinutes: integer('estimated_prep_minutes'),
    rejectionReason: text('rejection_reason'),
    currency: text('currency').notNull().default('INR'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index('orders_customer_idx').on(t.customerId),
    index('orders_store_status_idx').on(t.storeId, t.status),
    index('orders_merchant_idx').on(t.merchantAccountId),
    index('orders_bundle_idx').on(t.bundleId),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    catalogItemId: uuid('catalog_item_id').references(() => catalogItems.id, {
      onDelete: 'set null',
    }),
    variantId: uuid('variant_id').references(() => productVariants.id, {
      onDelete: 'set null',
    }),
    sourceCartItemId: uuid('source_cart_item_id'),
    sourceCartItemVersion: integer('source_cart_item_version'),
    itemNameSnapshot: text('item_name_snapshot').notNull(),
    variantNameSnapshot: text('variant_name_snapshot'),
    quantity: integer('quantity').notNull(),
    unitPrice: decimal('unit_price', { precision: 12, scale: 2 }).notNull(),
    lineTotal: decimal('line_total', { precision: 12, scale: 2 }).notNull(),
    selectedModifiers: jsonb('selected_modifiers')
      .$type<SelectedModifierSnapshot[]>()
      .notNull()
      .default([]),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
);

export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    changedByUserId: text('changed_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    reason: text('reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('order_status_history_order_idx').on(t.orderId)],
);

export const orderPayments = pgTable(
  'order_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    paymentMethod: text('payment_method').notNull(),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('INR'),
    status: text('status').notNull().default('pending'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('order_payments_order_idx').on(t.orderId)],
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderPaymentId: uuid('order_payment_id').references(() => orderPayments.id, {
      onDelete: 'set null',
    }),
    provider: text('provider').notNull(),
    providerTransactionId: text('provider_transaction_id').notNull().unique(),
    transactionType: text('transaction_type').notNull(), // charge | refund | payout
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    status: text('status').notNull(),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('payment_transactions_payment_idx').on(t.orderPaymentId)],
);

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderPaymentId: uuid('order_payment_id').references(() => orderPayments.id, {
      onDelete: 'set null',
    }),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    processedByUserId: text('processed_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('refunds_order_idx').on(t.orderId)],
);

export const offerRedemptions = pgTable(
  'offer_redemptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => offers.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    discountAmount: decimal('discount_amount', { precision: 12, scale: 2 }).notNull(),
    redeemedAt: timestamp('redeemed_at').defaultNow().notNull(),
  },
  (t) => [
    index('offer_redemptions_offer_idx').on(t.offerId),
    index('offer_redemptions_customer_idx').on(t.offerId, t.customerId),
    uniqueIndex('offer_redemptions_offer_order_uidx').on(t.offerId, t.orderId),
  ],
);

export const customerReviews = pgTable(
  'customer_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id').references(() => stores.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    rating: integer('rating').notNull(), // 1-5
    packagingRating: integer('packaging_rating'),
    deliveryRating: integer('delivery_rating'),
    feedbackTags: jsonb('feedback_tags').$type<string[]>().notNull().default([]),
    comment: text('comment'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('customer_reviews_store_idx').on(t.storeId),
    uniqueIndex('customer_reviews_order_uidx').on(t.orderId),
  ],
);

export const dishRatings = pgTable(
  'dish_ratings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'cascade' }),
    rating: integer('rating').notNull(),
    comment: text('comment'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('dish_ratings_item_idx').on(t.catalogItemId),
    uniqueIndex('dish_ratings_order_item_uidx').on(t.orderId, t.catalogItemId),
  ],
);

export const customerFavorites = pgTable(
  'customer_favorites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    catalogItemId: uuid('catalog_item_id').references(() => catalogItems.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('customer_favorites_customer_idx').on(t.customerId),
    index('customer_favorites_store_idx').on(t.storeId),
  ],
);
