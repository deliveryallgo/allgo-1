ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "pickup_window_start" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "pickup_window_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "delivery_window_start" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "delivery_window_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "actual_weight_kg" numeric(6, 2);--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "adjusted_total_amount" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "garment_tag_code" text;--> statement-breakpoint
ALTER TABLE "laundry_bookings" ADD COLUMN IF NOT EXISTS "inspection_photo_urls" jsonb DEFAULT '[]'::jsonb NOT NULL;
