import { Platform } from 'react-native';
import { APP_IDS } from '@org/constants';
import type { DeviceSessionSummary, NotificationPreferences } from '@org/types';
import { API_CONFIG, API_ENDPOINTS, customerApi, resolveApiMediaUrl } from '../../config/api';
import { mobileCustomerAuthClient } from '../../lib/auth';

export interface UploadAvatarInput {
  uri: string;
  fileName: string;
  mimeType: string;
}

export interface UpdateCustomerProfileInput {
  displayName: string;
  contactEmail: string;
}

function uploadMultipartNative(
  url: string,
  formData: FormData,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ url?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value);
    }
    xhr.addEventListener('load', () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          url?: string;
          data?: { url?: string };
          message?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ url: parsed.url ?? parsed.data?.url });
        } else {
          reject(new Error(parsed.message || `Upload failed (${xhr.status})`));
        }
      } catch {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({});
        } else {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      }
    });
    xhr.addEventListener('error', () =>
      reject(new Error(`Network error while uploading photo (status ${xhr.status})`)),
    );
    xhr.addEventListener('timeout', () => reject(new Error('Upload timed out')));
    xhr.timeout = timeoutMs;
    xhr.send(formData);
  });
}

export const profileApi = {
  async uploadAvatar({ uri, fileName, mimeType }: UploadAvatarInput): Promise<{ url: string }> {
    const endpoint = API_ENDPOINTS.uploads.avatar();

    if (Platform.OS === 'web') {
      const fileResponse = await fetch(uri);
      const fileBlob = await fileResponse.blob();
      const formData = new FormData();
      formData.append('file', new File([fileBlob], fileName, { type: mimeType }));

      const uploaded = await customerApi.request<{ url: string }>(endpoint, {
        method: 'POST',
        body: formData,
      });
      return { url: uploaded?.url || uri };
    }

    // Native (iOS / Android): XMLHttpRequest uses RCTNetworking multipart directly,
    // avoiding Expo's WinterCG fetch FormDataPart error and Hermes readonly File.name error.
    const formData = new FormData();
    formData.append('file', {
      uri,
      name: fileName,
      type: mimeType,
    } as unknown as Blob);

    const cookie = await mobileCustomerAuthClient.getCookie();
    const deviceId = await mobileCustomerAuthClient.getDeviceId();
    const headers: Record<string, string> = {
      'x-app-id': APP_IDS.CUSTOMER,
    };
    if (cookie) headers['Cookie'] = cookie;
    if (deviceId) headers['x-device-id'] = deviceId;

    const uploaded = await uploadMultipartNative(
      `${API_CONFIG.baseUrl}/api${endpoint}`,
      formData,
      headers,
      Math.max(30_000, API_CONFIG.timeoutMs),
    );
    return { url: resolveApiMediaUrl(uploaded?.url) || uri };
  },

  updateProfile(payload: UpdateCustomerProfileInput) {
    return customerApi.request(API_ENDPOINTS.customers.profile(), {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteAccount() {
    return customerApi.request(API_ENDPOINTS.customers.account(), {
      method: 'DELETE',
    });
  },

  getNotificationPreferences() {
    return customerApi.request<NotificationPreferences>(
      API_ENDPOINTS.notifications.preferences(),
    );
  },

  updateNotificationPreferences(patch: Partial<NotificationPreferences>) {
    return customerApi.request<NotificationPreferences>(
      API_ENDPOINTS.notifications.preferences(),
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
  },

  listSessions() {
    return customerApi.request<DeviceSessionSummary[]>(API_ENDPOINTS.devices.sessions());
  },

  revokeSession(sessionId: string) {
    return customerApi.request(API_ENDPOINTS.devices.session(sessionId), {
      method: 'DELETE',
    });
  },
};
