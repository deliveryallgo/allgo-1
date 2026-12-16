# Implementation Log & Status

> [!IMPORTANT]
> **Maintenance Rule:** Whenever any feature, bugfix, migration, or refactor is completed, update this file under **Completed Changelog** (with date, summary, affected files, and verification) and update **Current Status & Known Gaps** if a gap was resolved or a new one was introduced.

---

## 1. Current Status Overview

| Area                                                  | Status               | Notes                                                                                              |
| ----------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------- |
| Shared Libs (`libs/*`, `packages/notifications`)      | Implemented & Tested | Core constants, types, env, utils, validation, permissions, location, payments, domain, api-client |
| Database Schema & Seed (`libs/database`, `database/`) | Implemented          | 11 schema modules, initial migration `0000_jazzy_mentor.sql`, idempotent `seed.ts`                 |
| Auth (`libs/auth`)                                    | Implemented          | Better Auth (Phone OTP, Admin, Organization, Bearer, rate limit, device session hooks)             |
| Backend API (`apps/api`)                              | Core Implemented     | 12 feature modules + uploads/media; platform service/banner/config/pricing endpoints and read-only wallet API added in this iteration |
| Web Admin (`apps/web/admin`)                          | Implemented          | Full dashboard, users, merchants, partners, orders/rides, settings, devices, profile               |
| Web Customer / Merchant / Driver                      | Core Implemented     | Auth/onboarding + primary dashboard flows wired; secondary UX/edge flows pending                   |
| Mobile Apps (`apps/mobile/*`)                         | Implemented          | `mobile-customer`, `mobile-merchant`, and `mobile-driver` wired to `@org/auth` & `@org/api-client` with `(auth)` and `(protected)` route trees |
| Unit Tests (`tests/unit/`)                            | Implemented          | Vitest coverage for app-core, domain logic, client cart state, permissions, environment and guards |
| API Tests (`tests/api/`)                              | Implemented          | Vitest coverage for API service and endpoint behavior                                              |
| E2E Tests (`tools/e2e/*/src/smoke/`)                  | Starter Only         | App-specific Playwright smoke tests and project configs                                            |

---

## 2. Known Gaps & Pending Work

### Backend (`apps/api`)

- **Inventory reservation/deduction**: `OrdersController.createOrder` does not check/reserve/decrement `inventory` or log `inventory_movements`; `discountAmount` is hardcoded `'0.00'`.
- **Delivery completion validation**: `PartnersController.completeDeliveryJob` does not validate transitions via `canTransitionDeliveryJob` or insert `order_status_history` / `delivery_tracking_events`.
- **Ride trip lifecycle checks**: `RidesController.startTrip` does not verify `startPin` or trip status; `completeTrip` does not verify `in_progress` status and uses estimated distance/duration; `reportSafetyEvent` does not verify trip participation.
- **Address onboarding error & default flag**: `UsersController.createAddress` throws a plain `Error` (HTTP 500) instead of `BadRequestException` when onboarding is incomplete, and does not unset prior default addresses.
- **Invitation completion**: `AdminController.inviteAdmin` and `MerchantsController.inviteStaff` persist invitation rows without sending email/SMS notifications or providing accept-invitation endpoints.
- **Unwired schema tables**: No endpoints yet for `merchant_verification_documents`, `business_hours`, `service_areas`, `catalog_categories`, `product_variants`, `menus`/`menu_items`, `product_images`, `offers`, `promotions`, `merchant_content`, `merchant_announcements`, `refunds`, `customer_reviews`, `partner_documents`, `partner_payouts`, `partner_ratings`, `ride_quotes`, or cart item update/delete.

### Web Apps (`apps/web/*`)

- **Hardcoded coordinates**: Customer onboarding, merchant onboarding, driver vehicle registration, and customer ride estimation hardcode Bengaluru coordinates (`12.9716, 77.5946`).
- **Customer (`web-customer`)**: Lacks a persistent cart drawer with quantity controls and an active ride status/tracking view; `onSignOut` clears local state instead of redirecting to `/login`.
- **Merchant (`web-merchant`)**: Catalog tab only supports adding items (no list/edit/delete); switching `selectedStoreId` does not re-fetch store orders; unapproved merchants are not blocked from `/dashboard`.
- **Driver (`web-driver`)**: `document-verification` has no file upload UI; dashboard has no post-accept active delivery/ride progression; unapproved partners are not blocked from `/dashboard`.
- **Admin (`web-admin`)**: Several `AppButton` usages pass `isPending` instead of `isLoading`; users table fetches `?limit=100` with client-side pagination only; leftover `api/hello/route.ts` exists in all 4 web apps.

### Mobile Apps (`apps/mobile/*`)

- Live device/simulator E2E and visual screenshot verification pending; all three apps are wired to `@org/auth` and `@org/api-client` (no `MobileHomePage` placeholders remain).

---

## 3. Completed Changelog

### 2026-12-16 — Swarm Production-Readiness Pass (AG-01–AG-04, AG-09–AG-12)
- **Implemented**:
  - **AG-09**: Enforced active job status, stop sequencing, and conditional DB updates in `completeDeliveryStop` (`apps/api/src/partners/partners.service.ts`), with 7/7 tests in `tests/api/partners-delivery-stop.spec.ts`.
  - **AG-04**: Added partial bundle cancellation (`scope: 'order' | 'bundle'`), per-child partial refund calculation, `refundedAmount <= capturedAmount` cap, duplicate refund prevention, and `deliveryStops` cancellation in `apps/api/src/orders/orders.service.ts` & `orders.controller.ts`, with 4/4 tests in `tests/api/orders-bundle-cancel.spec.ts`.
  - **AG-10**: Added dedicated `POST /api/uploads/delivery-proof` (`file` + `deliveryId`, partner ownership, magic-byte & 5 MB checks) in `apps/api/src/uploads/uploads.controller.ts` & `uploads.service.ts` (5/5 tests in `tests/api/uploads-delivery-proof.spec.ts`), and wired `deliveryId` in `apps/mobile/driver/src/app/(protected)/delivery/[deliveryId].tsx`.
  - **AG-11**: Added distinct `loading`, `unauthorized`, `error`, `not_found`, and `ready` states in `apps/mobile/driver/src/app/(protected)/(tabs)/deliveries/index.tsx` & `delivery/[deliveryId].tsx`.
  - **AG-02 & AG-03**: Added OneGo Bundle discoverability (`BundlePromoBanner`) in `apps/mobile/customer` Home, Cart, and Checkout, and clarified service boundaries (2–3 Food/Grocery stores per OneGo Bundle; Parcel & Rides separate).
  - **AG-01**: Updated `docs/frontend-and-mobile.md` and `docs/implementation-log.md` to reflect implemented mobile routes and API/auth wiring.
  - **Route Audits**: Audited `mobile-customer`, `mobile-merchant`, and `mobile-driver` protected routes; added inline error/retry states in `mobile-merchant` (`store/index.tsx`, `orders/index.tsx`, `offers/index.tsx`).
- **Partially Implemented / Intentionally Unsupported**:
  - **AG-12**: Bundle offer codes are intentionally unsupported (`offerSupported: false`, `400 Bad Request` when `offerCode` is provided; `calculateBundleOrderPricing` hardcodes `discountAmount: 0`).
- **Placeholder**: None remaining in `apps/mobile/*` (`MobileHomePage` removed).
- **Not Implemented**: Bundle promotions/offer-code discounting.
- **Not Verified**: `AG-07` cross-app lifecycle integration test, `api:typecheck`/`api:lint` (pending `backend-db`), and live device/simulator E2E.
- **Verification**:
  - `pnpm exec vitest run`: **Passed** (13/13 files, 156/156 tests).
  - `pnpm nx run mobile-customer:typecheck` & `lint`, `pnpm nx run mobile-merchant:typecheck` & `lint`, `pnpm nx typecheck mobile-driver` & `lint`: **Passed**.

### 2026-12-12 — Stabilization, Typecheck, Build & Test Verification
- **Summary**: Fixed Drizzle `sql`/`uniqueIndex` imports in `libs/database/src/schema/catalog/index.ts`, removed invalid `className` on `react-native-svg` `<Path>` in `packages/ui/mobile/src/components/primitives/phone-field.tsx`, fixed 27 TypeScript errors in `apps/mobile/customer` (duplicate `pickupLatitude`/`pickupLongitude` in `rides/[tripId].tsx`, `OrderDetail` coordinate typing in `orders/[orderId].tsx`, `quote` null-check in `(tabs)/cart/index.tsx`, ES2023 `toSorted` in `home/index.tsx` and `orders/index.tsx`, and typed route casts), and updated `tests/commerce.spec.ts` mocks for wallet/pricing-rule changes.
- **Verification**:
  - `pnpm nx build api`: **Passed** (13/13 tasks).
  - `pnpm nx typecheck mobile-customer`: **Passed** (19/19 tasks).
  - `pnpm drizzle-kit check`: **Passed** (`Everything's fine`).
  - `pnpm vitest run`: **110/111 passed** across 6 passing test files; 1 remaining mock issue in `tests/commerce.spec.ts` (`extraStopSurcharge` `NaN` in `quoteBundledOrder`) and 1 pre-existing `SyntaxError: Unexpected token 'typeof'` in `tests/mobile-auth-ui.spec.ts`.
  - **Not run**: Live simulator/device screenshot comparison, live PostgreSQL migration execution, and external provider E2E flows.

### 2026-12-12 — Customer App Data-Driven Foundation (Partial)
- **Summary**: Updated shared mobile light/dark palette to royal blue and semantic shared icon colors; hid legacy tabs and added the customer Orders/Track/Wallet/Profile navigation shape; removed the development component gallery containing sample business and price data; added server-configured onboarding slides, service/banners admin CRUD and app-config controls, paginated discovery with store imagery/ETA, category listing, floating cart bar, server-quoted cart lines, pricing-rule admin API and DB-driven single/bundle/parcel delivery, platform fee, and tax calculations, and read-only wallet/support/content screens.
- **Database**: Added migrations for platform tables, store cover image, order platform fee and partner payout pricing. A default pricing rule is inserted by the migration; operational/demo business catalog data was not added.
- **Verification**: `pnpm vitest run` was attempted. The initial run exposed missing pricing fixtures in existing commerce mocks; those mocks and pricing assertions were updated. One follow-up commerce run had a remaining stale-price test fixture mismatch, which was corrected, but could not be rerun because subsequent terminal invocations opened an unsupported alternate buffer. The full suite also reports a syntax error in the pre-existing/untracked `tests/mobile-auth-ui.spec.ts`. `pnpm check` stops at `format:check` on unrelated existing workspace files (including EAS JSON, schema index, platform controller and migration journal). Nx API build/typecheck was not confirmed. No simulator screenshot comparison, live database migration, API end-to-end, or provider integration was run.
- **Known remaining work**: Separate OTP screen/keypad, complete location picker and production geocoder integration, menu variants and grocery grouping, platform coupons, admin web forms for service/banner/pricing editing, support ticket APIs, wallet refunds/cashback ledger writers, rider route map/realtime interactions, transaction-safe user wallet operations, complete FAQ/content CRUD, design screenshot comparison, and end-to-end validation remain pending.

### 2026-12-08 — Shared Mobile UI Kit (`@org/ui-mobile`) & Expo App Migrations

- **Summary**: Fixed existing `@org/ui-mobile` components (`StoreCard`, `DeliveryJobCard`, `OrderStatusTimeline`, `DataTable`), built all primitives, navigation (`TabBarIcon`), and domain components (`feedback/`, `account/`, `onboarding/`, `orders/`, `delivery/`, `rides/`, `catalog/`, `money/`, `location/`), migrated all screens in `mobile-customer`, `mobile-driver`, and `mobile-merchant` away from `MobileHomePage` placeholders, and added the dev-only gallery route `apps/mobile/customer/src/app/__components.tsx`.
- **Verification**: `pnpm nx sync` and `tsc --noEmit` passed across `ui-mobile`, `mobile-customer`, `mobile-driver`, and `mobile-merchant`.

### 2026-12-08 — Full Codebase Documentation & Living Log Setup

- **Summary**: Audited the entire AllGo monorepo and created structured project documentation and a living implementation log.
- **Files Created/Updated**:
  - `README.md` (replaced Nx starter template with AllGo setup, ports, commands, and docs index)
  - `docs/architecture.md`
  - `docs/backend-api.md`
  - `docs/database-and-auth.md`
  - `docs/frontend-and-mobile.md`
  - `docs/implementation-log.md`
- **Verification**: Documentation verified against inspected source files across `apps/`, `libs/`, `packages/`, `database/`, `tests/`, and `tools/`.
