CREATE INDEX IF NOT EXISTS "platform_banners_placement_active_idx" ON "platform_banners" ("placement", "is_active");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wallet_ledger_wallet_created_idx" ON "wallet_ledger" ("wallet_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_user_idx" ON "support_tickets" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_status_idx" ON "support_tickets" ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_messages_ticket_created_idx" ON "support_messages" ("ticket_id", "created_at");
