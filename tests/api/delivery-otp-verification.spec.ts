import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

const mockDb = vi.hoisted(() => ({ transaction: vi.fn() }));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual('@org/database');
  return { ...actual, getDb: () => mockDb };
});

function makeTx(otp: string, options: { failedAttempts?: number; consume?: boolean } = {}) {
  const failedRows = Array.from({ length: options.failedAttempts ?? 0 }, (_, i) => ({
    id: `f${i}`,
  }));
  const issued = {
    id: 'otp-event-1',
    note: JSON.stringify({
      hash: createHash('sha256').update(`job-1:${otp}`).digest('hex'),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  };
  const inserts: unknown[] = [];
  const update = vi.fn().mockReturnValue({
    set: () => ({
      where: () => ({
        returning: async () => (options.consume === false ? [] : [{ id: issued.id }]),
      }),
    }),
  });
  let selectCall = 0;
  const tx = {
    execute: vi.fn().mockResolvedValue(undefined),
    select: vi.fn(() => {
      const call = selectCall++;
      const chain: Record<string, unknown> = {};
      chain.from = vi.fn().mockReturnValue(chain);
      chain.where = vi
        .fn()
        .mockImplementation(() => (call === 0 ? chain : Promise.resolve(failedRows)));
      chain.orderBy = vi.fn().mockReturnValue(chain);
      chain.limit = vi.fn().mockImplementation(async () => (call === 0 ? [issued] : failedRows));
      return chain;
    }),
    insert: vi.fn(() => ({ values: async (value: unknown) => inserts.push(value) })),
    update,
  };
  return { tx, inserts, update };
}

describe('delivery OTP transactional verification', () => {
  beforeEach(() => vi.clearAllMocks());

  it('commits an invalid-attempt record before returning an error', async () => {
    const { tx, inserts } = makeTx('482910');
    mockDb.transaction.mockImplementation(async (callback: (value: unknown) => Promise<unknown>) =>
      callback(tx),
    );

    await expect(
      new PartnersService({} as never).verifyDeliveryOtp('job-1', '111111'),
    ).rejects.toThrow('Invalid delivery OTP');
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ status: 'delivery_otp_failed' });
  });

  it('consumes a valid OTP once and rejects a concurrent consume with no updated row', async () => {
    const valid = makeTx('482910');
    mockDb.transaction.mockImplementationOnce(
      async (callback: (value: unknown) => Promise<unknown>) => callback(valid.tx),
    );
    await expect(
      new PartnersService({} as never).verifyDeliveryOtp('job-1', '482910'),
    ).resolves.toBe(true);
    expect(valid.update).toHaveBeenCalledOnce();

    const alreadyConsumed = makeTx('482910', { consume: false });
    mockDb.transaction.mockImplementationOnce(
      async (callback: (value: unknown) => Promise<unknown>) => callback(alreadyConsumed.tx),
    );
    await expect(
      new PartnersService({} as never).verifyDeliveryOtp('job-1', '482910'),
    ).rejects.toThrow(BadRequestException);
  });

  it('enforces the maximum attempt count', async () => {
    const { tx, inserts } = makeTx('482910', { failedAttempts: 5 });
    mockDb.transaction.mockImplementation(async (callback: (value: unknown) => Promise<unknown>) =>
      callback(tx),
    );
    await expect(
      new PartnersService({} as never).verifyDeliveryOtp('job-1', '111111'),
    ).rejects.toThrow('Maximum delivery OTP verification attempts exceeded');
    expect(inserts).toHaveLength(0);
  });
});
