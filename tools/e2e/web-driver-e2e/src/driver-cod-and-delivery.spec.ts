import { expect, test } from '@playwright/test';

const HAS_E2E_AUTH = Boolean(process.env['E2E_AUTH_COOKIE']);

test.describe('Driver Web Auth & Route Guards', () => {
  test('redirects unauthenticated driver routes to /login', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/partner-onboarding');
    await expect(page).toHaveURL(/\/login/);
  });

  test('renders login form', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('form')).toBeVisible();
  });
});

test.describe('Driver Web COD Ledger & Active Food Delivery Parity', () => {
  test.skip(!HAS_E2E_AUTH, 'Requires E2E_AUTH_COOKIE for Next.js SSR protected route access');

  test.beforeEach(async ({ context, baseURL }) => {
    const cookieUrl = baseURL ?? 'http://127.0.0.1:3000';
    await context.addCookies([
      {
        name: 'allgo.session_token',
        value: process.env['E2E_AUTH_COOKIE'] ?? 'e2e-driver-session',
        url: cookieUrl,
      },
    ]);
  });

  test('renders active food delivery COD/tip/cutlery/instructions and COD Cash-in-Hand ledger', async ({
    page,
  }) => {
    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            userId: 'drv-user-1',
            email: 'driver@allgo.test',
            name: 'Kiran Rider',
            mobilityPartner: { id: 'mp-1', verificationStatus: 'approved', status: 'active' },
          },
        }),
      });
    });

    await page.route('**/api/partners/me/deliveries', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'deliv-1',
              orderId: 'order-1',
              orderNumber: 'ORD-3001',
              status: 'picked_up',
              estimatedDistanceKm: 2.3,
              payoutAmount: '55.00',
              currency: 'INR',
              paymentMethod: 'cod',
              codCollectAmount: 420,
              deliveryTip: '30.00',
              cutleryRequested: false,
              deliveryInstructions: ['Leave at door', 'Avoid ringing bell'],
              recipientName: 'Neha Guest',
              recipientPhone: '+919900011223',
            },
          ],
        }),
      });
    });

    await page.route('**/api/partners/me/cod-ledger', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            floatingCashAmount: 2500,
            floatingCashLimit: 2500,
            limitExceeded: true,
            deliveredCodOrdersCount: 4,
            currency: 'INR',
          },
        }),
      });
    });

    await page.route('**/api/partners/deliveries/available', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    await page.route('**/api/partners/payouts', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    await page.route('**/api/partners/ratings', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { averageRating: 4.9, totalRatings: 18 },
        }),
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
    await expect(page.getByText(/Order #ORD-3001/)).toBeVisible();
    await expect(page.getByText(/Cash \(COD\)/)).toBeVisible();
    await expect(page.getByText(/Includes .* Tip/)).toBeVisible();
    await expect(page.getByText('Eco: No cutlery')).toBeVisible();
    await expect(page.getByText('Leave at door')).toBeVisible();
    await expect(page.getByText(/Recipient: Neha Guest/)).toBeVisible();

    await page.getByRole('button', { name: /Earnings/i }).click();
    await expect(page.getByText('COD Cash-in-Hand')).toBeVisible();
    await expect(page.getByText('Limit Reached')).toBeVisible();
    await expect(page.getByText('4 delivered COD order(s) recorded')).toBeVisible();
  });
});
