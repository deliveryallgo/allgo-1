import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { DELIVERY_JOB_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

const { sendOtpSms } = vi.hoisted(() => ({ sendOtpSms: vi.fn() }));

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

vi.mock('../../packages/notifications/src/index', () => ({ sendOtpSms }));

function makePartnerIdentity(partnerId = 'partner-1'): AuthenticatedIdentity {
  return {
    userId: `user-${partnerId}`,
    email: `${partnerId}@allgo.test`,
    name: 'Partner',
    role: 'partner',
    platformPermissions: [],
    appAccess: [],
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: {
      id: partnerId,
      verificationStatus: 'approved',
      status: 'active',
      capabilities: ['delivery'],
    },
  };
}

function makeRealtimeMock() {
  return {
    notifyUser: vi.fn().mockResolvedValue(undefined),
    notifyOrderParties: vi.fn().mockResolvedValue(undefined),
    broadcastToOnlinePartners: vi.fn().mockResolvedValue(undefined),
  };
}

function makeVerificationTx(
  note: string,
  failedAttempts: unknown[] = [],
  failedInserts: Array<Record<string, unknown>> = [],
) {
  let selectCall = 0;
  const tx = {
    execute: vi.fn().mockResolvedValue(undefined),
    select: vi.fn(() => {
      const call = selectCall++;
      const chain: Record<string, unknown> = {};
      chain.from = vi.fn().mockReturnValue(chain);
      chain.where = vi
        .fn()
        .mockImplementation(() => (call === 0 ? chain : Promise.resolve(failedAttempts)));
      chain.orderBy = vi.fn().mockReturnValue(chain);
      chain.limit = vi
        .fn()
        .mockResolvedValue([{ id: 'otp-event-1', deliveryJobId: 'job-1', note }]);
      return chain;
    }),
    insert: vi.fn(() => ({
      values: async (values: Record<string, unknown>) => {
        failedInserts.push(values);
        return [values];
      },
    })),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({ returning: async () => [{ id: 'otp-event-1', ...values }] }),
      }),
    })),
  };
  return tx;
}

describe('Delivery OTP & Proof of Delivery', () => {
  let service: PartnersService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PartnersService(makeRealtimeMock() as never);
  });

  it('generateDeliveryOtp stores hash in DB and never returns raw OTP to driver', async () => {
    const inserted: Array<Record<string, unknown>> = [];
    mockDb.insert.mockImplementation(() => ({
      values: async (vals: Record<string, unknown>) => {
        inserted.push(vals);
        return [vals];
      },
    }));
    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: 'job-1',
              partnerId: 'partner-1',
              status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
              recipientPhone: '+919876543210',
            },
          ],
        }),
      }),
    });
    mockDb.update.mockReturnValue({ set: () => ({ where: async () => undefined }) });
    sendOtpSms.mockResolvedValue({ delivered: true, status: 'delivered' });

    const res = await service.generateDeliveryOtp('job-1', makePartnerIdentity());
    expect(res.deliveryJobId).toBe('job-1');
    expect(res.otpIssued).toBe(true);
    expect((res as Record<string, unknown>).otp).toBeUndefined();
    expect(inserted).toHaveLength(1);
    expect(inserted[0].status).toBe('delivery_otp_issued');
    expect(sendOtpSms).toHaveBeenCalledWith('+919876543210', expect.stringMatching(/^\d{6}$/));
  });

  it('completes delivery with correct OTP and proof photo', async () => {
    const otp = '482910';
    const hash = createHash('sha256').update(`job-1:${otp}`).digest('hex');
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    let selectIdx = 0;
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () =>
            selectIdx++ === 0
              ? [
                  {
                    id: 'job-1',
                    partnerId: 'partner-1',
                    orderId: 'order-1',
                    status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
                  },
                ]
              : [], // no ride capability
        }),
      }),
    }));

    const txInserts: Array<Record<string, unknown>> = [];
    let transactionIndex = 0;
    mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      if (transactionIndex++ === 0) {
        const verifyTx = makeVerificationTx(JSON.stringify({ hash, expiresAt }), [], txInserts);
        return cb(verifyTx);
      }
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(undefined),
        }),
        update: () => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => [{ id: 'job-1', ...vals }],
            }),
          }),
        }),
        insert: () => ({
          values: async (vals: Record<string, unknown>) => {
            txInserts.push(vals);
            return [vals];
          },
        }),
      };
      return cb(tx);
    });

    const result = await service.completeDeliveryJob(makePartnerIdentity(), 'job-1', {
      photoUrl: 'https://cdn.allgo.test/proof.jpg',
      otpVerified: otp,
    });

    expect(result.status).toBe(DELIVERY_JOB_STATUSES.DELIVERED);
    const proofInsert = txInserts.find((v) => 'otpVerified' in v);
    expect(proofInsert?.otpVerified).toBe('true');
  });

  it('rejects incorrect OTP and records failed attempt', async () => {
    const hash = createHash('sha256').update('job-1:111111').digest('hex');
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    let selectIdx = 0;
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => {
          const idx = selectIdx++;
          if (idx === 0) {
            return {
              limit: async () => [
                {
                  id: 'job-1',
                  partnerId: 'partner-1',
                  status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
                },
              ],
            };
          }
          return { limit: async () => [] }; // no ride capability
        },
      }),
    }));

    const failedInserts: Array<Record<string, unknown>> = [];
    const verifyTx = makeVerificationTx(JSON.stringify({ hash, expiresAt }), [], failedInserts);
    mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb(verifyTx),
    );

    await expect(
      service.completeDeliveryJob(makePartnerIdentity(), 'job-1', {
        photoUrl: 'https://cdn.allgo.test/proof.jpg',
        otpVerified: '999999',
      }),
    ).rejects.toThrow('Invalid delivery OTP');
    expect(failedInserts.some((v) => v.status === 'delivery_otp_failed')).toBe(true);
  });

  it('rejects expired OTP', async () => {
    const hash = createHash('sha256').update('job-1:111111').digest('hex');
    const expiresAt = new Date(Date.now() - 60_000).toISOString();

    let selectIdx = 0;
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => {
          const idx = selectIdx++;
          if (idx === 0) {
            return {
              limit: async () => [
                {
                  id: 'job-1',
                  partnerId: 'partner-1',
                  status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
                },
              ],
            };
          }
          return { limit: async () => [] }; // no ride capability
        },
      }),
    }));

    mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb(makeVerificationTx(JSON.stringify({ hash, expiresAt }))),
    );

    await expect(
      service.completeDeliveryJob(makePartnerIdentity(), 'job-1', {
        photoUrl: 'https://cdn.allgo.test/proof.jpg',
        otpVerified: '111111',
      }),
    ).rejects.toThrow('Delivery OTP is missing or expired');
  });

  it('rejects when maximum OTP attempts exceeded', async () => {
    const hash = createHash('sha256').update('job-1:111111').digest('hex');
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    let selectIdx = 0;
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => {
          const idx = selectIdx++;
          if (idx === 0) {
            return {
              limit: async () => [
                {
                  id: 'job-1',
                  partnerId: 'partner-1',
                  status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
                },
              ],
            };
          }
          return { limit: async () => [] };
        },
      }),
    }));

    mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb(
        makeVerificationTx(
          JSON.stringify({ hash, expiresAt }),
          Array.from({ length: 5 }, (_, i) => ({ id: `fail-${i}` })),
        ),
      ),
    );

    await expect(
      service.completeDeliveryJob(makePartnerIdentity(), 'job-1', {
        photoUrl: 'https://cdn.allgo.test/proof.jpg',
        otpVerified: '111111',
      }),
    ).rejects.toThrow('Maximum delivery OTP verification attempts exceeded');
  });

  it('rejects wrong driver', async () => {
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: 'job-1',
              partnerId: 'partner-1',
              status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
            },
          ],
        }),
      }),
    }));

    await expect(
      service.completeDeliveryJob(makePartnerIdentity('partner-other'), 'job-1', {
        photoUrl: 'https://cdn.allgo.test/proof.jpg',
      }),
    ).rejects.toThrow('Cannot access another');
  });

  it('rejects missing proof photo and recipientName', async () => {
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: 'job-1',
              partnerId: 'partner-1',
              status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
            },
          ],
        }),
      }),
    }));

    await expect(service.completeDeliveryJob(makePartnerIdentity(), 'job-1', {})).rejects.toThrow(
      'Delivery proof photo or recipient name is required',
    );
  });

  it('rejects duplicate completion when job is already delivered', async () => {
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: 'job-1',
              partnerId: 'partner-1',
              status: DELIVERY_JOB_STATUSES.DELIVERED,
            },
          ],
        }),
      }),
    }));

    await expect(
      service.completeDeliveryJob(makePartnerIdentity(), 'job-1', {
        photoUrl: 'https://cdn.allgo.test/proof.jpg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
