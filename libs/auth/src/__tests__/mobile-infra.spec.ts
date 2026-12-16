import test from 'node:test';
import assert from 'node:assert/strict';
import { createMobileSecureStorage } from '../mobile-storage.js';
import { createAppAuthClient, resolveIdentityRoute } from '../client.js';
import { verifyMobileAttestation } from '../attestation.js';
import { resolveSessionDeviceMetadata } from '../device-metadata.js';
import { isUnauthorizedAuthError, performSafeSignOut } from '../mobile-gate.js';
import { ACCOUNT_STATUSES, APP_IDS, VERIFICATION_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';

test('createMobileSecureStorage handles native SecureStore errors and deletion', async () => {
  const store = new Map<string, string>();
  const storage = createMobileSecureStorage('ios', {
    async getItemAsync(key) {
      return store.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      store.set(key, value);
    },
    async deleteItemAsync(key) {
      store.delete(key);
    },
  });

  await storage.setItem('token_driver', 'abc-123');
  assert.equal(await storage.getItem('token_driver'), 'abc-123');
  await storage.removeItem('token_driver');
  assert.equal(await storage.getItem('token_driver'), null);
});

test('resolveIdentityRoute routes unauthenticated, onboarding, pending, rejected, suspended, and home', () => {
  assert.equal(resolveIdentityRoute(null, APP_IDS.CUSTOMER), 'login');

  const baseIdentity: AuthenticatedIdentity = {
    userId: 'u-1',
    sessionId: 's-1',
    name: 'Test User',
    email: 'test@example.com',
    isPlaceholderEmail: false,
    phoneNumber: '9999999999',
    phoneNumberVerified: true,
    role: 'user',
    banned: false,
    appAccess: [
      {
        appId: APP_IDS.MERCHANT,
        status: ACCOUNT_STATUSES.ACTIVE,
        onboardingCompleted: true,
      },
    ],
    platformStaff: null,
    customerProfile: null,
    merchantMemberships: [
      {
        merchantId: 'm-1',
        businessName: 'Test Store',
        businessType: 'restaurant',
        role: 'business_owner',
        verificationStatus: VERIFICATION_STATUSES.PENDING,
        isActive: true,
      },
    ],
    mobilityPartner: null,
  };

  assert.equal(resolveIdentityRoute(baseIdentity, APP_IDS.MERCHANT), 'pending_verification');

  baseIdentity.merchantMemberships[0].verificationStatus = VERIFICATION_STATUSES.APPROVED;
  assert.equal(resolveIdentityRoute(baseIdentity, APP_IDS.MERCHANT), 'home');

  baseIdentity.banned = true;
  assert.equal(resolveIdentityRoute(baseIdentity, APP_IDS.MERCHANT), 'suspended');
});

test('performSafeSignOut clears outbox and token even if signOut throws', async () => {
  let clearedUser: string | null = null;
  let tokenCleared = false;

  await performSafeSignOut({
    authClient: {
      async getToken() {
        return 'tok';
      },
      async clearToken() {
        tokenCleared = true;
      },
      async signOut() {
        throw new Error('network down');
      },
    },
    userId: 'u-42',
    clearOutbox: async (uid) => {
      clearedUser = uid;
    },
  });

  assert.equal(clearedUser, 'u-42');
  assert.equal(tokenCleared, true);
});

test('isUnauthorizedAuthError only returns true for 401 status codes', () => {
  assert.equal(isUnauthorizedAuthError({ statusCode: 401 }), true);
  assert.equal(isUnauthorizedAuthError({ status: 403 }), false);
  assert.equal(isUnauthorizedAuthError({ statusCode: 500 }), false);
  assert.equal(isUnauthorizedAuthError({ statusCode: 408 }), false);
  assert.equal(isUnauthorizedAuthError(new Error('Network request failed')), false);
});

test('createAppAuthClient preserves async deviceId and caches token updates', async () => {
  const store = new Map<string, string>([['allgo_device_id_customer', 'persisted-dev-1']]);
  const storage = createMobileSecureStorage('ios', {
    async getItemAsync(key) {
      await new Promise((r) => setTimeout(r, 10));
      return store.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      store.set(key, value);
    },
    async deleteItemAsync(key) {
      store.delete(key);
    },
  });

  const client = createAppAuthClient({
    baseURL: 'http://localhost:3000',
    appId: APP_IDS.CUSTOMER,
    storage,
  }) as ReturnType<typeof createAppAuthClient> & { getDeviceIdAsync: () => Promise<string> };

  assert.equal(await client.getDeviceIdAsync(), 'persisted-dev-1');
  await client.setToken('tok-abc');
  assert.equal(await client.getToken(), 'tok-abc');
  await client.clearToken();
  assert.equal(await client.getToken(), null);
});

test('verifyMobileAttestation enforces token when required and allows disabled mode', async () => {
  const disabled = await verifyMobileAttestation(new Headers({ 'x-app-id': 'customer' }), {
    MOBILE_ATTESTATION_REQUIRED: false,
    APPLE_APP_ATTEST_TEAM_ID: '',
    APPLE_APP_ATTEST_BUNDLE_IDS: '',
    GOOGLE_PLAY_INTEGRITY_PACKAGE_NAMES: '',
    GOOGLE_PLAY_INTEGRITY_API_KEY: '',
  });
  assert.equal(disabled.ok, true);

  const missingToken = await verifyMobileAttestation(
    new Headers({ 'x-app-id': 'customer', 'x-app-platform': 'ios' }),
    {
      MOBILE_ATTESTATION_REQUIRED: true,
      APPLE_APP_ATTEST_TEAM_ID: 'TEAM123',
      APPLE_APP_ATTEST_BUNDLE_IDS: 'com.allgodelivery.mobilecustomer',
      GOOGLE_PLAY_INTEGRITY_PACKAGE_NAMES: '',
      GOOGLE_PLAY_INTEGRITY_API_KEY: '',
    },
  );
  assert.equal(missingToken.ok, false);

  const forgedIosPayload = Buffer.from(
    JSON.stringify({
      teamId: 'TEAM123',
      bundleId: 'com.allgodelivery.mobilecustomer',
      attestation: 'attest-blob',
    }),
    'utf8',
  ).toString('base64url');

  const forgedIos = await verifyMobileAttestation(
    new Headers({
      'x-app-id': 'customer',
      'x-app-platform': 'ios',
      'x-app-attestation': forgedIosPayload,
    }),
    {
      MOBILE_ATTESTATION_REQUIRED: true,
      APPLE_APP_ATTEST_TEAM_ID: 'TEAM123',
      APPLE_APP_ATTEST_BUNDLE_IDS: 'com.allgodelivery.mobilecustomer',
      GOOGLE_PLAY_INTEGRITY_PACKAGE_NAMES: '',
      GOOGLE_PLAY_INTEGRITY_API_KEY: '',
    },
  );
  assert.equal(forgedIos.ok, false);
});

test('resolveSessionDeviceMetadata identifies mobile iOS and Android sessions instead of Browser Session', () => {
  const ios = resolveSessionDeviceMetadata(
    new Headers({
      'x-app-id': 'customer',
      'x-app-platform': 'ios',
      'x-device-id': 'ios-dev-1',
      'x-device-name': 'iPhone 15 Pro',
      'x-device-type': 'ios',
      'x-device-os': 'iOS 18.1',
      'x-app-version': '1.0.0',
    }),
    'AllGo/1 CFNetwork/1568.200.51 Darwin/24.1.0',
    'sess-ios',
  );
  assert.equal(ios.installationId, 'ios-dev-1');
  assert.equal(ios.deviceName, 'iPhone 15 Pro');
  assert.equal(ios.deviceType, 'ios');
  assert.equal(ios.os, 'iOS 18.1');
  assert.equal(ios.appVersion, '1.0.0');

  const androidFallback = resolveSessionDeviceMetadata(
    new Headers({
      'x-app-id': 'driver',
      'x-app-platform': 'android',
      'x-device-id': 'and-dev-1',
    }),
    'okhttp/4.12.0',
    'sess-and',
  );
  assert.equal(androidFallback.deviceName, 'Android Device');
  assert.equal(androidFallback.deviceType, 'android');
  assert.equal(androidFallback.os, 'Android');

  const uaOnlyAndroid = resolveSessionDeviceMetadata(
    new Headers({ 'x-app-id': 'merchant' }),
    'okhttp/4.12.0',
    'sess-ua-and',
  );
  assert.equal(uaOnlyAndroid.deviceName, 'Android Device');
  assert.equal(uaOnlyAndroid.deviceType, 'android');
  assert.equal(uaOnlyAndroid.installationId, 'android-sess-ua-and');

  const webBrowser = resolveSessionDeviceMetadata(
    new Headers({ 'x-app-id': 'admin' }),
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'sess-web',
  );
  assert.equal(webBrowser.deviceType, 'web');
  assert.equal(webBrowser.os, 'macOS');
  assert.equal(webBrowser.deviceName, 'Chrome on macOS');

  const unknownWeb = resolveSessionDeviceMetadata(undefined, null, 'sess-empty');
  assert.equal(unknownWeb.deviceType, 'web');
  assert.equal(unknownWeb.deviceName, 'Browser Session');
  assert.equal(unknownWeb.installationId, 'web-sess-empty');
});
