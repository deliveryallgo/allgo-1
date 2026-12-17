# Payment Report

**Date:** 2026-12-17

## Implemented Changes
1. **Gateway Integration (`libs/payments/src/index.ts`):**
   - Live Razorpay Orders (`POST /v1/orders` via `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`) and Stripe PaymentIntents (`POST /v1/payment_intents` via `STRIPE_SECRET_KEY`) in `createMockOrProviderPaymentIntent`.
   - `mock` provider throws in `NODE_ENV=production`; missing gateway credentials throw `UnsupportedPaymentProviderError`.
2. **Webhook Signature Verification (`libs/payments/src/index.ts`, `apps/api/src/orders/payments.controller.ts`, `payment-webhook.service.ts`):**
   - Added `verifyRazorpayPaymentSignature`, `resolveWebhookSecret`, `normalizeProviderWebhookPayload`, and multi-header signature extraction (`x-webhook-signature`, `x-razorpay-signature`, `stripe-signature`) with `RAZORPAY_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_SECRET`, and `PAYMENT_WEBHOOK_SECRET`.
3. **Ride Payment Integrity (`apps/api/src/rides/rides.service.ts`):**
   - `completeTrip` and `confirmRidePayment` no longer mark online payments `CAPTURED` or create `partnerEarnings` from arbitrary `providerTransactionId`.
   - `completeTrip` uses server-authoritative `trackedDistanceKm` or `estimatedDistanceKm` instead of untrusted driver-supplied `actualDistanceKm`.
   - Verified by `tests/api/ride-payment-integrity.spec.ts` (3/3 passed).

## External Verification Pending
- Live Razorpay/Stripe sandbox credential end-to-end payment capture and webhook delivery tests have not been executed in this workspace.
