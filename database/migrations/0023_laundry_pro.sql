ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "is_express" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "express_fee" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "coupon_code" text;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "discount_amount" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "intake_approval_status" text DEFAULT 'not_required' NOT NULL;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "delta_amount" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "delta_payment_status" text DEFAULT 'not_required' NOT NULL;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "stain_notes" text;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "care_preference" text DEFAULT 'fold' NOT NULL;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "pickup_otp_hash" text;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "delivery_otp_hash" text;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "pickup_proof_url" text;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "delivery_proof_url" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "laundry_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"photo_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "laundry_claims" ADD CONSTRAINT "laundry_claims_booking_id_laundry_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."laundry_bookings"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "laundry_claims" ADD CONSTRAINT "laundry_claims_customer_id_customer_profiles_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer_profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "laundry_claims_booking_idx" ON "laundry_claims" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "laundry_claims_customer_idx" ON "laundry_claims" USING btree ("customer_id");
