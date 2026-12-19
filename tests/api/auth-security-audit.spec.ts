import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getIP } from 'better-auth/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_PLATFORM_ROLES, APP_IDS, PLATFORM_ROLES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';

const {
  mockGetDb,
  mockSendOtpSms,
  mockDispatchNotification,
  mockFindAuthorizedPlatformAdminPhone,
  mockGetServerEnv,
  mockGetBetterAuthTrustedOrigins,
} = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockSendOtpSms: vi.fn(),
  mockDispatchNotification: vi.fn(),
  mockFindAuthorizedPlatformAdminPhone: vi.fn(),
  mockGetServerEnv: vi.fn(),
  mockGetBetterAuthTrustedOrigins: vi.fn(),
}));

vi.mock('@org/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@org/database')>();
  return {
    ...actual,
    getDb: mockGetDb,
  };
});

vi.mock('@org/notifications', () => ({
  sendOtpSms: mockSendOtpSms,
  dispatchNotification: mockDispatchNotification,
}));

vi.mock('@org/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@org/env')>();
  return {
    ...actual,
    getServerEnv: mockGetServerEnv,
    getBetterAuthTrustedOrigins: mockGetBetterAuthTrustedOrigins,
  };
});

vi.mock('../../libs/auth/src/platform-admin-phone.js', () => ({
  findAuthorizedPlatformAdminPhone: mockFindAuthorizedPlatformAdminPhone,
}));

import { verifyMobileAttestation } from '../../libs/auth/src/attestation';
import { createAuthServer } from '../../libs/auth/src/server';
import { UsersService } from '../../apps/api/src/users/users.service';
import * as dbSchema from '@org/database';

function makeSelectChain(rows: unknown[]) {
  return {
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(rows),
      }),
    }),
  };
}

function makeEnv() {
  return {
    NODE_ENV: 'test',
    APP_NAME: 'AllGo Test',
    BETTER_AUTH_URL: 'http://localhost:3000',
    BETTER_AUTH_SECRET: 'test-secret-with-sufficient-length-32-chars',
    BETTER_AUTH_COOKIE_DOMAIN: '',
    MOBILE_ATTESTATION_REQUIRED: false,
    APPLE_APP_ATTEST_TEAM_ID: 'TEAM123',
    APPLE_APP_ATTEST_BUNDLE_IDS: 'com.allgodelivery.mobilecustomer',
    GOOGLE_PLAY_INTEGRITY_PACKAGE_NAMES: '',
    GOOGLE_PLAY_INTEGRITY_API_KEY: '',
  };
}

describe('Auth & Proxy Security Audit (H1, M1, M2, L1, L2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetServerEnv.mockReturnValue(makeEnv());
    mockGetBetterAuthTrustedOrigins.mockReturnValue(['http://localhost:3000']);
    mockFindAuthorizedPlatformAdminPhone.mockResolvedValue(null);
    mockGetDb.mockReturnValue({
      _: { fullSchema: dbSchema },
      query: Object.fromEntries(
        Object.keys(dbSchema).map((key) => [
          key,
          {
            findFirst: vi.fn().mockResolvedValue(null),
            findMany: vi.fn().mockResolvedValue([]),
          },
        ]),
      ),
      select: vi.fn().mockReturnValue(makeSelectChain([])),
    });
  });

  it('H1: restricts Better Auth admin plugin to super_admin only and blocks /api/auth/admin/* in main.ts', async () => {
    const auth = await createAuthServer();
    const adminPlugin = auth.options.plugins?.find((p) => p.id === 'admin') as
      | { options?: { adminRoles?: string[]; roles?: Record<string, { statements?: Record<string, string[]> }> } }
      | undefined;

    expect(adminPlugin).toBeDefined();
    expect(adminPlugin?.options?.adminRoles).toEqual([PLATFORM_ROLES.SUPER_ADMIN]);

    for (const role of ALL_PLATFORM_ROLES) {
      const roleAc = adminPlugin?.options?.roles?.[role];
      expect(roleAc).toBeDefined();
      if (role === PLATFORM_ROLES.SUPER_ADMIN) {
        expect(roleAc?.statements?.user?.length ?? 0).toBeGreaterThan(0);
      } else {
        expect(roleAc?.statements?.user ?? []).toEqual([]);
        expect(roleAc?.statements?.session ?? []).toEqual([]);
      }
    }

    const mainTs = readFileSync(resolve(process.cwd(), 'apps/api/src/main.ts'), 'utf8');
    expect(mainTs).toContain("'/api/auth/admin'");
    expect(mainTs).toContain("'/api/auth/admin/'");
    expect(mainTs).toContain('res.status(403)');
  });

  it('M1: enables trust proxy in main.ts and configures Better Auth ipAddressHeaders', async () => {
    const mainTs = readFileSync(resolve(process.cwd(), 'apps/api/src/main.ts'), 'utf8');
    expect(mainTs).toContain("app.set('trust proxy', 1)");

    const auth = await createAuthServer();
    const ipHeaders = auth.options.advanced?.ipAddress?.ipAddressHeaders;
    expect(ipHeaders).toEqual(
      expect.arrayContaining(['cf-connecting-ip', 'x-real-ip', 'x-forwarded-for']),
    );

    const resolvedIp = getIP(
      new Headers({
        'cf-connecting-ip': '203.0.113.42',
        'x-forwarded-for': '203.0.113.42, 10.0.0.1',
      }),
      auth.options,
    );
    expect(resolvedIp).toBe('203.0.113.42');
  });

  it('M2: rejects forgeable base64 JSON iOS attestation and removes Origin/x-app-platform bypass', async () => {
    const attestationEnv = {
      MOBILE_ATTESTATION_REQUIRED: true,
      APPLE_APP_ATTEST_TEAM_ID: 'TEAM123',
      APPLE_APP_ATTEST_BUNDLE_IDS: 'com.allgodelivery.mobilecustomer',
      GOOGLE_PLAY_INTEGRITY_PACKAGE_NAMES: '',
      GOOGLE_PLAY_INTEGRITY_API_KEY: '',
    };

    const forgedIosToken = Buffer.from(
      JSON.stringify({
        teamId: 'TEAM123',
        bundleId: 'com.allgodelivery.mobilecustomer',
        attestation: 'forged-attestation-blob',
      }),
      'utf8',
    ).toString('base64url');

    const forgedResult = await verifyMobileAttestation(
      new Headers({
        'x-app-id': APP_IDS.CUSTOMER,
        'x-app-platform': 'ios',
        'x-app-attestation': forgedIosToken,
      }),
      attestationEnv,
    );
    expect(forgedResult.ok).toBe(false);

    const originBypassAttempt = await verifyMobileAttestation(
      new Headers({
        'x-app-id': APP_IDS.CUSTOMER,
        origin: 'https://evil.example.com',
      }),
      attestationEnv,
    );
    expect(originBypassAttempt.ok).toBe(false);

    const webPlatformBypassAttempt = await verifyMobileAttestation(
      new Headers({
        'x-app-id': APP_IDS.MERCHANT,
        origin: 'https://merchant.allgo.example',
        'x-app-platform': 'web',
      }),
      attestationEnv,
    );
    expect(webPlatformBypassAttempt.ok).toBe(false);
  });

  it('L1: UsersService.onboardCustomer does not overwrite userAppAccess.status on conflict', async () => {
    const onConflictCalls: Array<{ target: unknown; set: Record<string, unknown> }> = [];
    const txMock = {
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation(() => ({
          onConflictDoUpdate: vi.fn().mockImplementation((arg: { target: unknown; set: Record<string, unknown> }) => {
            onConflictCalls.push(arg);
            return {
              returning: vi.fn().mockResolvedValue([{ id: 'prof-1', userId: 'user-1' }]),
            };
          }),
          returning: vi.fn().mockResolvedValue([{ id: 'addr-1' }]),
        })),
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    };
    mockGetDb.mockReturnValue({
      transaction: vi.fn().mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(txMock)),
    });

    const service = new UsersService();
    const identity = {
      userId: 'user-1',
      email: 'cust@example.com',
      role: 'customer',
      banned: false,
      sessionId: 'sess-1',
      merchant: null,
      mobilityPartner: null,
    } as AuthenticatedIdentity;

    await service.onboardCustomer(identity, {
      displayName: 'Customer One',
      avatarUrl: 'https://cdn.example.com/avatar.jpg',
      contactEmail: 'cust@example.com',
    });

    expect(onConflictCalls).toHaveLength(2);
    const appAccessConflict = onConflictCalls[1]!;
    expect(appAccessConflict.set).toEqual({ onboardingCompleted: true });
    expect(appAccessConflict.set).not.toHaveProperty('status');
  });

  it('L2: normalizes admin sign-in and OTP errors so non-admin identities cannot be enumerated', async () => {
    const auth = await createAuthServer();

    const emailRes = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-app-id': APP_IDS.ADMIN,
        },
        body: JSON.stringify({
          email: 'customer@example.com',
          password: 'wrong-password',
        }),
      }),
    );
    expect(emailRes.status).toBe(401);
    const emailJson = (await emailRes.json()) as { message?: string };
    expect(emailJson.message).toBe('Invalid email or password.');

    const phoneRes = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-in/phone-number', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-app-id': APP_IDS.ADMIN,
        },
        body: JSON.stringify({
          phoneNumber: '9000000000',
          password: 'wrong-password',
        }),
      }),
    );
    expect(phoneRes.status).toBe(401);
    const phoneJson = (await phoneRes.json()) as { message?: string };
    expect(phoneJson.message).toBe('Invalid phone number or password.');

    const sendOtpRes = await auth.handler(
      new Request('http://localhost:3000/api/auth/phone-number/send-otp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-app-id': APP_IDS.ADMIN,
        },
        body: JSON.stringify({
          phoneNumber: '9000000000',
        }),
      }),
    );
    expect(sendOtpRes.status).toBe(200);
    expect(mockSendOtpSms).not.toHaveBeenCalled();

    const verifyOtpRes = await auth.handler(
      new Request('http://localhost:3000/api/auth/phone-number/verify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-app-id': APP_IDS.ADMIN,
        },
        body: JSON.stringify({
          phoneNumber: '9000000000',
          code: '123456',
        }),
      }),
    );
    expect(verifyOtpRes.status).toBe(400);
    const verifyOtpJson = (await verifyOtpRes.json()) as { message?: string };
    expect(verifyOtpJson.message).toBe('Invalid or expired verification code.');
  });
});
