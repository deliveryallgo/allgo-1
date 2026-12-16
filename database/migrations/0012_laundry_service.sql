CREATE TABLE IF NOT EXISTS "laundry_services" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "store_id" uuid NOT NULL REFERENCES "stores"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "category" text NOT NULL,
  "unit_type" text DEFAULT 'piece' NOT NULL,
  "price" numeric(10, 2) NOT NULL,
  "image_url" text NOT NULL,
  "description" text,
  "estimated_hours" integer DEFAULT 24 NOT NULL,
  "is_available" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "laundry_services_store_idx" ON "laundry_services" ("store_id");

CREATE TABLE IF NOT EXISTS "laundry_bookings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL REFERENCES "customer_profiles"("id") ON DELETE CASCADE,
  "store_id" uuid NOT NULL REFERENCES "stores"("id") ON DELETE CASCADE,
  "pickup_partner_id" uuid REFERENCES "mobility_partner_profiles"("id") ON DELETE SET NULL,
  "delivery_partner_id" uuid REFERENCES "mobility_partner_profiles"("id") ON DELETE SET NULL,
  "status" text DEFAULT 'booking_placed' NOT NULL,
  "processing_stage" text,
  "pickup_date" text NOT NULL,
  "pickup_slot" text NOT NULL,
  "delivery_date" text NOT NULL,
  "delivery_slot" text NOT NULL,
  "pickup_address" text NOT NULL,
  "instructions" text,
  "subtotal_amount" numeric(10, 2) NOT NULL,
  "delivery_fee" numeric(10, 2) DEFAULT '0.00' NOT NULL,
  "total_amount" numeric(10, 2) NOT NULL,
  "payment_method" text DEFAULT 'cod' NOT NULL,
  "payment_status" text DEFAULT 'pending' NOT NULL,
  "rating" integer,
  "review_comment" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "laundry_bookings_customer_idx" ON "laundry_bookings" ("customer_id");
CREATE INDEX IF NOT EXISTS "laundry_bookings_store_idx" ON "laundry_bookings" ("store_id");
CREATE INDEX IF NOT EXISTS "laundry_bookings_status_idx" ON "laundry_bookings" ("status");

CREATE TABLE IF NOT EXISTS "laundry_booking_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "laundry_bookings"("id") ON DELETE CASCADE,
  "service_id" uuid NOT NULL REFERENCES "laundry_services"("id") ON DELETE RESTRICT,
  "service_name" text NOT NULL,
  "quantity" integer NOT NULL,
  "unit_price" numeric(10, 2) NOT NULL,
  "line_total" numeric(10, 2) NOT NULL
);

CREATE INDEX IF NOT EXISTS "laundry_booking_items_booking_idx" ON "laundry_booking_items" ("booking_id");
