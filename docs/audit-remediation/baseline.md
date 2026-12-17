# Phase 0 Baseline & Repository Audit

**Date:** 2026-12-17  
**Branch:** `main`  
**HEAD Commit SHA:** `91250184107b3972bad25c0a806b5137dc33a8c0`  
**Auditor:** `phase0-auditor`

---

## 1. Baseline Verification Results

| Check | Command | Exit Code | Result Summary |
| --- | --- | --- | --- |
| Format | `pnpm format:check` | `1` | Failed — 73 files have formatting differences |
| Nx Sync | `pnpm exec nx sync:check` | `1` | Failed — `apps/mobile/{customer,merchant,driver}/tsconfig.json` missing project references |
| Lint | `pnpm lint` | `1` | 22/28 tasks succeeded, 6 failed (`mobile-customer`, `mobile-merchant`, `mobile-driver`, `web-customer`, `ui-web`, `auth`) |
| Typecheck | `pnpm typecheck` | `1` | Blocked at start by `@nx/js:typescript-sync` out-of-sync workspace |
| Unit & API Tests | `pnpm exec vitest run` | `0` | Passed — 24/24 test files, 213/213 tests |
| Drizzle Schema | `pnpm drizzle-kit check` | `0` | Passed — `Everything's fine` |

---

## 2. Repository & Project Inventory

### 2.1 Active Nx Projects (28)
- **Backend & Web Apps (5):** `api`, `web-admin`, `web-customer`, `web-merchant`, `web-driver`
- **Mobile Apps (3):** `mobile-customer`, `mobile-merchant`, `mobile-driver`
- **E2E Projects (4):** `web-admin-e2e`, `web-customer-e2e`, `web-merchant-e2e`, `web-driver-e2e`
- **Shared Libraries & Packages (16):** `app-core`, `api-client`, `auth`, `constants`, `database`, `domain`, `env`, `location`, `notifications`, `payments`, `permissions`, `types`, `ui-mobile`, `ui-web`, `utils`, `validation`

### 2.2 NestJS Controllers (`apps/api/src`, 23 controllers)
- `admin/admin.controller.ts`
- `app/app.controller.ts`
- `catalog/catalog.controller.ts`
- `devices/devices.controller.ts`
- `discovery/discovery.controller.ts`
- `events/events.controller.ts` *(untracked, new SSE module)*
- `laundry/laundry.controller.ts`
- `locations/locations.controller.ts`
- `merchants/merchants.controller.ts`
- `notifications/notifications.controller.ts`
- `orders/cart.controller.ts` *(untracked, split from `orders.controller.ts`)*
- `orders/orders.controller.ts`
- `orders/parcels.controller.ts` *(untracked, split from `orders.controller.ts`)*
- `orders/payments.controller.ts` *(untracked, split from `orders.controller.ts`)*
- `partners/partners.controller.ts`
- `platform/platform.controller.ts`
- `rides/rides.controller.ts`
- `subscriptions/subscriptions.controller.ts`
- `support/support.controller.ts`
- `uploads/media.controller.ts`
- `uploads/uploads.controller.ts`
- `users/users.controller.ts`
- `wallet/wallet.controller.ts`

### 2.3 Database Migrations (`database/migrations`, 16 SQL files)
- `0000_jazzy_mentor.sql` through `0012_laundry_service.sql`
- `0013_grocery_combos.sql` *(untracked)*
- `0014_ride_trip_ratings.sql` *(untracked)*
- `0015_laundry_intake_and_windows.sql` *(untracked)*

### 2.4 Tests (`tests/`, 24 Vitest files)
- **Unit (`tests/unit/`):** `app-core.spec.ts`, `bundle-and-handoff.spec.ts`, `combos-and-discovery.spec.ts`, `customer-cart.spec.ts`, `platform.spec.ts`
- **API (`tests/api/`):** `admin-rbac-audit.spec.ts`, `auth-security-audit.spec.ts`, `commerce.spec.ts`, `cross-app-lifecycle.spec.ts`, `mandatory-images.spec.ts`, `mervhat-e2e.spec.ts`, `mobility.spec.ts`, `orders-bundle-cancel.spec.ts`, `orders-tracking-privacy.spec.ts`, `otp-sms.spec.ts`, `partners-delivery-stop.spec.ts`, `payments-refund-webhook.spec.ts`, `platform-admin-phone.spec.ts`, `platform-endpoints.spec.ts`, `rides-lifecycle.spec.ts`, `security-concurrency-audit.spec.ts`, `security-medium-low.spec.ts`, `uploads-delivery-proof.spec.ts`
- **Root (`tests/`):** `mobile-auth-ui.spec.ts`

---

## 3. Already Fixed / Present in Current Uncommitted Workspace

The working tree contains significant in-progress/uncommitted work that must be preserved:
- **Payments (`libs/payments/src/index.ts`):** Webhook signature verification (`verifyWebhookSignature`, `verifyProviderWebhookSignature` with Stripe/Razorpay handling) and commission breakdown helpers are implemented.
- **Orders Controller Split (`apps/api/src/orders/`):** Split into `orders.controller.ts`, `cart.controller.ts`, `parcels.controller.ts`, and `payments.controller.ts`.
- **Real-time SSE (`apps/api/src/events/`):** Added `EventsModule`, `EventsController` (`GET /api/events/stream` with `AuthGuard`), and `EventsService`, plus `use-live-events.ts` in `packages/ui/web` and `events-stream.ts` in `mobile-driver` and `mobile-merchant`.
- **Database Migrations:** Added `0013_grocery_combos.sql`, `0014_ride_trip_ratings.sql`, and `0015_laundry_intake_and_windows.sql`.

---

## 4. Existing Implementation Gaps vs. Remediation Requirements

### 4.1 Security
- **`apps/api/src/uploads/media.controller.ts`:** `getDeliveryProof` (`GET /api/media/delivery-proofs/:userId/:filename`) enforces `@UseGuards(AuthGuard)` and `isAdmin || isUploader`, **but `getPartnerDocument` (`GET /api/media/partner-documents/:userId/:filename`) has no `@UseGuards(AuthGuard)` and no ownership/admin check**, allowing unauthenticated access to partner KYC/verification documents.

### 4.2 Real-time & Mobile Configuration
- **`EXPO_PUBLIC_WS_URL`:** Still configured in `.env.example` (`ws://localhost:3000`) and all three mobile `eas.json` files (`apps/mobile/{customer,driver,merchant}/eas.json` -> `wss://allgo-25o1.onrender.com/delivery`), whereas the new real-time implementation uses SSE (`/api/events/stream`).

### 4.3 Branding (`MERVHAT` References)
- `git grep -i "mervhat"` found **84+ references** across:
  - `apps/mobile/{customer,driver,merchant}/app.json` (`"name": "MERVHAT"`, permission strings) and mobile support/laundry/account screens
  - `apps/web/{admin,customer,driver,merchant}/src/**` (page titles, layouts, global-error, auth, dashboard copy)
  - `database/seeds/mervhat-catalog.seed.ts` & `database/seeds/seed.ts`
  - `tests/api/mandatory-images.spec.ts` & `tests/api/mervhat-e2e.spec.ts`

### 4.4 CI/CD & Infrastructure
- **`.github/workflows/ci.yml`:** Uses `node-version: 22` while `README.md` specifies `Node.js 24+` and `package.json` uses `@types/node: ^24.0.0`. `Dockerfile.api` and `Dockerfile.web` also use `node:22-alpine`.
- **Workspace Sync & Formatting:** `pnpm exec nx sync:check`, `pnpm format:check`, `pnpm lint`, and `pnpm typecheck` all currently fail and must be remediated before CI can pass.
