import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inventory } from '../catalog/index.js';
import { merchantAccounts } from '../merchants/index.js';
import { orders } from '../orders/index.js';
import { mobilityPartnerProfiles } from '../partners/index.js';
import { customerProfiles } from '../users/index.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const customerActivity = pgTable(
  'customer_activity',
  {
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id, { onDelete: 'cascade' }),
    activityType: text('activity_type').notNull(), // order | ride | parcel | laundry
    sourceId: uuid('source_id').notNull(),
    status: text('status').notNull(),
    title: text('title'),
    amountPaise: bigint('amount_paise', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.activityType, t.sourceId] }),
    index('activity_customer').on(t.customerId, t.createdAt, t.sourceId),
    check(
      'customer_activity_type_ck',
      sql`${t.activityType} IN ('order','ride','parcel','laundry')`,
    ),
  ],
);

export const stockReservations = pgTable(
  'stock_reservations',
  {
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    inventoryId: uuid('inventory_id')
      .notNull()
      .references(() => inventory.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull(),
    status: text('status').notNull().default('held'), // held | used | released
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.inventoryId] }),
    index('reservations_expiry')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'held'`),
    check('stock_reservations_qty_ck', sql`${t.quantity} > 0`),
    check('stock_reservations_status_ck', sql`${t.status} IN ('held','used','released')`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customerProfiles.id),
    purposeType: text('purpose_type').notNull(), // laundry | pass | wallet_topup
    purposeId: uuid('purpose_id').notNull(),
    provider: text('provider').notNull(),
    providerTxnId: text('provider_txn_id'),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    status: text('status').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('payments_provider_txn_uq').on(t.provider, t.providerTxnId),
    index('payments_purpose').on(t.purposeType, t.purposeId),
    check('payments_purpose_type_ck', sql`${t.purposeType} IN ('laundry','pass','wallet_topup')`),
    check('payments_amount_ck', sql`${t.amountPaise} > 0`),
  ],
);

export const partnerPersonal = pgTable('partner_personal', {
  partnerId: uuid('partner_id')
    .primaryKey()
    .references(() => mobilityPartnerProfiles.id),
  dateOfBirth: date('date_of_birth').notNull(),
  gender: text('gender'),
  alternatePhone: text('alternate_phone'),
  currentAddress: jsonb('current_address').$type<Record<string, unknown>>().notNull(),
  permanentAddress: jsonb('permanent_address').$type<Record<string, unknown>>(),
  languages: text('languages').array(),
  emergencyName: text('emergency_name').notNull(),
  emergencyPhone: text('emergency_phone').notNull(),
  bloodGroup: text('blood_group'),
  nomineeName: text('nominee_name'),
  nomineeRelation: text('nominee_relation'),
  eshramUan: text('eshram_uan').unique(),
  joinedAt: timestamp('joined_at', { withTimezone: true }),
  exitedAt: timestamp('exited_at', { withTimezone: true }),
});

export const merchantLegal = pgTable(
  'merchant_legal',
  {
    merchantAccountId: uuid('merchant_account_id')
      .primaryKey()
      .references(() => merchantAccounts.id),
    legalName: text('legal_name').notNull(),
    constitution: text('constitution').notNull(), // individual | proprietorship | partnership | llp | company | other
    registeredAddress: jsonb('registered_address').$type<Record<string, unknown>>().notNull(),
    ownerName: text('owner_name').notNull(),
    ownerPhone: text('owner_phone').notNull(),
    ownerEmail: text('owner_email'),
    commissionBps: integer('commission_bps'),
    agreementVersion: text('agreement_version'),
    agreementAcceptedAt: timestamp('agreement_accepted_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'merchant_legal_constitution_ck',
      sql`${t.constitution} IN ('individual','proprietorship','partnership','llp','company','other')`,
    ),
    check('merchant_legal_commission_ck', sql`${t.commissionBps} BETWEEN 0 AND 10000`),
  ],
);

export const payoutAccounts = pgTable(
  'payout_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerType: text('owner_type').notNull(), // merchant | partner
    ownerId: uuid('owner_id').notNull(),
    holderName: text('holder_name').notNull(),
    ifsc: text('ifsc'),
    accountLast4: text('account_last4'),
    upiId: text('upi_id'),
    providerAccountRef: text('provider_account_ref'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    uniqueIndex('payout_one_active')
      .on(t.ownerType, t.ownerId)
      .where(sql`${t.isActive}`),
    check('payout_accounts_owner_type_ck', sql`${t.ownerType} IN ('merchant','partner')`),
    check('payout_accounts_last4_ck', sql`${t.accountLast4} ~ '^[0-9]{4}$'`),
  ],
);

export const kycDocuments = pgTable(
  'kyc_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    subjectType: text('subject_type').notNull(), // merchant | store | partner | vehicle
    subjectId: uuid('subject_id').notNull(),
    docType: text('doc_type').notNull(),
    numberEncrypted: bytea('number_encrypted'),
    numberLast4: text('number_last4'),
    fileKey: text('file_key'),
    verifyMethod: text('verify_method'),
    verifyRef: text('verify_ref'),
    status: text('status').notNull().default('uploaded'), // uploaded | verified | rejected | expired
    validUntil: date('valid_until'),
    verifiedBy: text('verified_by'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('kyc_subject').on(t.subjectType, t.subjectId, t.docType, t.status),
    index('kyc_expiry')
      .on(t.validUntil)
      .where(sql`${t.status} = 'verified'`),
    check(
      'kyc_documents_subject_type_ck',
      sql`${t.subjectType} IN ('merchant','store','partner','vehicle')`,
    ),
    check(
      'kyc_documents_status_ck',
      sql`${t.status} IN ('uploaded','verified','rejected','expired')`,
    ),
    check(
      'aadhaar_result_only',
      sql`${t.docType} <> 'aadhaar' OR (${t.numberEncrypted} IS NULL AND ${t.numberLast4} IS NULL AND ${t.fileKey} IS NULL)`,
    ),
  ],
);

export const kycRequirements = pgTable(
  'kyc_requirements',
  {
    subjectType: text('subject_type').notNull(),
    service: text('service').notNull(),
    docType: text('doc_type').notNull(),
    motorOnly: boolean('motor_only').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.subjectType, t.service, t.docType] })],
);

export const consents = pgTable(
  'consents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id').notNull(),
    purpose: text('purpose').notNull(),
    noticeVersion: text('notice_version').notNull(),
    givenAt: timestamp('given_at', { withTimezone: true }).defaultNow().notNull(),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  },
  (t) => [index('consents_user').on(t.userId, t.purpose)],
);

export const partnerActiveJobs = pgTable(
  'partner_active_jobs',
  {
    jobType: text('job_type').notNull(), // delivery | parcel | laundry | ride
    jobId: uuid('job_id').notNull(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => mobilityPartnerProfiles.id),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.jobType, t.jobId] }),
    index('active_jobs_partner').on(t.partnerId),
    check(
      'partner_active_jobs_type_ck',
      sql`${t.jobType} IN ('delivery','parcel','laundry','ride')`,
    ),
  ],
);

export const merchantPayouts = pgTable('merchant_payouts', {
  id: uuid('id').defaultRandom().primaryKey(),
  merchantAccountId: uuid('merchant_account_id')
    .notNull()
    .references(() => merchantAccounts.id),
  amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
  status: text('status').notNull(),
  referenceNumber: text('reference_number').unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const merchantEarnings = pgTable(
  'merchant_earnings',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => orders.id),
    merchantAccountId: uuid('merchant_account_id')
      .notNull()
      .references(() => merchantAccounts.id),
    grossPaise: bigint('gross_paise', { mode: 'number' }).notNull(),
    commissionPaise: bigint('commission_paise', { mode: 'number' }).notNull(),
    taxPaise: bigint('tax_paise', { mode: 'number' }).notNull().default(0),
    netPaise: bigint('net_paise', { mode: 'number' }).notNull(),
    payoutId: uuid('payout_id').references(() => merchantPayouts.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('earnings_unpaid')
      .on(t.merchantAccountId)
      .where(sql`${t.payoutId} IS NULL`),
  ],
);

export const mediaObjects = pgTable(
  'media_objects',
  {
    key: text('key').primaryKey(),
    folder: text('folder').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    data: bytea('data').notNull(),
    isPrivate: boolean('is_private').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('media_objects_folder_owner_idx').on(t.folder, t.ownerUserId)],
);
