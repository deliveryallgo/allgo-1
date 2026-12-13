import * as database from '@org/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findAuthorizedPlatformAdminPhone } from '../../libs/auth/src/platform-admin-phone';

type PhoneCandidate = {
  phoneNumber: string;
  role: string | null;
  banned: boolean | null;
  staffStatus: string | null;
};

let candidates: PhoneCandidate[] = [];
const query = {
  from: vi.fn(),
  leftJoin: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(async () => candidates),
};
const mockDb = { select: vi.fn(() => query) };

beforeEach(() => {
  vi.restoreAllMocks();
  candidates = [];
  query.from.mockImplementation(() => query);
  query.leftJoin.mockImplementation(() => query);
  query.where.mockImplementation(() => query);
  query.limit.mockImplementation(async () => candidates);
  vi.spyOn(database, 'getDb').mockReturnValue(mockDb as never);
});

describe('platform admin phone lookup', () => {
  it('resolves formatted input to the exact stored phone number', async () => {
    candidates = [
      {
        phoneNumber: '+91 90000-00000',
        role: null,
        banned: false,
        staffStatus: 'active',
      },
    ];

    await expect(findAuthorizedPlatformAdminPhone('9000000000')).resolves.toBe('+91 90000-00000');
  });

  it('rejects users without platform access and ambiguous admin matches', async () => {
    candidates = [
      {
        phoneNumber: '9000000000',
        role: 'customer',
        banned: false,
        staffStatus: null,
      },
    ];
    await expect(findAuthorizedPlatformAdminPhone('+91 90000 00000')).resolves.toBeNull();

    candidates = [
      {
        phoneNumber: '9000000000',
        role: 'super_admin',
        banned: false,
        staffStatus: 'active',
      },
      {
        phoneNumber: '+91 90000-00000',
        role: 'super_admin',
        banned: false,
        staffStatus: 'active',
      },
    ];
    await expect(findAuthorizedPlatformAdminPhone('9000000000')).resolves.toBeNull();
  });

  it('skips database lookup for invalid phone numbers', async () => {
    await expect(findAuthorizedPlatformAdminPhone('1234')).resolves.toBeNull();
    expect(mockDb.select).not.toHaveBeenCalled();
  });
});
