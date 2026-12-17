ALTER TABLE "ride_trips" ADD COLUMN IF NOT EXISTS "rating" integer;--> statement-breakpoint
ALTER TABLE "ride_trips" ADD COLUMN IF NOT EXISTS "review_comment" text;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ride_trips_rating_check'
  ) THEN
    ALTER TABLE "ride_trips" ADD CONSTRAINT "ride_trips_rating_check" CHECK ("rating" IS NULL OR ("rating" >= 1 AND "rating" <= 5));
  END IF;
END $$;
