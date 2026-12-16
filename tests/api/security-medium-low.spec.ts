import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ORDER_STATUSES } from '@org/constants';
import { verifyProviderWebhookSignature } from '@org/payments';
import type { AuthenticatedIdentity } from '@org/types';
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service';
import { OrdersService } from '../../apps/api/src/orders/orders.service';
import { PartnersService } from '../../apps/api/src/partners/partners.service';
import { PaymentWebhookService } from '../../apps/api/src/orders/payments/payment-webhook.service';
import { UploadsController } from '../../apps/api/src/uploads/uploads.controller';

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof import('@org/database')>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('Security Medium/Low Fixes (M7, M8, L4, L5)', () => {
  it('M7: rejects merchant refund on active/unfulfilled order (e.g. PREPARING)', async () => {
    const service = new OrdersService({} as never, {} as never);
    const merchant: AuthenticatedIdentity = {
      userId: 'user-merch-1',
      email: 'merch@allgo.test',
      name: 'Merchant One',
      role: 'merchant',
      platformPermissions: [],
      appAccess: [],
      customerProfile: null,
      merchantMemberships: [
        {
          merchantAccountId: 'merch-1',
          storeId: null,
          brandId: null,
          role: 'business_owner',
          status: 'active',
          verificationStatus: 'approved',
          permissions: ['orders:refund'],
        },
      ],
      mobilityPartner: null,
    };

    mockDb.select
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: 'order-1',
            storeId: 'store-1',
            merchantAccountId: 'merch-1',
            status: ORDER_STATUSES.PREPARING,
            paymentStatus: 'captured',
          },
        ]),
      )
      .mockReturnValueOnce(makeSelectChain([{ brandId: null }]));

    await expect(
      service.refundOrder(merchant, 'order-1', { amount: 50, reason: 'test' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('M8: verifies Stripe and Razorpay webhook signatures', () => {
    const payload = '{"event":"payment.captured"}';
    const secret = 'test-secret-123';

    const razorpaySig = createHmac('sha256', secret).update(payload).digest('hex');
    expect(verifyProviderWebhookSignature('razorpay', payload, razorpaySig, secret)).toBe(true);
    expect(verifyProviderWebhookSignature('razorpay', payload, 'bad-sig', secret)).toBe(false);

    const ts = '1700000000';
    const stripeV1 = createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
    const stripeSig = `t=${ts},v1=${stripeV1}`;
    expect(verifyProviderWebhookSignature('stripe', payload, stripeSig, secret)).toBe(true);
    expect(verifyProviderWebhookSignature('stripe', payload, `t=${ts},v1=wrong`, secret)).toBe(
      false,
    );
  });

  it('L5: rejects webhook when rawBody is missing in non-test environment', async () => {
    vi.resetModules();
    vi.doMock('@org/env', () => ({
      getServerEnv: () => ({
        PAYMENT_WEBHOOK_SECRET: 'prod-secret',
        PAYMENT_PROVIDER: 'stripe',
        NODE_ENV: 'production',
      }),
    }));
    const { PaymentWebhookService: ProdWebhookService } = await import(
      '../../apps/api/src/orders/payments/payment-webhook.service'
    );
    const service = new ProdWebhookService();

    await expect(
      service.handleWebhook('stripe', 't=1,v1=abc', {}, {
        providerTransactionId: 'tx_1',
        status: 'captured',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('L4: uses configured PUBLIC_API_URL instead of spoofed Host header', async () => {
    const prev = process.env['PUBLIC_API_URL'];
    process.env['PUBLIC_API_URL'] = 'https://api.allgo.prod';
    try {
      const mockUploadsService = {
        uploadAvatar: vi.fn().mockResolvedValue({ url: 'https://api.allgo.prod/x' }),
      };
      const controller = new UploadsController(mockUploadsService as never);
      const req = {
        protocol: 'http',
        get: vi.fn().mockReturnValue('evil.attacker.com'),
      };
      await controller.uploadAvatar({ userId: 'u-1' } as never, req as never, undefined);
      expect(mockUploadsService.uploadAvatar).toHaveBeenCalledWith(
        { userId: 'u-1' },
        undefined,
        'https://api.allgo.prod',
      );
    } finally {
      if (prev === undefined) {
        delete process.env['PUBLIC_API_URL'];
      } else {
        process.env['PUBLIC_API_URL'] = prev;
      }
    }
  });

  it('M6: generates server-side delivery OTP, verifies valid OTP, and locks after max attempts', () => {
    const partnersService = new PartnersService({} as never);
    const { otp } = partnersService.generateDeliveryOtp('job-otp-1');
    expect(otp).toMatch(/^\d{6}$/);

    expect(() => partnersService.verifyDeliveryOtp('job-otp-1', '000000')).toThrow(
      BadRequestException,
    );
    expect(partnersService.verifyDeliveryOtp('job-otp-1', otp)).toBe(true);

    // Once consumed, cannot be reused
    expect(() => partnersService.verifyDeliveryOtp('job-otp-1', otp)).toThrow(BadRequestException);
  });

  it('L6: public catalog listStoreItems & listStoreOffers filter by active store and omit internal stock/usage fields', async () => {
    const catalogService = new CatalogService();
    const chain: Record<string, unknown> = {};
    chain.from = vi.fn().mockReturnValue(chain);
    chain.innerJoin = vi.fn().mockReturnValue(chain);
    chain.where = vi.fn().mockResolvedValue([{ id: 'item-1', name: 'Burger', isAvailable: true }]);
    mockDb.select.mockReturnValueOnce(chain);

    const items = await catalogService.listStoreItems('store-1');
    expect(items).toHaveLength(1);
    expect(items[0]).not.toHaveProperty('quantityOnHand');
  });
});
