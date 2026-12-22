import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELIVERY_JOB_STATUSES,
  type AuthenticatedIdentity,
} from '@org/types';

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
}));

vi.mock('@org/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@org/database')>();
  return {
    ...actual,
    getDb: mockGetDb,
  };
});

import { assertPartnerOwnership } from '@org/permissions';
import { MediaController } from '../../apps/api/src/uploads/media.controller';
import { WalletService } from '../../apps/api/src/wallet/wallet.service';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

function makeIdentity(overrides: Partial<AuthenticatedIdentity> = {}): AuthenticatedIdentity {
  return {
    userId: 'user-1',
    email: 'user1@example.com',
    role: 'customer',
    banned: false,
    sessionId: 'sess-1',
    merchant: null,
    mobilityPartner: null,
    ...overrides,
  };
}

function makeSelectChain(rows: unknown[]) {
  return {
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(rows),
      }),
    }),
  };
}

describe('Security & Concurrency Audit (#21-#25)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('#21 auth/session isolation: MediaController.getDeliveryProof blocks cross-user access', async () => {
    const mockStorage = { readObject: vi.fn() } as any;
    const controller = new MediaController(mockStorage);
    const res = { setHeader: vi.fn(), send: vi.fn() } as any;

    await expect(
      controller.getDeliveryProof(makeIdentity({ userId: 'user-other', role: 'driver' }), 'user-owner', 'proof.jpg', res),
    ).rejects.toThrow(ForbiddenException);
    expect(mockStorage.readObject).not.toHaveBeenCalled();
  });

  it('#22 partner ownership: cross-tenant access throws ForbiddenException', () => {
    const partnerA = makeIdentity({
      userId: 'user-p1',
      role: 'driver',
      mobilityPartner: { id: 'partner-A', verificationStatus: 'approved', status: 'active' } as any,
    });
    expect(() => assertPartnerOwnership(partnerA, 'partner-B')).toThrow(
      'Cannot access another mobility partner resource',
    );
  });

  it('#24 wallet debit consistency: replays idempotency key and rejects insufficient balance', async () => {
    const existingEntry = { id: 'wl-1', idempotencyKey: 'idem-1', amountPaise: -5000 };
    const txReplay = {
      execute: vi.fn().mockResolvedValue(undefined),
      select: vi.fn().mockReturnValue(makeSelectChain([existingEntry])),
    };
    const walletService = new WalletService();
    const replayed = await walletService.debitUser(
      { userId: 'user-1', amountPaise: 5000, idempotencyKey: 'idem-1', description: 'Order' },
      txReplay as any,
    );
    expect(replayed).toEqual(existingEntry);

    const txInsufficient = {
      execute: vi.fn().mockResolvedValue(undefined),
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([{ id: 'w-1', userId: 'user-1', balancePaise: 1000 }])),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
    };

    await expect(
      walletService.debitUser(
        { userId: 'user-1', amountPaise: 5000, idempotencyKey: 'idem-2', description: 'Order' },
        txInsufficient as any,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('#25 delivery assignment concurrency: second driver fails when job is already claimed', async () => {
    const txMock = {
      execute: vi.fn().mockResolvedValue({ rows: [{ ok: true }] }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
    };
    const dbMock = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([{ status: 'active' }]))
        .mockReturnValueOnce(makeSelectChain([{ id: 'cap-1', capability: 'delivery' }])),
      transaction: vi.fn().mockImplementation(async (fn: (tx: any) => Promise<any>) => fn(txMock)),
    };
    mockGetDb.mockReturnValue(dbMock);

    const service = new PartnersService({} as any, {} as any);
    const driver2 = makeIdentity({
      userId: 'user-d2',
      role: 'driver',
      mobilityPartner: { id: 'partner-2', verificationStatus: 'approved', status: 'active' } as any,
    });

    await expect(service.acceptDeliveryJob(driver2, 'job-already-claimed')).rejects.toThrow(
      'Delivery job is no longer available',
    );
  });
});
