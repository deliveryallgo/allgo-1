# Security Report

**Date:** 2026-12-17

## Remediated Controls
1. **Partner Document Access Control (`apps/api/src/uploads/media.controller.ts`):**
   - `getPartnerDocument` now enforces `@UseGuards(AuthGuard)`, verifies caller is the document owner or an active admin with verification permissions, denies suspended/banned accounts, and sets `Cache-Control: private, no-store`.
   - Verified by `tests/api/partner-docs-security.spec.ts` (6/6 passed).
2. **OTP & SMS Hardening (`packages/notifications/src/index.ts`, `libs/env/src/index.ts`):**
   - `sendOtpSms` masks phone numbers, never logs OTP codes, forbids `console` provider in `NODE_ENV=production`, and enforces a 10s `AbortSignal.timeout` for Twilio requests.
   - `libs/env/src/index.ts` forbids `SMS_PROVIDER=console` and requires Twilio credentials/sender in `NODE_ENV=production`.
   - Verified by `tests/api/otp-security.spec.ts` (7/7 passed) and `tests/api/otp-sms.spec.ts` (4/4 passed).
3. **Delivery OTP & Proof Integrity (`apps/api/src/partners/partners.service.ts`):**
   - Replaced in-memory `Map` with DB-backed `deliveryTrackingEvents` (hashed OTP, expiry, attempt limits), stopped returning raw OTPs to drivers, and enforced proof photo or `recipientName`.
   - Verified by `tests/api/delivery-otp-proof.spec.ts` (8/8 passed).

## Remaining Security/Test Notes
- `tests/unit/platform.spec.ts` (`rejects mock payment provider in production while allowing it in development and test`) currently fails because `getServerEnv` now also rejects `SMS_PROVIDER=console` in `NODE_ENV=production` when the test sets `NODE_ENV=production` without Twilio env vars.
- `tests/api/security-medium-low.spec.ts` (`M6`) still calls the old synchronous `generateDeliveryOtp` signature.
