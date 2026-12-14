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

export const mobileDriverAuthClient = createExpoAppAuthClient({
  baseURL: API_BASE,
  appId: APP_IDS.DRIVER,
  scheme: 'allgo-driver',
  appVersion: '1.0.0',
  platform,
  storage: SecureStore,
});

const unauthorizedListeners = new Set<() => void>();

export function subscribeDriverUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export const mobileDriverApi = createApiClient({
  baseUrl: API_BASE,
  appId: APP_IDS.DRIVER,
  getCookie: () => mobileDriverAuthClient.getCookie(),
  getDeviceId: () => mobileDriverAuthClient.getDeviceId(),
  onUnauthorized: async () => {
    await mobileDriverAuthClient.clearToken();
    for (const listener of unauthorizedListeners) {
      listener();
    }
  },
});
