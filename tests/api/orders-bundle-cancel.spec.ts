import { ORDER_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersService } from '../../apps/api/src/orders/orders.service';

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
  execute: vi.fn(),
}));

const mockHelpers = vi.hoisted(() => ({
  lockEntityInTx: vi.fn().mockResolvedValue(undefined),
  resolveOrderPaymentTarget: vi.fn(),
  restockOrReleaseOrderInventoryInTx: vi.fn().mockResolvedValue(undefined),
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
    restockOrReleaseOrderInventoryInTx: mockHelpers.restockOrReleaseOrderInventoryInTx,
  };
});

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-cust-1',
    email: 'cust@allgo.test',
    name: 'Customer One',
    role: 'customer',
    platformPermissions: [],
    appAccess: [],
    customerProfile: { id: 'cust-1' },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makeMerchantIdentity(): AuthenticatedIdentity {
  return {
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
        permissions: ['orders:fulfill'],
      },
    ],
    mobilityPartner: null,
  };
}

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  chain.then = (resolve: (val: unknown[]) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

describe('OrdersService bundle partial cancellation & refunds (AG-04)', () => {
  let service: OrdersService;
  let mockWalletService: { creditUser: ReturnType<typeof vi.fn> };
  let mockRealtime: { notifyOrderParties: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockWalletService = { creditUser: vi.fn().mockResolvedValue(undefined) };
    mockRealtime = { notifyOrderParties: vi.fn().mockResolvedValue(undefined) };
    service = new OrdersService(mockRealtime as never, mockWalletService as never);
  });

  it('cancels a single child order in a bundle (scope=order) and refunds only child subtotal + tax', async () => {
    const identity = makeCustomerIdentity();
    const bundle = { id: 'bundle-1', totalAmount: '250.00', paymentStatus: 'captured' };
    const order1 = {
      id: 'order-1',
      bundleId: 'bundle-1',
      customerId: 'cust-1',
      storeId: 'store-1',
      merchantAccountId: 'merch-1',
      status: ORDER_STATUSES.PAYMENT_PENDING,
      paymentStatus: 'captured',
      paymentMethod: 'wallet',
      subtotalAmount: '100.00',
      taxAmount: '10.00',
      totalAmount: '110.00',
    };
    const order2 = {
      id: 'order-2',
      bundleId: 'bundle-1',
      customerId: 'cust-1',
      storeId: 'store-2',
      merchantAccountId: 'merch-2',
      status: ORDER_STATUSES.PAYMENT_PENDING,
      paymentStatus: 'captured',
      paymentMethod: 'wallet',
      subtotalAmount: '100.00',
      taxAmount: '10.00',
      totalAmount: '110.00',
    };

    mockDb.select.mockReturnValueOnce(makeSelectChain([order1]));
    mockHelpers.resolveOrderPaymentTarget.mockResolvedValue({
      bundle,
      targetOrders: [order1, order2],
      orderPayment: { id: 'pay-1', provider: 'wallet' },
    });

    const refundInsertValues = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{ id: 'ref-1', amount: '110.00' }]),
    });

    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([])) // existing refunds
        .mockReturnValueOnce(makeSelectChain([{ userId: 'user-cust-1' }])), // customer profile
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ ...order1, status: ORDER_STATUSES.CANCELLED }]),
          }),
        }),
      }),
      insert: vi.fn().mockImplementation(() => ({
        values: (vals: unknown) => {
          if (typeof vals === 'object' && vals !== null && 'orderPaymentId' in vals) {
            return refundInsertValues(vals);
          }
          return Promise.resolve(undefined);
        },
      })),
      delete: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
    };

    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    const result = await service.cancelCustomerOrder(identity, 'order-1', {
      scope: 'order',
      reason: 'Changed mind on store 1',
    });

    expect(result.status).toBe(ORDER_STATUSES.CANCELLED);
    expect(refundInsertValues).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'order-1', amount: '110.00' }),
    );
    expect(mockWalletService.creditUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-cust-1', amountPaise: 11000 }),
      tx,
    );
  });

  it('handles merchant child order rejection in a bundle and credits customer (not merchant)', async () => {
    const merchant = makeMerchantIdentity();
    const bundle = { id: 'bundle-1', totalAmount: '250.00', paymentStatus: 'captured' };
    const order1 = {
      id: 'order-1',
      bundleId: 'bundle-1',
      customerId: 'cust-1',
      storeId: 'store-1',
      merchantAccountId: 'merch-1',
      status: ORDER_STATUSES.PAYMENT_PENDING,
      paymentStatus: 'captured',
      paymentMethod: 'wallet',
      subtotalAmount: '90.00',
      taxAmount: '5.00',
      totalAmount: '95.00',
    };
    const order2 = {
      id: 'order-2',
      bundleId: 'bundle-1',
      customerId: 'cust-1',
      storeId: 'store-2',
      merchantAccountId: 'merch-2',
      status: ORDER_STATUSES.MERCHANT_ACCEPTED,
      paymentStatus: 'captured',
      paymentMethod: 'wallet',
      subtotalAmount: '125.00',
      taxAmount: '0.00',
      totalAmount: '125.00',
    };

    mockDb.select
      .mockReturnValueOnce(makeSelectChain([order1]))
      .mockReturnValueOnce(makeSelectChain([{ brandId: null }]));

    mockHelpers.resolveOrderPaymentTarget.mockResolvedValue({
      bundle,
      targetOrders: [order1, order2],
      orderPayment: { id: 'pay-1', provider: 'wallet' },
    });

    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([])) // existing refunds
        .mockReturnValueOnce(makeSelectChain([{ userId: 'user-cust-1' }])), // customer profile
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ ...order1, status: ORDER_STATUSES.CANCELLED }]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'ref-2', amount: '95.00' }]),
        }),
      }),
      delete: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
    };

    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    const result = await service.transitionOrderStatus(merchant, 'order-1', {
      status: ORDER_STATUSES.CANCELLED,
      reason: 'Out of stock',
    });

    expect(result.status).toBe(ORDER_STATUSES.CANCELLED);
    expect(mockWalletService.creditUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-cust-1', amountPaise: 9500 }),
      tx,
    );
  });

  it('prevents duplicate refunds when an active refund already exists for the child order', async () => {
    const identity = makeCustomerIdentity();
    const bundle = { id: 'bundle-1', totalAmount: '250.00', paymentStatus: 'captured' };
    const order1 = {
      id: 'order-1',
      bundleId: 'bundle-1',
      customerId: 'cust-1',
      storeId: 'store-1',
      merchantAccountId: 'merch-1',
      status: ORDER_STATUSES.PAYMENT_PENDING,
      paymentStatus: 'captured',
      paymentMethod: 'wallet',
      subtotalAmount: '100.00',
      taxAmount: '10.00',
      totalAmount: '110.00',
    };
    const order2 = { ...order1, id: 'order-2' };

    mockDb.select.mockReturnValueOnce(makeSelectChain([order1]));
    mockHelpers.resolveOrderPaymentTarget.mockResolvedValue({
      bundle,
      targetOrders: [order1, order2],
      orderPayment: { id: 'pay-1', provider: 'wallet' },
    });

    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          makeSelectChain([{ orderId: 'order-1', amount: '110.00', status: 'wallet_credited' }]),
        ),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ ...order1, status: ORDER_STATUSES.CANCELLED }]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) }),
      delete: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
    };

    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    await service.cancelCustomerOrder(identity, 'order-1', { scope: 'order' });

    expect(mockWalletService.creditUser).not.toHaveBeenCalled();
  });

  it('cancels full bundle and refunds remaining captured amount including delivery fee', async () => {
    const identity = makeCustomerIdentity();
    const bundle = { id: 'bundle-1', totalAmount: '250.00', paymentStatus: 'captured' };
    const order1 = {
      id: 'order-1',
      bundleId: 'bundle-1',
      customerId: 'cust-1',
      storeId: 'store-1',
      merchantAccountId: 'merch-1',
      status: ORDER_STATUSES.PAYMENT_PENDING,
      paymentStatus: 'captured',
      paymentMethod: 'wallet',
      subtotalAmount: '100.00',
      taxAmount: '10.00',
      totalAmount: '110.00',
    };
    const order2 = { ...order1, id: 'order-2' };

    mockDb.select.mockReturnValueOnce(makeSelectChain([order1]));
    mockHelpers.resolveOrderPaymentTarget.mockResolvedValue({
      bundle,
      targetOrders: [order1, order2],
      orderPayment: { id: 'pay-1', provider: 'wallet' },
    });

    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([])) // existing refunds
        .mockReturnValueOnce(makeSelectChain([{ userId: 'user-cust-1' }])), // customer profile
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ ...order1, status: ORDER_STATUSES.CANCELLED }]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'ref-full', amount: '250.00' }]),
        }),
      }),
      delete: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
    };

    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    const result = await service.cancelCustomerOrder(identity, 'order-1', { scope: 'bundle' });

    expect(result.status).toBe(ORDER_STATUSES.CANCELLED);
    expect(mockWalletService.creditUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-cust-1', amountPaise: 25000 }),
      tx,
    );
  });
});
