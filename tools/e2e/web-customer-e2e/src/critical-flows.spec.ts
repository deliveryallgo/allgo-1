import { expect, test } from '@playwright/test';

const HAS_E2E_AUTH = Boolean(process.env['E2E_AUTH_COOKIE']);

test.describe('Customer Web Critical Flows E2E', () => {
  test('enforces authentication across customer vertical routes before login', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('form')).toBeVisible();

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/checkout');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/orders/order-1');
    await expect(page).toHaveURL(/\/login/);
  });

  test('navigates customer discovery -> store -> checkout -> order invoice & issue flow', async ({
    context,
    baseURL,
    page,
  }) => {
    test.skip(!HAS_E2E_AUTH, 'Requires E2E_AUTH_COOKIE for SSR protected routes');

    await context.addCookies([
      {
        name: 'allgo.session_token',
        value: process.env['E2E_AUTH_COOKIE'] ?? 'e2e-session',
        url: baseURL ?? 'http://127.0.0.1:3000',
      },
    ]);

    await page.route('**/api/discovery/nearby**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              storeId: 'store-critical-1',
              brandId: 'brand-1',
              storeName: 'Udupi Palace',
              businessType: 'restaurant',
              publicArea: 'Koramangala',
              distanceKm: 1.1,
              isPureVeg: true,
              cuisines: ['South Indian'],
              costForTwo: 240,
            },
          ],
        }),
      });
    });

    await page.route('**/api/customers/addresses', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'addr-1',
              label: 'Home',
              addressLine1: '1st Block, Koramangala',
              city: 'Bengaluru',
              latitude: 12.9352,
              longitude: 77.6245,
              isDefault: true,
            },
          ],
        }),
      });
    });

    await page.route('**/api/customers/favorites**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    await page.route('**/api/catalog/stores/store-critical-1/menu', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            store: {
              id: 'store-critical-1',
              name: 'Udupi Palace',
              businessType: 'restaurant',
              isOpen: true,
              isPureVeg: true,
              cuisines: ['South Indian'],
              fssaiLicenseNumber: '21224000009999',
            },
            categories: [{ id: 'cat-1', name: 'Breakfast' }],
            offers: [],
            items: [
              {
                id: 'item-1',
                categoryId: 'cat-1',
                sectionName: 'Breakfast',
                name: 'Ghee Roast Dosa',
                basePrice: '110.00',
                currency: 'INR',
                isAvailable: true,
                variants: [],
                modifierGroups: [],
              },
            ],
          },
        }),
      });
    });

    await page.route('**/api/cart**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              storeId: 'store-critical-1',
              storeName: 'Udupi Palace',
              currency: 'INR',
              items: [
                {
                  id: 'ci-1',
                  catalogItemId: 'item-1',
                  itemName: 'Ghee Roast Dosa',
                  quantity: 1,
                  unitPrice: '110.00',
                },
              ],
            },
          ],
        }),
      });
    });

    await page.route('**/api/orders/quote', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            subtotal: 110,
            packagingFee: 10,
            deliveryFee: 20,
            deliveryTip: 20,
            discountAmount: 0,
            taxAmount: 6,
            totalAmount: 166,
            currency: 'INR',
          },
        }),
      });
    });

    await page.route('**/api/orders/order-critical-1', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'order-critical-1',
            orderNumber: 'ORD-CRIT-1',
            storeId: 'store-critical-1',
            storeNameSnapshot: 'Udupi Palace',
            orderType: 'food',
            status: 'delivered',
            paymentStatus: 'captured',
            paymentMethod: 'online',
            subtotal: '110.00',
            packagingFee: '10.00',
            deliveryFee: '20.00',
            deliveryTip: '20.00',
            taxAmount: '6.00',
            discountAmount: '0.00',
            totalAmount: '166.00',
            currency: 'INR',
            createdAt: new Date().toISOString(),
            items: [{ id: 'oi-1', itemName: 'Ghee Roast Dosa', quantity: 1, lineTotal: '110.00' }],
          },
        }),
      });
    });

    await page.goto('/dashboard');
    await expect(page.getByText('Udupi Palace')).toBeVisible();

    await page.goto('/stores/store-critical-1');
    await expect(page.getByText('Ghee Roast Dosa')).toBeVisible();

    await page.goto('/checkout');
    await expect(page.getByText('Restaurant Packaging')).toBeVisible();

    await page.goto('/orders/order-critical-1');
    await expect(page.getByText('Order #ORD-CRIT-1')).toBeVisible();
  });
});
