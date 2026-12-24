import type { betterAuth as BetterAuthFn, BetterAuthOptions, Session, User } from 'better-auth';
import type { expo as ExpoPluginFn } from '@better-auth/expo';
import type { drizzleAdapter as DrizzleAdapterFn } from 'better-auth/adapters/drizzle';
import type { APIError as APIErrorClass, createAuthMiddleware as CreateAuthMiddlewareFn } from 'better-auth/api';
import type { admin as AdminPluginFn } from 'better-auth/plugins/admin';
import type { adminAc as AdminAcValue, userAc as UserAcValue } from 'better-auth/plugins/admin/access';
import type { bearer as BearerPluginFn } from 'better-auth/plugins/bearer';
import type { jwt as JwtPluginFn, JwtOptions } from 'better-auth/plugins/jwt';
import type { organization as OrganizationPluginFn } from 'better-auth/plugins/organization';
import type {
  phoneNumber as PhoneNumberPluginFn,
  PhoneNumberOptions,
} from 'better-auth/plugins/phone-number';
import {
  ALL_PLATFORM_ROLES,
  APP_IDS,
  NOTIFICATION_CHANNELS,
  OTP_EXPIRY_SECONDS,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  PLATFORM_ROLES,
} from '@org/constants';
import {
  deviceSecurityEvents,
  deviceSessions,
  eq,
  getDb,
  platformStaffProfiles,
  user,
  userDevices,
} from '@org/database';
import { getBetterAuthTrustedOrigins, getServerEnv } from '@org/env';
import { dispatchNotification, sendOtpSms } from '@org/notifications';
import { generatePlaceholderEmail, normalizePhoneNumber } from '@org/utils';
import { verifyMobileAttestation } from './attestation.js';
import { resolveSessionDeviceMetadata } from './device-metadata.js';
import { findAuthorizedPlatformAdminPhone } from './platform-admin-phone.js';

const VALID_APP_IDS = new Set<string>(Object.values(APP_IDS));

type ResetPasswordInput = Parameters<
  NonNullable<NonNullable<BetterAuthOptions['emailAndPassword']>['sendResetPassword']>
>[0];
type SessionCreateAfterContext = Parameters<
  NonNullable<
    NonNullable<
      NonNullable<NonNullable<BetterAuthOptions['databaseHooks']>['session']>['create']
    >['after']
  >
>[1];
type SessionDeleteBefore = NonNullable<
  NonNullable<
    NonNullable<NonNullable<BetterAuthOptions['databaseHooks']>['session']>['delete']
  >['before']
>;
type JwtPayloadInput = Parameters<NonNullable<NonNullable<JwtOptions['jwt']>['definePayload']>>[0];
type PhoneOtpInput = Parameters<PhoneNumberOptions['sendOTP']>[0];
type PhoneValidatorInput = Parameters<NonNullable<PhoneNumberOptions['phoneNumberValidator']>>[0];

const STRICT_APP_ID_PATHS = new Set([
  '/phone-number/send-otp',
  '/phone-number/verify',
  '/sign-in/email',
  '/sign-in/phone-number',
  '/sign-up/email',
  '/request-password-reset',
  '/forget-password',
  '/reset-password',
  '/phone-number/request-password-reset',
  '/phone-number/reset-password',
  '/sign-out',
]);

const ADMIN_ONLY_PATHS = new Set([
  '/sign-in/email',
  '/sign-in/phone-number',
  '/request-password-reset',
  '/forget-password',
  '/reset-password',
  '/phone-number/request-password-reset',
  '/phone-number/reset-password',
]);

async function isAuthorizedPlatformAdminByColumn(
  column: typeof user.email | typeof user.phoneNumber,
  value: string,
): Promise<boolean> {
  const db = getDb();
  const [foundUser] = await db
    .select({
      id: user.id,
      role: user.role,
      banned: user.banned,
    })
    .from(user)
    .where(eq(column, value))
    .limit(1);

  if (!foundUser || foundUser.banned) {
    return false;
  }

  const [staff] = await db
    .select({ id: platformStaffProfiles.id, status: platformStaffProfiles.status })
    .from(platformStaffProfiles)
    .where(eq(platformStaffProfiles.userId, foundUser.id))
    .limit(1);

  if (staff && staff.status === 'active') {
    return true;
  }

  return Boolean(
    foundUser.role && (ALL_PLATFORM_ROLES as readonly string[]).includes(foundUser.role),
  );
}

async function isAuthorizedPlatformAdminEmail(email: string): Promise<boolean> {
  return isAuthorizedPlatformAdminByColumn(user.email, email.trim().toLowerCase());
}

async function sendPhoneOtp(recipientPhone: string, code: string): Promise<void> {
  try {
    await sendOtpSms(recipientPhone, code);
  } catch (error) {
    // Keep provider details in server logs while returning a stable, safe auth error to clients.
    console.error('[Auth] OTP SMS delivery failed', error);
    const { APIError } = await loadBetterAuthModules();
    throw new APIError('SERVICE_UNAVAILABLE', {
      code: 'SMS_DELIVERY_UNAVAILABLE',
      message: 'We could not send your verification code. Please try again later.',
    });
  }
}

interface BetterAuthModules {
  betterAuth: typeof BetterAuthFn;
  expo: typeof ExpoPluginFn;
  drizzleAdapter: typeof DrizzleAdapterFn;
  APIError: typeof APIErrorClass;
  createAuthMiddleware: typeof CreateAuthMiddlewareFn;
  admin: typeof AdminPluginFn;
  adminAc: typeof AdminAcValue;
  userAc: typeof UserAcValue;
  bearer: typeof BearerPluginFn;
  jwt: typeof JwtPluginFn;
  organization: typeof OrganizationPluginFn;
  phoneNumber: typeof PhoneNumberPluginFn;
}

let betterAuthModulesPromise: Promise<BetterAuthModules> | null = null;

async function loadBetterAuthModules(): Promise<BetterAuthModules> {
  if (!betterAuthModulesPromise) {
    // Dynamic ESM import avoids ERR_REQUIRE_ESM in CommonJS runtimes (e.g. Vercel bytecode loader).
    betterAuthModulesPromise = Promise.all([
      import('better-auth'),
      import('@better-auth/expo'),
      import('better-auth/adapters/drizzle'),
      import('better-auth/api'),
      import('better-auth/plugins/admin'),
      import('better-auth/plugins/admin/access'),
      import('better-auth/plugins/bearer'),
      import('better-auth/plugins/jwt'),
      import('better-auth/plugins/organization'),
      import('better-auth/plugins/phone-number'),
    ]).then(
      ([
        core,
        expoMod,
        drizzleMod,
        apiMod,
        adminMod,
        accessMod,
        bearerMod,
        jwtMod,
        orgMod,
        phoneMod,
      ]) => ({
        betterAuth: core.betterAuth,
        expo: expoMod.expo,
        drizzleAdapter: drizzleMod.drizzleAdapter,
        APIError: apiMod.APIError,
        createAuthMiddleware: apiMod.createAuthMiddleware,
        admin: adminMod.admin,
        adminAc: accessMod.adminAc,
        userAc: accessMod.userAc,
        bearer: bearerMod.bearer,
        jwt: jwtMod.jwt,
        organization: orgMod.organization,
        phoneNumber: phoneMod.phoneNumber,
      }),
    );
  }
  return betterAuthModulesPromise;
}

function buildAuthServer(mods: BetterAuthModules) {
  const {
    betterAuth,
    expo,
    drizzleAdapter,
    APIError,
    createAuthMiddleware,
    admin,
    adminAc,
    userAc,
    bearer,
    jwt,
    organization,
    phoneNumber,
  } = mods;
  const env = getServerEnv();
  const db = getDb();
  const trustedOrigins = getBetterAuthTrustedOrigins(env);

  return betterAuth({
    appName: env.APP_NAME || 'AllGo Platform',
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, {
      provider: 'pg',
    }),
    trustedOrigins: [
      ...trustedOrigins,
      'allgo-customer://',
      'allgo-driver://',
      'allgo-merchant://',
      ...(env.NODE_ENV === 'development' ? ['exp://', 'exp://**'] : []),
    ],
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      sendResetPassword: async ({ user: targetUser, url }: ResetPasswordInput) => {
        // Silently skip dispatch for non-admin accounts so password reset never leaks account existence
        const allowed = await isAuthorizedPlatformAdminEmail(targetUser.email);
        if (!allowed) {
          return;
        }
        await dispatchNotification({
          userId: targetUser.id,
          channel: NOTIFICATION_CHANNELS.EMAIL,
          recipient: targetUser.email,
          templateKey: 'admin_password_reset',
          title: 'Reset your AllGo Admin password',
          body: `Reset your AllGo Admin Console password using this link: ${url}`,
          metadata: {
            name: targetUser.name,
            resetUrl: url,
          },
        });
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // 24 hours
      freshAge: 60 * 60, // 1 hour
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5,
        strategy: 'compact',
      },
    },
    rateLimit: {
      enabled: env.NODE_ENV !== 'test',
      window: 60,
      max: 60,
      storage: 'database',
      customRules: {
        '/phone-number/send-otp': { window: 60, max: 5 },
        '/phone-number/verify': { window: 60, max: 10 },
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-in/phone-number': { window: 60, max: 5 },
        '/request-password-reset': { window: 60, max: 5 },
        '/phone-number/request-password-reset': { window: 60, max: 5 },
        '/phone-number/reset-password': { window: 60, max: 5 },
      },
    },
    advanced: {
      useSecureCookies: env.NODE_ENV === 'production',
      cookiePrefix: 'allgo',
      ipAddress: {
        ipAddressHeaders:
          process.env['TRUST_CLOUDFLARE_HEADERS'] === 'false'
            ? ['x-forwarded-for', 'x-real-ip']
            : ['cf-connecting-ip', 'true-client-ip', 'x-real-ip', 'x-forwarded-for'],
      },
      defaultCookieAttributes: {
        sameSite: 'lax',
        httpOnly: true,
        path: '/',
      },
      ...(env.BETTER_AUTH_COOKIE_DOMAIN
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: env.BETTER_AUTH_COOKIE_DOMAIN,
            },
          }
        : {}),
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-up/email') {
          throw new APIError('FORBIDDEN', {
            message: 'Public email/password registration is disabled.',
          });
        }

        const appHeader = ctx.headers?.get('x-app-id');
        if (appHeader && !VALID_APP_IDS.has(appHeader)) {
          throw new APIError('FORBIDDEN', {
            message: 'Unrecognized x-app-id header.',
          });
        }
        if (STRICT_APP_ID_PATHS.has(ctx.path) && !appHeader) {
          throw new APIError('FORBIDDEN', {
            message: 'Valid x-app-id header is required.',
          });
        }
        if (ctx.path === '/phone-number/send-otp' || ctx.path === '/phone-number/verify') {
          const attestation = await verifyMobileAttestation(ctx.headers, env);
          if (!attestation.ok) {
            throw new APIError('FORBIDDEN', {
              message: attestation.reason ?? 'Mobile app attestation failed.',
            });
          }
        }
        const body = ctx.body as { email?: string; phoneNumber?: string } | undefined;

        if (ADMIN_ONLY_PATHS.has(ctx.path)) {
          if (appHeader && appHeader !== APP_IDS.ADMIN) {
            throw new APIError('FORBIDDEN', {
              message: 'This authentication flow is only available in Admin Portal.',
            });
          }

          if (ctx.path === '/sign-in/email') {
            if (!body?.email) {
              throw new APIError('BAD_REQUEST', { message: 'Email is required.' });
            }
            const allowed = await isAuthorizedPlatformAdminEmail(body.email);
            if (!allowed) {
              throw new APIError('UNAUTHORIZED', {
                message: 'Invalid email or password.',
              });
            }
          }

          if (ctx.path === '/sign-in/phone-number') {
            if (!body?.phoneNumber) {
              throw new APIError('BAD_REQUEST', { message: 'Phone number is required.' });
            }
            const authorizedPhone = await findAuthorizedPlatformAdminPhone(body.phoneNumber);
            if (!authorizedPhone) {
              throw new APIError('UNAUTHORIZED', {
                message: 'Invalid phone number or password.',
              });
            }
            body.phoneNumber = authorizedPhone;
          }

          if (
            ctx.path === '/phone-number/request-password-reset' ||
            ctx.path === '/phone-number/reset-password'
          ) {
            if (!body?.phoneNumber) {
              throw new APIError('BAD_REQUEST', { message: 'Phone number is required.' });
            }
            const authorizedPhone = await findAuthorizedPlatformAdminPhone(body.phoneNumber);
            if (!authorizedPhone) {
              throw new APIError('BAD_REQUEST', {
                message: 'Invalid or expired verification code.',
              });
            }
            body.phoneNumber = authorizedPhone;
          }
        }

        // Prevent Admin Portal OTP verification from auto-provisioning or enumerating non-admin accounts
        if (
          appHeader === APP_IDS.ADMIN &&
          (ctx.path === '/phone-number/send-otp' || ctx.path === '/phone-number/verify')
        ) {
          if (!body?.phoneNumber) {
            throw new APIError('BAD_REQUEST', { message: 'Phone number is required.' });
          }
          const authorizedPhone = await findAuthorizedPlatformAdminPhone(body.phoneNumber);
          if (!authorizedPhone) {
            if (ctx.path === '/phone-number/send-otp') {
              return ctx.json({ message: 'Code sent' });
            }
            throw new APIError('BAD_REQUEST', {
              message: 'Invalid or expired verification code.',
            });
          }
          body.phoneNumber = authorizedPhone;
        }
        return undefined;
      }),
    },
    databaseHooks: {
      session: {
        create: {
          after: async (
            createdSession: Session & Record<string, unknown>,
            context: SessionCreateAfterContext,
          ) => {
            try {
              const reqHeaders = context?.request?.headers;
              const appId = reqHeaders?.get('x-app-id') || APP_IDS.CUSTOMER;
              const { installationId, deviceName, deviceType, os, browser, appVersion, userAgent } =
                resolveSessionDeviceMetadata(
                  reqHeaders,
                  createdSession.userAgent,
                  createdSession.id,
                );
              const ipAddress =
                createdSession.ipAddress || reqHeaders?.get('x-forwarded-for') || null;

              const [device] = await db
                .insert(userDevices)
                .values({
                  userId: createdSession.userId,
                  installationId,
                  deviceName,
                  deviceType,
                  os,
                  browser,
                  appId,
                  appVersion,
                  isTrusted: false,
                  lastActiveAt: new Date(),
                })
                .onConflictDoUpdate({
                  target: [userDevices.userId, userDevices.installationId, userDevices.appId],
                  set: {
                    deviceName,
                    deviceType,
                    os,
                    browser,
                    appVersion,
                    lastActiveAt: new Date(),
                  },
                })
                .returning({ id: userDevices.id });

              if (device) {
                await db
                  .insert(deviceSessions)
                  .values({
                    deviceId: device.id,
                    sessionId: createdSession.id,
                    appId,
                    ipAddress,
                    lastSeenAt: new Date(),
                  })
                  .onConflictDoNothing();

                await db.insert(deviceSecurityEvents).values({
                  userId: createdSession.userId,
                  deviceId: device.id,
                  eventType: 'new_login',
                  ipAddress,
                  userAgent,
                  metadata: JSON.stringify({ appId }),
                });
              }
            } catch (err) {
              console.error('Failed to record device session audit', err);
            }
          },
        },
        delete: {
          before: async (
            deletedSession: Session & Record<string, unknown>,
            _context: Parameters<SessionDeleteBefore>[1],
          ) => {
            try {
              await db.insert(deviceSecurityEvents).values({
                userId: deletedSession.userId,
                eventType: 'session_revoked',
                ipAddress: deletedSession.ipAddress ?? null,
                userAgent: deletedSession.userAgent ?? null,
                metadata: JSON.stringify({ sessionId: deletedSession.id }),
              });
            } catch (err) {
              console.error('Failed to record session revocation audit', err);
            }
          },
        },
      },
    },
    plugins: [
      expo(),
      phoneNumber({
        otpLength: OTP_LENGTH,
        expiresIn: OTP_EXPIRY_SECONDS,
        allowedAttempts: OTP_MAX_ATTEMPTS,
        phoneNumberValidator: (phone: PhoneValidatorInput) =>
          /^\d{10}$/.test(normalizePhoneNumber(phone)),
        sendOTP: async ({ phoneNumber: rawPhone, code }: PhoneOtpInput) => {
          const normalized = normalizePhoneNumber(rawPhone);
          await sendPhoneOtp(normalized, code);
        },
        sendPasswordResetOTP: async ({ phoneNumber: rawPhone, code }: PhoneOtpInput) => {
          const normalized = normalizePhoneNumber(rawPhone);
          const authorizedPhone = await findAuthorizedPlatformAdminPhone(normalized);
          if (!authorizedPhone) {
            return;
          }
          await sendPhoneOtp(normalized, code);
        },
        signUpOnVerification: {
          getTempEmail: (phone: string) => generatePlaceholderEmail(normalizePhoneNumber(phone)),
          getTempName: (phone: string) => normalizePhoneNumber(phone),
        },
      }),
      admin({
        roles: {
          customer: userAc,
          ...Object.fromEntries(
            ALL_PLATFORM_ROLES.map((role) => [
              role,
              role === PLATFORM_ROLES.SUPER_ADMIN ? adminAc : userAc,
            ]),
          ),
        },
        defaultRole: 'customer',
        adminRoles: [PLATFORM_ROLES.SUPER_ADMIN],
      }),
      organization(),
      bearer(),
      jwt({
        jwt: {
          definePayload: async ({ user: authUser, session: authSession }: JwtPayloadInput) => {
            const [deviceSession] = await db
              .select({ appId: deviceSessions.appId })
              .from(deviceSessions)
              .where(eq(deviceSessions.sessionId, authSession.id))
              .limit(1);
            const userClaims = authUser as User & {
              phoneNumber?: string | null;
              phoneNumberVerified?: boolean | null;
              role?: string | null;
              banned?: boolean | null;
            };

            return {
              sub: authUser.id,
              name: authUser.name,
              email: authUser.email,
              phoneNumber: userClaims.phoneNumber ?? null,
              phoneNumberVerified: Boolean(userClaims.phoneNumberVerified),
              role: userClaims.role ?? null,
              banned: Boolean(userClaims.banned),
              appId: deviceSession?.appId ?? null,
              sessionId: authSession.id,
            };
          },
        },
      }),
    ],
  });
}

export type AuthServer = ReturnType<typeof buildAuthServer>;

let authServerInstance: AuthServer | null = null;
let authServerInitPromise: Promise<AuthServer> | null = null;

export async function createAuthServer(): Promise<AuthServer> {
  return buildAuthServer(await loadBetterAuthModules());
}

export async function initAuthServer(): Promise<AuthServer> {
  if (authServerInstance) {
    return authServerInstance;
  }
  if (!authServerInitPromise) {
    authServerInitPromise = loadBetterAuthModules().then((mods) => {
      authServerInstance = buildAuthServer(mods);
      return authServerInstance;
    });
  }
  return authServerInitPromise;
}

export function getAuthServer(): AuthServer {
  if (!authServerInstance) {
    throw new Error('Auth server is not initialized. Call await initAuthServer() during startup.');
  }
  return authServerInstance;
}
