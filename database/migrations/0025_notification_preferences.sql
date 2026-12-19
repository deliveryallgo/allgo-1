CREATE TABLE IF NOT EXISTS "user_notification_preferences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL UNIQUE REFERENCES "user"("id") ON DELETE cascade,
  "push_enabled" boolean DEFAULT true NOT NULL,
  "order_updates" boolean DEFAULT true NOT NULL,
  "promotions" boolean DEFAULT true NOT NULL,
  "security_alerts" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
