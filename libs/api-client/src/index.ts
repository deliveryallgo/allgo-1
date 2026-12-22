import type { AppId } from '@org/constants';
import type { ApiResponse, AuthenticatedIdentity } from '@org/types';

export class ApiClientError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(message: string, code = 'API_ERROR', statusCode = 500, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface ApiClientConfig {
  baseUrl: string;
  appId: AppId;
  getToken?: () => Promise<string | null> | string | null;
  getCookie?: () => Promise<string | null> | string | null;
  getDeviceId?: () => string | null;
  onTokenRefreshed?: (token: string) => Promise<void> | void;
  onUnauthorized?: () => Promise<void> | void;
  timeoutMs?: number;
}

interface NativeXhrResult {
  status: number;
  responseText: string;
}

/**
 * Native (iOS / Android) multipart FormData upload via XMLHttpRequest.
 * Uses React Native's RCTNetworking multipart directly, avoiding Expo SDK 58's
 * WinterCG fetch FormDataPart limitation and Hermes readonly File.name error
 * (same proven transport used by customer profile avatar uploads).
 */
function sendFormDataNative(
  method: string,
  url: string,
  formData: FormData,
  headers: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal | null,
): Promise<NativeXhrResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() !== 'content-type' && value) {
        xhr.setRequestHeader(key, value);
      }
    }
    xhr.timeout = Math.max(30_000, timeoutMs);

    const onAbort = () => {
      xhr.abort();
      reject(new ApiClientError('Request aborted', 'REQUEST_ABORTED', 499));
    };
    const canListenSignal =
      signal && typeof signal.addEventListener === 'function';
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      if (canListenSignal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const cleanup = () => {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const handleLoad = () => {
      cleanup();
      resolve({ status: xhr.status, responseText: xhr.responseText || '' });
    };
    const handleError = () => {
      cleanup();
      reject(
        new ApiClientError(
          `Network error while uploading file (status ${xhr.status})`,
          'NETWORK_ERROR',
          xhr.status || 0,
        ),
      );
    };
    const handleTimeout = () => {
      cleanup();
      reject(new ApiClientError('Upload timed out', 'REQUEST_TIMEOUT', 408));
    };

    if (typeof xhr.addEventListener === 'function') {
      xhr.addEventListener('load', handleLoad);
      xhr.addEventListener('error', handleError);
      xhr.addEventListener('timeout', handleTimeout);
    } else {
      // oxlint-disable-next-line unicorn/prefer-add-event-listener
      xhr.onload = handleLoad;
      // oxlint-disable-next-line unicorn/prefer-add-event-listener
      xhr.onerror = handleError;
      xhr.ontimeout = handleTimeout;
    }

    xhr.send(formData);
  });
}

export function createApiClient(config: ApiClientConfig) {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const defaultTimeoutMs = config.timeoutMs ?? 15_000;

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('x-app-id', config.appId);
    const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
    if (!headers.has('Content-Type') && init.body && !isFormData) {
      headers.set('Content-Type', 'application/json');
    }

    const nativeHeaders: Record<string, string> = {};
    if (init.headers) {
      if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) {
          if (k.toLowerCase() !== 'content-type') nativeHeaders[k] = v;
        }
      } else if (typeof (init.headers as Headers).forEach === 'function') {
        (init.headers as Headers).forEach((v, k) => {
          if (k.toLowerCase() !== 'content-type') nativeHeaders[k] = v;
        });
      } else {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          if (k.toLowerCase() !== 'content-type') nativeHeaders[k] = String(v);
        }
      }
    }
    nativeHeaders['x-app-id'] = config.appId;

    const isBrowserRuntime =
      'window' in globalThis &&
      'document' in globalThis &&
      typeof (globalThis as { document?: unknown }).document !== 'undefined';

    const token = !isBrowserRuntime && config.getToken ? await config.getToken() : null;
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
      nativeHeaders['Authorization'] = `Bearer ${token}`;
    }

    const cookie = !isBrowserRuntime && config.getCookie ? await config.getCookie() : null;
    if (cookie && !headers.has('Cookie')) {
      headers.set('Cookie', cookie);
      nativeHeaders['Cookie'] = cookie;
    }

    const deviceId = config.getDeviceId ? config.getDeviceId() : null;
    if (deviceId) {
      headers.set('x-device-id', deviceId);
      nativeHeaders['x-device-id'] = deviceId;
    }

    if (
      isFormData &&
      !isBrowserRuntime &&
      typeof XMLHttpRequest !== 'undefined' &&
      init.body instanceof FormData
    ) {
      const xhrResult = await sendFormDataNative(
        init.method ?? 'POST',
        `${baseUrl}/api${path}`,
        init.body,
        nativeHeaders,
        defaultTimeoutMs,
        init.signal,
      );

      if (xhrResult.status === 401 && config.onUnauthorized) {
        await config.onUnauthorized();
      }

      const parsed = (() => {
        try {
          return JSON.parse(xhrResult.responseText || '{}') as ApiResponse<T> & {
            message?: string;
            code?: string;
          };
        } catch {
          return null;
        }
      })();

      if (xhrResult.status < 200 || xhrResult.status >= 300 || parsed?.success === false) {
        throw new ApiClientError(
          parsed?.error?.message ??
            parsed?.message ??
            `Upload failed (${xhrResult.status})`,
          parsed?.error?.code ?? parsed?.code ?? 'HTTP_ERROR',
          xhrResult.status,
          parsed?.error?.details,
        );
      }

      if (parsed && 'data' in parsed && parsed.data !== undefined) {
        return parsed.data;
      }
      return (parsed ?? {}) as T;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, defaultTimeoutMs);

    const callerSignal = init.signal;
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) {
        clearTimeout(timer);
        controller.abort();
      } else {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api${path}`, {
        ...init,
        headers,
        signal: controller.signal,
        credentials:
          isBrowserRuntime || (!config.getToken && !config.getCookie) ? 'include' : 'omit',
      });
    } catch (err) {
      if (timedOut) {
        throw new ApiClientError('Request timed out', 'REQUEST_TIMEOUT', 408);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }

    const refreshedToken = !isBrowserRuntime ? response.headers.get('set-auth-token') : null;
    if (refreshedToken && config.onTokenRefreshed) {
      await config.onTokenRefreshed(refreshedToken);
    }

    const rawText = await response.text();
    const isHtmlResponse =
      response.headers.get('content-type')?.toLowerCase().includes('text/html') ||
      /^\s*(?:<!doctype\s+html|<html\b)/i.test(rawText);
    const htmlErrorMessage =
      'The API returned an HTML error page instead of JSON. Check that the backend is running and EXPO_PUBLIC_API_URL is the API origin without /api or /v1.';
    let parsed: ApiResponse<T> | null = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as ApiResponse<T>;
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      if (response.status === 401 && config.onUnauthorized) {
        await config.onUnauthorized();
      }
      if (parsed && !parsed.success && parsed.error) {
        throw new ApiClientError(
          parsed.error.message,
          parsed.error.code,
          response.status,
          parsed.error.details,
        );
      }
      throw new ApiClientError(
        isHtmlResponse
          ? htmlErrorMessage
          : rawText || response.statusText || `HTTP ${response.status}`,
        'HTTP_ERROR',
        response.status,
      );
    }

    if (response.status === 204 || !rawText) {
      return undefined as T;
    }

    if (!parsed) {
      throw new ApiClientError(
        isHtmlResponse ? htmlErrorMessage : 'Invalid JSON response from server',
        'INVALID_JSON',
        response.status,
      );
    }

    if (!parsed.success) {
      throw new ApiClientError(
        parsed.error.message,
        parsed.error.code,
        response.status,
        parsed.error.details,
      );
    }

    return parsed.data;
  }

  return {
    request,
    get: <T>(path: string) => request<T>(path, { method: 'GET' }),
    post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
      request<T>(path, {
        method: 'POST',
        body: body !== undefined ? JSON.stringify(body) : undefined,
        headers,
      }),
    patch: <T>(path: string, body?: unknown) =>
      request<T>(path, {
        method: 'PATCH',
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
    uploadFile: <T>(path: string, formData: FormData, headers?: Record<string, string>) =>
      request<T>(path, { method: 'POST', body: formData, headers }),
    getMe: () => request<AuthenticatedIdentity>('/me', { method: 'GET' }),
  };
}

export type AppApiClient = ReturnType<typeof createApiClient>;
