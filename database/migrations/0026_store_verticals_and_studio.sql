-- 0026_store_verticals_and_studio.sql
-- Adds multi-vertical store capability table, vertical-scoped RBAC arrays,
-- document-to-vertical links with expiry, and optimistic concurrency version on orders.

CREATE TABLE IF NOT EXISTS "store_verticals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "store_id" uuid NOT NULL REFERENCES "stores"("id") ON DELETE CASCADE,
  "vertical_type" text NOT NULL,
  "vertical_sub_type" text,
  "kyc_status" text DEFAULT 'pending' NOT NULL,
  "operational_status" text DEFAULT 'offline' NOT NULL,
  "operating_hours" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "schema_version" integer DEFAULT 1 NOT NULL,
  "rejection_reason" text,
  "expires_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "store_verticals_store_type_uidx"
  ON "store_verticals" ("store_id", "vertical_type");

CREATE INDEX IF NOT EXISTS "store_verticals_type_kyc_idx"
  ON "store_verticals" ("vertical_type", "kyc_status");

ALTER TABLE "merchant_members"
  ADD COLUMN IF NOT EXISTS "vertical_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL;

ALTER TABLE "merchant_invitations"
  ADD COLUMN IF NOT EXISTS "vertical_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL;

ALTER TABLE "merchant_verification_documents"
  ADD COLUMN IF NOT EXISTS "store_vertical_id" uuid REFERENCES "store_verticals"("id") ON DELETE SET NULL;

ALTER TABLE "merchant_verification_documents"
  ADD COLUMN IF NOT EXISTS "expires_at" timestamp;

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;

-- Backfill food vertical for existing restaurant / home_kitchen stores
INSERT INTO "store_verticals" (
  "store_id",
  "vertical_type",
  "vertical_sub_type",
  "kyc_status",
  "operational_status",
  "capabilities",
  "schema_version"
)
SELECT
  s."id",
  'food',
  CASE
    WHEN ma."business_type" = 'home_kitchen' OR hkp."id" IS NOT NULL THEN 'home_kitchen'
    ELSE 'restaurant'
  END,
  s."verification_status",
  CASE
    WHEN s."verification_status" = 'approved' AND s."is_open" = true THEN 'online'
    ELSE 'offline'
  END,
  '["kot_print","prep_timer","modifiers","veg_flag"]'::jsonb,
  1
FROM "stores" s
INNER JOIN "merchant_accounts" ma ON ma."id" = s."merchant_account_id"
LEFT JOIN "home_kitchen_profiles" hkp ON hkp."store_id" = s."id"
WHERE s."deleted_at" IS NULL
  AND (ma."business_type" IN ('restaurant', 'home_kitchen') OR hkp."id" IS NOT NULL)
ON CONFLICT ("store_id", "vertical_type") DO NOTHING;

-- Backfill grocery vertical for existing retail / independent / multi-branch / brand stores
INSERT INTO "store_verticals" (
  "store_id",
  "vertical_type",
  "vertical_sub_type",
  "kyc_status",
  "operational_status",
  "capabilities",
  "schema_version"
)
SELECT
  s."id",
  'grocery',
  'supermarket',
  s."verification_status",
  CASE
    WHEN s."verification_status" = 'approved' AND s."is_open" = true THEN 'online'
    ELSE 'offline'
  END,
  '["sku_inventory","barcode_scan","substitutions","mrp_discount"]'::jsonb,
  1
FROM "stores" s
INNER JOIN "merchant_accounts" ma ON ma."id" = s."merchant_account_id"
WHERE s."deleted_at" IS NULL
  AND ma."business_type" IN ('independent_store', 'individual_seller', 'brand', 'multi_branch')
ON CONFLICT ("store_id", "vertical_type") DO NOTHING;

-- Backfill laundry vertical for stores that already have laundry services configured
INSERT INTO "store_verticals" (
  "store_id",
  "vertical_type",
  "vertical_sub_type",
  "kyc_status",
  "operational_status",
  "capabilities",
  "schema_version"
)
SELECT DISTINCT
  s."id",
  'laundry',
  NULL,
  s."verification_status",
  CASE
    WHEN s."verification_status" = 'approved' AND s."is_open" = true THEN 'online'
    ELSE 'offline'
  END,
  '["dual_slots","intake_weight","garment_tags","processing_stages"]'::jsonb,
  1
FROM "stores" s
INNER JOIN "laundry_services" ls ON ls."store_id" = s."id"
WHERE s."deleted_at" IS NULL
ON CONFLICT ("store_id", "vertical_type") DO NOTHING;
