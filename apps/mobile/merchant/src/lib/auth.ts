import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createApiClient } from '@org/api-client';
import { createExpoAppAuthClient } from '@org/auth/expo-client';
import { APP_IDS } from '@org/constants';

const API_BASE =
  process.env['EXPO_PUBLIC_API_URL'] ||
  (__DEV__ ? 'http://localhost:3000' : '');

if (!API_BASE) {
  throw new Error('EXPO_PUBLIC_API_URL must be configured for production builds');
}

const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';

export const mobileMerchantAuthClient = createExpoAppAuthClient({
  baseURL: API_BASE,
  appId: APP_IDS.MERCHANT,
  scheme: 'allgo-merchant',
  appVersion: '1.0.0',
  platform,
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
