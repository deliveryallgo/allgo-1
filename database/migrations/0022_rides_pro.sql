ALTER TABLE "ride_requests" ADD COLUMN IF NOT EXISTS "surge_multiplier" numeric(4, 2) DEFAULT '1.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_requests" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp;--> statement-breakpoint
ALTER TABLE "ride_requests" ADD COLUMN IF NOT EXISTS "coupon_code" text;--> statement-breakpoint
ALTER TABLE "ride_requests" ADD COLUMN IF NOT EXISTS "discount_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_requests" ADD COLUMN IF NOT EXISTS "guest_name" text;--> statement-breakpoint
ALTER TABLE "ride_requests" ADD COLUMN IF NOT EXISTS "guest_phone" text;--> statement-breakpoint
ALTER TABLE "ride_quotes" ADD COLUMN IF NOT EXISTS "surge_multiplier" numeric(4, 2) DEFAULT '1.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_trips" ADD COLUMN IF NOT EXISTS "wait_time_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_trips" ADD COLUMN IF NOT EXISTS "toll_fee" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_trips" ADD COLUMN IF NOT EXISTS "tip_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_trips" ADD COLUMN IF NOT EXISTS "feedback_tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_fares" ADD COLUMN IF NOT EXISTS "surge_multiplier" numeric(4, 2) DEFAULT '1.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_fares" ADD COLUMN IF NOT EXISTS "surge_fare" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_fares" ADD COLUMN IF NOT EXISTS "wait_time_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_fares" ADD COLUMN IF NOT EXISTS "wait_time_fee" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_fares" ADD COLUMN IF NOT EXISTS "toll_fee" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_fares" ADD COLUMN IF NOT EXISTS "discount_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_fares" ADD COLUMN IF NOT EXISTS "tip_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ride_waypoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ride_request_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"address" text NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"arrived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ride_lost_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trip_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"photo_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'reported' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ride_waypoints" ADD CONSTRAINT "ride_waypoints_ride_request_id_ride_requests_id_fk" FOREIGN KEY ("ride_request_id") REFERENCES "public"."ride_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ride_lost_items" ADD CONSTRAINT "ride_lost_items_trip_id_ride_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."ride_trips"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ride_lost_items" ADD CONSTRAINT "ride_lost_items_customer_id_customer_profiles_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer_profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_waypoints_request_seq_idx" ON "ride_waypoints" USING btree ("ride_request_id","sequence");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_lost_items_trip_idx" ON "ride_lost_items" USING btree ("trip_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_lost_items_customer_idx" ON "ride_lost_items" USING btree ("customer_id");
