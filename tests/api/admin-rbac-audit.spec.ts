import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import * as auth from '../../libs/auth/src';
import * as database from '../../libs/database/src';
import * as notifications from '../../packages/notifications/src';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDb = vi.fn();
const mockGetAuthServer = vi.fn();

import { AdminController } from '../../apps/api/src/admin/admin.controller';
import { AdminService } from '../../apps/api/src/admin/admin.service';
import { PlatformDataService } from '../../apps/api/src/admin/platform-data.service';
import { PLATFORM_PERMISSION_KEY } from '../../apps/api/src/common/auth.guard';

function makeIdentity(overrides: Partial<AuthenticatedIdentity> = {}): AuthenticatedIdentity {
  return {
    userId: 'actor-1',
    sessionId: 'sess-actor-1',
    sessionAppId: 'admin',
    email: 'actor@example.com',
    isPlaceholderEmail: false,
    name: 'Actor',
    phoneNumber: '+919876543210',
    phoneNumberVerified: true,
    role: 'admin',
    banned: false,
    appAccess: [{ appId: 'admin', status: 'active', onboardingCompleted: true }],
    platformStaff: {
      id: 'staff-1',
      role: 'admin',
      department: null,
      status: 'active',
    },
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: null,
    ...overrides,
  };
}

function makeSelectLimit(rows: unknown[]) {
  return {
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(rows),
      }),
    }),
  };
}

describe('Admin RBAC & Audit-Log Hardening (H1, M3, M4, M5, L3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(database, 'getDb').mockImplementation(mockGetDb);
    vi.spyOn(auth, 'getAuthServer').mockImplementation(mockGetAuthServer);
    vi.spyOn(notifications, 'dispatchNotification').mockResolvedValue({
      channel: 'email',
      delivered: true,
      provider: 'console',
      messageId: 'msg-1',
    });
  });

  describe('H1 (part 2): AdminService.isSuperAdmin requires active platformStaff super_admin', () => {
    it('rejects identity.role === super_admin when platformStaff is missing or not super_admin', async () => {
      const service = new AdminService();
      const spoofedByUserRole = makeIdentity({
        role: 'super_admin',
        platformStaff: { id: 's-1', role: 'admin', department: null, status: 'active' },
      });
      const inactiveSuperAdmin = makeIdentity({
        role: 'super_admin',
        platformStaff: { id: 's-2', role: 'super_admin', department: null, status: 'inactive' },
      });

      await expect(
        service.inviteAdmin(spoofedByUserRole, {
          email: 'new@example.com',
          name: 'New Super',
          role: 'super_admin',
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.createUser(inactiveSuperAdmin, {
          name: 'New Super',
          email: 'new@example.com',
          password: 'Password123!',
          role: 'super_admin',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('M3: Peer-admin takeover prevention', () => {
    it('blocks non-super_admin from creating or inviting admin or super_admin', async () => {
      const service = new AdminService();
      const adminActor = makeIdentity({
        role: 'admin',
        platformStaff: { id: 's-1', role: 'admin', department: null, status: 'active' },
      });

      await expect(
        service.createUser(adminActor, {
          name: 'Peer Admin',
          email: 'peer@example.com',
          password: 'Password123!',
          role: 'admin',
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.inviteAdmin(adminActor, {
          email: 'peer@example.com',
          name: 'Peer Admin',
          role: 'admin',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks peer admin from password reset, ban, delete, email change, or role change on equal/higher role', async () => {
      const service = new AdminService();
      const adminActor = makeIdentity({
        userId: 'admin-actor',
        role: 'admin',
        platformStaff: { id: 's-1', role: 'admin', department: null, status: 'active' },
      });
      const peerAdminTarget = {
        id: 'admin-target',
        name: 'Peer Admin',
        email: 'peer-admin@example.com',
        phoneNumber: null,
        role: 'admin',
        emailVerified: true,
        phoneNumberVerified: false,
      };
      const superAdminTarget = { ...peerAdminTarget, id: 'super-target', role: 'super_admin' };

      for (const target of [peerAdminTarget, superAdminTarget]) {
        mockGetDb.mockReturnValue({
          select: vi.fn().mockReturnValue(makeSelectLimit([target])),
        });

        await expect(
          service.setUserPassword(adminActor, { headers: {} } as any, target.id, {
            newPassword: 'NewPassword123!',
          }),
        ).rejects.toThrow(ForbiddenException);

        await expect(
          service.updateUserStatus(adminActor, target.id, { banned: true, reason: 'takeover' }),
        ).rejects.toThrow(ForbiddenException);

        await expect(
          service.removeUser(adminActor, { headers: {} } as any, target.id),
        ).rejects.toThrow(ForbiddenException);

        await expect(
          service.updateUser(adminActor, target.id, { email: 'attacker@example.com' }),
        ).rejects.toThrow(ForbiddenException);

        await expect(
          service.updateUser(adminActor, target.id, { role: 'customer' }),
        ).rejects.toThrow(ForbiddenException);
      }
    });

    it('allows active super_admin to invite admin and manage peer admin', async () => {
      const service = new AdminService();
      const superAdmin = makeIdentity({
        userId: 'super-1',
        role: 'super_admin',
        platformStaff: { id: 's-super', role: 'super_admin', department: null, status: 'active' },
      });

      const insertValues = vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: 'inv-1', expiresAt: new Date(Date.now() + 60_000) }]),
      });
      mockGetDb.mockReturnValue({
        insert: vi.fn().mockReturnValue({ values: insertValues }),
      });

      const res = await service.inviteAdmin(superAdmin, {
        email: 'new-admin@example.com',
        name: 'New Admin',
        role: 'admin',
      });
      expect(res.invitationId).toBe('inv-1');
    });
  });

  describe('M4: AdminController route permission alignment', () => {
    it('enforces specific permissions on safety-events, audit-logs, password reset, and support tickets', () => {
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION_KEY, AdminController.prototype.updateSafetyEvent),
      ).toBe('rides:manage');
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION_KEY, AdminController.prototype.listAuditLogs),
      ).toBe('settings:read');
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION_KEY, AdminController.prototype.setUserPassword),
      ).toBe('users:suspend');
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION_KEY, AdminController.prototype.listSupportTickets),
      ).toBe('orders:read');
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION_KEY, AdminController.prototype.updateSupportTicket),
      ).toBe('orders:manage');
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION_KEY, AdminController.prototype.replyToSupportTicket),
      ).toBe('orders:manage');
    });
  });

  describe('M5: Audit logging for user.updated old/new values and platform data operations', () => {
    it('logs oldValues and newValues on user.updated', async () => {
      const service = new AdminService();
      const superAdmin = makeIdentity({
        userId: 'super-1',
        role: 'super_admin',
        platformStaff: { id: 's-super', role: 'super_admin', department: null, status: 'active' },
      });
      const existing = {
        id: 'cust-1',
        name: 'Old Name',
        email: 'old@example.com',
        phoneNumber: '+911111111111',
        role: 'customer',
        emailVerified: false,
        phoneNumberVerified: false,
      };
      const updated = {
        ...existing,
        name: 'New Name',
        email: 'new@example.com',
      };

      const auditValues = vi.fn().mockResolvedValue(undefined);
      mockGetDb.mockReturnValue({
        select: vi.fn().mockReturnValue(makeSelectLimit([existing])),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([updated]),
            }),
          }),
        }),
        insert: vi.fn().mockReturnValue({ values: auditValues }),
      });

      await service.updateUser(superAdmin, 'cust-1', {
        name: 'New Name',
        email: 'new@example.com',
      });

      expect(auditValues).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: 'super-1',
          action: 'user.updated',
          resourceType: 'user',
          resourceId: 'cust-1',
          metadata: {
            fields: ['name', 'email'],
            oldValues: { name: 'Old Name', email: 'old@example.com' },
            newValues: { name: 'New Name', email: 'new@example.com' },
          },
        }),
      );
    });

    it('logs audit entries on support ticket reply, cashback credit, app-config, pricing-rule, and content CRUD', async () => {
      const walletService = {
        creditUser: vi.fn().mockResolvedValue({ id: 'wl-1' }),
      };
      const service = new PlatformDataService(walletService as any);
      const actor = makeIdentity();

      const auditInserts: Array<Record<string, unknown>> = [];
      const insertMock = vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ('actorUserId' in vals && 'action' in vals) {
            auditInserts.push(vals);
          }
          return {
            returning: vi.fn().mockResolvedValue([{ id: 'res-1', slug: 'slug-1', serviceType: 'food', placement: 'home', code: 'SAVE10', title: 'Banner' }]),
            onConflictDoUpdate: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([{ id: 'res-1', key: 'support_config', serviceType: 'food' }]),
            }),
          };
        }),
      }));
      const updateMock = vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: 'res-1', slug: 'slug-1', code: 'SAVE10', title: 'Banner', status: 'resolved' }]),
          }),
        }),
      });
      const deleteMock = vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'res-1', slug: 'slug-1' }]),
        }),
      });

      const dbMock = {
        select: vi.fn().mockReturnValue(makeSelectLimit([{ id: 'ticket-1', status: 'open', code: 'OLD' }])),
        insert: insertMock,
        update: updateMock,
        delete: deleteMock,
        transaction: vi.fn().mockImplementation(async (fn: (tx: any) => Promise<any>) =>
          fn({
            insert: vi.fn().mockReturnValue({
              values: vi.fn().mockReturnValue({
                returning: vi.fn().mockResolvedValue([{ id: 'msg-1' }]),
              }),
            }),
            update: vi.fn().mockReturnValue({
              set: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValue(undefined),
              }),
            }),
          }),
        ),
      };
      mockGetDb.mockReturnValue(dbMock);

      await service.creditCustomerCashback(actor, 'cust-1', {
        amountPaise: 500,
        idempotencyKey: 'idem-cb-1',
        description: 'Cashback',
      });
      await service.upsertAppConfig(actor, 'onboardingSlides', { value: { slides: [] } });
      await service.upsertPricingRule(actor, 'food', {
        baseFeePaise: 1000,
        perKmPaise: 500,
        minOrderPaise: 0,
        freeDeliveryAbovePaise: null,
        surgeMultiplier: 1,
        isActive: true,
      });
      await service.createService(actor, {
        name: 'Food',
        slug: 'food',
        serviceType: 'food',
        sortOrder: 1,
        status: 'active',
      });
      await service.createBanner(actor, {
        title: 'Promo',
        imageUrl: 'https://example.com/b.png',
        placement: 'home',
        sortOrder: 1,
        isActive: true,
      });
      await service.createFaq(actor, {
        question: 'Q?',
        answer: 'A.',
        category: 'general',
        sortOrder: 1,
        isPublished: true,
      });
      await service.createContentPage(actor, {
        slug: 'terms',
        title: 'Terms',
        body: 'Body',
        isPublished: true,
      });
      await service.updateSupportTicket(actor, 'ticket-1', { status: 'resolved' });
      await service.replyToSupportTicket(actor, 'ticket-1', { body: 'Working on it' });

      const actions = auditInserts.map((entry) => entry.action);
      expect(actions).toContain('wallet.cashback_credited');
      expect(actions).toContain('app_config.upserted');
      expect(actions).toContain('pricing_rule.upserted');
      expect(actions).toContain('service_category.created');
      expect(actions).toContain('platform_banner.created');
      expect(actions).toContain('faq.created');
      expect(actions).toContain('content_page.created');
      expect(actions).toContain('support_ticket.status_changed');
      expect(actions).toContain('support_ticket.replied');
    });
  });

  describe('L3: Password reset revokes target user sessions', () => {
    it('deletes all sessions for target user and records count in audit log', async () => {
      const service = new AdminService();
      const adminActor = makeIdentity({
        userId: 'admin-1',
        role: 'admin',
        platformStaff: { id: 's-1', role: 'admin', department: null, status: 'active' },
      });

      const setUserPasswordMock = vi.fn().mockResolvedValue(undefined);
      mockGetAuthServer.mockReturnValue({
        api: { setUserPassword: setUserPasswordMock },
      });

      const deleteWhere = vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: 'sess-1' }, { id: 'sess-2' }]),
      });
      const auditValues = vi.fn().mockResolvedValue(undefined);

      mockGetDb.mockReturnValue({
        select: vi.fn().mockReturnValue(makeSelectLimit([{ id: 'cust-1', role: 'customer' }])),
        delete: vi.fn().mockReturnValue({ where: deleteWhere }),
        insert: vi.fn().mockReturnValue({ values: auditValues }),
      });

      const res = await service.setUserPassword(
        adminActor,
        { headers: {} } as any,
        'cust-1',
        { newPassword: 'NewPassword123!' },
      );

      expect(res).toEqual({ updated: true });
      expect(setUserPasswordMock).toHaveBeenCalledTimes(1);
      expect(deleteWhere).toHaveBeenCalledTimes(1);
      expect(auditValues).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: 'admin-1',
          action: 'user.password_reset',
          resourceType: 'user',
          resourceId: 'cust-1',
          metadata: { revokedSessionsCount: 2 },
        }),
      );
    });
  });
});
