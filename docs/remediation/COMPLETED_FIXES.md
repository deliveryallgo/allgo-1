# Completed Fixes Log

This file records verified fixes completed during the master remediation pass (`2026-12-18`), along with previously completed audit-remediation baseline items (`ALLGO-HIST-01` through `ALLGO-HIST-08`).

## Historical Baseline Fixes (Pre-Session, Verified on Branch)

- **ALLGO-HIST-01 (`F1`)**: `getPartnerDocument` in `apps/api/src/uploads/media.controller.ts` protected with `AuthGuard`, ownership/active-admin verification permission checks, and `Cache-Control: private, no-store`.
- **ALLGO-HIST-02 (`F2`)**: `sendOtpSms` in `packages/notifications/src/index.ts` masks phone numbers, removes raw OTP logs, adds Twilio timeout; `libs/env/src/index.ts` forbids `SMS_PROVIDER=console` in production.
- **ALLGO-HIST-03 (`F3`)**: `apps/api/src/rides/rides.service.ts` stops marking online payments `CAPTURED` or creating `partnerEarnings` from untrusted `providerTransactionId` / `actualDistanceKm`.
- **ALLGO-HIST-04 (`F4`)**: `apps/api/src/partners/partners.service.ts` persists hashed delivery OTPs with expiry/attempt limits in `deliveryTrackingEvents`, hides raw OTPs from drivers, and enforces proof photo or `recipientName`.
- **ALLGO-HIST-05 (`F5`)**: Live Razorpay/Stripe initiation & webhook signature verification added in `libs/payments/src/index.ts`, `orders.service.ts`, `payments.controller.ts`, and `payment-webhook.service.ts`.
- **ALLGO-HIST-06 (`F6`)**: `EXPO_PUBLIC_WS_URL` removed from `.env.example` and `apps/mobile/{customer,driver,merchant}/eas.json`.
- **ALLGO-HIST-07 (`F7`)**: Mobile `app.json` names updated from `MERVHAT` to `AllGo`.
- **ALLGO-HIST-08 (`F8`)**: CI/Docker upgraded to Node 24 (`ci.yml`, `Dockerfile.api`, `Dockerfile.web`), `docker-compose.prod.yml` `DATABASE_URL` aligned.

## Active Remediation Session Fixes

### ALLGO-001 (P0) — Fixed Unhandled `ECONNRESET` Error in `RedisEventBusService` RESP2 Test

- **Root Cause:** The mock TCP server in `tests/api/notifications-and-events.spec.ts` (`net.createServer`) did not attach `error` listeners to accepted sockets and did not explicitly destroy server-side sockets when tearing down `RedisEventBusService`, causing an unhandled `Error: read ECONNRESET` event on Windows after `redisBus.onModuleDestroy()`.
- **Fix:** Tracked accepted sockets in a `Set<net.Socket>`, attached `socket.on('error', () => undefined)` and `socket.on('close', ...)` handlers, and wrapped test execution in `try/finally` to destroy remaining sockets and close the server cleanly.
- **Files Modified:** `tests/api/notifications-and-events.spec.ts`
- **Verification:** `pnpm exec vitest run tests/api/notifications-and-events.spec.ts` (6/6 passed, exit 0) and full `pnpm exec vitest run` (35/35 files, 258/258 tests passed, 0 unhandled errors, exit 0).

### ALLGO-002 (P1) — Fixed All 5 Failing Workspace Lint Targets

- **Root Cause:** 5 Nx projects (`auth`, `ui-web`, `mobile-customer`, `mobile-merchant`, `mobile-driver`) failed `@nx/oxlint:lint` due to `no-shadow`, `no-unmodified-loop-condition`, `no-await-in-loop`, `no-unused-vars`, `promise/always-return`, `unicorn/prefer-add-event-listener`, `unicorn/no-array-sort`, `oxc/no-map-spread`, and `unicorn/consistent-function-scoping`.
- **Fix:**
  - `libs/auth/src/server.ts`: Renamed `sendPhoneOtp` parameter from `phoneNumber` to `recipientPhone` to avoid shadowing the `phoneNumber` plugin import.
  - `packages/ui/web/src/hooks/use-live-events.ts`: Refactored SSE reconnect and `reader.read()` loops into recursive async helpers (`connectOnce`, `readNext`) with `scheduleReconnect` while keeping abort/backoff semantics identical.
  - `apps/mobile/customer/src/app/(protected)/laundry/bookings/[bookingId].tsx`: Removed unused `ActivityIndicator` import.
  - `apps/mobile/customer/src/app/_layout.tsx`: Returned `undefined` explicitly from `getLastNotificationResponseAsync().then(...)`.
  - `apps/mobile/merchant/src/lib/events-stream.ts`: Switched XHR listeners to `addEventListener`/`removeEventListener` and passed `scheduleReconnect` directly for `error`.
  - `apps/mobile/merchant/src/lib/offline-outbox.ts`: Used `.toSorted()`, avoided `.map(...)` object spread, and extracted recursive sequential `processNext` replay helper.
  - `apps/mobile/driver/src/app/(protected)/laundry/[bookingId].tsx`: Hoisted `formatTimeOnly` helper to module scope.
  - `apps/mobile/driver/src/app/(protected)/laundry/index.tsx`: Batched `untrackLaundryLeg` promises with `Promise.all` outside the loop.
  - `apps/mobile/driver/src/lib/events-stream.ts`: Replaced `while` stream read loop with recursive async `readNext` helper and switched XHR listeners to `addEventListener`.
  - `apps/mobile/driver/src/lib/offline-outbox.ts`: Replaced `.map(...)` spread with loop, extracted recursive sequential `processNext` flush helper, hoisted `handleWindowOnline`, and added `return undefined` in `.then(...)` handlers.
- **Verification:** `pnpm lint` passed 28/28 targets (exit 0); `pnpm exec vitest run` passed 35/35 files, 258/258 tests (exit 0).

### ALLGO-003 (P1) — Verified Workspace Typecheck & API Build (`T10`/`T11`/`F9`)

- **Root Cause:** `mobile-merchant` targets pre-ES2023 TypeScript libs, causing `Array#toSorted` in `apps/mobile/merchant/src/lib/offline-outbox.ts` to fail `TS2550` (`tsc --build --emitDeclarationOnly`), while `.slice().sort(...)` triggers `unicorn/no-array-sort` in `oxlint`. Meanwhile, previously reported `T10`/`T11` web typecheck mismatches were already resolved on this branch.
- **Fix:** Added a pure `sortEntriesByCreatedAt` helper in `apps/mobile/merchant/src/lib/offline-outbox.ts` that preserves immutability without relying on ES2023 `toSorted` or `Array#sort()`.
- **Files Modified:** `apps/mobile/merchant/src/lib/offline-outbox.ts`
- **Verification:** `pnpm nx lint mobile-merchant` (exit 0), `pnpm nx typecheck mobile-merchant` (exit 0), `pnpm typecheck` (37/37 tasks succeeded, exit 0), and `pnpm build:api` (13/13 tasks succeeded, exit 0).

### ALLGO-004 (P2) — Replaced Remaining User-Facing `MERVHAT` Branding in `apps/`

- **Root Cause:** 37 UI/app source files across `apps/mobile/{customer,driver,merchant}` and `apps/web/{admin,customer,driver,merchant}` still contained legacy `MERVHAT` / `Mervhat` brand copy (plus the transient `mervhat_driver_laundry_legs_${partnerId}` `localStorage` key in `apps/web/driver/src/app/(protected)/dashboard/driver-laundry-panel.tsx`).
- **Fix:** Replaced user-facing `MERVHAT` / `Mervhat` strings with `AllGo` (and `ALLGO` where ALL-CAPS was used, e.g., `ALLGO LAUNDRY`, `ALLGO UNIFIED SUPER-APP`) and updated the `localStorage` key to `allgo_driver_laundry_legs_${partnerId}`. Intentionally preserved legacy seed/test filenames and identifiers in `database/seeds/mervhat-catalog.seed.ts`, `database/seeds/seed.ts`, `tests/api/mervhat-e2e.spec.ts`, and `tests/api/mandatory-images.spec.ts` to avoid breaking existing seed scripts and tests.
- **Files Modified:** 7 files in `apps/mobile/**` and 30 files in `apps/web/**`.
- **Verification:** `git grep -il "mervhat" apps/` returned 0 matches (`APPS_MERVHAT_COUNT=0`); `pnpm lint` (28/28, exit 0), `pnpm typecheck` (37/37, exit 0), and `pnpm exec vitest run` (35/35 files, 258/258 tests, exit 0).

### ALLGO-005 (P2) — Formatted Workspace & Verified Full Local Quality Gate

- **Root Cause:** 32 files from prior commits and active remediation edits had Prettier formatting differences (`pnpm format:check` exited `1`).
- **Fix:** Executed `pnpm format` (`nx format:write`) across the workspace and verified the full local quality gate.
- **Verification:** `pnpm format:check` (exit 0), `pnpm sync:check` (exit 0), `pnpm drizzle-kit check` (exit 0), `pnpm lint` (28/28, exit 0), `pnpm typecheck` (37/37, exit 0), `pnpm exec vitest run` (35/35 files, 258/258 tests, 0 errors, exit 0), and `pnpm build:api` (13/13, exit 0).

## Wave 1–3 Remediation Fixes (`49b3cac` – Wave 3 QA)

### Lane 1A (`49b3cac`) — `BUG-02`, `BUG-06`, `BUG-07`, `BUG-08`, `SEC-STRIPE`

- **BUG-02 (P0):** Added `@UseGuards(AuthGuard)`, `@ApiBearerAuth()`, and `@ApiCookieAuth('allgo.session_token')` to `RidesController.createOnlinePaymentIntent` (`POST /rides/trips/:tripId/payment/intent`) in `apps/api/src/rides/rides.controller.ts`.
- **BUG-06 (P0):** Updated `StorageService.uploadObject` in `apps/api/src/uploads/storage.service.ts` and `UploadsService` (`uploadDeliveryProof`, `uploadPartnerDocument`) in `apps/api/src/uploads/uploads.service.ts` so `isPrivate: true` never returns `S3_PUBLIC_URL`, always returning authenticated `/api/media/...` proxy URLs instead.
- **BUG-07 (P1):** Updated `UploadsController.resolveOriginUrl` in `apps/api/src/uploads/uploads.controller.ts` to extract `new URL(configuredOrigin).origin` (with `.replace(/\/api\/auth$/, '')` fallback), preventing `/api/auth/api/media/...` URLs when `BETTER_AUTH_URL` contains `/api/auth`.
- **BUG-08 (P1):** Expanded `MediaController.getDeliveryProof` in `apps/api/src/uploads/media.controller.ts` to allow the uploading driver, the owning customer (verified against `deliveryProofs` + `deliveryJobs`/`orders`/`orderBundles`), or active `orders:read` platform staff, while rejecting unrelated users with `403 ForbiddenException`.
- **SEC-STRIPE (P1):** Updated `verifyProviderWebhookSignature` in `libs/payments/src/index.ts` to reject non-numeric (`!Number.isFinite(ts)`) and outside-300s (`Math.abs(now - ts) > 300`) Stripe `t=` timestamps.
- **Verification:** `tests/api/rides-payment-intent-auth.spec.ts` (4/4), `tests/api/uploads-s3-privacy.spec.ts` (3/3), `tests/unit/payment-webhook-normalization.spec.ts` (6/6), `tests/api/security-medium-low.spec.ts` (6/6), `tests/api/uploads-delivery-proof.spec.ts` (7/7).

### Lane 1B (`b517e49`) — `BUG-01`, `BUG-10`

- **BUG-01 (P0):** Updated `LaundryService.createBooking` in `apps/api/src/laundry/laundry.service.ts` so `paymentMethod: 'online'` initializes `paymentStatus: 'pending'` (never `'captured'`) and `paymentMethod: 'wallet'` debits `WalletService.debitUser` inside the database transaction before marking `paymentStatus: 'captured'`. Added `POST /laundry/bookings/:bookingId/payment/initiate` (`LaundryController.initiateBookingPayment` -> `LaundryService.initiateBookingPayment`) and laundry webhook handling in `apps/api/src/orders/payments/payment-webhook.service.ts`.
- **BUG-10 (P1):** Updated `LaundryService.completeDriverLeg` in `apps/api/src/laundry/laundry.service.ts` to record `partnerEarnings` idempotently by checking for existing `(partnerId, sourceType, sourceId)` entries inside the transaction and skipping duplicate inserts.
- **Verification:** `tests/api/laundry-payment-and-earnings.spec.ts` (4/4).

### Lane 1C (`b594914`) — `BUG-03`, `BUG-04`, `DB-IDX`

- **BUG-03 (P0):** Synchronized `database/migrations/meta/_journal.json` across all migration files (`0000`–`0016`) and verified `pnpm drizzle-kit check` (exit `0`).
- **BUG-04 (P1):** Updated `Dockerfile.api` to `COPY packages ./packages` alongside `apps/api`, `libs`, and `database`, and added `PUBLIC_API_URL` to `.env.example`.
- **DB-IDX (P2):** Added `database/migrations/0016_platform_indexes.sql` and matching index definitions in `libs/database/src/schema/platform/index.ts` for `platform_banners`, `wallet_ledger`, `support_tickets`, and `support_messages`.
- **Verification:** `tests/unit/migration-journal-sync.spec.ts` (1/1), `pnpm drizzle-kit check` (exit `0`), `pnpm build:api` (13/13, exit `0`). (`docker build -f Dockerfile.api .` deferred: `docker` CLI unavailable in local Windows host.)

### Lane 1D (`c2d82e2`) — `BUG-05`

- **BUG-05 (P1):** Implemented shared Razorpay/Stripe `PaymentGatewayModal` (`packages/ui/web/src/components/commerce/payment-gateway-modal.tsx`) and `PaymentGatewaySheet` (`packages/ui/mobile/src/components/commerce/payment-gateway-sheet.tsx`) and wired them into web and mobile checkout, rides, and laundry payment flows (`apps/web/customer`, `apps/mobile/customer`).
- **Verification:** `pnpm lint` (28/28, exit `0`), `pnpm typecheck` (37/37, exit `0`).

### Lane 2A (`b19ea4f`) — `BUG-09`, `BUG-12`, `DUP-01`, `REM-10`

- **BUG-09 (P1):** Added OSM Nominatim geocoding and reverse geocoding support with rate limiting, timeouts, and bounded TTL caching in `apps/api/src/locations/locations.controller.ts`.
- **BUG-12 (P1):** Added `refundGatewayPayment` (`refundStripePayment` / `refundRazorpayPayment`) in `libs/payments/src/index.ts` and `payoutMethod` (`'wallet' | 'original_source'`) support in `libs/validation/src/orders.ts` and `apps/api/src/orders/orders.service.ts`.
- **DUP-01 (P2):** Deduplicated `apps/web/admin/src/app/(protected)/dashboard/page.tsx` by redirecting `/dashboard` to `/`.
- **REM-10 (P2):** Replaced hardcoded support phone in `apps/web/customer/src/components/customer-shell.tsx` with dynamic `/support/config` fetch.
- **Verification:** `pnpm lint` (28/28, exit `0`), `pnpm typecheck` (37/37, exit `0`), `pnpm build:api` (13/13, exit `0`), `pnpm exec vitest run` (40/40 files, 275/275 tests, exit `0`).

### Wave 3 — QA & Verification Regression Suite

- Added `tests/api/rides-payment-intent-auth.spec.ts` (4 tests), `tests/api/laundry-payment-and-earnings.spec.ts` (4 tests), `tests/api/uploads-s3-privacy.spec.ts` (3 tests), `tests/unit/migration-journal-sync.spec.ts` (1 test), and extended `tests/unit/payment-webhook-normalization.spec.ts` (+4 tests, 6 total).
- Full Vitest suite: **40/40 files, 275/275 tests passed (exit `0`)**.
- **Remaining Gate Findings:**
  - `pnpm format:check` exited `1` on 7 Wave 1 files (`apps/api/src/laundry/laundry.service.ts`, `apps/api/src/orders/payments/payment-webhook.service.ts`, `apps/api/src/uploads/storage.service.ts`, `apps/api/src/uploads/uploads.controller.ts`, `apps/api/src/uploads/uploads.service.ts`, `database/migrations/meta/_journal.json`, `libs/database/src/schema/platform/index.ts`).
  - `pnpm build:web` exited `1` on Windows (`web-admin`, `web-driver`, `web-merchant`: `os error 1314` Windows symlink privilege; `web-customer`: `TurbopackInternalError` during `<ServerNftJsonAsset as Asset>::content`).
  - `docker build -f Dockerfile.api .` could not run locally because `docker` is not installed/available in `PATH` on this Windows host.

## Super-App Hardening & Vertical Parity Expansion (Waves 1A–3B)

- **Wave 1A (`be9344b`, `4e26c89`)**: Interactive Razorpay/Stripe hosted checkout bridge (`apps/api/src/orders/payments.controller.ts`), Stripe Elements card confirmation in Web `PaymentGatewayModal`, and shared Mobile `PaymentGatewaySheet` wired across Checkout, Rides, Laundry, and Parcel (`tests/api/payment-hosted-checkout.spec.ts`: 3/3 passed).
- **Wave 1B (`2cb3e54`)**: Added polymorphic super-app view models (`libs/app-core/src/view-models.ts`) and shared `@org/ui-mobile` + `@org/ui-web` primitives (`OrderItemsList`, `PriceSummary`, `OrderStatusTimeline`, `ProofOfDeliveryForm`, `ReviewForm`/`StarRatingForm`, `MapPreview`, `InvoiceReceiptCard`, `ScheduleSlotPicker`, `IssueClaimSheet`; `tests/unit/shared-view-models.spec.ts`: 3/3 passed).
- **Wave 2A — Grocery Pro (`919d159`, `0021_grocery_pro.sql`)**: Added MRP/% OFF, `brandName`, `unitLabel`, `shelfLifeDays`, `countryOfOrigin`, `stock_alerts`, bulk SKU/stock import, restock alert dispatch, grocery slot/fee fields, picker item substitution with atomic partial wallet refund, and reused shared mobile UI (`tests/api/grocery-pro.spec.ts`: 3/3 passed).
- **Wave 2B — Rides Pro (`992f199`, `0022_rides_pro.sql`)**: Added dynamic capped surge (`<= 2.5x`), up to 3 waypoints, future scheduled rides, promo coupons, guest ride fields, sanitized non-PII `GET /api/rides/share/:shareToken` (`410 Gone` post-completion), `tipTrip` earnings reconciliation, itemized receipt, lost-item claims, and shared UI reuse (`tests/api/rides-pro.spec.ts`: 4/4 passed).
- **Wave 2C — Laundry Pro (`dc8b5d3`, `0023_laundry_pro.sql`)**: Added express tier, care preferences, stain notes, `laundry_claims`, customer intake delta approve/reject wallet/payment settlement, hashed handover OTP + photo proof enforcement on `completeDriverLeg`, reschedule, invoice, refund, and shared UI reuse (`tests/api/laundry-pro.spec.ts`: 3/3 passed).
- **Wave 2D — Parcel / Porter Pro (`16b76f0`, `0024_parcel_pro.sql`)**: Added weight/dimensional surcharge, helper + floor/no-lift fees, declared-value insurance, restricted-goods confirmation, up to 5 multi-stop dropoffs, sanitized non-PII `GET /api/parcels/track/:token` (`410 Gone` post-delivery), RTO leg/fee triggering, GST invoice with `buyerGstin`, ratings, and shared UI reuse (`tests/api/parcel-pro.spec.ts`: 3/3 passed).
- **Wave 3A (`5c3807e`, `06f54ed`, `a4b2690`)**: Mirrored Web Food parity onto Customer, Merchant, and Driver web apps, consolidated Customer Web checkout & order detail onto shared `@org/ui-web` components (`PriceSummary`, `InvoiceReceiptCard`, `IssueClaimSheet`, `StarRatingForm` tags/subRatings), and added Playwright E2E specs under `tools/e2e/web-*-e2e/src/`.
- **Wave 3B (Migration Journal Sync & Final QA Gate)**: Registered `0021`–`0024` in `database/migrations/meta/_journal.json` (25/25 synced), added all 4 vertical API regression suites + `tools/e2e/web-customer-e2e/src/critical-flows.spec.ts`, verified `pnpm drizzle-kit check` (exit `0`), `tests/unit/migration-journal-sync.spec.ts` (1/1), and full workspace checks.
