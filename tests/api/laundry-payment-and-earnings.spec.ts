import { BadRequestException } from '@nestjs/common';
import { APP_IDS, PARTNER_CAPABILITIES } from '@org/constants';
import { laundryBookings, partnerEarnings } from '@org/database';
import type * as OrgDatabase from '@org/database';
import type * as OrgPayments from '@org/payments';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LaundryService } from '../../apps/api/src/laundry/laundry.service';

const { mockDb, mockCreatePaymentIntent, mockServerEnv } = vi.hoisted(() => ({
  mockDb: {
    select: vi.fn(),
    update: vi.fn(),
    transaction: vi.fn(),
  },
  mockCreatePaymentIntent: vi.fn(),
  mockServerEnv: {
    NODE_ENV: 'test',
    PAYMENT_PROVIDER: 'razorpay' as 'mock' | 'stripe' | 'razorpay',
  },
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof OrgDatabase>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

vi.mock('@org/env', () => ({
  getServerEnv: () => mockServerEnv,
}));

vi.mock('@org/payments', async () => {
  const actual = await vi.importActual<typeof OrgPayments>('@org/payments');
  return {
    ...actual,
    createMockOrProviderPaymentIntent: mockCreatePaymentIntent,
  };
});

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-cust-1',
    email: 'customer@allgo.test',
    name: 'Customer One',
    role: 'customer',
    platformPermissions: [],
    appAccess: [{ appId: APP_IDS.CUSTOMER, status: 'active' }],
    customerProfile: {
      id: 'cust-1',
      defaultCity: 'Bengaluru',
    },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makePartnerIdentity(partnerId = 'partner-1'): AuthenticatedIdentity {
  return {
    userId: 'user-partner-1',
    email: 'partner@allgo.test',
    name: 'Partner One',
    role: 'partner',
    platformPermissions: [],
    appAccess: [{ appId: APP_IDS.DRIVER, status: 'active' }],
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: {
      id: partnerId,
      verificationStatus: 'approved',
      status: 'active',
      capabilities: [PARTNER_CAPABILITIES.DELIVERY],
    },
  };
}

function makeWhereLimitChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

function makeWhereChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockResolvedValue(rows);
  return chain;
}

const STORE_ID = '22222222-2222-4222-8222-222222222222';
const SERVICE_ID = '33333333-3333-4333-8333-333333333333';
const BOOKING_ID = '44444444-4444-4444-8444-444444444444';

describe('Laundry Payment Integrity & Idempotent Driver Leg Earnings', () => {
  let service: LaundryService;
  let mockEventBus: { publish: ReturnType<typeof vi.fn> };
  let mockWalletService: { debitUser: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockServerEnv.NODE_ENV = 'test';
    mockServerEnv.PAYMENT_PROVIDER = 'razorpay';
    mockEventBus = { publish: vi.fn() };
    mockWalletService = {
      debitUser: vi.fn().mockResolvedValue({ id: 'ledger-1', amountPaise: -23000 }),
    };
    service = new LaundryService(mockEventBus as never, mockWalletService as never);
  });

  it('creates online laundry booking with paymentStatus="pending" and never "captured"', async () => {
    mockDb.select
      .mockReturnValueOnce(makeWhereLimitChain([{ id: STORE_ID, merchantAccountId: 'merch-1' }]))
      .mockReturnValueOnce(
        makeWhereChain([
          {
            id: SERVICE_ID,
            storeId: STORE_ID,
            name: 'Wash & Fold',
            price: '100.00',
            isAvailable: true,
          },
        ]),
      );

    let insertedBookingValues: Record<string, unknown> | undefined;
    mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        insert: vi.fn().mockImplementation((table: unknown) => ({
          values: vi.fn().mockImplementation((values: unknown) => ({
            returning: vi.fn().mockImplementation(async () => {
              if (table === laundryBookings) {
                insertedBookingValues = values as Record<string, unknown>;
                return [values];
              }
              return Array.isArray(values) ? values : [values];
            }),
          })),
        })),
      };
      return cb(tx);
    });

    const result = await service.createBooking(makeCustomerIdentity(), {
      storeId: STORE_ID,
      items: [{ serviceId: SERVICE_ID, quantity: 2 }],
      pickupDate: '2026-12-20',
      pickupSlot: 'morning',
      deliveryDate: '2026-12-21',
      deliverySlot: 'evening',
      pickupAddress: '123 MG Road, Bengaluru',
      paymentMethod: 'online',
    });

    expect(insertedBookingValues?.paymentStatus).toBe('pending');
    expect(insertedBookingValues?.paymentStatus).not.toBe('captured');
    expect(result.paymentStatus).toBe('pending');
    expect(result.totalAmount).toBe('230.00');
    expect(mockWalletService.debitUser).not.toHaveBeenCalled();
  });

  it('debits WalletService.debitUser inside tx and sets paymentStatus="captured" for wallet bookings', async () => {
    mockDb.select
      .mockReturnValueOnce(makeWhereLimitChain([{ id: STORE_ID, merchantAccountId: 'merch-1' }]))
      .mockReturnValueOnce(
        makeWhereChain([
          {
            id: SERVICE_ID,
            storeId: STORE_ID,
            name: 'Wash & Iron',
            price: '100.00',
            isAvailable: true,
          },
        ]),
      );

    let capturedTxRef: unknown;
    let insertedBookingValues: Record<string, unknown> | undefined;
    mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        insert: vi.fn().mockImplementation((table: unknown) => ({
          values: vi.fn().mockImplementation((values: unknown) => ({
            returning: vi.fn().mockImplementation(async () => {
              if (table === laundryBookings) {
                insertedBookingValues = values as Record<string, unknown>;
                return [values];
              }
              return Array.isArray(values) ? values : [values];
            }),
          })),
        })),
      };
      capturedTxRef = tx;
      return cb(tx);
    });

    const result = await service.createBooking(makeCustomerIdentity(), {
      storeId: STORE_ID,
      items: [{ serviceId: SERVICE_ID, quantity: 2 }],
      pickupDate: '2026-12-20',
      pickupSlot: 'morning',
      deliveryDate: '2026-12-21',
      deliverySlot: 'evening',
      pickupAddress: '123 MG Road, Bengaluru',
      paymentMethod: 'wallet',
    });

    expect(mockWalletService.debitUser).toHaveBeenCalledTimes(1);
    const [debitInput, passedTx] = mockWalletService.debitUser.mock.calls[0]!;
    expect(passedTx).toBe(capturedTxRef);
    expect(debitInput).toMatchObject({
      userId: 'user-cust-1',
      amountPaise: 23000,
      referenceType: 'laundry_booking',
    });
    expect(debitInput.idempotencyKey).toBe(`laundry-booking:${debitInput.referenceId}`);
    expect(insertedBookingValues?.paymentStatus).toBe('captured');
    expect(result.paymentStatus).toBe('captured');
  });

  it('initiates gateway payment for pending online booking via initiateBookingPayment', async () => {
    mockDb.select.mockReturnValueOnce(
      makeWhereLimitChain([
        {
          id: BOOKING_ID,
          customerId: 'cust-1',
          storeId: STORE_ID,
          status: 'booking_placed',
          paymentMethod: 'online',
          paymentStatus: 'pending',
          totalAmount: '230.00',
          adjustedTotalAmount: null,
        },
      ]),
    );

    mockCreatePaymentIntent.mockResolvedValueOnce({
      provider: 'razorpay',
      providerTransactionId: 'order_rzp_laundry_1',
      status: 'pending',
      amount: 230,
      currency: 'INR',
      checkoutPayload: {
        orderId: 'order_rzp_laundry_1',
        keyId: 'rzp_test_key',
        amountPaise: 23000,
        currency: 'INR',
      },
    });

    const intent = await service.initiateBookingPayment(makeCustomerIdentity(), BOOKING_ID);

    expect(mockCreatePaymentIntent).toHaveBeenCalledWith('razorpay', {
      referenceId: BOOKING_ID,
      amount: 230,
      currency: 'INR',
      idempotencyKey: `laundry-pay:${BOOKING_ID}`,
      customerUserId: 'user-cust-1',
      metadata: {
        laundryBookingId: BOOKING_ID,
        customerId: 'cust-1',
        type: 'laundry',
      },
    });
    expect(intent).toMatchObject({
      provider: 'razorpay',
      providerTransactionId: 'order_rzp_laundry_1',
      bookingId: BOOKING_ID,
      status: 'pending',
    });

    // Rejects non-online bookings
    mockDb.select.mockReturnValueOnce(
      makeWhereLimitChain([
        {
          id: BOOKING_ID,
          customerId: 'cust-1',
          status: 'booking_placed',
          paymentMethod: 'cash',
          paymentStatus: 'pending',
          totalAmount: '230.00',
        },
      ]),
    );
    await expect(
      service.initiateBookingPayment(makeCustomerIdentity(), BOOKING_ID),
    ).rejects.toThrow(BadRequestException);
  });

  it('completeDriverLeg writes partnerEarnings idempotently and skips duplicate insert when already recorded', async () => {
    const partner = makePartnerIdentity('partner-1');

    // First call: no existing earning -> inserts partnerEarnings row
    const insertedEarnings: Array<Record<string, unknown>> = [];
    mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
      let selectIdx = 0;
      const tx = {
        select: vi.fn().mockImplementation(() => {
          const idx = selectIdx++;
          if (idx === 0) {
            return makeWhereLimitChain([
              {
                id: BOOKING_ID,
                customerId: 'cust-1',
                storeId: STORE_ID,
                status: 'pickup_assigned',
                pickupPartnerId: 'partner-1',
                deliveryPartnerId: null,
                deliveryFee: '40.00',
                processingStage: null,
              },
            ]);
          }
          if (idx === 1) {
            return makeWhereLimitChain([
              { serviceType: 'laundry', partnerPayoutBps: 8000, isActive: true },
            ]);
          }
          // idx === 2: no existing partnerEarnings row
          return makeWhereLimitChain([]);
        }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: BOOKING_ID,
                  customerId: 'cust-1',
                  storeId: STORE_ID,
                  status: 'picked_up',
                  pickupPartnerId: 'partner-1',
                  deliveryPartnerId: null,
                  processingStage: null,
                },
              ]),
            }),
          }),
        }),
        insert: vi.fn().mockImplementation((table: unknown) => ({
          values: vi.fn().mockImplementation(async (values: Record<string, unknown>) => {
            if (table === partnerEarnings) {
              insertedEarnings.push(values);
            }
            return [values];
          }),
        })),
      };
      return cb(tx);
    });
    mockDb.select.mockReturnValueOnce(makeWhereLimitChain([{ merchantAccountId: 'merch-1' }]));

    const first = await service.completeDriverLeg(partner, BOOKING_ID, 'pickup');
    expect(first.status).toBe('picked_up');
    expect(insertedEarnings).toHaveLength(1);
    expect(insertedEarnings[0]).toMatchObject({
      partnerId: 'partner-1',
      sourceType: 'laundry_pickup',
      sourceId: BOOKING_ID,
      grossAmount: '40.00',
      platformCommission: '8.00',
      netAmount: '32.00',
      currency: 'INR',
    });

    // Second call (replay / already recorded earning): skips duplicate insert
    const txInsertMock = vi.fn();
    mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
      let selectIdx = 0;
      const tx = {
        select: vi.fn().mockImplementation(() => {
          const idx = selectIdx++;
          if (idx === 0) {
            return makeWhereLimitChain([
              {
                id: BOOKING_ID,
                customerId: 'cust-1',
                storeId: STORE_ID,
                status: 'pickup_assigned',
                pickupPartnerId: 'partner-1',
                deliveryPartnerId: null,
                deliveryFee: '40.00',
                processingStage: null,
              },
            ]);
          }
          if (idx === 1) {
            return makeWhereLimitChain([
              { serviceType: 'laundry', partnerPayoutBps: 8000, isActive: true },
            ]);
          }
          // Existing partnerEarnings row found
          return makeWhereLimitChain([{ id: 'earning-existing-1' }]);
        }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: BOOKING_ID,
                  customerId: 'cust-1',
                  storeId: STORE_ID,
                  status: 'picked_up',
                  pickupPartnerId: 'partner-1',
                  deliveryPartnerId: null,
                  processingStage: null,
                },
              ]),
            }),
          }),
        }),
        insert: txInsertMock,
      };
      return cb(tx);
    });
    mockDb.select.mockReturnValueOnce(makeWhereLimitChain([{ merchantAccountId: 'merch-1' }]));

    await service.completeDriverLeg(partner, BOOKING_ID, 'pickup');
    expect(txInsertMock).not.toHaveBeenCalled();
  });
});
