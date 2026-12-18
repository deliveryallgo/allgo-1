import { expect, test } from '@playwright/test';

const HAS_E2E_AUTH = Boolean(process.env['E2E_AUTH_COOKIE']);

test.describe('Merchant Web Auth & Route Guards', () => {
  test('redirects unauthenticated merchant routes to /login', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/business-onboarding');
    await expect(page).toHaveURL(/\/login/);
  });

  test('renders login form', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('form')).toBeVisible();
  });
});

test.describe('Merchant Web Food Operations Parity', () => {
  test.skip(!HAS_E2E_AUTH, 'Requires E2E_AUTH_COOKIE for Next.js SSR protected route access');

  test.beforeEach(async ({ context, baseURL }) => {
    const cookieUrl = baseURL ?? 'http://127.0.0.1:3000';
    await context.addCookies([
      {
        name: 'allgo.session_token',
        value: process.env['E2E_AUTH_COOKIE'] ?? 'e2e-merchant-session',
        url: cookieUrl,
      },
    ]);
  });

  test('supports kitchen busy delay, item snooze controls, prep time, and printable KOT modal', async ({
    page,
  }) => {
    let busyPatchBody: Record<string, unknown> | null = null;
    let snoozePatchBody: Record<string, unknown> | null = null;
    let orderStatusPatchBody: Record<string, unknown> | null = null;

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            userId: 'merch-user-1',
            email: 'merchant@allgo.test',
            name: 'Chef Vikram',
            merchantMemberships: [{ merchantAccountId: 'ma-1', role: 'owner' }],
          },
        }),
      });
    });

    await page.route('**/api/merchants/stores', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'store-1',
              name: 'Vikram Kitchen',
              verificationStatus: 'approved',
              isDiscoverable: true,
              isOpen: true,
              busyDelayMinutes: 0,
            },
          ],
        }),
      });
    });

    await page.route('**/api/merchants/stores/store-1/status', async (route) => {
      busyPatchBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { id: 'store-1', busyDelayMinutes: 15 } }),
      });
    });

    await page.route('**/api/catalog/stores/store-1/items', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'item-1',
              name: 'Masala Dosa',
              itemType: 'food',
              basePrice: '120.00',
              currency: 'INR',
              isAvailable: true,
              quantityOnHand: 25,
              snoozedUntil: null,
            },
          ],
        }),
      });
    });

    await page.route('**/api/catalog/items/item-1/snooze', async (route) => {
      snoozePatchBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { id: 'item-1' } }),
      });
    });

    await page.route('**/api/orders/store/store-1', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'order-1',
              orderNumber: 'ORD-2001',
              orderType: 'food',
              status: 'confirmed',
              totalAmount: '240.00',
              currency: 'INR',
              cutleryRequested: false,
              notes: 'Less oil please',
              estimatedPrepMinutes: 20,
              createdAt: new Date().toISOString(),
              items: [
                {
                  id: 'oi-1',
                  itemNameSnapshot: 'Masala Dosa',
                  quantity: 2,
                  lineTotal: '240.00',
                  selectedModifiers: [{ groupName: 'Add-on', optionName: 'Extra Ghee' }],
                },
              ],
            },
          ],
        }),
      });
    });

    await page.route('**/api/orders/order-1/status', async (route) => {
      orderStatusPatchBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { id: 'order-1', status: 'merchant_accepted' },
        }),
      });
    });

    await page.route('**/api/subscriptions/plans', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    await page.route('**/api/devices/sessions', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    await page.goto('/dashboard');

    // Kitchen busy delay control
    await page.getByRole('button', { name: '+15m' }).click();
    expect(busyPatchBody?.['busyDelayMinutes']).toBe(15);

    // Catalog Snooze controls
    await page.getByRole('button', { name: /Catalog & Menu/i }).click();
    await page.getByRole('button', { name: 'Snooze 2h' }).click();
    expect(snoozePatchBody?.['duration']).toBe('2h');

    // Incoming Orders Prep Time + KOT modal
    await page.getByRole('button', { name: /Incoming Orders/i }).click();
    await page.getByLabel('Prep time for ORD-2001').selectOption('40');
    await page.getByRole('button', { name: 'View KOT' }).click();
    await expect(page.getByRole('dialog', { name: 'KOT ORD-2001' })).toBeVisible();
    await expect(page.getByText('NO CUTLERY')).toBeVisible();
    await expect(page.getByText('Extra Ghee')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();

    await page.getByRole('button', { name: 'Accept' }).click();
    expect(orderStatusPatchBody?.['status']).toBe('merchant_accepted');
    expect(orderStatusPatchBody?.['estimatedPrepMinutes']).toBe(40);
  });
});
