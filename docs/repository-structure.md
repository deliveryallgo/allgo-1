# Repository Structure & Organization Plan

This plan describes the current AllGo Nx workspace and a low-risk direction for
organizing it. It is intentionally incremental: keep project roots and public
package names stable, and reorganize code when changing a feature rather than
moving the whole repository at once.

## Current Workspace Map

```text
apps/
  api/                    NestJS HTTP API
  web/{admin,customer,driver,merchant}/
  mobile/{customer,driver,merchant}/
libs/                     Shared TypeScript/domain libraries
packages/
  notifications/          Server-side notification delivery
  ui/{web,mobile}/         Platform-specific UI packages
database/
  migrations/              Drizzle SQL migrations
  seeds/
tests/
  unit/                    Framework/domain and client-state Vitest tests
  api/                     API service and endpoint Vitest tests
tools/e2e/
  shared-config.mts         Shared Playwright setup
  web-*-e2e/src/smoke/      App-specific Playwright smoke tests
tools/scripts/             Build and maintenance scripts
docs/                      Architecture and operational documentation
```

Nx discovers the applications and libraries as separate projects; folders do
not need to be moved just to match a generic NestJS or monorepo template.
Generated output such as `dist`, `.next`, `.expo`, and `node_modules` may appear
locally, but these are ignored build/install artifacts rather than source
directories to organize.

## Recommended NestJS Feature Shape

The current `apps/api/src/<feature>/` layout is a good starting point. Add files
as a feature needs them; do not create empty files for every conventional suffix.

```text
apps/api/src/
  main.ts
  app/
    app.module.ts
    app.controller.ts
    app.service.ts
  common/
    auth.guard.ts
    http-exception.filter.ts
    response.interceptor.ts
    zod-validation.pipe.ts
  users/
    users.module.ts
    users.controller.ts
    users.service.ts
    dto/
      create-address.dto.ts
    users.service.spec.ts
  orders/
    orders.module.ts
    orders.controller.ts
    orders.service.ts
    idempotency.util.ts
    parcels/
      parcel.schema.ts
      parcel.service.ts
    dto/
  ...
```

- Keep `main.ts` for bootstrap and global HTTP configuration; keep root feature
  registration in `app/app.module.ts`.
- Keep controllers focused on routing, request parsing, and response mapping.
  Put use-case orchestration and transaction boundaries in injectable services.
- When a feature has a distinct workflow, group its service and private schemas
  in a feature-owned subfolder, as with `orders/parcels/`. Keep shared feature
  operations in the parent service only while they remain cohesive.
- Add a repository/data-access abstraction only when it gives a real boundary
  (for example, reused queries or a meaningful persistence interface). Drizzle
  does not require one repository class per table.
- Put request schemas shared across applications or features in
  `libs/validation`. Keep a schema local to a feature when it is genuinely
  feature-private. Derive TypeScript input types from Zod schemas instead of
  maintaining parallel validation and DTO definitions.
- Keep cross-cutting guards, pipes, filters, and interceptors in `common`.
  Feature-specific authorization rules and decorators can live beside their
  feature if they are not broadly shared.
- The root Vitest configuration includes `tests/**/*.spec.ts`. Place
  framework/domain/client-state tests in `tests/unit/` and API service/endpoint
  tests in `tests/api/` until project-local Nx test targets are configured.
  Keep browser E2E tests under the corresponding app project in `tools/e2e/`,
  grouped by user flow (for example `src/smoke/`).

## Repository Conventions

| Concern                             | Current location                                         | Organization rule                                                                                     |
| ----------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Web and mobile applications         | `apps/web/*`, `apps/mobile/*`                            | Keep each independently deployed app as its own Nx project.                                           |
| HTTP API                            | `apps/api`                                               | Group code by product feature, not by global `controllers/`, `services/`, and `dto/` folders.         |
| Shared domain and runtime libraries | `libs/*`                                                 | Keep reusable, framework-light capabilities here and preserve package boundaries.                     |
| UI and specialized packages         | `packages/ui/*`, `packages/notifications`                | Keep platform-specific UI separate; keep server-only notification code out of client apps.            |
| Database schema and lifecycle       | `libs/database`, `database/migrations`, `database/seeds` | Keep Drizzle schema/client code in the library and migration/seed operations at the repository level. |
| Tests                               | `tests/{unit,api}/`, `tools/e2e/*/src/`                  | Group Vitest by test scope and Playwright by app/user flow; preserve the configured discovery paths.  |
| Tooling and docs                    | `tools/`, `docs/`                                        | Keep scripts out of application source and document supported workflows here.                         |

`libs/` and `packages/` are both valid pnpm/Nx workspace locations. Do not
rename one wholesale. For new code, use `libs/` for internal shared
capabilities and `packages/` for UI or specialized packages, unless an existing
area already establishes a clearer convention.

## Findings and Corrections

### Architecture to improve incrementally

1. **Controller/service boundary.** Feature controllers now delegate
   persistence and use-case orchestration to injectable services while
   retaining routes, guards, and request validation. Services still use
   Drizzle directly; add repository abstractions only where they create a
   useful boundary.
2. **API tests are centralized.** Vitest tests live in `tests/unit/` and
   `tests/api/` because the API project does not yet have a project-local test
   target. Add focused service tests in `tests/api/` until that target is
   configured; then colocate them with API features only as a deliberate
   discovery/configuration change.
3. **Feature providers are registered.** Feature modules now register their
   injectable services. Keep provider ownership in the feature module when
   adding future API capabilities.
4. **There are multiple shared-code roots.** `libs/`, `packages/`, and the
   top-level `database/` have different roles. Keep those roles documented so
   future code does not create another ambiguous root.

### Verified documentation errors

- The mobile apps are documented as Expo 56 / React Native 0.85 in some docs;
  the root manifest declares Expo `~58.1.1` and React Native `0.88.2`.
- The API reference says `express.json` has a 2 MB limit; `apps/api/src/main.ts`
  configures a 1 MB limit.
- The architecture guide lists legacy application/package directories that
  have no tracked files in the current repository.
- The agent orientation says request validation is never inline in controllers,
  but feature-private Zod schemas currently exist in `users.controller.ts`.
  Prefer shared schemas for shared contracts; local schemas are acceptable
  until reuse is justified.

### File-type guidance from the generic NestJS list

Filename suffixes are conventions, not required NestJS scaffolding. Apply them
only when the application uses the corresponding mechanism:

- `*.entity.ts` and database subscribers are commonly associated with
  TypeORM. This repository uses Drizzle schemas and SQL migrations; do not add
  TypeORM entities or subscribers for consistency alone.
- `*.repository.ts` is optional. Use it where it improves a persistence
  boundary, not as a mandatory wrapper around every Drizzle query.
- `*.strategy.ts` is appropriate when Passport or another strategy mechanism is
  installed; this API's current authentication integration is Better Auth.
- `*.response.dto.ts` is useful when an explicit serialized API contract is
  needed, but is not mandatory for every endpoint.
- `*.permissions.ts`, `*.job.ts`, `*.processor.ts`, and `*.scheduler.ts` are
  application-specific patterns. Add them only alongside actual permission,
  queue, or scheduling infrastructure.
- Prefer `Number.isNaN(id)` over the coercive global `isNaN(id)` after parsing
  an identifier.
- Avoid `any` for auth payloads and jobs; use the payload/job types the
  installed integration provides. Avoid `console.log` in production
  middleware/listeners in favor of the repository's logger.
- Do not put real secrets in `.env.example`. Use the variables validated by
  `@org/env`; this project uses Better Auth configuration rather than assuming
  a generic `JWT_SECRET`.
- An exception filter should preserve the status and message of recognized
  HTTP exceptions instead of returning status 500 for every exception.

## Staged Implementation Plan

1. **Keep the project graph stable.** Treat the current Nx and pnpm project
   roots as canonical. Do not rename apps, libraries, migration paths, or
   Docker build contexts as a cleanup-only change.
2. **Keep API use cases in services.** For new or changed features, keep
   database orchestration out of controllers, register injectable providers in
   their feature modules, and add focused tests for non-trivial behavior.
3. **Clarify shared-code ownership.** Before adding a shared module, decide
   whether it belongs in `libs/` (internal capability), `packages/ui/`
   (platform UI), or `packages/notifications` (server-side delivery). Keep
   client/mobile dependency boundaries explicit.
4. **Keep contracts and database lifecycle aligned.** Reuse Zod schemas for
   cross-project API inputs, derive types from schemas, and keep Drizzle schema
   changes paired with migrations and seeds where needed.
5. **Remove stale files only with evidence.** Before deleting or moving a path,
   verify it is tracked and search imports, Nx project configuration,
   workspace globs, Dockerfiles, and deployment scripts. Update documentation
   and run the affected Nx checks after any move.

## Verification After Structural Changes

Use the narrowest Nx targets that cover the affected projects, then run
workspace checks when project boundaries or shared contracts change:

```sh
pnpm nx show projects --json
pnpm nx run api:typecheck
pnpm nx run api:lint
pnpm check
pnpm vitest run
```
