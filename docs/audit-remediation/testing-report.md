# Testing Report

**Date:** 2026-12-17

## Stage E Verification Command Outputs

| Check | Command | Exit Code | Observed Result |
| --- | --- | --- | --- |
| Format Check | `pnpm format:check` | `1` | Failed — formatting differences reported across 92 files |
| Nx Sync Check | `pnpm exec nx sync:check` | `1` | Failed — `apps/mobile/{customer,merchant,driver}/tsconfig.json` missing project references |
| Vitest Suite | `pnpm exec vitest run` | `1` | 26/28 files passed, 235/237 tests passed, 2 failed, 1 unhandled error |
| Drizzle Check | `pnpm drizzle-kit check` | `0` | Passed — `Everything's fine` |
| API Build | `pnpm build:api` | `1` | Blocked by `@nx/js:typescript-sync` out-of-sync workspace (note: `pnpm nx build api --skipSync --skip-nx-cache` passed in `#19`) |

## Vitest Failure Details
1. **`tests/api/security-medium-low.spec.ts` (`M6: generates server-side delivery OTP, verifies valid OTP, and locks after max attempts`):**
   - `TypeError: .toMatch() expects to receive a string, but got undefined` at line 147, plus unhandled rejection `TypeError: db.insert is not a function` at `PartnersService.generateDeliveryOtp` (`apps/api/src/partners/partners.service.ts:92`). The test still calls the pre-Stage-A synchronous signature with `{} as never`.
2. **`tests/unit/platform.spec.ts` (`rejects mock payment provider in production while allowing it in development and test`):**
   - `Error: Invalid server environment configuration: SMS_PROVIDER: SMS_PROVIDER=console is forbidden when NODE_ENV=production` at `libs/env/src/index.ts:137`. The test sets `NODE_ENV=production` without Twilio credentials.
