import { createAuthClient } from 'better-auth/react';
import { adminClient, organizationClient, phoneNumberClient } from 'better-auth/client/plugins';
import { ACCOUNT_STATUSES, VERIFICATION_STATUSES, type AppId } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';

export interface AuthStorage {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

/** Keeps post-auth navigation on the current app origin. */
export function getSafeAppRedirectPath(
  candidate: string | null | undefined,
  fallback: string,
): string {
  if (
    !candidate ||
    !candidate.startsWith('/') ||
    candidate.startsWith('//') ||
    candidate.includes('\\') ||
    [...candidate].some((character) => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    })
  ) {
    return fallback;
  }

  try {
    const resolved = new URL(candidate, 'https://allgo.invalid');
    return resolved.origin === 'https://allgo.invalid'
      ? `${resolved.pathname}${resolved.search}${resolved.hash}`
      : fallback;
  } catch {
    return fallback;
  }
}

export function createMemoryAuthStorage(): AuthStorage {
  const memory = new Map<string, string>();
  return {
    getItem(key: string) {
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      memory.set(key, value);
    },
    removeItem(key: string) {
      memory.delete(key);
    },
  };
}

function createDefaultAuthStorage(): AuthStorage {
  return createMemoryAuthStorage();
}

function generateDeviceId(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface CreateAppAuthClientOptions {
  baseURL: string;
  appId: AppId;
  appVersion?: string;
  platform?: 'ios' | 'android' | 'web';
  deviceName?: string;
  deviceType?: string;
  deviceOs?: string;
  getAttestationToken?: () => Promise<string | null> | string | null;
  storage?: AuthStorage;
}

export function createAppAuthClient(options: CreateAppAuthClientOptions) {
  const storage = options.storage ?? createDefaultAuthStorage();
  const tokenKey = `allgo_auth_token_${options.appId}`;
  const deviceIdKey = `allgo_device_id_${options.appId}`;

  let cachedToken: string | null | undefined;
  let tokenLoadPromise: Promise<string | null> | null = null;
  let cachedDeviceId: string | null = null;
  let deviceIdInitPromise: Promise<string> | null = null;

  function resolveOrCreateDeviceId(): Promise<string> {
    if (deviceIdInitPromise) {
      return deviceIdInitPromise;
    }
    deviceIdInitPromise = (async () => {
      try {
        const stored = await storage.getItem(deviceIdKey);
        if (typeof stored === 'string' && stored.length > 0) {
          cachedDeviceId = stored;
          return stored;
        }
      } catch {
        // fall through to generate a fresh device ID
      }
      if (cachedDeviceId) {
        return cachedDeviceId;
      }
      const nextId = generateDeviceId();
      cachedDeviceId = nextId;
      try {
        await storage.setItem(deviceIdKey, nextId);
      } catch {
        // ignore storage write failures; cachedDeviceId retains the value in memory
      }
      return nextId;
    })();
    return deviceIdInitPromise;
  }

  // Eagerly resolve or generate a persistent device ID without overwriting an in-flight read
  const initialDeviceId = storage.getItem(deviceIdKey);
  if (typeof initialDeviceId === 'string' && initialDeviceId.length > 0) {
    cachedDeviceId = initialDeviceId;
    deviceIdInitPromise = Promise.resolve(initialDeviceId);
  } else {
    void resolveOrCreateDeviceId();
  }

  function getDeviceId(): string | null {
    return cachedDeviceId;
  }

  async function getDeviceIdAsync(): Promise<string> {
    if (cachedDeviceId) {
      return cachedDeviceId;
    }
    return resolveOrCreateDeviceId();
  }

  async function getToken(): Promise<string | null> {
    if (cachedToken !== undefined) {
      return cachedToken;
    }
    if (!tokenLoadPromise) {
      tokenLoadPromise = Promise.resolve(storage.getItem(tokenKey))
        .then((stored) => {
          const resolved = stored ?? null;
          if (cachedToken === undefined) {
            cachedToken = resolved;
          }
          return cachedToken;
        })
        .catch(() => {
          if (cachedToken === undefined) {
            cachedToken = null;
          }
          return cachedToken;
        })
        .finally(() => {
          tokenLoadPromise = null;
        });
    }
    return tokenLoadPromise;
  }

  async function setToken(token: string): Promise<void> {
    const trimmed = token.trim();
    if (!trimmed) {
      return;
    }
    cachedToken = trimmed;
    await storage.setItem(tokenKey, trimmed);
  }

  async function clearToken(): Promise<void> {
    cachedToken = null;
    await storage.removeItem(tokenKey);
  }

  const baseUrl = options.baseURL.replace(/\/+$/, '');
  const isBrowserRuntime =
    'window' in globalThis &&
    'document' in globalThis &&
    typeof (globalThis as { document?: unknown }).document !== 'undefined';

  async function directAuthRequest<T>(
    path: string,
    body?: Record<string, unknown>,
    method: 'GET' | 'POST' = 'POST',
  ): Promise<{ data: T | null; error: { message: string; status?: number } | null }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const isSignOut = path.includes('/sign-out');
    try {
      const [token, deviceId, attestationToken] = await Promise.all([
        getToken(),
        getDeviceIdAsync(),
        options.getAttestationToken ? Promise.resolve(options.getAttestationToken()) : null,
      ]);
      const headers: Record<string, string> = {
        'x-app-id': options.appId,
      };
      if (method !== 'GET') {
        headers['Content-Type'] = 'application/json';
      }
      if (options.appVersion) headers['x-app-version'] = options.appVersion;
      if (options.platform) headers['x-app-platform'] = options.platform;
      const resolvedDeviceType = options.deviceType?.trim() || options.platform;
      if (resolvedDeviceType) headers['x-device-type'] = resolvedDeviceType;
      if (options.deviceName?.trim()) headers['x-device-name'] = options.deviceName.trim();
      if (options.deviceOs?.trim()) headers['x-device-os'] = options.deviceOs.trim();
      if (attestationToken) headers['x-app-attestation'] = attestationToken;
      if (deviceId) headers['x-device-id'] = deviceId;
      if (!isBrowserRuntime && token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`${baseUrl}/api/auth${path}`, {
        method,
        headers,
        ...(method !== 'GET' ? { body: body ? JSON.stringify(body) : '{}' } : {}),
        credentials: isBrowserRuntime ? 'include' : 'omit',
        signal: controller.signal,
      });

      const text = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        if (isSignOut) {
          await clearToken();
        } else if (res.status === 401 && path.includes('/get-session')) {
          await clearToken();
        }
        const msg =
          (typeof parsed?.message === 'string' && parsed.message) ||
          (typeof parsed?.error === 'string' && parsed.error) ||
          `Request failed (${res.status})`;
        return { data: null, error: { message: msg, status: res.status } };
      }

      if (isSignOut) {
        await clearToken();
      } else if (!isBrowserRuntime) {
        const headerToken = res.headers.get('set-auth-token');
        const sessionObj = parsed?.session as { token?: string } | undefined;
        const bodyToken =
          (typeof parsed?.token === 'string' ? parsed.token : undefined) ?? sessionObj?.token;
        const nextToken = headerToken || bodyToken;
        if (nextToken) {
          await setToken(nextToken);
        }
      }

      return { data: parsed as T, error: null };
    } catch (err) {
      if (isSignOut) {
        await clearToken();
      }
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Request timed out. Check your API connection.'
          : err instanceof Error
            ? err.message
            : 'Network request failed';
      return { data: null, error: { message } };
    } finally {
      clearTimeout(timer);
    }
  }

  if (options.storage) {
    return {
      getToken,
      setToken,
      clearToken,
      getDeviceId,
      getDeviceIdAsync,
      getSession: () =>
        directAuthRequest<{ session?: unknown; user?: unknown } | null>(
          '/get-session',
          undefined,
          'GET',
        ),
      phoneNumber: {
        sendOtp: (input: { phoneNumber: string }) =>
          directAuthRequest<{ message?: string }>('/phone-number/send-otp', input),
        verify: (input: { phoneNumber: string; code: string }) =>
          directAuthRequest<{ token?: string; user?: unknown }>('/phone-number/verify', input),
      },
      signOut: () => directAuthRequest('/sign-out'),
    } as unknown as typeof client & {
      getToken: typeof getToken;
      setToken: typeof setToken;
      clearToken: typeof clearToken;
      getDeviceId: typeof getDeviceId;
      getDeviceIdAsync: typeof getDeviceIdAsync;
      getSession: () => Promise<{
        data: { session?: unknown; user?: unknown } | null;
        error: { message: string; status?: number } | null;
      }>;
    };
  }

  const client = createAuthClient({
    baseURL: options.baseURL,
    basePath: '/api/auth',
    fetchOptions: {
      credentials: 'include',
      headers: {
        'x-app-id': options.appId,
        ...(options.appVersion ? { 'x-app-version': options.appVersion } : {}),
        ...(options.platform ? { 'x-app-platform': options.platform } : {}),
        ...(options.deviceType?.trim() || options.platform
          ? { 'x-device-type': options.deviceType?.trim() || options.platform! }
          : {}),
        ...(options.deviceName?.trim() ? { 'x-device-name': options.deviceName.trim() } : {}),
        ...(options.deviceOs?.trim() ? { 'x-device-os': options.deviceOs.trim() } : {}),
        ...(getDeviceId() ? { 'x-device-id': getDeviceId()! } : {}),
      },
      auth: {
        type: 'Bearer',
        token: async () => (await getToken()) ?? undefined,
      },
      onSuccess: async (ctx) => {
        const url = String(ctx.request?.url ?? '');
        if (url.includes('/sign-out')) {
          await clearToken();
          return;
        }
        const headerToken = ctx.response?.headers?.get('set-auth-token');
        const data = ctx.data as
          { token?: string; session?: { token?: string } } | null | undefined;
        const bodyToken = data?.token ?? data?.session?.token;
        const token = headerToken || bodyToken;
        if (token) {
          await setToken(token);
        }
      },
    },
    plugins: [phoneNumberClient(), adminClient(), organizationClient()],
  });

  return Object.assign(client, {
    getToken,
    setToken,
    clearToken,
    getDeviceId,
    getDeviceIdAsync,
  });
}

export type AppAuthClient = ReturnType<typeof createAppAuthClient>;

export type MobileAppId = 'customer' | 'merchant' | 'driver';

export type IdentityRouteState =
  'login' | 'onboarding' | 'pending_verification' | 'rejected' | 'suspended' | 'home';

export function resolveIdentityRoute(
  identity: AuthenticatedIdentity | null | undefined,
  appId: MobileAppId,
): IdentityRouteState {
  if (!identity) {
    return 'login';
  }
  if (identity.banned) {
    return 'suspended';
  }

  const access = identity.appAccess.find((a) => a.appId === appId);
  const accessStatus = access?.status as string | undefined;
  if (
    accessStatus === ACCOUNT_STATUSES.SUSPENDED ||
    accessStatus === ACCOUNT_STATUSES.DEACTIVATED ||
    accessStatus === 'revoked' ||
    accessStatus === 'deleted'
  ) {
    return 'suspended';
  }

  if (appId === 'customer') {
    const profileStatus = identity.customerProfile?.status as string | undefined;
    if (
      profileStatus === ACCOUNT_STATUSES.SUSPENDED ||
      profileStatus === ACCOUNT_STATUSES.DEACTIVATED ||
      profileStatus === 'deleted' ||
      profileStatus === 'revoked'
    ) {
      return 'suspended';
    }
    if (!identity.customerProfile || !access?.onboardingCompleted) {
      return 'onboarding';
    }
    return 'home';
  }

  if (appId === 'merchant') {
    const primaryMembership = identity.merchantMemberships[0];
    if (!primaryMembership || !access?.onboardingCompleted) {
      return 'onboarding';
    }
    if (
      primaryMembership.status === ACCOUNT_STATUSES.SUSPENDED ||
      primaryMembership.status === ACCOUNT_STATUSES.DEACTIVATED
    ) {
      return 'suspended';
    }
    switch (primaryMembership.verificationStatus) {
      case VERIFICATION_STATUSES.APPROVED:
        return 'home';
      case VERIFICATION_STATUSES.REJECTED:
        return 'rejected';
      case VERIFICATION_STATUSES.SUSPENDED:
        return 'suspended';
      case VERIFICATION_STATUSES.PENDING:
      case VERIFICATION_STATUSES.UNDER_REVIEW:
      default:
        return 'pending_verification';
    }
  }

  const partner = identity.mobilityPartner;
  if (!partner || !access?.onboardingCompleted) {
    return 'onboarding';
  }
  switch (partner.verificationStatus) {
    case VERIFICATION_STATUSES.APPROVED:
      return 'home';
    case VERIFICATION_STATUSES.REJECTED:
      return 'rejected';
    case VERIFICATION_STATUSES.SUSPENDED:
      return 'suspended';
    case VERIFICATION_STATUSES.PENDING:
    case VERIFICATION_STATUSES.UNDER_REVIEW:
    default:
      return 'pending_verification';
  }
}
