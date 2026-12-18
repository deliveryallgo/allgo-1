import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as database from '../../libs/database/src';
import * as notifications from '../../packages/notifications/src';
import * as permissions from '../../libs/permissions/src';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminService } from '../../apps/api/src/admin/admin.service';
import { PlatformDataService } from '../../apps/api/src/admin/platform-data.service';
import { MerchantsService } from '../../apps/api/src/merchants/merchants.service';
import { UsersService } from '../../apps/api/src/users/users.service';

const mockDb = {
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
};

function makeIdentity(overrides: Partial<AuthenticatedIdentity> = {}): AuthenticatedIdentity {
  const platformRole = (overrides as { platformRole?: string }).platformRole ?? 'super_admin';
  return {
    userId: 'user_1',
    sessionId: 'sess_1',
    email: 'user@example.com',
    name: 'Test User',
    phoneNumber: '+919876543210',
    phoneNumberVerified: true,
    platformRole,
    platformStaff: {
      id: 'staff_1',
      role: platformRole as never,
      department: null,
      status: 'active',
    },
    appId: 'admin',
    appAccess: [],
    customerProfile: { id: 'cust_1', displayName: 'Test User' },
    merchantMemberships: [
      {
        merchantAccountId: 'merch_1',
        businessName: 'Test Merchant',
        role: 'business_owner',
        brandId: null,
        storeId: null,
        permissions: [
          'merchant:read',
          'merchant:update',
          'store:manage',
          'catalog:manage',
          'staff:manage',
        ],
      },
    ],
    mobilityPartnerProfile: null,
    ...overrides,
  };
}

describe('Platform Endpoints (Wave 1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(database, 'getDb').mockReturnValue(mockDb as never);
    vi.spyOn(notifications, 'dispatchNotification').mockResolvedValue({
      channel: 'email',
      delivered: true,
      provider: 'console',
      messageId: 'msg_123',
    });
    vi.spyOn(permissions, 'assertMerchantAccess').mockImplementation(() => undefined as never);
  });

  describe('UsersService.createAddress', () => {
    it('throws BadRequestException when customer onboarding is incomplete', async () => {
      const service = new UsersService();
      const identity = makeIdentity({ customerProfile: null });

      await expect(
        service.createAddress(identity, {
          label: 'Home',
          addressLine1: '123 Main St',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560001',
          latitude: 12.97,
          longitude: 77.59,
          isDefault: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('unsets prior default addresses when isDefault is true', async () => {
      const service = new UsersService();
      const identity = makeIdentity();

      const updateWhere = vi.fn().mockResolvedValue(undefined);
      const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
      const insertReturning = vi.fn().mockResolvedValue([{ id: 'addr_1', isDefault: true }]);
      const insertValues = vi.fn().mockReturnValue({ returning: insertReturning });

      mockDb.transaction.mockImplementation(async (fn) =>
        fn({
          update: vi.fn().mockReturnValue({ set: updateSet }),
          insert: vi.fn().mockReturnValue({ values: insertValues }),
        }),
      );

      const res = await service.createAddress(identity, {
        label: 'Home',
        addressLine1: '123 Main St',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001',
        latitude: 12.97,
        longitude: 77.59,
        isDefault: true,
      });

      expect(res).toEqual({ id: 'addr_1', isDefault: true });
      expect(updateSet).toHaveBeenCalledWith({ isDefault: false });
    });
  });

  describe('MerchantsService', () => {
    it('uploadDocument inserts a merchant verification document', async () => {
      const service = new MerchantsService({} as never);
      const identity = makeIdentity();
      const returning = vi.fn().mockResolvedValue([{ id: 'doc_1', documentType: 'gst' }]);
      const values = vi.fn().mockReturnValue({ returning });
      mockDb.insert.mockReturnValue({ values });

      const res = await service.uploadDocument(identity, 'merch_1', {
        documentType: 'gst',
        documentNumber: '29ABCDE1234F1Z5',
        documentUrl: 'https://cdn.example.com/gst.pdf',
      });

      expect(res).toEqual({ id: 'doc_1', documentType: 'gst' });
    });

    it('upsertBusinessHours throws NotFoundException when store does not exist', async () => {
      const service = new MerchantsService({} as never);
      const identity = makeIdentity();
      const limit = vi.fn().mockResolvedValue([]);
      const where = vi.fn().mockReturnValue({ limit });
      const from = vi.fn().mockReturnValue({ where });
      mockDb.select.mockReturnValue({ from });

      await expect(
        service.upsertBusinessHours(identity, 'store_missing', {
          hours: [{ dayOfWeek: 1, openTime: '09:00', closeTime: '21:00', isClosed: false }],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('createStore rejects a brand owned by another merchant', async () => {
      const service = new MerchantsService({} as never);
      const identity = makeIdentity();
      const limit = vi.fn().mockResolvedValue([]);
      const where = vi.fn().mockReturnValue({ limit });
      const from = vi.fn().mockReturnValue({ where });
      mockDb.select.mockReturnValue({ from });

      await expect(
        service.createStore(identity, 'merch_1', {
          brandId: '00000000-0000-4000-8000-000000000001',
          name: 'Shop',
          imageUrl: 'https://cdn.example.com/shop.jpg',
          coverImageUrl: 'https://cdn.example.com/cover.jpg',
          addressLine1: '123 Main Street',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
          latitude: 12.97,
          longitude: 77.59,
          serviceRadiusKm: 5,
          preparationTimeMinutes: 25,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('inviteStaff rejects a store owned by another merchant', async () => {
      const service = new MerchantsService({} as never);
      const identity = makeIdentity();
      const limit = vi.fn().mockResolvedValue([]);
      const where = vi.fn().mockReturnValue({ limit });
      const from = vi.fn().mockReturnValue({ where });
      mockDb.select.mockReturnValue({ from });

      await expect(
        service.inviteStaff(identity, 'merch_1', {
          phoneNumber: '+919876543211',
          name: 'Store Manager',
          role: 'store_manager',
          storeId: '00000000-0000-4000-8000-000000000002',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('createContent inserts merchant content', async () => {
      const service = new MerchantsService({} as never);
      const identity = makeIdentity();
      const returning = vi.fn().mockResolvedValue([{ id: 'content_1', title: 'New Menu' }]);
      const values = vi.fn().mockReturnValue({ returning });
      mockDb.insert.mockReturnValue({ values });

      const res = await service.createContent(identity, 'merch_1', {
        title: 'New Menu',
        body: 'Check out our seasonal specials!',
        mediaUrls: [],
        isPublished: true,
      });

      expect(res).toEqual({ id: 'content_1', title: 'New Menu' });
    });
  });

  describe('AdminService', () => {
    it('inviteAdmin dispatches email and SMS notifications', async () => {
      const service = new AdminService();
      const identity = makeIdentity();

      const returning = vi
        .fn()
        .mockResolvedValue([{ id: 'inv_1', expiresAt: new Date(Date.now() + 3600_000) }]);
      const values = vi.fn().mockReturnValue({ returning });
      mockDb.insert.mockReturnValue({ values });

      const res = await service.inviteAdmin(identity, {
        email: 'newadmin@example.com',
        name: 'New Admin',
        phoneNumber: '+919876543211',
        role: 'admin',
      });

      expect(res.invitationId).toBe('inv_1');
      expect(notifications.dispatchNotification).toHaveBeenCalledTimes(2);
    });

    it('processPayout throws NotFoundException when payout does not exist', async () => {
      const service = new AdminService();
      const identity = makeIdentity();
      const returning = vi.fn().mockResolvedValue([]);
      const where = vi.fn().mockReturnValue({ returning });
      const set = vi.fn().mockReturnValue({ where });
      mockDb.update.mockReturnValue({ set });

      await expect(
        service.processPayout(identity, 'payout_missing', { status: 'paid' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('PlatformDataService', () => {
    const service = new PlatformDataService({} as never);

    it('rejects unsupported public app-config keys before writing', async () => {
      await expect(
        service.upsertAppConfig(makeIdentity(), 'private_config', { value: {} }),
      ).rejects.toThrow(BadRequestException);
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('rejects empty service-category updates', async () => {
      await expect(service.updateService(makeIdentity(), 'service_1', {})).rejects.toThrow(
        BadRequestException,
      );
      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });
});
