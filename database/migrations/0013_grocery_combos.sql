ALTER TABLE "catalog_items" ADD COLUMN IF NOT EXISTS "is_combo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN IF NOT EXISTS "combo_items" jsonb DEFAULT '[]'::jsonb NOT NULL;
