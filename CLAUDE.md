<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable.
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->

## Repository Folder and File Structure

- Preserve the current Nx project roots and package names. Before creating or
  moving a project, verify the Nx project graph, pnpm workspace globs, import
  paths, test discovery, Dockerfiles, and deployment scripts.
- Keep each API feature inside `apps/api/src/<feature>/`. Its module owns its
  controllers and injectable providers. Do not create API-wide
  `controllers/`, `services/`, `repositories/`, or `dto/` folders.
- Controllers own HTTP routing, Nest decorators, request parsing/validation,
  and response mapping. Put use-case orchestration and database operations in
  injectable feature services. Keep Drizzle schemas/client in `libs/database`
  and migrations/seeds in the root `database/` folder.
- Keep cross-cutting API infrastructure in `apps/api/src/common/`; keep
  feature-specific helpers beside their feature. Split a large service only
  along cohesive use cases or subdomains, and keep the new files inside that
  feature (for example, `orders/parcels/parcel.service.ts` and its local
  schema).
- Put shared Zod contracts in `libs/validation` and derive TypeScript types
  from those schemas. Keep genuinely feature-private schemas in the feature.
  Put framework-independent domain rules in `libs/domain` and shared public
  types in `libs/types`.
- Use `libs/` for internal reusable capabilities and the existing
  `packages/` roots for specialized packages such as UI and notifications.
  Do not move code between them for naming consistency alone.
- The root Vitest configuration discovers `tests/**/*.spec.ts`. Keep
  framework/domain tests in `tests/unit/` and API service/endpoint tests in
  `tests/api/` until project-local Nx test targets are configured. Keep
  browser E2E tests in each app's `tools/e2e/<app>-e2e/src/` tree, grouped by
  flow (for example `src/smoke/`). Share common Playwright setup through
  `tools/e2e/shared-config.mts`; keep per-app configs limited to selecting the
  app and project root.
- Add conventional files such as repositories, entities, strategies, queue
  processors, or schedulers only when the feature uses those patterns. This
  API uses Drizzle and Better Auth; do not add TypeORM or Passport scaffolding
  by convention.
- Never treat `dist/`, `.next/`, `.expo/`, or `node_modules/` as source. Update
  directly related architecture documentation when a project boundary or
  placement convention changes.

## Engineering Quality, Research, and Dependencies

- Before changing code, inspect the relevant implementation, callers, tests,
  configuration, and current worktree. Follow established repository patterns
  and preserve unrelated user changes.
- For unfamiliar or version-sensitive behavior, research current official
  documentation, release notes, and package metadata before implementation.
  Prefer primary sources over blog posts; distinguish verified facts from
  assumptions and report when a claim cannot be verified.
- For non-trivial work, compare a small number of viable approaches. Choose the
  simplest option that meets the requirement while preserving compatibility,
  security, maintainability, and existing UX. Ask before making a decision that
  materially changes product behavior or scope.
- Prefer existing workspace capabilities and platform APIs over adding
  dependencies. Before proposing a third-party package, verify its exact
  package name, official source, active maintenance, license, supported
  framework/runtime versions, security advisories, and bundle/runtime cost.
  Search the pnpm registry and inspect package metadata, then confirm claims in
  the package's official documentation or source repository. Compare it with
  existing dependencies and reasonable alternatives; explain why it is the
  best fit rather than adding a package because it is popular.
- Use pnpm for dependency changes. Add a dependency to the narrowest owning
  workspace package, not the repository root by default; update and retain the
  pnpm lockfile. Do not mix package managers or add a second library for a
  capability already provided by the workspace without a clear, documented
  reason.
- Keep changes focused and type-safe. Validate untrusted input at boundaries,
  use existing shared contracts, handle expected failures explicitly, and
  avoid broad catches, silent fallbacks, unsafe casts, and logging secrets or
  personal data.
- For behavior changes, add focused tests for the changed behavior and
  important edge cases. Run the narrowest relevant Nx checks, then expand
  validation when shared contracts or project boundaries are affected. Report
  checks that could not be run and why.
- For security-sensitive code, enforce authorization on the server, least
  privilege, safe secret handling, and parameterized database operations.
  Never invent cryptography or authentication primitives; use maintained
  libraries and verify their official security guidance.

## UI/UX and Accessibility

- Before designing or changing an interface, identify the user task, audience,
  device context, existing design system, and interaction constraints. Inspect
  nearby screens and shared components first; reuse them rather than creating
  a competing visual system.
- Design for the product and its actual content, not a generic "AI-generated"
  dashboard or landing-page template. Do not default to gratuitous gradients,
  glassmorphism, neon glows, decorative blobs, excessive nested cards,
  arbitrary bento grids, oversized marketing headings, or motion that adds no
  meaning. Use these only when they clearly fit an established product
  direction. Never fabricate metrics, reviews, or other user-facing content.
- Use the existing component and token systems. Web applications must use
  HeroUI v3 for standard interactive and display components, following its
  installed docs and shared Tailwind/theme tokens. Mobile applications must use
  HeroUI Native for visual and interactive components; React Native primitives
  are for layout, scrolling, platform media, and navigation/integration only.
  Do not build buttons, form controls, switches, dialogs, badges, or cards from
  raw React Native controls when HeroUI Native provides the component. Avoid
  per-screen hard-coded colors, arbitrary spacing, and one-off components when
  an existing shared component fits.
- Keep icons consistent and purposeful. On web, use the existing Hugeicons
  packages (`@hugeicons/react` and `@hugeicons/core-free-icons`); on native,
  follow the app's existing `@expo/vector-icons` convention. Do not mix icon
  families in one interface, add another icon dependency without a documented
  need, or use emoji/text glyphs as interface icons. Decorative icons
  must be hidden from assistive technology; icon-only controls need a clear
  accessible name and state.
- Meet WCAG 2.2 AA intent: semantic controls and headings, keyboard operation,
  visible focus, meaningful labels and instructions, field-level errors,
  screen-reader names/states, and sufficient contrast (normally 4.5:1 for
  body text and 3:1 for large text and non-text controls). Do not rely on color,
  hover, or icon shape alone to communicate meaning.
- Make layouts responsive without horizontal overflow or obscured content.
  Provide clear loading, empty, error, success, and disabled states. Preserve
  user input on recoverable errors, avoid layout shifts, and respect reduced
  motion and user text-size preferences.
- Keep web controls comfortably usable by touch (prefer at least 44x44 CSS px
  where practical); follow native minimums of 44pt on iOS and 48dp on Android.
  Do not make hover the only way to discover or operate an action.
- Verify UI changes at relevant narrow and wide viewport sizes, keyboard and
  focus states, and light/dark themes when supported. Use the existing browser
  or component test workflow when available; do not claim visual verification
  that was not performed.
