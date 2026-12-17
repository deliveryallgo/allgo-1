import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedIdentity } from '@org/types';
import type { Response as ExpressResponse } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../../apps/api/src/common/auth.guard';
import { MediaController } from '../../apps/api/src/uploads/media.controller';

const mockResolveAuthenticatedIdentity = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/allgo_test';
  process.env.BETTER_AUTH_SECRET ??= 'test-secret-at-least-32-characters-long-1234';
  process.env.BETTER_AUTH_URL ??= 'http://localhost:3000';
  return vi.fn();
});

vi.mock('@org/auth', async () => {
  const actual = await vi.importActual('@org/auth');
  return {
    ...actual,
    resolveAuthenticatedIdentity: mockResolveAuthenticatedIdentity,
  };
});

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

function makeOwnerIdentity(
  overrides: Partial<AuthenticatedIdentity> = {},
): AuthenticatedIdentity {
  return {
    userId: 'user-partner-1',
    email: 'partner@allgo.test',
    name: 'Partner One',
    role: 'partner',
    platformPermissions: [],
    appAccess: [{ appId: 'driver', status: 'active' }],
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: {
      id: 'partner-1',
      verificationStatus: 'pending',
      status: 'active',
      capabilities: ['delivery'],
    },
    ...overrides,
  };
}

function makeAdminIdentity(
  overrides: Partial<AuthenticatedIdentity> = {},
): AuthenticatedIdentity {
  return {
    userId: 'user-admin-1',
    email: 'admin@allgo.test',
    name: 'Admin Verifier',
    role: 'admin',
    platformStaff: {
      id: 'staff-1',
      role: 'verification_manager',
      status: 'active',
    },
    platformPermissions: ['partners:read', 'partners:verify'],
    appAccess: [{ appId: 'admin', status: 'active' }],
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: null,
    ...overrides,
  };
}

describe('Partner Verification Documents Security (MediaController.getPartnerDocument)', () => {
  let controller: MediaController;
  let mockStorage: { readObject: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockStorage = {
      readObject: vi.fn().mockResolvedValue({
        buffer: Buffer.from('fake-kyc-image'),
        contentType: 'image/png',
      }),
    };
    controller = new MediaController(mockStorage as never);
  });

  it('enforces AuthGuard on getPartnerDocument and returns 401 when unauthenticated', async () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      MediaController.prototype.getPartnerDocument,
    );
    expect(guards).toBeDefined();
    expect(guards).toContain(AuthGuard);

    mockResolveAuthenticatedIdentity.mockResolvedValueOnce(null);
    const guard = new AuthGuard(new Reflector());
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-app-id': 'driver' } }),
      }),
      getHandler: () => MediaController.prototype.getPartnerDocument,
      getClass: () => MediaController,
    };

    await expect(guard.canActivate(context as never)).rejects.toThrow(UnauthorizedException);
  });

  it('denies unauthorized user (403) trying to access another partner document', async () => {
    const otherUser = makeOwnerIdentity({ userId: 'user-partner-2' });
    const { res } = makeResponseMock();

    await expect(
      controller.getPartnerDocument(
        otherUser,
        'user-partner-1',
        '12345678-abcd-ef01.png',
        res,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(mockStorage.readObject).not.toHaveBeenCalled();
  });

  it('permits authorized partner owner and sets private, no-store cache headers', async () => {
    const owner = makeOwnerIdentity({ userId: 'user-partner-1' });
    const { res, headers, send } = makeResponseMock();

    await controller.getPartnerDocument(owner, 'user-partner-1', '12345678-abcd-ef01.png', res);

    expect(mockStorage.readObject).toHaveBeenCalledWith(
      'partner-documents/user-partner-1/12345678-abcd-ef01.png',
    );
    expect(headers['Cache-Control']).toBe('private, no-store');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Content-Security-Policy']).toBe("default-src 'none'");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('permits active admin with verification permission', async () => {
    const admin = makeAdminIdentity();
    const { res, headers } = makeResponseMock();

    await controller.getPartnerDocument(admin, 'user-partner-1', '12345678-abcd-ef01.png', res);

    expect(mockStorage.readObject).toHaveBeenCalledWith(
      'partner-documents/user-partner-1/12345678-abcd-ef01.png',
    );
    expect(headers['Cache-Control']).toBe('private, no-store');
  });

  it('denies suspended or banned accounts', async () => {
    const suspendedOwner = makeOwnerIdentity({
      userId: 'user-partner-1',
      mobilityPartner: {
        id: 'partner-1',
        verificationStatus: 'approved',
        status: 'suspended',
        capabilities: ['delivery'],
      },
    });
    const bannedOwner = makeOwnerIdentity({
      userId: 'user-partner-1',
      banned: true,
    });
    const { res } = makeResponseMock();

    await expect(
      controller.getPartnerDocument(
        suspendedOwner,
        'user-partner-1',
        '12345678-abcd-ef01.png',
        res,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      controller.getPartnerDocument(
        bannedOwner,
        'user-partner-1',
        '12345678-abcd-ef01.png',
        res,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects malformed media paths', async () => {
    const owner = makeOwnerIdentity({ userId: 'user-partner-1' });
    const { res } = makeResponseMock();

    await expect(
      controller.getPartnerDocument(owner, 'user-partner-1', '../secret.png', res),
    ).rejects.toThrow(BadRequestException);
    expect(mockStorage.readObject).not.toHaveBeenCalled();
  });
});
