# Regression Tests Log

## Baseline Run (2026-12-18, Before Active Remediation Edits)

- `pnpm exec nx sync:check` — **PASSED** (exit `0`)
- `pnpm drizzle-kit check` — **PASSED** (exit `0`, `Everything's fine`)
- `pnpm exec vitest run` — **FAILED** (exit `1`): 35/35 test files passed, 258/258 tests passed, 1 unhandled error (`Error: read ECONNRESET` in `tests/api/notifications-and-events.spec.ts`)
- `pnpm lint` — **FAILED** (exit `1`): 23/28 tasks succeeded, 5 failed (`auth`, `ui-web`, `mobile-customer`, `mobile-merchant`, `mobile-driver`)
- `pnpm format:check` — **FAILED** (exit `1`): 32 files with formatting differences
- `pnpm typecheck` — Running / checked in `ALLGO-003`

_(Targeted and full regression runs will be recorded after each fix below.)_

## After ALLGO-001 (`tests/api/notifications-and-events.spec.ts`)

- `pnpm exec vitest run tests/api/notifications-and-events.spec.ts` — **PASSED** (1/1 file, 6/6 tests, 0 errors, exit `0`)
- `pnpm exec vitest run` — **PASSED** (35/35 files, 258/258 tests, 0 errors, exit `0`)

## After ALLGO-002 (Workspace Lint Fixes)

- `pnpm lint` — **PASSED** (28/28 tasks succeeded, exit `0`)
- `pnpm exec vitest run` — **PASSED** (35/35 files, 258/258 tests, 0 errors, exit `0`)

## After ALLGO-003 (Typecheck & API Build Verification)

- `pnpm nx lint mobile-merchant` — **PASSED** (1/1 task, exit `0`)
- `pnpm nx typecheck mobile-merchant` — **PASSED** (19/19 tasks, exit `0`)
- `pnpm typecheck` — **PASSED** (37/37 tasks succeeded, exit `0`)
- `pnpm build:api` — **PASSED** (13/13 tasks succeeded, exit `0`)

## After ALLGO-004 (`MERVHAT` -> `AllGo` Branding Cleanup)

- `git grep -il "mervhat" apps/` — **PASSED** (`0` matches)
- `pnpm lint` — **PASSED** (28/28 tasks succeeded, exit `0`)
- `pnpm typecheck` — **PASSED** (37/37 tasks succeeded, exit `0`)
- `pnpm exec vitest run` — **PASSED** (35/35 files, 258/258 tests, 0 errors, exit `0`)

## After ALLGO-005 (Workspace Formatting & Final Quality Gate)

- `pnpm format:check` — **PASSED** (exit `0`)
- `pnpm sync:check` — **PASSED** (exit `0`)
- `pnpm drizzle-kit check` — **PASSED** (exit `0`, `Everything's fine`)
- `pnpm lint` — **PASSED** (28/28 tasks succeeded, exit `0`)
- `pnpm typecheck` — **PASSED** (37/37 tasks succeeded, exit `0`)
- `pnpm exec vitest run` — **PASSED** (35/35 files, 258/258 tests, 0 errors, exit `0`)
- `pnpm build:api` — **PASSED** (13/13 tasks succeeded, exit `0`)
