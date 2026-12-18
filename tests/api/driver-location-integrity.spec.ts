import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

const mockDb = vi.hoisted(() => ({ select: vi.fn(), update: vi.fn(), insert: vi.fn() }));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual('@org/database');
  return { ...actual, getDb: () => mockDb };
});

const identity = {
  userId: 'driver-user-1',
  mobilityPartner: { id: 'driver-1', verificationStatus: 'approved' },
} as AuthenticatedIdentity;

function query(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('driver location integrity', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects location tagged to a delivery not assigned to the authenticated driver', async () => {
    mockDb.select
      .mockReturnValueOnce(
        query([
          {
            status: 'active',
            verificationStatus: 'approved',
            isOnline: true,
            currentLatitude: 12.9716,
            currentLongitude: 77.5946,
            lastHeartbeatAt: new Date(),
          },
        ]),
      )
      .mockReturnValueOnce(query([]));

    const service = new PartnersService({} as never);
    await expect(
      service.recordLocation(identity, {
        latitude: 12.972,
        longitude: 77.595,
        activeJobType: 'delivery',
        activeJobId: '123e4567-e89b-12d3-a456-426614174000',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockDb.update).not.toHaveBeenCalled();
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it('rejects a location sample with an implausible reported speed', async () => {
    const service = new PartnersService({} as never);
    await expect(
      service.recordLocation(identity, { latitude: 12.9716, longitude: 77.5946, speedKmh: 250 }),
    ).rejects.toThrow('Reported location speed is invalid');
    expect(mockDb.select).not.toHaveBeenCalled();
  });
});
