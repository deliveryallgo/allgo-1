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
