ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "weight_kg" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "length_cm" integer;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "width_cm" integer;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "height_cm" integer;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "goods_category" text;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "is_fragile" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "restricted_items_confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "declared_value" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "insurance_fee" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "helper_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "loading_floor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "unloading_floor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "has_lift" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "helper_fee" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "payer_role" text DEFAULT 'sender' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "pickup_proof_url" text;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "public_tracking_token" text;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "rto_status" text;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "rto_fee" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "customer_rating" integer;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "customer_review" text;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "delivery_jobs" ADD CONSTRAINT "delivery_jobs_public_tracking_token_unique" UNIQUE("public_tracking_token");
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
