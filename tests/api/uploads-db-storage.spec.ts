import { NotFoundException } from '@nestjs/common';
import { resolveMediaUrl } from '@org/app-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageService } from '../../apps/api/src/uploads/storage.service';

const mockFs = vi.hoisted(() => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
  readFile: vi.fn(),
  stat: vi.fn(),
}));

const mockState = vi.hoisted(() => ({
  env: {
    STORAGE_PROVIDER: 'db' as 'db' | 'local' | 's3',
    STORAGE_BUCKET: '',
    S3_REGION: 'us-east-1',
    S3_ENDPOINT: '',
    S3_ACCESS_KEY_ID: '',
    S3_SECRET_ACCESS_KEY: '',
    S3_PUBLIC_URL: '',
  },
  rows: new Map<
    string,
    {
      key: string;
      folder: string;
      ownerUserId: string;
      contentType: string;
      sizeBytes: number;
      data: Buffer;
      isPrivate: boolean;
    }
  >(),
}));

vi.mock('node:fs/promises', () => ({
  mkdir: mockFs.mkdir,
  writeFile: mockFs.writeFile,
  readFile: mockFs.readFile,
  stat: mockFs.stat,
}));

vi.mock('@org/env', async () => {
  const actual = await vi.importActual('@org/env');
  return {
    ...actual,
    getServerEnv: () => mockState.env,
  };
});

vi.mock('@org/database', async () => {
  const actual = await vi.importActual('@org/database');
  return {
    ...actual,
    eq: (_column: unknown, value: unknown) => ({ eqValue: value }),
    getDb: () => ({
      insert: () => ({
        values: (row: {
          key: string;
          folder: string;
          ownerUserId: string;
          contentType: string;
          sizeBytes: number;
          data: Buffer;
          isPrivate: boolean;
        }) => ({
          onConflictDoUpdate: async () => {
            mockState.rows.set(row.key, row);
            return [row];
          },
        }),
      }),
      select: () => ({
        from: () => ({
          where: (condition: { eqValue?: string }) => ({
            limit: async () => {
              const row = condition.eqValue ? mockState.rows.get(condition.eqValue) : undefined;
              return row ? [row] : [];
            },
          }),
        }),
      }),
    }),
  };
});

describe('StorageService DB mode & resolveMediaUrl', () => {
  let storage: StorageService;

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.rows.clear();
    mockState.env.STORAGE_PROVIDER = 'db';
    mockState.env.STORAGE_BUCKET = '';
    mockState.env.S3_ACCESS_KEY_ID = '';
    mockState.env.S3_SECRET_ACCESS_KEY = '';
    storage = new StorageService();
  });

  it('saves and reads images in PostgreSQL media_objects without creating disk folders', async () => {
    const sampleBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const uploaded = await storage.uploadObject({
      key: 'catalog-images/merchant-1/dosa.png',
      body: sampleBytes,
      contentType: 'image/png',
      viewPath: '/api/media/catalog-images/merchant-1/dosa.png',
      originUrl: 'http://10.174.34.242:3000',
    });

    expect(uploaded).toEqual({
      key: 'catalog-images/merchant-1/dosa.png',
      url: 'http://10.174.34.242:3000/api/media/catalog-images/merchant-1/dosa.png',
      provider: 'db',
    });
    expect(mockFs.mkdir).not.toHaveBeenCalled();
    expect(mockFs.writeFile).not.toHaveBeenCalled();
    expect(mockState.rows.get('catalog-images/merchant-1/dosa.png')).toMatchObject({
      folder: 'catalog-images',
      ownerUserId: 'merchant-1',
      contentType: 'image/png',
      sizeBytes: sampleBytes.length,
    });

    const loaded = await storage.readObject('catalog-images/merchant-1/dosa.png');
    expect(loaded.contentType).toBe('image/png');
    expect(Buffer.compare(loaded.buffer, sampleBytes)).toBe(0);

    const streamed = await storage.readObjectStream('catalog-images/merchant-1/dosa.png');
    expect(streamed.contentType).toBe('image/png');
    expect(streamed.contentLength).toBe(sampleBytes.length);
    const chunks: Buffer[] = [];
    for await (const c of streamed.stream) {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
    expect(Buffer.compare(Buffer.concat(chunks), sampleBytes)).toBe(0);
  });

  it('throws NotFoundException when media object does not exist in DB', async () => {
    await expect(storage.readObject('catalog-images/merchant-1/missing.jpg')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('normalizes relative and stale-host /api/media/ URLs to active API base URL', () => {
    expect(
      resolveMediaUrl(
        'https://allgo-api.onrender.com/api/media/catalog-images/u1/img.jpg',
        'http://10.174.34.242:3000',
      ),
    ).toBe('http://10.174.34.242:3000/api/media/catalog-images/u1/img.jpg');

    expect(
      resolveMediaUrl('/api/media/catalog-images/u1/img.jpg', 'http://10.174.34.242:3000/'),
    ).toBe('http://10.174.34.242:3000/api/media/catalog-images/u1/img.jpg');

    expect(
      resolveMediaUrl('https://cdn.example.com/photos/dosa.jpg', 'http://10.174.34.242:3000'),
    ).toBe('https://cdn.example.com/photos/dosa.jpg');

    expect(resolveMediaUrl('', 'http://10.174.34.242:3000')).toBeNull();
  });
});
