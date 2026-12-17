# Deployment Report

**Date:** 2026-12-17

## Infrastructure & CI/CD Updates (`#35`)
- **`.github/workflows/ci.yml`:**
  - Updated `node-version` to `24` (with `pnpm/action-setup@v4`).
  - Added Playwright Chromium installation (`pnpm exec playwright install --with-deps chromium`).
  - Set `ADMIN_APP_URL`, `CUSTOMER_APP_URL`, `MERCHANT_APP_URL`, and `DRIVER_APP_URL` to ports `3100`–`3103`.
  - Added `Verify Expo exports` step (`pnpm nx run-many -t export -p mobile-customer,mobile-driver,mobile-merchant`).
- **`Dockerfile.api` & `Dockerfile.web`:** Updated base image from `node:22-alpine` to `node:24-alpine`.
- **`docker-compose.prod.yml`:** Set `DATABASE_URL` on `api` to `postgresql://${POSTGRES_USER:-allgo}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB:-allgo_platform}` (PostgreSQL port remains unexposed).
- **`.env.example`:** Removed `EXPO_PUBLIC_WS_URL`; `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `PAYMENT_WEBHOOK_SECRET` are present.
- **`apps/mobile/{customer,driver,merchant}/{app.json,eas.json}`:** Updated app names to `AllGo` and removed `EXPO_PUBLIC_WS_URL` (`#34`).
