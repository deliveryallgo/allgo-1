import { createAuthClient } from 'better-auth/react';
import { organizationClient, phoneNumberClient } from 'better-auth/client/plugins';
import { expoClient } from '@better-auth/expo/client';
import type { AppId } from '@org/constants';

export interface ExpoSecureStorageLike {
  getItem?(key: string): string | null;
  getItemAsync(key: string): Promise<string | null>;
  setItem?(key: string, value: string): void;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync?(key: string): Promise<void>;
}

export interface CreateExpoAppAuthClientOptions {
  baseURL: string;
  appId: AppId;
  scheme: string;
  appVersion?: string;
  platform?: 'ios' | 'android' | 'web';
  deviceName?: string;
  deviceType?: string;
  deviceOs?: string;
  storage: ExpoSecureStorageLike;
  getAttestationToken?: () => Promise<string | null> | string | null;
}

function generateDeviceId(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function createSafeExpoStorage(os: 'ios' | 'android' | 'web', raw: ExpoSecureStorageLike) {
  const memory = new Map<string, string>();
  const isWeb = os === 'web';

  return {
    getItem(key: string): string | null {
      if (isWeb) {
        try {
          return typeof globalThis.localStorage !== 'undefined'
            ? globalThis.localStorage.getItem(key)
            : (memory.get(key) ?? null);
        } catch {
          return memory.get(key) ?? null;
        }
      }
      try {
        return raw.getItem ? raw.getItem(key) : (memory.get(key) ?? null);
      } catch {
        return memory.get(key) ?? null;
      }
    },
    async getItemAsync(key: string): Promise<string | null> {
      if (isWeb) {
        return this.getItem(key);
      }
      try {
        return await raw.getItemAsync(key);
      } catch {
        return memory.get(key) ?? null;
      }
    },
    setItem(key: string, value: string): void {
      memory.set(key, value);
      if (isWeb) {
        try {
          if (typeof globalThis.localStorage !== 'undefined') {
            globalThis.localStorage.setItem(key, value);
          }
        } catch {
          // ignore
        }
        return;
      }
      try {
        if (raw.setItem) {
          raw.setItem(key, value);
        } else {
          void raw.setItemAsync(key, value).catch(() => undefined);
        }
      } catch {
        // ignore Keystore errors; memory retains value
      }
    },
    async setItemAsync(key: string, value: string): Promise<void> {
      memory.set(key, value);
      if (isWeb) {
        this.setItem(key, value);
        return;
      }
      try {
        await raw.setItemAsync(key, value);
      } catch {
        // ignore Keystore errors; memory retains value
      }
    },
    async deleteItemAsync(key: string): Promise<void> {
      memory.delete(key);
      if (isWeb) {
        try {
          if (typeof globalThis.localStorage !== 'undefined') {
            globalThis.localStorage.removeItem(key);
          }
        } catch {
          // ignore
        }
        return;
      }
      try {
        if (raw.deleteItemAsync) {
          await raw.deleteItemAsync(key);
        } else {
          await raw.setItemAsync(key, '');
        }
      } catch {
        // ignore
      }
    },
  };
}

export function createExpoAppAuthClient(options: CreateExpoAppAuthClientOptions) {
  const platform = options.platform ?? 'ios';
  const deviceType = options.deviceType?.trim() || platform;
  const deviceName =
    options.deviceName?.trim() ||
    (platform === 'ios'
      ? 'iOS Device'
      : platform === 'android'
        ? 'Android Device'
        : 'Browser Session');
  const deviceOs = options.deviceOs?.trim() || null;
  const safeStorage = createSafeExpoStorage(platform, options.storage);
  const storagePrefix = `allgo-${options.appId}`;
  const deviceIdKey = `allgo_device_id_${options.appId}`;

  let cachedDeviceId: string | null = null;
  let deviceIdInitPromise: Promise<string> | null = null;

  function resolveOrCreateDeviceId(): Promise<string> {
    if (deviceIdInitPromise) {
      return deviceIdInitPromise;
    }
    deviceIdInitPromise = (async () => {
      const existing = await safeStorage.getItemAsync(deviceIdKey);
      if (existing && existing.length > 0) {
        cachedDeviceId = existing;
        return existing;
      }
      if (cachedDeviceId) {
        return cachedDeviceId;
      }
      const nextId = generateDeviceId();
      cachedDeviceId = nextId;
      await safeStorage.setItemAsync(deviceIdKey, nextId);
      return nextId;
    })();
    return deviceIdInitPromise;
  }

  const syncDeviceId = safeStorage.getItem(deviceIdKey);
  if (syncDeviceId && syncDeviceId.length > 0) {
    cachedDeviceId = syncDeviceId;
    deviceIdInitPromise = Promise.resolve(syncDeviceId);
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

  const client = createAuthClient({
    baseURL: options.baseURL,
    basePath: '/api/auth',
    fetchOptions: {
      credentials: platform === 'web' ? 'include' : 'omit',
      onRequest: async (ctx) => {
        const [deviceId, attestationToken] = await Promise.all([
          getDeviceIdAsync(),
          options.getAttestationToken ? Promise.resolve(options.getAttestationToken()) : null,
        ]);
        ctx.headers.set('x-app-id', options.appId);
        ctx.headers.set('x-app-platform', platform);
        ctx.headers.set('x-device-type', deviceType);
        ctx.headers.set('x-device-name', deviceName);
        if (deviceOs) {
          ctx.headers.set('x-device-os', deviceOs);
        }
        if (options.appVersion) {
          ctx.headers.set('x-app-version', options.appVersion);
        }
        if (deviceId) {
          ctx.headers.set('x-device-id', deviceId);
        }
        if (attestationToken) {
          ctx.headers.set('x-app-attestation', attestationToken);
        }
      },
    },
    plugins: [
      expoClient({
        scheme: options.scheme,
        storagePrefix,
        cookiePrefix: 'allgo',
        storage: safeStorage,
      }),
      phoneNumberClient(),
      organizationClient(),
    ],
  });

  async function getToken(): Promise<string | null> {
    if (platform === 'web') {
      return null;
    }
    const cookie = await client.getCookie();
    return cookie && cookie.trim().length > 0 ? cookie : null;
  }

  async function getIdentityToken(): Promise<string> {
    const sessionToken = platform === 'web' ? null : await getToken();
    if (platform !== 'web' && !sessionToken) {
      throw new Error('An authenticated mobile session is required to request an identity token.');
    }

    const headers = new Headers({
      'x-app-id': options.appId,
      'x-app-platform': platform,
      'x-device-type': deviceType,
      'x-device-name': deviceName,
    });
    if (deviceOs) {
      headers.set('x-device-os', deviceOs);
    }
    if (sessionToken) {
      headers.set('Authorization', `Bearer ${sessionToken}`);
    }
    if (options.appVersion) {
      headers.set('x-app-version', options.appVersion);
    }
    const deviceId = await getDeviceIdAsync();
    if (deviceId) {
      headers.set('x-device-id', deviceId);
    }
    const attestationToken = options.getAttestationToken
      ? await options.getAttestationToken()
      : null;
    if (attestationToken) {
      headers.set('x-app-attestation', attestationToken);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let response: Response;
    try {
      response = await fetch(`${options.baseURL.replace(/\/+$/, '')}/api/auth/token`, {
        method: 'GET',
        headers,
        credentials: platform === 'web' ? 'include' : 'omit',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        typeof body === 'object' && body !== null && 'message' in body &&
        typeof body.message === 'string'
          ? body.message
          : 'Unable to issue an identity token.';
      throw new Error(message);
    }
    if (
      typeof body !== 'object' ||
      body === null ||
      !('token' in body) ||
      typeof body.token !== 'string' ||
      !body.token.trim()
    ) {
      throw new Error('The identity token response was invalid.');
    }
    return body.token;
  }

  async function clearToken(): Promise<void> {
    await Promise.all([
      safeStorage.deleteItemAsync(`${storagePrefix}_cookie`),
      safeStorage.deleteItemAsync(`${storagePrefix}_session_data`),
    ]);
  }

  return Object.assign(client, {
    getToken,
    getIdentityToken,
    clearToken,
    getDeviceId,
    getDeviceIdAsync,
  });
}

export type ExpoAppAuthClient = ReturnType<typeof createExpoAppAuthClient>;
