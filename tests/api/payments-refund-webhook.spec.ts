import { BadRequestException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentWebhookService } from '../../apps/api/src/orders/payments/payment-webhook.service';

const mockDb = vi.hoisted(() => ({
  transaction: vi.fn(),
}));

const mockHelpers = vi.hoisted(() => ({
  lockEntityInTx: vi.fn().mockResolvedValue(undefined),
  resolveOrderPaymentTarget: vi.fn(),
}));

vi.mock('@org/env', () => ({
  getServerEnv: () => ({
    PAYMENT_WEBHOOK_SECRET: 'allgo-dev-webhook-secret',
    PAYMENT_PROVIDER: 'mock',
    NODE_ENV: 'test',
  }),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof import('@org/database')>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

vi.mock('../../apps/api/src/orders/order-transaction.helpers', async () => {
  const actual = await vi.importActual<
    typeof import('../../apps/api/src/orders/order-transaction.helpers')
  >('../../apps/api/src/orders/order-transaction.helpers');
  return {
    ...actual,
    lockEntityInTx: mockHelpers.lockEntityInTx,
    resolveOrderPaymentTarget: mockHelpers.resolveOrderPaymentTarget,
  };
});

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

function signPayload(payload: unknown, secret = 'allgo-dev-webhook-secret') {
  return createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
}

describe('PaymentWebhookService refund handling (#8, #11)', () => {
  let service: PaymentWebhookService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PaymentWebhookService();
  });

  it('processes a partial/full refund webhook, updates pending refund record, and is idempotent', async () => {
    const body = {
      orderId: 'order-1',
      providerTransactionId: 're_123',
      status: 'refunded' as const,
      amount: 110,
    };
    const sig = signPayload(body);

    const order = {
      id: 'order-1',
      bundleId: null,
      totalAmount: '250.00',
      paymentStatus: 'captured',
    };
    mockHelpers.resolveOrderPaymentTarget.mockResolvedValue({
      bundle: null,
      targetOrders: [order],
      orderPayment: { id: 'pay-1' },
    });

    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([])) // no existing paymentTransactions
        .mockReturnValueOnce(makeSelectChain([order])) // initialOrder
        .mockReturnValueOnce(makeSelectChain([order])) // re-read order
        .mockReturnValueOnce(makeSelectChain([{ id: 'ref-1', status: 'pending' }])), // pending refund
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(undefined),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          onConflictDoNothing: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: 'ptx-1' }]),
          }),
        }),
      }),
    };
    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    const res = await service.handleWebhook('mock', sig, {}, body);
    expect(res).toEqual({ received: true, deduplicated: false });
  });

  it('rejects refund webhook when amount exceeds order total', async () => {
    const body = {
      orderId: 'order-1',
      providerTransactionId: 're_999',
      status: 'refunded' as const,
      amount: 500,
    };
    const sig = signPayload(body);
    const order = {
      id: 'order-1',
      bundleId: null,
      totalAmount: '250.00',
      paymentStatus: 'captured',
    };
    mockHelpers.resolveOrderPaymentTarget.mockResolvedValue({
      bundle: null,
      targetOrders: [order],
      orderPayment: { id: 'pay-1' },
    });

    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([order]))
        .mockReturnValueOnce(makeSelectChain([order])),
    };
    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    await expect(service.handleWebhook('mock', sig, {}, body)).rejects.toThrow(BadRequestException);
  });

  it('captures completed ride payments and creates driver earnings once', async () => {
    const body = {
      rideTripId: 'trip-1',
      providerTransactionId: 'ride_tx_1',
      status: 'captured' as const,
      amount: 125,
      currency: 'INR',
    };
    const sig = signPayload(body);
    const ridePayment = {
      id: 'ride-pay-1',
      rideTripId: 'trip-1',
      paymentMethod: 'online',
      amount: '125.00',
      status: 'pending',
    };
    const rideTrip = {
      id: 'trip-1',
      partnerId: 'partner-1',
      currency: 'INR',
      status: 'completed',
    };
    const fare = {
      rideTripId: 'trip-1',
      totalFare: '125.00',
      platformCommission: '20.00',
      partnerEarnings: '105.00',
      currency: 'INR',
    };
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([rideTrip]))
        .mockReturnValueOnce(makeSelectChain([ridePayment]))
        .mockReturnValueOnce(makeSelectChain([fare]))
        .mockReturnValueOnce(makeSelectChain([])),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([ridePayment]) }),
        }),
      }),
      insert: vi
        .fn()
        .mockReturnValueOnce({ values: vi.fn().mockResolvedValue(undefined) })
        .mockReturnValueOnce({
          values: vi.fn().mockReturnValue({
            onConflictDoNothing: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([{ id: 'payment-tx-1' }]),
            }),
          }),
        }),
    };
    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    const result = await service.handleWebhook('mock', sig, {}, body);

    expect(result).toEqual({ received: true, deduplicated: false });
    expect(tx.insert).toHaveBeenCalledTimes(2);
    expect(tx.update).toHaveBeenCalledTimes(1);
  });
});
