import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { APP_IDS, PARTNER_CAPABILITIES } from '@org/constants';
import type * as OrgDatabase from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LaundryService } from '../../apps/api/src/laundry/laundry.service';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    select: vi.fn(),
    update: vi.fn(),
    insert: vi.fn(),
    transaction: vi.fn(),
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
  getServerEnv: () => ({ NODE_ENV: 'test', PAYMENT_PROVIDER: 'mock' }),
}));

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-cust-1',
    email: 'cust@allgo.test',
    name: 'Customer One',
    role: 'customer',
    platformPermissions: [],
    appAccess: [{ appId: APP_IDS.CUSTOMER, status: 'active' }],
    customerProfile: { id: 'cust-1', defaultCity: 'Bengaluru' },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makePartnerIdentity(): AuthenticatedIdentity {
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
      id: 'partner-1',
      verificationStatus: 'approved',
      status: 'active',
      capabilities: [PARTNER_CAPABILITIES.DELIVERY],
    },
  };
}

function makeLimitChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('Laundry Pro (Intake Delta, Hashed OTP + Photo Handover, Reschedule, Invoice & Claims)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('approves positive and negative intake deltas with wallet debit / refund reconciliation', async () => {
    const walletService = {
      debitUser: vi.fn().mockResolvedValue({ ledgerId: 'wl-debit-1' }),
      creditUser: vi.fn().mockResolvedValue({ ledgerId: 'wl-credit-1' }),
    };
    const service = new LaundryService(undefined, walletService as never);

    // 1. Positive delta (+50) -> debitUser
    const posBooking = {
      id: 'lb-pos',
      customerId: 'cust-1',
      storeId: 'store-1',
      status: 'intake',
      paymentMethod: 'wallet',
      paymentStatus: 'captured',
      intakeApprovalStatus: 'pending_customer',
      deltaAmount: '50.00',
    };
    mockDb.select
      .mockReturnValueOnce(makeLimitChain([posBooking]))
      .mockReturnValueOnce(makeLimitChain([{ merchantAccountId: 'ma-1' }]));
    mockDb.transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: vi.fn().mockReturnValueOnce(makeLimitChain([posBooking])),
        update: vi.fn(() => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => [{ ...posBooking, ...vals }],
            }),
          }),
        })),
      };
      return fn(tx);
    });

    const posRes = await service.respondToIntake(makeCustomerIdentity(), 'lb-pos', {
      decision: 'approve',
      paymentMethod: 'wallet',
    });
    expect(walletService.debitUser).toHaveBeenCalledWith(
      expect.objectContaining({ amountPaise: 5000 }),
      expect.anything(),
    );
    expect(posRes.intakeApprovalStatus).toBe('approved');

    // 2. Negative delta (-30) -> creditUser refund
    const negBooking = {
      ...posBooking,
      id: 'lb-neg',
      deltaAmount: '-30.00',
    };
    mockDb.select
      .mockReturnValueOnce(makeLimitChain([negBooking]))
      .mockReturnValueOnce(makeLimitChain([{ merchantAccountId: 'ma-1' }]));
    mockDb.transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: vi.fn().mockReturnValueOnce(makeLimitChain([negBooking])),
        update: vi.fn(() => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => [{ ...negBooking, ...vals }],
            }),
          }),
        })),
      };
      return fn(tx);
    });

    const negRes = await service.respondToIntake(makeCustomerIdentity(), 'lb-neg', {
      decision: 'approve',
    });
    expect(walletService.creditUser).toHaveBeenCalledWith(
      expect.objectContaining({ amountPaise: 3000, type: 'credit_refund' }),
      expect.anything(),
    );
    expect(negRes.deltaPaymentStatus).toBe('wallet_credited');
  });

  it('enforces hashed OTP and handover proof URL when pickupOtpHash is set on booking', async () => {
    const service = new LaundryService();
    const bookingId = 'lb-otp-1';
    const validOtp = '4829';
    const expectedHash = createHash('sha256')
      .update(`${bookingId}:pickup:${validOtp}`)
      .digest('hex');

    const bookingRow = {
      id: bookingId,
      customerId: 'cust-1',
      storeId: 'store-1',
      status: 'pickup_assigned',
      pickupPartnerId: 'partner-1',
      pickupOtpHash: expectedHash,
      deliveryFee: '60.00',
      currency: 'INR',
    };

    // Wrong OTP -> throws BadRequestException
    mockDb.transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        select: vi.fn().mockReturnValueOnce(makeLimitChain([bookingRow])),
      }),
    );
    await expect(
      service.completeDriverLeg(makePartnerIdentity(), bookingId, 'pickup', {
        otp: '0000',
        proofUrl: 'https://cdn.allgo.test/proof.jpg',
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid OTP + proofUrl -> transitions to picked_up
    mockDb.select.mockReturnValueOnce(makeLimitChain([{ merchantAccountId: 'ma-1' }]));
    mockDb.transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        select: vi
          .fn()
          .mockReturnValueOnce(makeLimitChain([bookingRow]))
          .mockReturnValueOnce(makeLimitChain([]))
          .mockReturnValueOnce(makeLimitChain([]))
          .mockReturnValueOnce(makeLimitChain([])),
        update: vi.fn(() => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => [{ ...bookingRow, ...vals }],
            }),
          }),
        })),
        insert: vi.fn(() => ({
          values: async () => [],
        })),
      };
      return fn(tx);
    });

    const completed = await service.completeDriverLeg(makePartnerIdentity(), bookingId, 'pickup', {
      otp: validOtp,
      proofUrl: 'https://cdn.allgo.test/proof.jpg',
    });
    expect(completed.status).toBe('picked_up');
    expect(completed.pickupProofUrl).toBe('https://cdn.allgo.test/proof.jpg');
  });

  it('supports reschedule, invoice breakdown, and customer claims', async () => {
    const service = new LaundryService();
    const baseBooking = {
      id: 'lb-inv-1',
      customerId: 'cust-1',
      storeId: 'store-1',
      status: 'booking_placed',
      pickupDate: '2030-05-01',
      pickupSlot: '09:00-11:00',
      deliveryDate: '2030-05-02',
      deliverySlot: '18:00-20:00',
      estimatedItemsCount: 4,
      estimatedSubtotal: '240.00',
      deliveryFee: '30.00',
      expressFee: '50.00',
      discountAmount: '20.00',
      deltaAmount: '0.00',
      intakeApprovalStatus: 'not_required',
      adjustedTotalAmount: null,
      totalAmount: '300.00',
      currency: 'INR',
      createdAt: new Date(),
    };

    mockDb.select
      .mockReturnValueOnce(makeLimitChain([baseBooking]))
      .mockReturnValueOnce(makeLimitChain([{ merchantAccountId: 'ma-1' }]));
    mockDb.update = vi.fn(() => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => [{ ...baseBooking, ...vals }],
        }),
      }),
    }));

    const rescheduled = await service.rescheduleBooking(makeCustomerIdentity(), 'lb-inv-1', {
      pickupDate: '2030-05-03',
      pickupSlot: '11:00-13:00',
    });
    expect(rescheduled.pickupDate).toBe('2030-05-03');

    mockDb.select
      .mockReturnValueOnce(makeLimitChain([baseBooking]))
      .mockReturnValueOnce(makeLimitChain([{ name: 'Sparkle Drycleaners' }]));
    const invoice = await service.getBookingInvoice(makeCustomerIdentity(), 'lb-inv-1');
    expect(invoice.totalAmount).toBe(300);
    expect(invoice.rows.some((r) => r.key === 'express' && r.amount === 50)).toBe(true);

    mockDb.select
      .mockReturnValueOnce(makeLimitChain([{ ...baseBooking, status: 'delivered' }]))
      .mockReturnValueOnce(makeLimitChain([{ merchantAccountId: 'ma-1' }]));
    mockDb.insert = vi.fn(() => ({
      values: (vals: Record<string, unknown>) => ({
        returning: async () => [{ id: 'claim-1', ...vals }],
      }),
    }));
    const claim = await service.createClaim(makeCustomerIdentity(), 'lb-inv-1', {
      reasons: ['Color bleed', 'Damaged garment'],
      note: 'White shirt stained on collar',
    });
    expect(claim.id).toBe('claim-1');
  });
});
