import { BadRequestException } from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { createApiClient } from '../../libs/api-client/src/index';
import { APP_IDS } from '@org/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UploadsService } from '../../apps/api/src/uploads/uploads.service';

const mockDb = vi.hoisted(() => ({
  update: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = (await vi.importActual('@org/database')) as Record<string, unknown>;
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

function makeMerchantIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-merchant-1',
    email: 'merchant@allgo.test',
    name: 'Merchant One',
    role: 'merchant',
    platformPermissions: [],
    appAccess: [],
    customerProfile: null,
    merchantMemberships: [
      {
        merchantAccountId: 'acct-1',
        merchantName: 'Test Store',
        businessType: 'restaurant',
        role: 'owner',
        storeId: 'store-1',
        verificationStatus: 'pending',
        status: 'active',
        verticalScopes: null,
      },
    ],
    mobilityPartner: null,
  };
}

function makeUpdateChain() {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockResolvedValue(undefined);
  return chain;
}

const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from([0x56, 0x50, 0x38, 0x20]),
]);
const VALID_HEIC = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypheic', 'ascii'),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
  Buffer.from('mif1heic', 'ascii'),
]);
const VALID_ANDROID_ISOM_HEIC = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x1c]),
  Buffer.from('ftypisom', 'ascii'),
  Buffer.from([0x00, 0x00, 0x02, 0x00]),
  Buffer.from('isomheic', 'ascii'),
]);
const VALID_AVIF = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypavif', 'ascii'),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
  Buffer.from('mif1avif', 'ascii'),
]);
const VALID_BMP = Buffer.from([
  0x42, 0x4d, 0x3a, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x36, 0x00,
]);

describe('Mobile Photo Uploads (UploadsService + ApiClient)', () => {
  let service: UploadsService;
  let mockStorage: { uploadObject: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.update.mockImplementation(() => makeUpdateChain());
    mockStorage = {
      uploadObject: vi.fn().mockImplementation(async ({ key }: { key: string }) => ({
        key,
        url: `https://api.allgo.test/api/media/${key}`,
        provider: 'local',
      })),
    };
    service = new UploadsService(mockStorage as never);
  });

  it.each([
    ['JPEG with image/jpeg', 'image/jpeg', VALID_JPEG, 'jpg'],
    ['JPEG with image/jpg (Android)', 'image/jpg', VALID_JPEG, 'jpg'],
    ['JPEG with application/octet-stream', 'application/octet-stream', VALID_JPEG, 'jpg'],
    ['PNG with image/png', 'image/png', VALID_PNG, 'png'],
    ['PNG declared as image/jpeg (mismatched mobile MIME)', 'image/jpeg', VALID_PNG, 'png'],
    ['WebP with image/webp', 'image/webp', VALID_WEBP, 'webp'],
    ['iOS HEIC camera photo', 'image/heic', VALID_HEIC, 'heic'],
    ['Android ISOM+HEIC camera photo', 'image/heif', VALID_ANDROID_ISOM_HEIC, 'heic'],
    ['Android AVIF photo', 'image/avif', VALID_AVIF, 'avif'],
    ['BMP image', 'image/bmp', VALID_BMP, 'bmp'],
  ])('accepts %s on uploadAvatar and uploadCatalogImage', async (_label, mimetype, buffer, ext) => {
    const identity = makeMerchantIdentity();

    const avatarRes = await service.uploadAvatar(
      identity,
      { mimetype, buffer },
      'https://api.allgo.test',
    );
    expect(avatarRes.key).toMatch(new RegExp(`^avatars/user-merchant-1/.+\\.${ext}$`));
    expect(avatarRes.url).toMatch(new RegExp(`^/api/media/avatars/user-merchant-1/.+\\.${ext}$`));

    const catalogRes = await service.uploadCatalogImage(
      identity,
      { mimetype, buffer },
      'https://api.allgo.test',
    );
    expect(catalogRes.key).toMatch(new RegExp(`^catalog-images/user-merchant-1/.+\\.${ext}$`));
  });

  it('rejects non-image payloads and SVG XSS payloads', async () => {
    const identity = makeMerchantIdentity();

    await expect(
      service.uploadAvatar(
        identity,
        { mimetype: 'image/svg+xml', buffer: Buffer.from('<svg onload="alert(1)"></svg>') },
        'https://api.allgo.test',
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.uploadAvatar(
        identity,
        { mimetype: 'image/jpeg', buffer: Buffer.from('not-an-image-payload-12345') },
        'https://api.allgo.test',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('routes React Native FormData through XMLHttpRequest without Content-Type override', async () => {
    const sentHeaders: Record<string, string> = {};
    let sentUrl = '';
    let sentMethod = '';
    let sentBody: unknown = null;

    class MockXMLHttpRequest {
      status = 201;
      responseText = JSON.stringify({
        success: true,
        data: { url: '/api/media/avatars/user-merchant-1/test.jpg' },
      });
      timeout = 0;
      private listeners = new Map<string, Array<() => void>>();

      open(method: string, url: string) {
        sentMethod = method;
        sentUrl = url;
      }
      setRequestHeader(key: string, value: string) {
        sentHeaders[key.toLowerCase()] = value;
      }
      addEventListener(event: string, cb: () => void) {
        const list = this.listeners.get(event) ?? [];
        list.push(cb);
        this.listeners.set(event, list);
      }
      removeEventListener() {
        // noop
      }
      send(body: unknown) {
        sentBody = body;
        for (const cb of this.listeners.get('load') ?? []) {
          cb();
        }
      }
    }

    vi.stubGlobal('XMLHttpRequest', MockXMLHttpRequest);
    try {
      const api = createApiClient({
        baseUrl: 'http://10.174.34.242:3000',
        appId: APP_IDS.MERCHANT,
        getCookie: () => 'allgo.session_token=abc',
        getDeviceId: () => 'dev-1',
      });

      const formData = new FormData();
      formData.append('file', {
        uri: 'file:///cache/photo.jpg',
        name: 'owner-photo.jpg',
        type: 'image/jpeg',
      } as unknown as Blob);

      const res = await api.request<{ url: string }>('/uploads/avatar', {
        method: 'POST',
        body: formData,
      });

      expect(sentMethod).toBe('POST');
      expect(sentUrl).toBe('http://10.174.34.242:3000/api/uploads/avatar');
      expect(sentHeaders['x-app-id']).toBe(APP_IDS.MERCHANT);
      expect(sentHeaders['cookie']).toBe('allgo.session_token=abc');
      expect(sentHeaders['x-device-id']).toBe('dev-1');
      expect(sentHeaders['content-type']).toBeUndefined();
      expect(sentBody).toBe(formData);
      expect(res.url).toBe('/api/media/avatars/user-merchant-1/test.jpg');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports uploadFile helper with plain headers when XMLHttpRequest lacks addEventListener', async () => {
    const sentHeaders: Record<string, string> = {};
    let sentUrl = '';
    let sentMethod = '';

    class LegacyXMLHttpRequest {
      status = 201;
      responseText = JSON.stringify({
        success: true,
        data: { url: '/api/media/partner-documents/driver-1/license.jpg' },
      });
      timeout = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      ontimeout: (() => void) | null = null;

      open(method: string, url: string) {
        sentMethod = method;
        sentUrl = url;
      }
      setRequestHeader(key: string, value: string) {
        sentHeaders[key.toLowerCase()] = value;
      }
      send() {
        this.onload?.();
      }
    }

    vi.stubGlobal('XMLHttpRequest', LegacyXMLHttpRequest);
    try {
      const api = createApiClient({
        baseUrl: 'http://10.174.34.242:3000',
        appId: APP_IDS.DRIVER,
        getCookie: () => 'allgo.session_token=driver-tok',
        getDeviceId: () => 'dev-driver-1',
      });

      const formData = new FormData();
      formData.append('file', {
        uri: 'file:///cache/license.jpg',
        name: 'driving_license.jpg',
        type: 'image/jpeg',
      } as unknown as Blob);

      const res = await api.uploadFile<{ url: string }>('/uploads/partner-document', formData, {
        'Content-Type': 'multipart/form-data',
        'X-Custom-Trace': 'trace-123',
      });

      expect(sentMethod).toBe('POST');
      expect(sentUrl).toBe('http://10.174.34.242:3000/api/uploads/partner-document');
      expect(sentHeaders['x-app-id']).toBe(APP_IDS.DRIVER);
      expect(sentHeaders['cookie']).toBe('allgo.session_token=driver-tok');
      expect(sentHeaders['x-device-id']).toBe('dev-driver-1');
      expect(sentHeaders['x-custom-trace']).toBe('trace-123');
      expect(sentHeaders['content-type']).toBeUndefined();
      expect(res.url).toBe('/api/media/partner-documents/driver-1/license.jpg');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
