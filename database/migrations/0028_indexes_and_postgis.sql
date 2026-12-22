-- 0028: Deduplicated unique/performance indexes + PostGIS geo columns.
-- Run OUTSIDE a transaction (CREATE INDEX CONCURRENTLY cannot run inside BEGIN/COMMIT).
-- Skips indexes that already exist in the schema (shopping_carts_customer_store_uidx,
-- merchant_followers_uidx, etc.).

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gin;
CREATE EXTENSION IF NOT EXISTS postgis;

-- Unique integrity indexes
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS inventory_one_row
  ON inventory (store_id, catalog_item_id, variant_id) NULLS NOT DISTINCT;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS favorite_once
  ON customer_favorites (customer_id, store_id, catalog_item_id) NULLS NOT DISTINCT;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS delivery_one_winner
  ON delivery_assignments (delivery_job_id) WHERE status = 'accepted';
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ride_one_winner
  ON ride_assignments (ride_request_id) WHERE status = 'accepted';

-- Missing high-value query indexes (keyset pagination & search)
CREATE INDEX CONCURRENTLY IF NOT EXISTS catalog_categories_store_sort
  ON catalog_categories (store_id, sort_order);
CREATE INDEX CONCURRENTLY IF NOT EXISTS catalog_items_listing
  ON catalog_items (store_id, category_id, name, id) WHERE is_available;
CREATE INDEX CONCURRENTLY IF NOT EXISTS catalog_items_search
  ON catalog_items USING gin (store_id, name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS inventory_item
  ON inventory (catalog_item_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_customer_created
  ON orders (customer_id, created_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_store_queue
  ON orders (store_id, status, created_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS bundles_customer_created
  ON order_bundles (customer_id, created_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS assign_partner_status
  ON delivery_assignments (partner_id, status);
CREATE INDEX CONCURRENTLY IF NOT EXISTS tracking_job_created
  ON delivery_tracking_events (delivery_job_id, created_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS stops_order
  ON delivery_stops (order_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS rides_customer_created
  ON ride_requests (customer_id, created_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS ride_assign_partner_status
  ON ride_assignments (partner_id, status);
CREATE INDEX CONCURRENTLY IF NOT EXISTS laundry_customer_created
  ON laundry_bookings (customer_id, created_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS activity_customer
  ON customer_activity (customer_id, created_at DESC, source_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS reservations_expiry
  ON stock_reservations (expires_at) WHERE status = 'held';
CREATE INDEX CONCURRENTLY IF NOT EXISTS payments_purpose
  ON payments (purpose_type, purpose_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS outbox_status_created
  ON notification_outbox (status, created_at);

-- PostGIS geography columns & GiST spatial indexes
ALTER TABLE store_locations ADD COLUMN IF NOT EXISTS geog geography(Point,4326)
  GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(longitude, latitude),4326)::geography) STORED;
ALTER TABLE partner_availability ADD COLUMN IF NOT EXISTS geog geography(Point,4326)
  GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(current_longitude, current_latitude),4326)::geography) STORED;
CREATE INDEX CONCURRENTLY IF NOT EXISTS store_locations_geog
  ON store_locations USING gist (geog);
CREATE INDEX CONCURRENTLY IF NOT EXISTS partners_online_geog
  ON partner_availability USING gist (geog) WHERE is_online;
