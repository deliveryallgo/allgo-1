# Implementation Report

**Date:** 2026-12-17  
**Scope:** Wave 1 (`#19`), Stage A (`#30`, `#31`), Stage B (`#34`, `#35`)

## 1. Backend, Schema, Payments & Real-Time (`#19`)
- **Payments (`libs/payments/src/index.ts`, `orders.service.ts`, `payments.controller.ts`, `payment-webhook.service.ts`):** Added live Razorpay Orders (`POST /v1/orders`) and Stripe PaymentIntents (`POST /v1/payment_intents`), `verifyRazorpayPaymentSignature`, `resolveWebhookSecret`, `normalizeProviderWebhookPayload`, and multi-header signature extraction.
- **Migrations & Schemas:** Added `0014_ride_trip_ratings.sql` (`rating`, `review_comment` on `ride_trips`) and `0015_laundry_intake_and_windows.sql` (pickup/delivery windows, `actual_weight_kg`, `adjusted_total_amount`, `garment_tag_code`, `inspection_photo_urls` on `laundry_bookings`), preserving `0013_grocery_combos.sql`.
- **Controllers & Endpoints:** Split `OrdersController` into `CartController`, `OrdersController`, `ParcelsController`, and `PaymentsController`; added `POST /rides/trips/:tripId/rate`, `PATCH /laundry/bookings/:bookingId/intake`, and `GET /laundry/driver/available`.
- **Real-Time SSE (`apps/api/src/events/`):** Added `EventsModule`, `EventBusService`, `InMemoryEventBusService`, and `GET /events/stream` (`AuthGuard` + `x-app-id`).

## 2. Mobility & Payments Integrity (`#30`)
- **`apps/api/src/rides/rides.service.ts`:** `completeTrip` and `confirmRidePayment` no longer mark online payments `CAPTURED` or create `partnerEarnings` from arbitrary `providerTransactionId`; removed untrusted driver `actualDistanceKm` fallback; added conditional status guard in `startTrip`.
- **`apps/api/src/partners/partners.service.ts`:** Replaced in-memory delivery OTP `Map` with durable DB-backed `deliveryTrackingEvents` OTP hash/expiry/attempt tracking; stopped returning raw OTP to drivers; enforced proof photo or `recipientName`.

## 3. Security Hardening (`#31`)
- **`apps/api/src/uploads/media.controller.ts`:** Protected `getPartnerDocument` with `@UseGuards(AuthGuard)`, owner/active-admin-with-verification-permission checks, suspended/banned account denial, and `Cache-Control: private, no-store`.
- **`packages/notifications/src/index.ts` & `libs/env/src/index.ts`:** Masked phone numbers in `sendOtpSms`, removed raw OTP logging, added 10s `AbortSignal.timeout` for Twilio, and forbade `SMS_PROVIDER=console` in `NODE_ENV=production`.

## 4. Branding & Infrastructure (`#34`, `#35`)
- **`apps/mobile/{customer,driver,merchant}/{app.json,eas.json}`:** Replaced `MERVHAT` with `AllGo` and removed `EXPO_PUBLIC_WS_URL`.
- **`.github/workflows/ci.yml`, `Dockerfile.api`, `Dockerfile.web`, `docker-compose.prod.yml`, `.env.example`:** Upgraded Node 22 -> 24, added Playwright chromium install and Expo export verification in CI, aligned `DATABASE_URL` in `docker-compose.prod.yml`, removed `EXPO_PUBLIC_WS_URL` from `.env.example`, and updated `tests/api/otp-sms.spec.ts` line 35 assertion.
