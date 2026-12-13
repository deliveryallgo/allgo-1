# AllGo — Verified Repository Baseline

## 1. Automated Test Baseline (Mocked Drizzle DBs)

- `pnpm vitest run`: **7 passed (7)** files, **111 passed (111)** tests (exit `0`).
  - `tests/unit/bundle-and-handoff.spec.ts`: `5/5`
  - `tests/unit/customer-cart.spec.ts`: `14/14`
  - `tests/unit/app-core.spec.ts`: `3/3`
  - `tests/api/commerce.spec.ts`: `57/57`
  - `tests/api/mobility.spec.ts`: `11/11`
  - `tests/unit/platform.spec.ts`: `14/14`
  - `tests/api/platform-endpoints.spec.ts`: `7/7`

## 2. TypeScript & Lint Baseline

- `apps/api`: `tsc -p apps/api/tsconfig.app.json --noEmit` — **0 errors** (exit `0`).
- `apps/api/src/orders/orders.controller.ts`: `oxlint` — **0 errors, 0 warnings** (exit `0`).
- `apps/mobile/customer`, `apps/mobile/driver`, `apps/mobile/merchant`: `tsc --noEmit` — **0 errors** (exit `0`).
- `apps/web/{customer,merchant,driver,admin}`: `tsc --noEmit` — **failing** (exit `1`) due to unbuilt `@org/ui-web` exports and `apps/web/customer` dashboard type mismatches.

## 3. Database Baseline (`/neondb`)

- `drizzle.__drizzle_migrations`: `0` rows (`[]`).
- `0000_jazzy_mentor`: all `87` tables & `129` FKs present (unrecorded).
- `0001_offer_redemptions`: **partially applied** (`rate_limit` exists; `offer_redemptions`, `order_bundles`, `delivery_stops`, and `ALTER TABLE`s missing).
- `0002_review_order_unique`: **not applied**.
- `0003_parcel_customer_payment`: **not applied**.
- `0004_cart_item_versioned_snapshot`: **applied** (`cart_items.version`, `order_items.source_cart_item_id`, `order_items.source_cart_item_version` verified; unrecorded).
