import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createApiClient } from '@org/api-client';
import { createExpoAppAuthClient } from '@org/auth/expo-client';
import { APP_IDS } from '@org/constants';
import { registerApiGeocoder, resolveMediaUrl, type MobileFileAsset } from '@org/ui-mobile';

export const MERCHANT_API_BASE =
  process.env['EXPO_PUBLIC_API_URL'] ||
  (__DEV__ ? 'http://localhost:3000' : '');

const API_BASE = MERCHANT_API_BASE;

if (!API_BASE) {
  throw new Error('EXPO_PUBLIC_API_URL must be configured for production builds');
}

const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';
const platformConstants = Platform.constants as
  | { Brand?: string; Model?: string; Release?: string; osVersion?: string }
  | undefined;
const androidModel = [platformConstants?.Brand, platformConstants?.Model]
  .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  .join(' ')
  .trim();
const deviceName =
  Constants.deviceName?.trim() ||
  (platform === 'android' && androidModel ? androidModel : undefined);
const deviceOs =
  platform === 'ios'
    ? `iOS ${platformConstants?.osVersion || Platform.Version}`
    : platform === 'android'
      ? `Android ${platformConstants?.Release || Platform.Version}`
      : undefined;

export const mobileMerchantAuthClient = createExpoAppAuthClient({
  baseURL: API_BASE,
  appId: APP_IDS.MERCHANT,
  scheme: 'allgo-merchant',
  appVersion: '1.0.0',
  platform,
  deviceName,
  deviceType: platform,
  deviceOs,
  storage: SecureStore,
});

const unauthorizedListeners = new Set<() => void>();

export function subscribeMerchantUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export const mobileMerchantApi = createApiClient({
  baseUrl: API_BASE,
  appId: APP_IDS.MERCHANT,
  getCookie: () => mobileMerchantAuthClient.getCookie(),
  getDeviceId: () => mobileMerchantAuthClient.getDeviceId(),
  onUnauthorized: async () => {
    await mobileMerchantAuthClient.clearToken();
    for (const listener of unauthorizedListeners) {
      listener();
    }
  },
});

registerApiGeocoder(mobileMerchantApi);

/**
 * Resolves merchant media URLs (including relative `/api/media/...` paths and
 * legacy API origins) against the active `MERCHANT_API_BASE`.
 */
export function resolveMerchantMediaUrl(url: string | null | undefined): string | null {
  return resolveMediaUrl(url, MERCHANT_API_BASE);
}

/**
 * Uploads an image asset via FormData to the given upload endpoint and returns its stored URL.
 */
export async function uploadMerchantMedia(
  endpoint: '/uploads/avatar' | '/uploads/catalog-image' | '/uploads/partner-document',
  asset: MobileFileAsset,
): Promise<{ key?: string; url: string }> {
  const formData = new FormData();
  formData.append('file', {
    uri: asset.uri,
    name: asset.name,
    type: asset.type,
  } as unknown as Blob);
  return mobileMerchantApi.request<{ key?: string; url: string }>(endpoint, {
    method: 'POST',
    body: formData,
  });
}
