import { expect, test } from '@playwright/test';

const HAS_E2E_AUTH = Boolean(process.env['E2E_AUTH_COOKIE']);

test.describe('Customer Web Auth & Route Guards', () => {
  test('redirects unauthenticated customer protected routes to /login', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/checkout');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/stores/store-1');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/orders/order-1');
    await expect(page).toHaveURL(/\/login/);
  });

  test('renders login page controls', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('form')).toBeVisible();
  });
});

test.describe('Customer Web Food Discovery, Modifiers & Checkout Parity', () => {
  test.skip(!HAS_E2E_AUTH, 'Requires E2E_AUTH_COOKIE for Next.js SSR protected route access');

  test.beforeEach(async ({ context, baseURL }) => {
    const cookieUrl = baseURL ?? 'http://127.0.0.1:3000';
    await context.addCookies([
      {
        name: 'allgo.session_token',
        value: process.env['E2E_AUTH_COOKIE'] ?? 'e2e-session',
        url: cookieUrl,
      },
    ]);
  });

  test('supports food discovery filters, store modifiers/favorites/FSSAI, checkout tips/cutlery, and GST invoice', async ({
    page,
  }) => {
    let lastNearbyUrl = '';
    let favoriteToggled = false;
    let lastOrderPayload: Record<string, unknown> | null = null;

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            userId: 'cust-user-1',
            email: 'customer@allgo.test',
            name: 'Asha Customer',
            customerProfile: { id: 'cust-prof-1', displayName: 'Asha' },
            merchantMemberships: [],
          },
        }),
      });
    });

    await page.route('**/api/discovery/nearby**', async (route) => {
      lastNearbyUrl = route.request().url();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              storeId: 'store-1',
              brandId: 'brand-1',
              storeName: 'Nizam Biryani House',
              businessType: 'restaurant',
              publicArea: 'Indiranagar',
              distanceKm: 1.4,
              isPureVeg: false,
              cuisines: ['Biryani', 'North Indian'],
              costForTwo: 280,
              ratingAverage: '4.6',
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
              addressLine1: '100 Feet Road, Indiranagar',
              city: 'Bengaluru',
              state: 'KA',
              postalCode: '560038',
              latitude: 12.9716,
              longitude: 77.5946,
              isDefault: true,
            },
          ],
        }),
      });
    });

    await page.route('**/api/customers/favorites/toggle', async (route) => {
      favoriteToggled = !favoriteToggled;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { isFavorite: favoriteToggled } }),
      });
    });

    await page.route('**/api/customers/favorites**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    await page.route('**/api/catalog/stores/store-1/menu', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            store: {
              id: 'store-1',
              name: 'Nizam Biryani House',
              businessType: 'restaurant',
              isOpen: true,
              isPureVeg: false,
              cuisines: ['Biryani'],
              costForTwo: 280,
              fssaiLicenseNumber: '21224000001234',
              ratingAverage: '4.6',
              ratingCount: 128,
            },
            categories: [{ id: 'cat-1', name: 'Biryani' }],
            offers: [],
            items: [
              {
                id: 'item-1',
                categoryId: 'cat-1',
                sectionName: 'Biryani',
                name: 'Hyderabadi Chicken Dum Biryani',
                description: 'Slow-cooked saffron basmati rice',
                basePrice: '260.00',
                currency: 'INR',
                isAvailable: true,
                ratingAverage: '4.8',
                ratingCount: 84,
                variants: [],
                modifierGroups: [
                  {
                    id: 'grp-size',
                    name: 'Portion Size',
                    selectionType: 'single',
                    isRequired: true,
                    minSelect: 1,
                    maxSelect: 1,
                    options: [
                      {
                        id: 'opt-reg',
                        name: 'Regular',
                        priceDelta: '0',
                        isDefault: true,
                        isAvailable: true,
                      },
                      {
                        id: 'opt-lrg',
                        name: 'Large',
                        priceDelta: '90',
                        isDefault: false,
                        isAvailable: true,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        }),
      });
    });

    await page.route('**/api/cart**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/cart/items') && route.request().method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: { id: 'cart-item-1' } }),
        });
        return;
      }
      if (url.includes('/cart/store-1')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              items: [
                {
                  id: 'cart-item-1',
                  catalogItemId: 'item-1',
                  itemName: 'Hyderabadi Chicken Dum Biryani',
                  quantity: 1,
                  unitPrice: '350.00',
                },
              ],
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              storeId: 'store-1',
              storeName: 'Nizam Biryani House',
              currency: 'INR',
              items: [
                {
                  id: 'cart-item-1',
                  catalogItemId: 'item-1',
                  itemName: 'Hyderabadi Chicken Dum Biryani',
                  quantity: 1,
                  unitPrice: '350.00',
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
            subtotal: '350.00',
            discountAmount: '0.00',
            packagingFee: '15.00',
            deliveryFee: '25.00',
            deliveryTip: '30.00',
            taxAmount: '17.50',
            totalAmount: '437.50',
            currency: 'INR',
          },
        }),
      });
    });

    await page.route('**/api/orders', async (route) => {
      if (route.request().method() === 'POST') {
        lastOrderPayload = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: { id: 'order-1', orderNumber: 'ORD-1001', status: 'confirmed' },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    await page.route('**/api/orders/order-1/invoice', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            invoiceNumber: 'INV-2026-1001',
            orderNumber: 'ORD-1001',
            storeName: 'Nizam Biryani House',
            fssaiLicenseNumber: '21224000001234',
            subtotal: '350.00',
            packagingFee: '15.00',
            deliveryFee: '25.00',
            deliveryTip: '30.00',
            taxAmount: '17.50',
            totalAmount: '437.50',
            currency: 'INR',
          },
        }),
      });
    });

    await page.route('**/api/orders/order-1', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'order-1',
            orderNumber: 'ORD-1001',
            storeId: 'store-1',
            storeNameSnapshot: 'Nizam Biryani House',
            status: 'delivered',
            subtotal: '350.00',
            packagingFee: '15.00',
            deliveryFee: '25.00',
            deliveryTip: '30.00',
            taxAmount: '17.50',
            totalAmount: '437.50',
            currency: 'INR',
            cutleryRequested: false,
            recipientName: 'Ravi Friend',
            recipientPhone: '+919876543210',
            createdAt: new Date().toISOString(),
            items: [
              {
                id: 'oi-1',
                catalogItemId: 'item-1',
                itemNameSnapshot: 'Hyderabadi Chicken Dum Biryani',
                quantity: 1,
                lineTotal: '350.00',
              },
            ],
          },
        }),
      });
    });

    // 1. Dashboard Discovery Filters
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'Biryani' }).click();
    await page.getByRole('button', { name: 'Pure Veg' }).click();
    await page.getByRole('button', { name: 'Under ₹300' }).click();
    expect(lastNearbyUrl).toContain('cuisine=Biryani');
    expect(lastNearbyUrl).toContain('pureVeg=true');
    await expect(page.getByText('Nizam Biryani House')).toBeVisible();

    // 2. Store Detail Modifiers + Favorites + FSSAI
    await page.goto('/stores/store-1');
    await expect(page.getByText('21224000001234')).toBeVisible();
    await page.getByRole('button', { name: '♡ Save' }).click();
    await expect(page.getByRole('button', { name: '♥ Saved' })).toBeVisible();
    expect(favoriteToggled).toBe(true);
    await page.getByRole('button', { name: 'Add' }).first().click();
    await expect(page.getByText('Portion Size')).toBeVisible();
    await page.getByRole('button', { name: 'Add Customized Item to Cart' }).click();

    // 3. Checkout Tips, Cutlery Opt-Out & Recipient Override
    await page.goto('/checkout');
    await page.getByRole('button', { name: '₹30' }).click();
    await page.getByLabel(/Don't send cutlery/i).check();
    await page.getByLabel(/Ordering for someone else/i).check();
    await page.getByPlaceholder('Full name').fill('Ravi Friend');
    await page.getByPlaceholder('+919876543210').fill('+919876543210');
    await page.getByRole('button', { name: /Place Order/i }).click();
    expect(lastOrderPayload).not.toBeNull();
    expect(lastOrderPayload?.['deliveryTip']).toBe(30);
    expect(lastOrderPayload?.['cutleryRequested']).toBe(false);
    expect(lastOrderPayload?.['recipientName']).toBe('Ravi Friend');

    // 4. Order Detail Invoice Modal
    await page.goto('/orders/order-1');
    await expect(page.getByText(/INV-2026-1001|View GST Invoice/i).first()).toBeVisible();
  });
});
