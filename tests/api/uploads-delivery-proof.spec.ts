import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaController } from '../../apps/api/src/uploads/media.controller';
import { UploadsService } from '../../apps/api/src/uploads/uploads.service';

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof import('@org/database')>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

function makePartnerIdentity(partnerId = 'partner-1'): AuthenticatedIdentity {
  return {
    userId: 'user-partner-1',
    email: 'partner@allgo.test',
    name: 'Partner One',
    role: 'partner',
    platformPermissions: [],
    appAccess: [],
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: {
      id: partnerId,
      verificationStatus: 'approved',
      status: 'active',
      capabilities: ['delivery'],
    },
  };
}

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe('UploadsService.uploadDeliveryProof (AG-10)', () => {
  let service: UploadsService;
  let mockStorage: { uploadObject: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockStorage = {
      uploadObject: vi.fn().mockImplementation(async ({ key }: { key: string }) => ({
        key,
        url: `https://api.allgo.test/api/media/${key}`,
      })),
    };
    service = new UploadsService(mockStorage as never);
  });

  it('uploads delivery proof for assigned driver and returns url, key, and deliveryId', async () => {
    const identity = makePartnerIdentity('partner-1');
    mockDb.select.mockReturnValueOnce(
      makeSelectChain([{ id: 'job-1', partnerId: 'partner-1' }]),
    );

    const result = await service.uploadDeliveryProof(
      identity,
      { mimetype: 'image/png', buffer: VALID_PNG_BUFFER },
      'https://api.allgo.test',
      'job-1',
    );

    expect(result.deliveryId).toBe('job-1');
    expect(result.key).toMatch(/^delivery-proofs\/user-partner-1\/.+\.png$/);
    expect(result.url).toContain('/api/media/delivery-proofs/user-partner-1/');
    expect(mockStorage.uploadObject).toHaveBeenCalledTimes(1);
  });

  it('rejects missing deliveryId', async () => {
    const identity = makePartnerIdentity('partner-1');
    await expect(
      service.uploadDeliveryProof(
        identity,
        { mimetype: 'image/png', buffer: VALID_PNG_BUFFER },
        'https://api.allgo.test',
        '',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects unauthorized driver not assigned to deliveryId', async () => {
    const identity = makePartnerIdentity('partner-2');
    mockDb.select.mockReturnValueOnce(
      makeSelectChain([{ id: 'job-1', partnerId: 'partner-1' }]),
    );

    await expect(
      service.uploadDeliveryProof(
        identity,
        { mimetype: 'image/png', buffer: VALID_PNG_BUFFER },
        'https://api.allgo.test',
        'job-1',
      ),
    ).rejects.toThrow('Cannot access another mobility partner resource');
  });

  it('rejects non-existent deliveryId', async () => {
    const identity = makePartnerIdentity('partner-1');
    mockDb.select.mockReturnValueOnce(makeSelectChain([]));

    await expect(
      service.uploadDeliveryProof(
        identity,
        { mimetype: 'image/png', buffer: VALID_PNG_BUFFER },
        'https://api.allgo.test',
        'missing-job',
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects invalid image format', async () => {
    const identity = makePartnerIdentity('partner-1');
    mockDb.select.mockReturnValueOnce(
      makeSelectChain([{ id: 'job-1', partnerId: 'partner-1' }]),
    );

    await expect(
      service.uploadDeliveryProof(
        identity,
        { mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4-test') },
        'https://api.allgo.test',
        'job-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('MediaController.getDeliveryProof (AG-10 security)', () => {
  it('rejects unauthorized user with ForbiddenException (403)', async () => {
    const mockStorage = { readObject: vi.fn() };
    const controller = new MediaController(mockStorage as never);
    const otherUser = makePartnerIdentity('partner-2');
    otherUser.userId = 'user-other-99';

    const mockRes = { setHeader: vi.fn(), send: vi.fn() };

    await expect(
      controller.getDeliveryProof(
        otherUser,
        'user-partner-1',
        'abcdef12-3456-7890-abcd-ef1234567890.png',
        mockRes as never,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(mockStorage.readObject).not.toHaveBeenCalled();
  });

  it('allows uploading driver to read their delivery proof with private Cache-Control', async () => {
    const mockStorage = {
      readObject: vi.fn().mockResolvedValue({
        buffer: VALID_PNG_BUFFER,
        contentType: 'image/png',
      }),
    };
    const controller = new MediaController(mockStorage as never);
    const driver = makePartnerIdentity('partner-1');
    const mockRes = { setHeader: vi.fn(), send: vi.fn() };

    await controller.getDeliveryProof(
      driver,
      'user-partner-1',
      'abcdef12-3456-7890-abcd-ef1234567890.png',
      mockRes as never,
    );

    expect(mockStorage.readObject).toHaveBeenCalledWith(
      'delivery-proofs/user-partner-1/abcdef12-3456-7890-abcd-ef1234567890.png',
    );
    expect(mockRes.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, max-age=3600');
    expect(mockRes.send).toHaveBeenCalledWith(VALID_PNG_BUFFER);
  });
});
