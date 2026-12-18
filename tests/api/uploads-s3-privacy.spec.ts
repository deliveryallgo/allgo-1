import { ForbiddenException } from '@nestjs/common';
import { APP_IDS, PLATFORM_ROLES } from '@org/constants';
import type * as OrgDatabase from '@org/database';
import type * as OrgEnv from '@org/env';
import type { AuthenticatedIdentity } from '@org/types';
import type { Response as ExpressResponse } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaController } from '../../apps/api/src/uploads/media.controller';
import { StorageService } from '../../apps/api/src/uploads/storage.service';
import { UploadsController } from '../../apps/api/src/uploads/uploads.controller';

const { mockS3Send, mockServerEnv, mockDb } = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/allgo_test';
  process.env.BETTER_AUTH_SECRET ??= 'test-secret-at-least-32-characters-long-1234';
  process.env.BETTER_AUTH_URL ??= 'http://localhost:3000';
  return {
    mockS3Send: vi.fn().mockResolvedValue({}),
    mockServerEnv: {
      STORAGE_PROVIDER: 's3' as 'local' | 's3',
      STORAGE_BUCKET: 'allgo-private-uploads',
      S3_REGION: 'ap-south-1',
      S3_ENDPOINT: '',
      S3_ACCESS_KEY_ID: 'test-access-key',
      S3_SECRET_ACCESS_KEY: 'test-secret-key',
      S3_PUBLIC_URL: 'https://cdn.allgo.prod/public-bucket',
    },
    mockDb: {
      select: vi.fn(),
    },
  };
});

vi.mock('@org/env', async (importOriginal) => {
  const actual = await importOriginal<typeof OrgEnv>();
  return {
    ...actual,
    getServerEnv: () => ({
      ...actual.getServerEnv(),
      ...mockServerEnv,
    }),
  };
});

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof OrgDatabase>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

function makeJoinSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.leftJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

function makeResponseMock(): {
  res: ExpressResponse;
  headers: Record<string, string>;
  send: ReturnType<typeof vi.fn>;
} {
  const headers: Record<string, string> = {};
  const send = vi.fn();
  const res = {
    setHeader: vi.fn((key: string, value: string) => {
      headers[key] = value;
    }),
    send,
  } as unknown as ExpressResponse;
  return { res, headers, send };
}

function makeCustomerIdentity(
  overrides: Partial<AuthenticatedIdentity> = {},
): AuthenticatedIdentity {
  return {
    userId: 'user-customer-1',
    email: 'customer@allgo.test',
    name: 'Customer One',
    role: 'customer',
    platformPermissions: [],
    appAccess: [{ appId: APP_IDS.CUSTOMER, status: 'active' }],
    customerProfile: {
      id: 'customer-1',
      defaultCity: 'Bengaluru',
    },
    merchantMemberships: [],
    mobilityPartner: null,
    ...overrides,
  };
}

function makeAdminIdentity(overrides: Partial<AuthenticatedIdentity> = {}): AuthenticatedIdentity {
  return {
    userId: 'user-admin-1',
    email: 'admin@allgo.test',
    name: 'Ops Support',
    role: 'admin',
    platformStaff: {
      id: 'staff-1',
      role: PLATFORM_ROLES.SUPPORT_MANAGER,
      status: 'active',
    },
    platformPermissions: ['orders:read'],
    appAccess: [{ appId: APP_IDS.ADMIN, status: 'active' }],
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: null,
    ...overrides,
  };
}

const PROOF_FILENAME = 'abcdef12-3456-7890-abcd-ef1234567890.png';

describe('Uploads S3 Privacy, Origin Resolution & Delivery Proof Access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('StorageService.uploadObject with isPrivate=true never returns S3_PUBLIC_URL even when configured', async () => {
    const storage = new StorageService();
    vi.spyOn(
      storage as unknown as { getS3Client: () => { send: typeof mockS3Send } },
      'getS3Client',
    ).mockReturnValue({ send: mockS3Send });
    const key = 'delivery-proofs/user-partner-1/proof.png';
    const viewPath = `/api/media/${key}`;

    const privateResult = await storage.uploadObject({
      key,
      body: Buffer.from('png-data'),
      contentType: 'image/png',
      viewPath,
      originUrl: 'https://api.allgo.prod',
      isPrivate: true,
    });

    expect(mockS3Send).toHaveBeenCalledTimes(1);
    expect(privateResult.provider).toBe('s3');
    expect(privateResult.url).toBe(`https://api.allgo.prod${viewPath}`);
    expect(privateResult.url).not.toContain('cdn.allgo.prod');

    const publicResult = await storage.uploadObject({
      key: 'avatars/user-1/avatar.png',
      body: Buffer.from('png-data'),
      contentType: 'image/png',
      viewPath: '/api/media/avatars/user-1/avatar.png',
      originUrl: 'https://api.allgo.prod',
    });

    expect(publicResult.url).toBe('https://cdn.allgo.prod/public-bucket/avatars/user-1/avatar.png');
  });

  it('UploadsController strips /api/auth from BETTER_AUTH_URL so upload URLs never contain /api/auth/api/media', async () => {
    const prevPublic = process.env['PUBLIC_API_URL'];
    const prevApi = process.env['API_URL'];
    const prevBetterAuth = process.env['BETTER_AUTH_URL'];

    delete process.env['PUBLIC_API_URL'];
    delete process.env['API_URL'];
    process.env['BETTER_AUTH_URL'] = 'https://api.allgo.prod/api/auth';

    try {
      const mockUploadsService = {
        uploadAvatar: vi.fn().mockImplementation(async (_id, _file, originUrl: string) => ({
          key: 'avatars/u-1/img.png',
          url: `${originUrl}/api/media/avatars/u-1/img.png`,
          provider: 'local',
        })),
        uploadDeliveryProof: vi.fn().mockImplementation(async (_id, _file, originUrl: string) => ({
          key: 'delivery-proofs/u-2/proof.png',
          url: `${originUrl}/api/media/delivery-proofs/u-2/proof.png`,
          provider: 'local',
          deliveryId: 'job-1',
        })),
      };

      const controller = new UploadsController(mockUploadsService as never);
      const req = {
        protocol: 'https',
        get: vi.fn().mockReturnValue('spoofed.attacker.test'),
      };

      const avatarRes = await controller.uploadAvatar(
        { userId: 'u-1' } as never,
        req as never,
        undefined,
      );
      expect(mockUploadsService.uploadAvatar).toHaveBeenCalledWith(
        { userId: 'u-1' },
        undefined,
        'https://api.allgo.prod',
      );
      expect(avatarRes.url).toBe('https://api.allgo.prod/api/media/avatars/u-1/img.png');
      expect(avatarRes.url).not.toContain('/api/auth/api/media');

      const proofRes = await controller.uploadDeliveryProof(
        { userId: 'u-2' } as never,
        req as never,
        undefined,
        'job-1',
      );
      expect(proofRes.url).toBe('https://api.allgo.prod/api/media/delivery-proofs/u-2/proof.png');
      expect(proofRes.url).not.toContain('/api/auth/api/media');
    } finally {
      if (prevPublic === undefined) delete process.env['PUBLIC_API_URL'];
      else process.env['PUBLIC_API_URL'] = prevPublic;
      if (prevApi === undefined) delete process.env['API_URL'];
      else process.env['API_URL'] = prevApi;
      if (prevBetterAuth === undefined) delete process.env['BETTER_AUTH_URL'];
      else process.env['BETTER_AUTH_URL'] = prevBetterAuth;
    }
  });

  it('MediaController.getDeliveryProof permits customer owner and active orders:read staff, and denies unrelated users with 403', async () => {
    const proofBuffer = Buffer.from('fake-proof-bytes');
    const mockStorage = {
      readObject: vi.fn().mockResolvedValue({
        buffer: proofBuffer,
        contentType: 'image/png',
      }),
    };
    const controller = new MediaController(mockStorage as never);

    // 1. Customer who owns the delivery proof order
    const customerOwner = makeCustomerIdentity();
    mockDb.select.mockReturnValueOnce(
      makeJoinSelectChain([
        {
          photoUrl: `https://api.allgo.prod/api/media/delivery-proofs/user-partner-1/${PROOF_FILENAME}`,
        },
      ]),
    );
    const ownerMock = makeResponseMock();
    await controller.getDeliveryProof(
      customerOwner,
      'user-partner-1',
      PROOF_FILENAME,
      ownerMock.res,
    );
    expect(mockStorage.readObject).toHaveBeenCalledWith(
      `delivery-proofs/user-partner-1/${PROOF_FILENAME}`,
    );
    expect(ownerMock.headers['Cache-Control']).toBe('private, max-age=3600');
    expect(ownerMock.send).toHaveBeenCalledWith(proofBuffer);

    // 2. Active admin staff with orders:read permission
    const staff = makeAdminIdentity();
    const staffMock = makeResponseMock();
    await controller.getDeliveryProof(staff, 'user-partner-1', PROOF_FILENAME, staffMock.res);
    expect(mockStorage.readObject).toHaveBeenCalledTimes(2);
    expect(staffMock.headers['Cache-Control']).toBe('private, max-age=3600');

    // 3. Unrelated customer (no matching delivery proof row) -> 403 ForbiddenException
    const unrelatedCustomer = makeCustomerIdentity({
      userId: 'user-customer-other',
      customerProfile: { id: 'customer-other', defaultCity: 'Bengaluru' },
    });
    mockDb.select.mockReturnValueOnce(makeJoinSelectChain([]));
    const unrelatedMock = makeResponseMock();
    await expect(
      controller.getDeliveryProof(
        unrelatedCustomer,
        'user-partner-1',
        PROOF_FILENAME,
        unrelatedMock.res,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(mockStorage.readObject).toHaveBeenCalledTimes(2);
  });
});
