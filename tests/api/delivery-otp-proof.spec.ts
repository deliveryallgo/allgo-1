import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { DELIVERY_JOB_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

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

    const res = await service.generateDeliveryOtp('job-1');
    expect(res.deliveryJobId).toBe('job-1');
    expect(res.otpIssued).toBe(true);
    expect((res as Record<string, unknown>).otp).toBeUndefined();
    expect(inserted).toHaveLength(1);
    expect(inserted[0].status).toBe('delivery_otp_issued');
  });

  it('completes delivery with correct OTP and proof photo', async () => {
    const otp = '482910';
    const hash = createHash('sha256').update(`job-1:${otp}`).digest('hex');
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
                  orderId: 'order-1',
                  status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
                },
              ],
            };
          }
          if (idx === 1) {
            return {
              orderBy: () => ({
                limit: async () => [
                  {
                    deliveryJobId: 'job-1',
                    status: 'delivery_otp_issued',
                    note: JSON.stringify({ hash, expiresAt }),
                  },
                ],
              }),
            };
          }
          if (idx === 2) {
            return Promise.resolve([]); // 0 failed attempts
          }
          return { limit: async () => [] }; // ride capability
        },
      }),
    }));

    const txInserts: Array<Record<string, unknown>> = [];
    mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      const tx = {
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
          if (idx === 1) {
            return {
              orderBy: () => ({
                limit: async () => [
                  {
                    deliveryJobId: 'job-1',
                    status: 'delivery_otp_issued',
                    note: JSON.stringify({ hash, expiresAt }),
                  },
                ],
              }),
            };
          }
          return Promise.resolve([]); // 0 failed attempts
        },
      }),
    }));

    const failedInserts: Array<Record<string, unknown>> = [];
    mockDb.insert.mockImplementation(() => ({
      values: async (vals: Record<string, unknown>) => {
        failedInserts.push(vals);
        return [vals];
      },
    }));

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
          return {
            orderBy: () => ({
              limit: async () => [
                {
                  deliveryJobId: 'job-1',
                  status: 'delivery_otp_issued',
                  note: JSON.stringify({ hash, expiresAt }),
                },
              ],
            }),
          };
        },
      }),
    }));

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
          if (idx === 1) {
            return {
              orderBy: () => ({
                limit: async () => [
                  {
                    deliveryJobId: 'job-1',
                    status: 'delivery_otp_issued',
                    note: JSON.stringify({ hash, expiresAt }),
                  },
                ],
              }),
            };
          }
          return Promise.resolve(Array.from({ length: 5 }, (_, i) => ({ id: `fail-${i}` })));
        },
      }),
    }));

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

    await expect(
      service.completeDeliveryJob(makePartnerIdentity(), 'job-1', {}),
    ).rejects.toThrow('Delivery proof photo or recipient name is required');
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
