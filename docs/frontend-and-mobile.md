# Web, Mobile & Testing

## 1. Shared Web UI (`packages/ui/web`, `@org/ui-web`)

- **Design Contract**: Uses **HeroUI v3** (`@heroui/react` `^3.2.8`, `@heroui/styles` `^3.2.8`), Tailwind CSS v4, `oklch` semantic color tokens (`DESIGN.md`), `next-themes` (`class` + `data-theme`), and `@hugeicons/react`.
- **Root Setup**: `WebRootLayout` (`@org/ui-web/next`) sets `lang`, RTL/LTR `dir`, `data-brand`, CSP nonce meta, and wraps `ClientProviders` (`I18nProvider`, `ThemeProvider`, `Toast.Provider`).
- **Key Components**:
  - Shells: `AdminSidebarShell` (collapsible sidebar + mobile `Drawer`), `AppShell` (top bar + horizontal nav).
  - Auth: `AuthLayout`, `UnifiedIdentifierLoginForm`, `PhoneNumberForm`, `OTPVerificationForm`, `ProfileCompletionForm`, `AuthPhoneField` (defaults to `+91`), `QAdminAuthLayout`, `QAdminLoginForm`, `QAdminForgotPasswordForm`.
  - Data & Feedback: `AdminDataTable` (client-side search, sort, selection, pagination), `DeviceSessionsPanel`, `AppButton`, `AppInput`/`OtpInput`/`AppSelect`, `AppModal`/`AppDrawer`/`ConfirmationDialog`, `appToast`, `RouteErrorView`, `NotFoundView`, `ForbiddenView`.

## 2. Web Applications (`apps/web/*`)

All 4 web apps use Next.js 16 App Router, `proxy.ts` cookie/session checks, RSC `getServerIdentity()` guards, `@org/auth` clients, and `@org/api-client` (`createApiClient`).

| App            | Port   | Auth Flow                                                                                   | Wired Features                                                                                                                                                                          |
| -------------- | ------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web-admin`    | `3100` | Email+password, Phone+password, Phone OTP, Forgot/Reset Password (`platformStaff` required) | Analytics KPIs, Users CRUD/ban/impersonate/sessions/invites, Merchants & Partners verification (single & bulk), Orders & Rides tabs, Settings & Plans, Devices, Profile & Avatar upload |
| `web-customer` | `3101` | Phone OTP + Customer onboarding                                                             | Nearby store discovery, store catalog & quick order placement, follow/subscriptions, orders list, ride estimate & request, device sessions                                              |
| `web-merchant` | `3102` | Phone OTP + 2-step Owner/Business onboarding + Verification status                          | Store overview, add catalog item, store orders list & status transitions, merchant plan subscription, device sessions                                                                   |
| `web-driver`   | `3103` | Phone OTP + 3-step Profile/Capabilities/Vehicle onboarding + Verification status            | Online/offline duty toggle, available delivery jobs & acceptance, available ride requests & acceptance, earnings list, device sessions                                                  |

## 3. Mobile Applications (`apps/mobile/*` & `packages/ui/mobile`)

- **Shared Mobile UI (`@org/ui-mobile`)**: Built with **HeroUI Native** (`^1.1.1`), **Uniwind** (`^1.14.0`), Tailwind CSS v4, and `oklch` light/dark theme tokens (`MobileProviders`, `MobileRootLayout`, `MobileThemeSwitch`, `useMobileStackScreenOptions`, `useMobileTabScreenOptions`).
- **Apps**:
  - `mobile-customer` (`allgo-customer`): `(auth)` (`login`, `signup`, `verify-otp`, `session-expired`), `(protected)` (`register`, `(tabs)` [`index`, `account`, `cart`, `orders`, `profile`, `track`, `wallet`], `addresses`, `bundle`, `cart`, `checkout`, `content/[slug]`, `notifications`, `offers`, `orders/[orderId]`, `parcel`, `parcel/[id]`, `products/[productId]`, `rides`, `rides/[tripId]`, `search`, `services`, `stores`, `stores/[storeId]`, `support`, `support/tickets/[ticketId]`).
  - `mobile-merchant` (`allgo-merchant`): `(auth)` (`login`, `signup`, `verify-otp`, `session-expired`), `(protected)` (`register`, `(tabs)` [`index`, `account`, `orders`, `products`, `store`], `analytics`, `content/[slug]`, `earnings`, `inventory`, `notifications`, `offers`, `orders/[orderId]`, `products/[productId]`, `support`, `support/tickets/[ticketId]`).
  - `mobile-driver` (`allgo-driver`): `(auth)` (`login`, `signup`, `verify-otp`, `session-expired`), `(protected)` (`register`, `(tabs)` [`index`, `deliveries`, `earnings`, `map`, `profile`], `content/[slug]`, `delivery/[deliveryId]`, `notifications`, `performance`, `rides`, `support`, `support/tickets/[ticketId]`).
- **Status**: All three apps have Expo/Uniwind/EAS build configs (`tools/scripts/eas-build-*.mjs`), `@org/auth` & `@org/api-client` session wiring (`_layout.tsx`, `store/session.tsx`), and implemented `(auth)` and `(protected)` route trees.
- **OneGo Bundle & Service Boundaries (AG-03, AG-12)**: OneGo Bundles combine 2–3 Food or Grocery stores with 1 shared delivery fee; Parcel and Rides are separate workflows. Offer codes are intentionally unsupported on bundled orders (`offerSupported: false`, `400 Bad Request` if `offerCode` is supplied).

## 4. Testing, Linting & CI

- **Vitest (`tests/unit/`, `tests/api/`)**: Workspace tests are grouped by scope and discovered by `vitest.config.ts`.
- **E2E (`tools/e2e/web-*-e2e/src/smoke/`)**: 4 app-specific Playwright projects sharing setup through `tools/e2e/shared-config.mts` (Chromium, Firefox, WebKit).
- **Linting (`.oxlintrc.json`)**: `oxlint` with `eslint`, `typescript`, `unicorn`, `oxc`, `import`, `promise`, plus framework overrides (`react`, `nextjs`, `jsx-a11y`, `node`).
- **CI (`.github/workflows/ci.yml`)**: Runs on `push` to `main` and `pull_request` using Node 24 and Nx Cloud distributed execution (`nx format:check` + `nx run-many -t lint test build typecheck e2e`).
