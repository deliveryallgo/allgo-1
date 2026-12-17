# Database Report

**Date:** 2026-12-17

## Schema & Migrations
- **Total Migrations (`database/migrations/`):** 16 SQL files (`0000_jazzy_mentor.sql` through `0015_laundry_intake_and_windows.sql`).
- **New/Preserved Migrations:**
  - `0013_grocery_combos.sql`: Preserved catalog combo fields.
  - `0014_ride_trip_ratings.sql`: Added `rating` (`integer` CHECK 1–5) and `review_comment` (`text`) to `ride_trips`.
  - `0015_laundry_intake_and_windows.sql`: Added `pickup_window_start`, `pickup_window_end`, `delivery_window_start`, `delivery_window_end` (`timestamptz`), `actual_weight_kg` (`numeric(6,2)`), `adjusted_total_amount` (`numeric(10,2)`), `garment_tag_code` (`text`), and `inspection_photo_urls` (`jsonb`) to `laundry_bookings`.

## Verification
- **`pnpm drizzle-kit check`:** Exit code `0` (`Everything's fine 🐶🔥`).
- **Pending:** Live PostgreSQL migration execution (`drizzle-kit migrate` / `psql`) against a running PostgreSQL instance was not performed in this workspace.
