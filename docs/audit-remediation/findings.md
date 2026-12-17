# Audit Remediation Findings

**Date:** 2026-12-17  
**Branch:** `main`  
**Baseline HEAD:** `91250184107b3972bad25c0a806b5137dc33a8c0`

## Summary of Findings & Remediation Status

| ID | Category | Finding | Status |
| --- | --- | --- | --- |
| F1 | Security | `getPartnerDocument` (`GET /api/media/partner-documents/:userId/:filename`) in `apps/api/src/uploads/media.controller.ts` lacked `@UseGuards(AuthGuard)` and ownership/admin checks | **Remediated** (Stage A Security, `#31`) |
| F2 | Security | `sendOtpSms` in `packages/notifications/src/index.ts` logged raw OTPs and `libs/env/src/index.ts` allowed `SMS_PROVIDER=console` in production | **Remediated** (Stage A Security, `#31`) |
| F3 | Payments & Mobility | `completeTrip` and `confirmRidePayment` in `apps/api/src/rides/rides.service.ts` marked online payments `CAPTURED` and created `partnerEarnings` from arbitrary `providerTransactionId`; `completeTrip` accepted untrusted driver-supplied `actualDistanceKm` | **Remediated** (Stage A Mobility, `#30`) |
| F4 | Mobility | In-memory delivery OTP `Map` in `apps/api/src/partners/partners.service.ts`, raw OTP exposure to driver, and missing proof photo/`recipientName` enforcement | **Remediated** (Stage A Mobility, `#30`) |
| F5 | Payments | Live Razorpay/Stripe order/intent creation and multi-header webhook signature verification | **Remediated** (Wave 1, `#19`) |
| F6 | Real-time & Mobile | `EXPO_PUBLIC_WS_URL` still present in `.env.example` and `apps/mobile/{customer,driver,merchant}/eas.json` despite SSE (`/api/events/stream`) migration | **Remediated** (Stage B Branding & Infra, `#34`, `#35`) |
| F7 | Branding | `MERVHAT` branding in `apps/mobile/{customer,driver,merchant}/app.json` | **Remediated** (Stage B Branding, `#34`) |
| F8 | CI/CD & Infra | `.github/workflows/ci.yml`, `Dockerfile.api`, and `Dockerfile.web` used Node 22 instead of Node 24; `docker-compose.prod.yml` `DATABASE_URL` alignment | **Remediated** (Stage B Infra, `#35`) |
| F9 | Workspace & Tests | `nx sync:check` out of sync on mobile `tsconfig.json` files; `format:check` failing; 2 legacy tests in `vitest run` (`security-medium-low.spec.ts` M6, `platform.spec.ts`) incompatible with Stage A hardening | **Open** (observed in Stage E verification) |
