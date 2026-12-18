import { BadRequestException } from '@nestjs/common';
import * as database from '../../libs/database/src';
import * as permissions from '../../libs/permissions/src';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service';

const mockDb = {
  select: vi.fn(),
  transaction: vi.fn(),
};

const identity = {
  userId: 'merchant-user',
  banned: false,
  merchantMemberships: [],
} as unknown as AuthenticatedIdentity;

describe('catalog tenant ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(database, 'getDb').mockReturnValue(mockDb as never);
    vi.spyOn(permissions, 'assertMerchantAccess').mockImplementation(() => undefined as never);
  });

  it('rejects menu items that belong to a different store', async () => {
    const store = {
      id: 'store-a',
      merchantAccountId: 'merchant-a',
      brandId: null,
    };
    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({ limit: async () => [store] }),
      }),
    });

    const tx = {
      select: () => ({
        from: () => ({ where: async () => [] }),
      }),
      insert: vi.fn(),
    };
    mockDb.transaction.mockImplementation(async (callback) => callback(tx as never));

    await expect(
      new CatalogService().createMenu(identity, {
        storeId: store.id,
        name: 'Lunch',
        isActive: true,
        items: [
          {
            catalogItemId: '00000000-0000-4000-8000-000000000001',
            sectionName: 'Main',
            sortOrder: 0,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.insert).not.toHaveBeenCalled();
  });
});
