-- 0027: AllGo DB upgrade — unified activity, stock reservations, payments,
-- registration/KYC compliance (Aadhaar result-only), payout accounts,
-- partner exclusivity, merchant earnings/payouts, and SQL helper functions.
-- Additive & idempotent. Preserves existing laundry_bookings.pickup_address (text)
-- by adding pickup_address_snapshot / delivery_address_snapshot (jsonb).

BEGIN;

-- 1. Existing table column additions
ALTER TABLE customer_profiles
  ADD COLUMN IF NOT EXISTS adult_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS language text,
  ADD COLUMN IF NOT EXISTS emergency_name text,
  ADD COLUMN IF NOT EXISTS emergency_phone text;

ALTER TABLE partner_vehicles
  ADD COLUMN IF NOT EXISTS manufacture_year integer,
  ADD COLUMN IF NOT EXISTS fuel_type text,
  ADD COLUMN IF NOT EXISTS load_capacity_kg integer,
  ADD COLUMN IF NOT EXISTS is_self_owned boolean,
  ADD COLUMN IF NOT EXISTS owner_name text;

ALTER TABLE delivery_stops
  ADD COLUMN IF NOT EXISTS contact_name text,
  ADD COLUMN IF NOT EXISTS contact_phone text;

ALTER TABLE laundry_bookings
  ADD COLUMN IF NOT EXISTS pickup_address_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS delivery_address_snapshot jsonb;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_address_snapshot jsonb;

-- 2. Core unified tables
CREATE TABLE IF NOT EXISTS customer_activity (
  customer_id   uuid NOT NULL REFERENCES customer_profiles(id) ON DELETE CASCADE,
  activity_type text NOT NULL CHECK (activity_type IN ('order','ride','parcel','laundry')),
  source_id     uuid NOT NULL,
  status        text NOT NULL,
  title         text,
  amount_paise  bigint,
  created_at    timestamptz NOT NULL,
  PRIMARY KEY (activity_type, source_id)
);

CREATE TABLE IF NOT EXISTS stock_reservations (
  order_id     uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  quantity     integer NOT NULL CHECK (quantity > 0),
  status       text NOT NULL DEFAULT 'held' CHECK (status IN ('held','used','released')),
  expires_at   timestamptz NOT NULL,
  PRIMARY KEY (order_id, inventory_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid NOT NULL REFERENCES customer_profiles(id),
  purpose_type    text NOT NULL CHECK (purpose_type IN ('laundry','pass','wallet_topup')),
  purpose_id      uuid NOT NULL,
  provider        text NOT NULL,
  provider_txn_id text,
  amount_paise    bigint NOT NULL CHECK (amount_paise > 0),
  status          text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_txn_id)
);

-- 3. People, compliance, KYC & settlements
CREATE TABLE IF NOT EXISTS partner_personal (
  partner_id        uuid PRIMARY KEY REFERENCES mobility_partner_profiles(id),
  date_of_birth     date NOT NULL,
  gender            text,
  alternate_phone   text,
  current_address   jsonb NOT NULL,
  permanent_address jsonb,
  languages         text[],
  emergency_name    text NOT NULL,
  emergency_phone   text NOT NULL,
  blood_group       text,
  nominee_name      text,
  nominee_relation  text,
  eshram_uan        text UNIQUE,
  joined_at         timestamptz,
  exited_at         timestamptz
);

CREATE TABLE IF NOT EXISTS merchant_legal (
  merchant_account_id   uuid PRIMARY KEY REFERENCES merchant_accounts(id),
  legal_name            text NOT NULL,
  constitution          text NOT NULL CHECK (constitution IN ('individual','proprietorship','partnership','llp','company','other')),
  registered_address    jsonb NOT NULL,
  owner_name            text NOT NULL,
  owner_phone           text NOT NULL,
  owner_email           text,
  commission_bps        integer CHECK (commission_bps BETWEEN 0 AND 10000),
  agreement_version     text,
  agreement_accepted_at timestamptz
);

CREATE TABLE IF NOT EXISTS payout_accounts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type           text NOT NULL CHECK (owner_type IN ('merchant','partner')),
  owner_id             uuid NOT NULL,
  holder_name          text NOT NULL,
  ifsc                 text,
  account_last4        text CHECK (account_last4 ~ '^[0-9]{4}$'),
  upi_id               text,
  provider_account_ref text,
  verified_at          timestamptz,
  is_active            boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS payout_one_active
  ON payout_accounts (owner_type, owner_id) WHERE is_active;

CREATE TABLE IF NOT EXISTS kyc_documents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type     text NOT NULL CHECK (subject_type IN ('merchant','store','partner','vehicle')),
  subject_id       uuid NOT NULL,
  doc_type         text NOT NULL,
  number_encrypted bytea,
  number_last4     text,
  file_key         text,
  verify_method    text,
  verify_ref       text,
  status           text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','verified','rejected','expired')),
  valid_until      date,
  verified_by      text,
  verified_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aadhaar_result_only CHECK (
    doc_type <> 'aadhaar'
    OR (number_encrypted IS NULL AND number_last4 IS NULL AND file_key IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS kyc_subject ON kyc_documents (subject_type, subject_id, doc_type, status);
CREATE INDEX IF NOT EXISTS kyc_expiry ON kyc_documents (valid_until) WHERE status = 'verified';

CREATE TABLE IF NOT EXISTS kyc_requirements (
  subject_type text NOT NULL,
  service      text NOT NULL,
  doc_type     text NOT NULL,
  motor_only   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (subject_type, service, doc_type)
);

INSERT INTO kyc_requirements (subject_type, service, doc_type, motor_only)
SELECT 'partner', s, d, d = 'driving_licence'
  FROM unnest(ARRAY['delivery','parcel','laundry','ride']) s,
       unnest(ARRAY['profile_photo','pan','police_verification','driving_licence']) d
UNION ALL
SELECT 'partner', 'ride', d, false
  FROM unnest(ARRAY['medical_fitness','psychological_check','health_insurance','term_insurance','induction_training']) d
UNION ALL
SELECT 'vehicle', s, d, true
  FROM unnest(ARRAY['delivery','parcel','laundry','ride']) s,
       unnest(ARRAY['rc','vehicle_insurance','puc']) d
UNION ALL
SELECT 'vehicle', 'ride', d, true
  FROM unnest(ARRAY['fitness_certificate','permit']) d
UNION ALL
SELECT 'merchant', s, d, false
  FROM unnest(ARRAY['food','grocery']) s,
       unnest(ARRAY['pan','fssai']) d
UNION ALL
SELECT 'merchant', 'laundry', d, false
  FROM unnest(ARRAY['pan','shop_licence']) d
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS consents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        text NOT NULL,
  purpose        text NOT NULL,
  notice_version text NOT NULL,
  given_at       timestamptz NOT NULL DEFAULT now(),
  withdrawn_at   timestamptz
);
CREATE INDEX IF NOT EXISTS consents_user ON consents (user_id, purpose);

CREATE TABLE IF NOT EXISTS partner_active_jobs (
  job_type   text NOT NULL CHECK (job_type IN ('delivery','parcel','laundry','ride')),
  job_id     uuid NOT NULL,
  partner_id uuid NOT NULL REFERENCES mobility_partner_profiles(id),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_type, job_id)
);
CREATE INDEX IF NOT EXISTS active_jobs_partner ON partner_active_jobs (partner_id);

CREATE TABLE IF NOT EXISTS merchant_payouts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_account_id uuid NOT NULL REFERENCES merchant_accounts(id),
  amount_paise        bigint NOT NULL CHECK (amount_paise > 0),
  status              text NOT NULL,
  reference_number    text UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS merchant_earnings (
  order_id            uuid PRIMARY KEY REFERENCES orders(id),
  merchant_account_id uuid NOT NULL REFERENCES merchant_accounts(id),
  gross_paise         bigint NOT NULL,
  commission_paise    bigint NOT NULL,
  tax_paise           bigint NOT NULL DEFAULT 0,
  net_paise           bigint NOT NULL,
  payout_id           uuid REFERENCES merchant_payouts(id),
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS earnings_unpaid
  ON merchant_earnings (merchant_account_id) WHERE payout_id IS NULL;

-- 4. Stock & Wallet CHECK constraints
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_stock_ck') THEN
    ALTER TABLE inventory ADD CONSTRAINT inventory_stock_ck
      CHECK (quantity_on_hand >= 0 AND reserved_quantity >= 0 AND reserved_quantity <= quantity_on_hand);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wallets_balance_ck') THEN
    ALTER TABLE wallets ADD CONSTRAINT wallets_balance_ck
      CHECK (balance_paise >= 0);
  END IF;
END $$;

-- 5. Functions & Triggers
CREATE OR REPLACE FUNCTION reserve_stock(p_order uuid, p_items jsonb, p_ttl interval DEFAULT '10 minutes')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT (e->>'inventory_id')::uuid AS inv, sum((e->>'quantity')::int)::int AS qty
           FROM jsonb_array_elements(p_items) e GROUP BY 1 ORDER BY 1
  LOOP
    INSERT INTO stock_reservations AS s (order_id, inventory_id, quantity, expires_at)
    VALUES (p_order, r.inv, r.qty, now() + p_ttl)
    ON CONFLICT (order_id, inventory_id) DO UPDATE
      SET status = 'held', quantity = excluded.quantity, expires_at = excluded.expires_at
      WHERE s.status = 'released';
    IF NOT FOUND THEN CONTINUE; END IF;
    UPDATE inventory SET reserved_quantity = reserved_quantity + r.qty
     WHERE id = r.inv AND quantity_on_hand - reserved_quantity >= r.qty;
    IF NOT FOUND THEN RAISE EXCEPTION 'out_of_stock:%', r.inv; END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION confirm_stock(p_order uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  UPDATE stock_reservations SET expires_at = 'infinity' WHERE order_id = p_order AND status = 'held';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION finish_stock(p_order uuid, p_outcome text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r record; n integer := 0;
BEGIN
  IF p_outcome NOT IN ('used','released') THEN RAISE EXCEPTION 'bad outcome %', p_outcome; END IF;
  FOR r IN SELECT inventory_id, quantity FROM stock_reservations
           WHERE order_id = p_order AND status = 'held' ORDER BY inventory_id FOR UPDATE
  LOOP
    UPDATE inventory SET reserved_quantity = reserved_quantity - r.quantity,
      quantity_on_hand = quantity_on_hand - CASE WHEN p_outcome = 'used' THEN r.quantity ELSE 0 END
     WHERE id = r.inventory_id;
    UPDATE stock_reservations SET status = p_outcome WHERE order_id = p_order AND inventory_id = r.inventory_id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION release_expired_stock() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT order_id, inventory_id, quantity FROM stock_reservations
           WHERE status = 'held' AND expires_at < now() ORDER BY inventory_id FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE inventory SET reserved_quantity = reserved_quantity - r.quantity WHERE id = r.inventory_id;
    UPDATE stock_reservations SET status = 'released' WHERE order_id = r.order_id AND inventory_id = r.inventory_id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION accept_delivery_job(p_job uuid, p_partner uuid, p_status text)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  UPDATE delivery_jobs SET partner_id = p_partner, status = p_status WHERE id = p_job AND partner_id IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE delivery_assignments SET status = 'accepted', responded_at = now()
   WHERE delivery_job_id = p_job AND partner_id = p_partner AND status = 'offered';
  IF NOT FOUND THEN RAISE EXCEPTION 'no_open_offer'; END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION wallet_debit(
  p_wallet uuid, p_amount integer, p_key text, p_type text,
  p_ref_type text, p_ref_id text, p_description text
) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE bal integer; done integer;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'amount must be positive'; END IF;
  SELECT balance_paise INTO bal FROM wallets WHERE id = p_wallet FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  SELECT balance_after_paise INTO done FROM wallet_ledger WHERE idempotency_key = p_key AND wallet_id = p_wallet;
  IF FOUND THEN RETURN done; END IF;
  IF bal < p_amount THEN RAISE EXCEPTION 'insufficient_balance'; END IF;
  UPDATE wallets SET balance_paise = bal - p_amount WHERE id = p_wallet;
  INSERT INTO wallet_ledger (wallet_id, type, amount_paise, balance_after_paise, idempotency_key,
                             reference_type, reference_id, description)
  VALUES (p_wallet, p_type, p_amount, bal - p_amount, p_key, p_ref_type, p_ref_id, p_description);
  RETURN bal - p_amount;
END $$;

CREATE OR REPLACE FUNCTION copy_order_address() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.delivery_address_snapshot IS NULL AND NEW.delivery_address_id IS NOT NULL THEN
    SELECT to_jsonb(a) INTO NEW.delivery_address_snapshot FROM customer_addresses a WHERE a.id = NEW.delivery_address_id;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER orders_address BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION copy_order_address();

CREATE OR REPLACE FUNCTION put_activity(
  p_customer uuid, p_type text, p_id uuid, p_status text,
  p_title text, p_rupees numeric, p_at timestamptz
) RETURNS void LANGUAGE sql AS $$
  INSERT INTO customer_activity (customer_id, activity_type, source_id, status, title, amount_paise, created_at)
  VALUES (p_customer, p_type, p_id, p_status, p_title, round(p_rupees * 100), p_at)
  ON CONFLICT (activity_type, source_id) DO UPDATE
    SET status = excluded.status, title = excluded.title, amount_paise = excluded.amount_paise;
$$;

CREATE OR REPLACE FUNCTION activity_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    PERFORM put_activity(NEW.customer_id, 'order', NEW.id, NEW.status, NEW.order_number, NEW.total_amount, NEW.created_at);
  ELSIF TG_TABLE_NAME = 'ride_requests' THEN
    IF NOT EXISTS (SELECT 1 FROM ride_trips WHERE ride_request_id = NEW.id) THEN
      PERFORM put_activity(NEW.customer_id, 'ride', NEW.id, NEW.status, NEW.dropoff_address, NEW.estimated_fare, NEW.created_at);
    END IF;
  ELSIF TG_TABLE_NAME = 'ride_trips' THEN
    UPDATE customer_activity SET status = NEW.status,
      amount_paise = coalesce(round(NEW.final_fare * 100), amount_paise)
     WHERE activity_type = 'ride' AND source_id = NEW.ride_request_id;
  ELSIF TG_TABLE_NAME = 'delivery_jobs' THEN
    IF NEW.order_id IS NULL AND NEW.bundle_id IS NULL AND NEW.customer_id IS NOT NULL THEN
      PERFORM put_activity(NEW.customer_id, 'parcel', NEW.id, NEW.status, 'Parcel', NEW.fee_amount, NEW.created_at);
    END IF;
  ELSE
    PERFORM put_activity(NEW.customer_id, 'laundry', NEW.id, NEW.status, 'Laundry',
      coalesce(NEW.adjusted_total_amount, NEW.total_amount), NEW.created_at);
  END IF;
  RETURN NULL;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['orders','ride_requests','ride_trips','delivery_jobs','laundry_bookings'] LOOP
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION activity_sync()',
      t || '_activity', t
    );
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION missing_partner_documents(p_partner uuid)
RETURNS TABLE (service text, subject text, doc_type text) LANGUAGE sql STABLE AS $$
  WITH v AS (SELECT id, vehicle_type FROM partner_vehicles WHERE partner_id = p_partner AND is_active),
  need AS (
    SELECT c.capability AS service, r.subject_type, r.doc_type, s.id AS subject_id
      FROM partner_service_capabilities c
      JOIN kyc_requirements r ON r.service = c.capability AND r.subject_type IN ('partner','vehicle')
      JOIN LATERAL (SELECT p_partner AS id WHERE r.subject_type = 'partner'
                    UNION ALL SELECT v.id FROM v WHERE r.subject_type = 'vehicle') s ON true
     WHERE c.partner_id = p_partner AND c.is_enabled
       AND (NOT r.motor_only OR EXISTS (SELECT 1 FROM v WHERE vehicle_type <> 'bicycle')))
  SELECT n.service, n.subject_type, n.doc_type FROM need n
   WHERE NOT EXISTS (
     SELECT 1 FROM kyc_documents d
      WHERE d.subject_type = n.subject_type AND d.subject_id = n.subject_id
        AND d.doc_type = n.doc_type AND d.status = 'verified'
        AND (d.valid_until IS NULL OR d.valid_until >= current_date)
   );
$$;

CREATE OR REPLACE FUNCTION claim_partner(p_partner uuid, p_type text, p_job uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE cap integer; n integer; rides integer;
BEGIN
  SELECT coalesce(max_concurrent_deliveries, 1) INTO cap
    FROM mobility_partner_profiles WHERE id = p_partner FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT count(*), count(*) FILTER (WHERE job_type = 'ride') INTO n, rides
    FROM partner_active_jobs WHERE partner_id = p_partner;
  IF rides > 0 OR (p_type = 'ride' AND n > 0) OR (p_type <> 'ride' AND n >= cap) THEN
    RETURN false;
  END IF;
  INSERT INTO partner_active_jobs (job_type, job_id, partner_id)
  VALUES (p_type, p_job, p_partner) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

-- 6. Idempotent backfill
UPDATE orders o SET delivery_address_snapshot = to_jsonb(a)
  FROM customer_addresses a
 WHERE a.id = o.delivery_address_id AND o.delivery_address_snapshot IS NULL;

INSERT INTO customer_activity (customer_id, activity_type, source_id, status, title, amount_paise, created_at)
SELECT customer_id, 'order', id, status, order_number, round(total_amount * 100), created_at FROM orders
UNION ALL
SELECT r.customer_id, 'ride', r.id, coalesce(t.status, r.status), r.dropoff_address,
       round(coalesce(t.final_fare, r.estimated_fare) * 100), r.created_at
  FROM ride_requests r LEFT JOIN ride_trips t ON t.ride_request_id = r.id
UNION ALL
SELECT customer_id, 'parcel', id, status, 'Parcel', round(fee_amount * 100), created_at FROM delivery_jobs
  WHERE order_id IS NULL AND bundle_id IS NULL AND customer_id IS NOT NULL
UNION ALL
SELECT customer_id, 'laundry', id, status, 'Laundry', round(coalesce(adjusted_total_amount, total_amount) * 100), created_at FROM laundry_bookings
ON CONFLICT DO NOTHING;

COMMIT;
