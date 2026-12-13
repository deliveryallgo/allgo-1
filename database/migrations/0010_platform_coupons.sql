ALTER TABLE "offers" ALTER COLUMN "store_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "scope" text DEFAULT 'store' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "offers_platform_code_uidx" ON "offers" USING btree ("code") WHERE "offers"."scope" = 'platform' AND "offers"."code" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "offers_store_code_uidx" ON "offers" USING btree ("store_id","code") WHERE "offers"."scope" = 'store' AND "offers"."code" IS NOT NULL;