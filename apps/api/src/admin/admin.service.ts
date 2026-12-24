import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  Injectable,
} from '@nestjs/common';
import { getAuthServer } from '@org/auth';
import {
  APP_IDS,
  NOTIFICATION_CHANNELS,
  PLATFORM_ROLES,
  resolveRequiredKycDocuments,
  type MerchantVertical,
  type PlatformRole,
} from '@org/constants';
import {
  adminInvitations,
  and,
  auditLogs,
  brands,
  catalogItems,
  count,
  customerProfiles,
  desc,
  deviceSessions,
  eq,
  getDb,
  ilike,
  inArray,
  laundryServices,
  merchantAccounts,
  merchantMembers,
  merchantPlans,
  merchantVerificationDocuments,
  mobilityPartnerProfiles,
  orders,
  or,
  partnerAvailability,
  partnerPayouts,
  partnerServiceCapabilities,
  partnerVehicles,
  platformSettings,
  platformStaffProfiles,
  rideCategories,
  rideRequests,
  rideSafetyEvents,
  session,
  storeVerticals,
  stores,
  user,
  userAppAccess,
  userDevices,
} from '@org/database';
import { dispatchNotification } from '@org/notifications';
import type { AuthenticatedIdentity } from '@org/types';
import {
  acceptInvitationSchema,
  adminInviteSchema,
  paginationQuerySchema,
  processPayoutSchema,
} from '@org/validation';
import type { Request as ExpressRequest } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type {
  CreateUserPayload,
  SetUserPasswordPayload,
  SuspendUserPayload,
  UpdateSafetyEventPayload,
  UpdateUserPayload,
  UpsertSettingPayload,
  VerifyEntityPayload,
} from './admin.controller.js';

const PLATFORM_ROLE_SET = new Set<string>(Object.values(PLATFORM_ROLES));
const PAYOUT_ALLOWED_FROM: Record<'processing' | 'paid' | 'failed', string[]> = {
  processing: ['pending'],
  paid: ['pending', 'processing'],
  failed: ['pending', 'processing'],
};

@Injectable()
export class AdminService {
  async getDashboard() {
    const db = getDb();
    const [
      usersCount,
      customersCount,
      merchantsCount,
      brandsCount,
      storesCount,
      partnersCount,
      ordersCount,
      ridesCount,
    ] = await Promise.all([
      db.select({ value: count() }).from(user),
      db.select({ value: count() }).from(customerProfiles),
      db.select({ value: count() }).from(merchantAccounts),
      db.select({ value: count() }).from(brands),
      db.select({ value: count() }).from(stores),
      db.select({ value: count() }).from(mobilityPartnerProfiles),
      db.select({ value: count() }).from(orders),
      db.select({ value: count() }).from(rideRequests),
    ]);

    return {
      totalUsers: usersCount[0]?.value ?? 0,
      totalCustomers: customersCount[0]?.value ?? 0,
      totalMerchants: merchantsCount[0]?.value ?? 0,
      totalBrands: brandsCount[0]?.value ?? 0,
      totalStores: storesCount[0]?.value ?? 0,
      totalMobilityPartners: partnersCount[0]?.value ?? 0,
      totalOrders: ordersCount[0]?.value ?? 0,
      totalRides: ridesCount[0]?.value ?? 0,
    };
  }

  async listUsers(query: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const offset = (query.page - 1) * query.limit;
    const whereClause = query.search
      ? or(
          ilike(user.name, `%${query.search}%`),
          ilike(user.email, `%${query.search}%`),
          ilike(user.phoneNumber, `%${query.search}%`),
        )
      : undefined;

    return db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        phoneNumber: user.phoneNumber,
        phoneNumberVerified: user.phoneNumberVerified,
        role: user.role,
        banned: user.banned,
        banReason: user.banReason,
        banExpires: user.banExpires,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      })
      .from(user)
      .where(whereClause)
      .orderBy(desc(user.createdAt))
      .limit(query.limit)
      .offset(offset);
  }

  async createUser(identity: AuthenticatedIdentity, body: CreateUserPayload) {
    if (
      (body.role === PLATFORM_ROLES.SUPER_ADMIN || body.role === PLATFORM_ROLES.ADMIN) &&
      !this.isSuperAdmin(identity)
    ) {
      throw new ForbiddenException('Only a super_admin can create an admin or super_admin account');
    }

    const db = getDb();
    const auth = getAuthServer();

    const created = await auth.api.createUser({
      body: {
        name: body.name.trim(),
        email: body.email.trim().toLowerCase(),
        password: body.password,
        role: body.role as never,
        ...(body.phoneNumber ? { data: { phoneNumber: body.phoneNumber.trim() } } : {}),
      },
    });

    if (!created?.user) {
      throw new BadRequestException('Unable to create user');
    }

    if (PLATFORM_ROLE_SET.has(body.role)) {
      await db
        .insert(platformStaffProfiles)
        .values({
          userId: created.user.id,
          role: body.role,
          department: body.department?.trim() || null,
          status: 'active',
          invitedBy: identity.userId,
        })
        .onConflictDoUpdate({
          target: platformStaffProfiles.userId,
          set: {
            role: body.role,
            department: body.department?.trim() || null,
            status: 'active',
          },
        });
    }

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'user.created',
      resourceType: 'user',
      resourceId: created.user.id,
      metadata: { role: body.role },
    });

    return created.user;
  }

  async getUserDetails(userId: string) {
    const db = getDb();
    const [foundUser] = await db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        image: user.image,
        phoneNumber: user.phoneNumber,
        phoneNumberVerified: user.phoneNumberVerified,
        role: user.role,
        banned: user.banned,
        banReason: user.banReason,
        banExpires: user.banExpires,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);

    if (!foundUser) {
      throw new NotFoundException('User not found');
    }

    const [
      [staffProfile],
      [customerProfile],
      merchantMemberships,
      [mobilityPartner],
      sessions,
      recentAuditLogs,
    ] = await Promise.all([
      db
        .select()
        .from(platformStaffProfiles)
        .where(eq(platformStaffProfiles.userId, userId))
        .limit(1),
      db.select().from(customerProfiles).where(eq(customerProfiles.userId, userId)).limit(1),
      db
        .select({
          id: merchantMembers.id,
          role: merchantMembers.role,
          merchantAccountId: merchantMembers.merchantAccountId,
          businessName: merchantAccounts.businessName,
          businessType: merchantAccounts.businessType,
          verificationStatus: merchantAccounts.verificationStatus,
        })
        .from(merchantMembers)
        .innerJoin(merchantAccounts, eq(merchantMembers.merchantAccountId, merchantAccounts.id))
        .where(eq(merchantMembers.userId, userId)),
      db
        .select()
        .from(mobilityPartnerProfiles)
        .where(eq(mobilityPartnerProfiles.userId, userId))
        .limit(1),
      db
        .select({
          id: session.id,
          expiresAt: session.expiresAt,
          ipAddress: session.ipAddress,
          userAgent: session.userAgent,
          createdAt: session.createdAt,
          deviceName: userDevices.deviceName,
          deviceType: userDevices.deviceType,
          os: userDevices.os,
          appId: userDevices.appId,
          appVersion: userDevices.appVersion,
          lastActiveAt: userDevices.lastActiveAt,
        })
        .from(session)
        .leftJoin(deviceSessions, eq(deviceSessions.sessionId, session.id))
        .leftJoin(userDevices, eq(userDevices.id, deviceSessions.deviceId))
        .where(eq(session.userId, userId))
        .orderBy(desc(session.createdAt)),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.resourceId, userId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(20),
    ]);

    return {
      user: foundUser,
      platformStaff: staffProfile ?? null,
      customerProfile: customerProfile ?? null,
      merchantMemberships,
      mobilityPartner: mobilityPartner ?? null,
      sessions,
      auditLogs: recentAuditLogs,
    };
  }

  async updateUser(identity: AuthenticatedIdentity, userId: string, body: UpdateUserPayload) {
    const db = getDb();
    const [existing] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    this.assertCanManageTargetRole(identity, existing.role, 'modify');

    if (body.role !== undefined && body.role !== existing.role) {
      if (userId === identity.userId) {
        throw new ForbiddenException('You cannot change your own role');
      }
      if (
        (PLATFORM_ROLE_SET.has(body.role) || PLATFORM_ROLE_SET.has(existing.role ?? '')) &&
        !this.isSuperAdmin(identity)
      ) {
        throw new ForbiddenException(
          'Only a super_admin can assign or change platform staff roles',
        );
      }
    }

    const nextValues: Partial<typeof user.$inferInsert> = {};
    if (body.name !== undefined) nextValues.name = body.name.trim();
    if (body.email !== undefined) nextValues.email = body.email.trim().toLowerCase();
    if (body.phoneNumber !== undefined) {
      nextValues.phoneNumber = body.phoneNumber ? body.phoneNumber.trim() : null;
    }
    if (body.role !== undefined) nextValues.role = body.role;
    if (body.emailVerified !== undefined) nextValues.emailVerified = body.emailVerified;
    if (body.phoneNumberVerified !== undefined) {
      nextValues.phoneNumberVerified = body.phoneNumberVerified;
    }

    const [updated] =
      Object.keys(nextValues).length > 0
        ? await db.update(user).set(nextValues).where(eq(user.id, userId)).returning()
        : [existing];

    const effectiveRole = body.role ?? existing.role ?? 'customer';
    if (PLATFORM_ROLE_SET.has(effectiveRole)) {
      await db
        .insert(platformStaffProfiles)
        .values({
          userId,
          role: effectiveRole,
          department: body.department ?? null,
          status: body.staffStatus ?? 'active',
          invitedBy: identity.userId,
        })
        .onConflictDoUpdate({
          target: platformStaffProfiles.userId,
          set: {
            role: effectiveRole,
            ...(body.department !== undefined ? { department: body.department } : {}),
            ...(body.staffStatus !== undefined ? { status: body.staffStatus } : {}),
          },
        });
    } else if (body.role !== undefined) {
      await db
        .update(platformStaffProfiles)
        .set({ status: 'inactive' })
        .where(eq(platformStaffProfiles.userId, userId));
    }

    const oldValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};
    if (body.name !== undefined) {
      oldValues.name = existing.name;
      newValues.name = updated.name;
    }
    if (body.email !== undefined) {
      oldValues.email = existing.email;
      newValues.email = updated.email;
    }
    if (body.phoneNumber !== undefined) {
      oldValues.phoneNumber = existing.phoneNumber;
      newValues.phoneNumber = updated.phoneNumber;
    }
    if (body.role !== undefined) {
      oldValues.role = existing.role;
      newValues.role = updated.role;
    }
    if (body.emailVerified !== undefined) {
      oldValues.emailVerified = existing.emailVerified;
      newValues.emailVerified = updated.emailVerified;
    }
    if (body.phoneNumberVerified !== undefined) {
      oldValues.phoneNumberVerified = existing.phoneNumberVerified;
      newValues.phoneNumberVerified = updated.phoneNumberVerified;
    }
    if (body.department !== undefined) {
      newValues.department = body.department;
    }
    if (body.staffStatus !== undefined) {
      newValues.staffStatus = body.staffStatus;
    }

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'user.updated',
      resourceType: 'user',
      resourceId: userId,
      metadata: {
        fields: Object.keys(body),
        oldValues,
        newValues,
      },
    });

    return updated;
  }

  async setUserPassword(
    identity: AuthenticatedIdentity,
    req: ExpressRequest,
    userId: string,
    body: SetUserPasswordPayload,
  ) {
    const db = getDb();
    const [existing] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
    if (!existing) {
      throw new NotFoundException('User not found');
    }
    this.assertCanManageTargetRole(identity, existing.role, 'reset password for');

    const auth = getAuthServer();
    const { fromNodeHeaders } = await import('better-auth/node');
    await auth.api.setUserPassword({
      body: {
        userId,
        newPassword: body.newPassword,
      },
      headers: fromNodeHeaders(req.headers),
    });

    const revokedSessions = await db
      .delete(session)
      .where(eq(session.userId, userId))
      .returning({ id: session.id });

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'user.password_reset',
      resourceType: 'user',
      resourceId: userId,
      metadata: { revokedSessionsCount: revokedSessions.length },
    });

    return { updated: true };
  }

  async revokeAllUserSessions(identity: AuthenticatedIdentity, userId: string) {
    const db = getDb();
    const deleted = await db
      .delete(session)
      .where(eq(session.userId, userId))
      .returning({ id: session.id });

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'admin.all_sessions_revoked',
      resourceType: 'user',
      resourceId: userId,
      metadata: { count: deleted.length },
    });

    return { revokedCount: deleted.length };
  }

  async updateUserStatus(
    identity: AuthenticatedIdentity,
    userId: string,
    body: SuspendUserPayload,
  ) {
    if (body.banned && userId === identity.userId) {
      throw new BadRequestException('You cannot suspend your own active admin account');
    }

    const db = getDb();
    const [existing] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
    if (!existing) {
      throw new NotFoundException('User not found');
    }
    this.assertCanManageTargetRole(identity, existing.role, 'suspend or reactivate');

    const banExpires =
      body.banned && body.banExpiresInSeconds
        ? new Date(Date.now() + body.banExpiresInSeconds * 1000)
        : null;

    const [updated] = await db
      .update(user)
      .set({
        banned: body.banned,
        banReason: body.banned ? body.reason?.trim() || 'Suspended by admin' : null,
        banExpires,
      })
      .where(eq(user.id, userId))
      .returning();

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    if (body.banned) {
      await db.delete(session).where(eq(session.userId, userId));
    }

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: body.banned ? 'user.suspended' : 'user.reactivated',
      resourceType: 'user',
      resourceId: userId,
      metadata: {
        reason: body.reason,
        banExpires: banExpires ? banExpires.toISOString() : null,
      },
    });

    return updated;
  }

  async removeUser(identity: AuthenticatedIdentity, req: ExpressRequest, userId: string) {
    if (userId === identity.userId) {
      throw new BadRequestException('You cannot delete your own active admin account');
    }

    const db = getDb();
    const [existing] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
    if (!existing) {
      throw new NotFoundException('User not found');
    }
    this.assertCanManageTargetRole(identity, existing.role, 'delete');

    const auth = getAuthServer();
    const { fromNodeHeaders } = await import('better-auth/node');
    await auth.api.removeUser({
      body: { userId },
      headers: fromNodeHeaders(req.headers),
    });

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'user.deleted',
      resourceType: 'user',
      resourceId: userId,
    });

    return { deleted: true };
  }

  async listUserSessions(userId: string) {
    const db = getDb();
    return db
      .select()
      .from(session)
      .where(eq(session.userId, userId))
      .orderBy(desc(session.createdAt))
      .limit(100);
  }

  async revokeUserSession(identity: AuthenticatedIdentity, userId: string, sessionId: string) {
    const db = getDb();
    const deleted = await db
      .delete(session)
      .where(and(eq(session.userId, userId), eq(session.id, sessionId)))
      .returning({ id: session.id });

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'admin.session_revoked',
      resourceType: 'session',
      resourceId: sessionId,
      metadata: { targetUserId: userId },
    });

    return { revoked: deleted.length > 0 };
  }

  async inviteAdmin(identity: AuthenticatedIdentity, body: z.infer<typeof adminInviteSchema>) {
    if (
      (body.role === PLATFORM_ROLES.SUPER_ADMIN || body.role === PLATFORM_ROLES.ADMIN) &&
      !this.isSuperAdmin(identity)
    ) {
      throw new ForbiddenException('Only a super_admin can invite an admin or super_admin');
    }

    const db = getDb();
    const rawToken = randomBytes(24).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    const [invitation] = await db
      .insert(adminInvitations)
      .values({
        email: body.email.toLowerCase(),
        name: body.name,
        phoneNumber: body.phoneNumber ?? null,
        role: body.role,
        department: body.department ?? null,
        tokenHash,
        invitedBy: identity.userId,
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 48),
      })
      .returning();

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'admin.invited',
      resourceType: 'admin_invitation',
      resourceId: invitation.id,
      metadata: { role: body.role },
    });

    await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.EMAIL,
      templateKey: 'admin_invitation',
      recipient: body.email.toLowerCase(),
      title: 'AllGo Admin Invitation',
      body: `Hi ${body.name}, you have been invited to join AllGo Admin as ${body.role}. Use invitation token: ${rawToken}`,
      metadata: { invitationId: invitation.id, role: body.role },
    });

    if (body.phoneNumber) {
      await dispatchNotification({
        channel: NOTIFICATION_CHANNELS.SMS,
        templateKey: 'admin_invitation',
        recipient: body.phoneNumber,
        body: `Hi ${body.name}, you have been invited to AllGo Admin (${body.role}). Token: ${rawToken}`,
        metadata: { invitationId: invitation.id },
      });
    }

    return { invitationId: invitation.id, expiresAt: invitation.expiresAt };
  }

  async acceptInvitation(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof acceptInvitationSchema>,
  ) {
    const db = getDb();
    const tokenHash = createHash('sha256').update(body.token).digest('hex');

    const [inv] = await db
      .select()
      .from(adminInvitations)
      .where(and(eq(adminInvitations.tokenHash, tokenHash), eq(adminInvitations.status, 'pending')))
      .limit(1);

    if (!inv) {
      throw new NotFoundException('Invitation not found or already used');
    }
    if (inv.expiresAt < new Date()) {
      throw new BadRequestException('Invitation has expired');
    }

    const emailMatches = Boolean(
      identity.email &&
      !identity.isPlaceholderEmail &&
      identity.email.trim().toLowerCase() === inv.email.trim().toLowerCase(),
    );
    const phoneMatches = Boolean(
      inv.phoneNumber &&
      identity.phoneNumber &&
      identity.phoneNumber.trim() === inv.phoneNumber.trim(),
    );
    if (!emailMatches && !phoneMatches) {
      throw new ForbiddenException(
        'This invitation was issued for a different email or phone number',
      );
    }

    await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(adminInvitations)
        .set({ status: 'accepted', acceptedAt: new Date() })
        .where(and(eq(adminInvitations.id, inv.id), eq(adminInvitations.status, 'pending')))
        .returning({ id: adminInvitations.id });

      if (!claimed) {
        throw new BadRequestException('Invitation has already been used');
      }

      await tx.update(user).set({ role: inv.role }).where(eq(user.id, identity.userId));

      await tx
        .insert(platformStaffProfiles)
        .values({
          userId: identity.userId,
          role: inv.role,
          department: inv.department,
          status: 'active',
        })
        .onConflictDoUpdate({
          target: platformStaffProfiles.userId,
          set: { role: inv.role, department: inv.department, status: 'active' },
        });

      await tx
        .insert(userAppAccess)
        .values({
          userId: identity.userId,
          appId: APP_IDS.ADMIN,
          status: 'active',
          onboardingCompleted: true,
        })
        .onConflictDoUpdate({
          target: [userAppAccess.userId, userAppAccess.appId],
          set: { status: 'active', onboardingCompleted: true },
        });

      await tx.insert(auditLogs).values({
        actorUserId: identity.userId,
        action: 'admin.invitation_accepted',
        resourceType: 'admin_invitation',
        resourceId: inv.id,
        metadata: { role: inv.role },
      });
    });

    return { accepted: true };
  }

  async listMerchants(query?: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const limit = Math.min(100, Math.max(1, query?.limit ?? 100));
    const offset = ((query?.page ?? 1) - 1) * limit;
    return db
      .select()
      .from(merchantAccounts)
      .orderBy(desc(merchantAccounts.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async verifyMerchant(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: VerifyEntityPayload,
  ) {
    const db = getDb();
    return db.transaction(async (tx) => {
      if (body.status === 'approved') {
        const merchantStores = await tx
          .select({ id: stores.id })
          .from(stores)
          .where(eq(stores.merchantAccountId, merchantId));
        const storeIds = merchantStores.map((s) => s.id);

        if (storeIds.length === 0) {
          throw new BadRequestException(
            'Cannot approve merchant before store details, documents, and menu are submitted.',
          );
        }

        const verticalRows = await tx
          .select({
            verticalType: storeVerticals.verticalType,
            verticalSubType: storeVerticals.verticalSubType,
          })
          .from(storeVerticals)
          .where(inArray(storeVerticals.storeId, storeIds));

        const uploadedDocs = await tx
          .select({ documentType: merchantVerificationDocuments.documentType })
          .from(merchantVerificationDocuments)
          .where(eq(merchantVerificationDocuments.merchantAccountId, merchantId));
        const uploadedDocTypes = new Set(uploadedDocs.map((d) => d.documentType));

        const requiredDocs = resolveRequiredKycDocuments(
          verticalRows.map((v) => ({
            verticalType: v.verticalType as MerchantVertical,
            verticalSubType: v.verticalSubType,
          })),
        ).filter((d) => d.required);
        const missingDocs = requiredDocs
          .filter((d) => !uploadedDocTypes.has(d.documentType))
          .map((d) => d.label);

        const [catalogCountRow] = await tx
          .select({ value: count() })
          .from(catalogItems)
          .where(inArray(catalogItems.storeId, storeIds));
        const [laundryCountRow] = await tx
          .select({ value: count() })
          .from(laundryServices)
          .where(inArray(laundryServices.storeId, storeIds));
        const totalMenuItems =
          Number(catalogCountRow?.value ?? 0) + Number(laundryCountRow?.value ?? 0);

        const blockers: string[] = [];
        if (missingDocs.length > 0) {
          blockers.push(`missing required documents (${missingDocs.join(', ')})`);
        }
        if (totalMenuItems === 0) {
          blockers.push('at least 1 menu/catalog item must be submitted');
        }
        if (blockers.length > 0) {
          throw new BadRequestException(
            `Cannot approve merchant yet: ${blockers.join('; ')}.`,
          );
        }
      }

      const [updated] = await tx
        .update(merchantAccounts)
        .set({
          verificationStatus: body.status,
          status: body.status === 'suspended' ? 'suspended' : 'active',
          verifiedBy: identity.userId,
          verifiedAt: new Date(),
          rejectionReason: body.status === 'approved' ? null : (body.reason ?? null),
        })
        .where(eq(merchantAccounts.id, merchantId))
        .returning();

      if (!updated) {
        throw new NotFoundException('Merchant not found');
      }

      // Make stores discoverable upon approval; close and hide stores on reject/suspend
      const updatedStores = await tx
        .update(stores)
        .set({
          verificationStatus: body.status,
          isDiscoverable: body.status === 'approved',
          ...(body.status !== 'approved' ? { isOpen: false } : {}),
        })
        .where(eq(stores.merchantAccountId, merchantId))
        .returning({ id: stores.id });

      if (updatedStores.length > 0) {
        await tx
          .update(storeVerticals)
          .set({
            kycStatus: body.status,
            ...(body.status !== 'approved' ? { operationalStatus: 'offline' } : {}),
          })
          .where(
            inArray(
              storeVerticals.storeId,
              updatedStores.map((s) => s.id),
            ),
          );
      }

      await tx.insert(auditLogs).values({
        actorUserId: identity.userId,
        action: `merchant.${body.status}`,
        resourceType: 'merchant_account',
        resourceId: merchantId,
        metadata: { reason: body.reason ?? null },
      });

      return updated;
    });
  }

  async listPartners(query?: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const limit = Math.min(100, Math.max(1, query?.limit ?? 100));
    const offset = ((query?.page ?? 1) - 1) * limit;
    return db
      .select()
      .from(mobilityPartnerProfiles)
      .orderBy(desc(mobilityPartnerProfiles.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async verifyPartner(
    identity: AuthenticatedIdentity,
    partnerId: string,
    body: VerifyEntityPayload,
  ) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const [updated] = await tx
        .update(mobilityPartnerProfiles)
        .set({
          verificationStatus: body.status,
          status: body.status === 'suspended' ? 'suspended' : 'active',
          verifiedBy: identity.userId,
          verifiedAt: new Date(),
        })
        .where(eq(mobilityPartnerProfiles.id, partnerId))
        .returning();

      if (!updated) {
        throw new NotFoundException('Partner not found');
      }

      if (body.status === 'approved') {
        await tx
          .update(partnerServiceCapabilities)
          .set({ isApproved: true })
          .where(eq(partnerServiceCapabilities.partnerId, partnerId));

        await tx
          .update(partnerVehicles)
          .set({ verificationStatus: 'approved' })
          .where(eq(partnerVehicles.partnerId, partnerId));
      } else {
        await tx
          .update(partnerServiceCapabilities)
          .set({ isApproved: false })
          .where(eq(partnerServiceCapabilities.partnerId, partnerId));

        await tx
          .update(partnerAvailability)
          .set({ isOnline: false, activeCapability: null })
          .where(eq(partnerAvailability.partnerId, partnerId));
      }

      await tx.insert(auditLogs).values({
        actorUserId: identity.userId,
        action: `partner.${body.status}`,
        resourceType: 'mobility_partner',
        resourceId: partnerId,
        metadata: { reason: body.reason ?? null },
      });

      return updated;
    });
  }

  async listAllOrders(query?: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const limit = Math.min(100, Math.max(1, query?.limit ?? 100));
    const offset = ((query?.page ?? 1) - 1) * limit;
    return db.select().from(orders).orderBy(desc(orders.createdAt)).limit(limit).offset(offset);
  }

  async listAllRides(query?: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const limit = Math.min(100, Math.max(1, query?.limit ?? 100));
    const offset = ((query?.page ?? 1) - 1) * limit;
    return db
      .select()
      .from(rideRequests)
      .orderBy(desc(rideRequests.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async listPlans(query?: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const limit = Math.min(100, Math.max(1, query?.limit ?? 100));
    const offset = ((query?.page ?? 1) - 1) * limit;
    return db.select().from(merchantPlans).limit(limit).offset(offset);
  }

  async listSettings() {
    const db = getDb();
    const [settings, categories] = await Promise.all([
      db.select().from(platformSettings),
      db.select().from(rideCategories),
    ]);
    return { settings, rideCategories: categories };
  }

  async upsertSetting(identity: AuthenticatedIdentity, key: string, body: UpsertSettingPayload) {
    const db = getDb();
    const [setting] = await db
      .insert(platformSettings)
      .values({
        key,
        category: body.category,
        value: body.value,
        updatedBy: identity.userId,
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: {
          category: body.category,
          value: body.value,
          updatedBy: identity.userId,
        },
      })
      .returning();

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'platform_setting.upserted',
      resourceType: 'platform_setting',
      resourceId: key,
      metadata: { category: body.category },
    });

    return setting;
  }

  async listAuditLogs(query: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const offset = (query.page - 1) * query.limit;
    return db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(query.limit)
      .offset(offset);
  }

  async listPayouts(query: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const offset = (query.page - 1) * query.limit;
    return db
      .select()
      .from(partnerPayouts)
      .orderBy(desc(partnerPayouts.createdAt))
      .limit(query.limit)
      .offset(offset);
  }

  async processPayout(
    identity: AuthenticatedIdentity,
    payoutId: string,
    body: z.infer<typeof processPayoutSchema>,
  ) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(partnerPayouts)
      .where(eq(partnerPayouts.id, payoutId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException('Payout not found');
    }

    const allowedFrom = PAYOUT_ALLOWED_FROM[body.status];
    if (!allowedFrom.includes(existing.status)) {
      throw new BadRequestException(
        `Cannot transition payout from '${existing.status}' to '${body.status}'`,
      );
    }

    const [updated] = await db
      .update(partnerPayouts)
      .set({
        status: body.status,
        referenceNumber: body.referenceNumber ?? existing.referenceNumber ?? null,
        processedBy: identity.userId,
        processedAt: new Date(),
      })
      .where(and(eq(partnerPayouts.id, payoutId), inArray(partnerPayouts.status, allowedFrom)))
      .returning();

    if (!updated) {
      throw new BadRequestException('Payout status was already updated by another request');
    }

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'partner_payout.processed',
      resourceType: 'partner_payout',
      resourceId: payoutId,
      metadata: {
        previousStatus: existing.status,
        status: body.status,
        referenceNumber: updated.referenceNumber,
      },
    });

    return updated;
  }

  async listSafetyEvents(query: z.infer<typeof paginationQuerySchema>) {
    const db = getDb();
    const offset = (query.page - 1) * query.limit;
    return db
      .select()
      .from(rideSafetyEvents)
      .orderBy(desc(rideSafetyEvents.createdAt))
      .limit(query.limit)
      .offset(offset);
  }

  async updateSafetyEvent(
    identity: AuthenticatedIdentity,
    eventId: string,
    body: UpdateSafetyEventPayload,
  ) {
    const db = getDb();
    const [updated] = await db
      .update(rideSafetyEvents)
      .set({
        status: body.status,
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      })
      .where(eq(rideSafetyEvents.id, eventId))
      .returning();

    if (!updated) {
      throw new NotFoundException('Safety event not found');
    }

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'ride_safety_event.updated',
      resourceType: 'ride_safety_event',
      resourceId: eventId,
      metadata: { status: body.status },
    });

    return updated;
  }
  private getRoleRank(role: string | null | undefined): number {
    if (role === PLATFORM_ROLES.SUPER_ADMIN) return 3;
    if (role === PLATFORM_ROLES.ADMIN) return 2;
    if (role && PLATFORM_ROLE_SET.has(role)) return 1;
    return 0;
  }

  private getActorPlatformRole(identity: AuthenticatedIdentity): PlatformRole | null {
    if (identity.platformStaff?.status !== 'active') {
      return null;
    }
    return identity.platformStaff.role;
  }

  private assertCanManageTargetRole(
    identity: AuthenticatedIdentity,
    targetRole: string | null | undefined,
    actionDescription: string,
  ): void {
    if (this.isSuperAdmin(identity)) {
      return;
    }
    const actorRank = this.getRoleRank(this.getActorPlatformRole(identity));
    const targetRank = this.getRoleRank(targetRole);
    if (targetRank >= actorRank) {
      throw new ForbiddenException(
        `Cannot ${actionDescription} a user with an equal or higher role`,
      );
    }
  }

  private isSuperAdmin(identity: AuthenticatedIdentity): boolean {
    return (
      identity.platformStaff?.status === 'active' &&
      identity.platformStaff.role === PLATFORM_ROLES.SUPER_ADMIN
    );
  }
}
