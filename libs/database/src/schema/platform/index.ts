import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from '../auth/auth-schema.js';

export const serviceCategories = pgTable('service_categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  iconUrl: text('icon_url'),
  sortOrder: integer('sort_order').notNull().default(0),
  serviceType: text('service_type').notNull(), // food | grocery | parcel | documents | mobility | medicine | electronics | beauty | gift_items | laundry | home_services | gift_cards | insurance
  status: text('status').notNull().default('active'), // active | coming_soon | disabled
  showOnHome: boolean('show_on_home').notNull().default(true),
  cityAreas: jsonb('city_areas').$type<string[]>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const platformBanners = pgTable(
  'platform_banners',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    imageUrl: text('image_url').notNull(),
    deepLink: text('deep_link'),
    placement: text('placement').notNull().default('home_carousel'), // home_carousel | all_services_promo
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    startsAt: timestamp('starts_at'),
    endsAt: timestamp('ends_at'),
    targetCities: jsonb('target_cities').$type<string[]>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [index('platform_banners_placement_active_idx').on(t.placement, t.isActive)],
);

export const appConfig = pgTable('app_config', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const pricingRules = pgTable('pricing_rules', {
  id: uuid('id').defaultRandom().primaryKey(),
  serviceType: text('service_type').notNull().unique(), // food | grocery | parcel | documents | default
  baseDeliveryFeePaise: integer('base_delivery_fee_paise').notNull().default(2500),
  perKmFeePaise: integer('per_km_fee_paise').notNull().default(800),
  extraStopFeePaise: integer('extra_stop_fee_paise').notNull().default(1500),
  platformFeePaise: integer('platform_fee_paise').notNull().default(500),
  taxRateBps: integer('tax_rate_bps').notNull().default(500), // 500 bps = 5.00%
  partnerPayoutBps: integer('partner_payout_bps').notNull().default(8000),
  sizeMultipliers: jsonb('size_multipliers').$type<Record<string, number>>(),
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const wallets = pgTable('wallets', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id')
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: 'cascade' }),
  balancePaise: integer('balance_paise').notNull().default(0),
  currency: text('currency').notNull().default('INR'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const walletLedger = pgTable(
  'wallet_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    type: text('type').notNull(), // credit_refund | credit_cashback | credit_topup | debit_order
    amountPaise: integer('amount_paise').notNull(),
    balanceAfterPaise: integer('balance_after_paise').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    referenceType: text('reference_type'), // order | ride | parcel | payment
    referenceId: text('reference_id'),
    description: text('description').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('wallet_ledger_wallet_created_idx').on(t.walletId, t.createdAt)],
);

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull(),
    category: text('category').notNull().default('general'),
    orderId: text('order_id'),
    status: text('status').notNull().default('open'), // open | in_progress | resolved | closed
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('support_tickets_user_idx').on(t.userId),
    index('support_tickets_status_idx').on(t.status),
  ],
);

export const supportMessages = pgTable(
  'support_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => supportTickets.id, { onDelete: 'cascade' }),
    senderId: text('sender_id').notNull(),
    senderRole: text('sender_role').notNull(), // customer | support
    body: text('body').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('support_messages_ticket_created_idx').on(t.ticketId, t.createdAt)],
);

export const faqs = pgTable('faqs', {
  id: uuid('id').defaultRandom().primaryKey(),
  category: text('category').notNull().default('general'),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const contentPages = pgTable('content_pages', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(), // privacy | terms | about
  title: text('title').notNull(),
  bodyMarkdown: text('body_markdown').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
