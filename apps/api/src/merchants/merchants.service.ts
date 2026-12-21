import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  APP_IDS,
  MERCHANT_BUSINESS_TYPES,
  MERCHANT_ROLES,
  NOTIFICATION_CHANNELS,
  VERIFICATION_STATUSES,
  VERTICAL_OPERATIONAL_STATUSES,
  type MerchantVertical,
  type MerchantVerticalSubType,
  type VerificationStatus,
  type VerticalOperationalStatus,
} from '@org/constants';
import {
  and,
  brands,
  businessHours,
  eq,
  getDb,
  homeKitchenProfiles,
  inArray,
  merchantAccounts,
  merchantContent,
  merchantInvitations,
  merchantMembers,
  merchantVerificationDocuments,
  serviceAreas,
  storeLocations,
  storeVerticals,
  stores,
  userAppAccess,
} from '@org/database';
import {
  VERTICAL_REGISTRY,
  inferDefaultVerticalsForBusinessType,
  resolveAccessibleApprovedVerticals,
  resolveDashboardMode,
} from '@org/domain';
import { dispatchNotification } from '@org/notifications';
import { assertMerchantAccess } from '@org/permissions';
import type {
  AuthenticatedIdentity,
  StoreVerticalSummary,
  StudioBootstrapResponse,
  StudioStoreSummary,
} from '@org/types';
import { slugify } from '@org/utils';
import {
  acceptInvitationSchema,
  createBrandSchema,
  createMerchantContentSchema,
  createStoreSchema,
  inviteMerchantMemberSchema,
  merchantOnboardingSchema,
  submitStoreVerticalKycSchema,
  updateStoreVerticalStatusSchema,
  uploadMerchantDocumentSchema,
  upsertBusinessHoursSchema,
  upsertServiceAreasSchema,
} from '@org/validation';
import { z } from 'zod';
import { RealtimeService } from '../notifications/realtime.service.js';

const normalizePhone = (val: string | null | undefined) =>
  (val ?? '').replace(/\D/g, '').slice(-10);

@Injectable()
export class MerchantsService {
  constructor(private readonly realtime: RealtimeService) {}

  getMyMerchants(identity: AuthenticatedIdentity) {
    return identity.merchantMemberships;
  }

  async onboardMerchant(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof merchantOnboardingSchema>,
  ) {
    if (!body.imageUrl?.trim() || !body.coverImageUrl?.trim()) {
      throw new BadRequestException(
        'Shop profile image (imageUrl) and cover image (coverImageUrl) are required',
      );
    }
    const imageUrl = body.imageUrl.trim();
    const coverImageUrl = body.coverImageUrl.trim();
    const db = getDb();
    return db.transaction(async (tx) => {
      const slugBase = slugify(body.businessName) || 'merchant';
      const [merchant] = await tx
        .insert(merchantAccounts)
        .values({
          ownerUserId: identity.userId,
          businessName: body.businessName,
          slug: `${slugBase}-${Date.now().toString(36)}`,
          businessType: body.businessType,
          contactEmail: body.contactEmail || null,
          contactPhone: identity.phoneNumber,
          description: body.description ?? null,
          verificationStatus: 'pending',
          status: 'active',
        })
        .returning();

      let brand = null;
      if (
        body.businessType === MERCHANT_BUSINESS_TYPES.BRAND ||
        body.businessType === MERCHANT_BUSINESS_TYPES.MULTI_BRANCH
      ) {
        const [createdBrand] = await tx
          .insert(brands)
          .values({
            merchantAccountId: merchant.id,
            name: body.businessName,
            slug: `${slugify(body.businessName)}-brand-${Date.now().toString(36)}`,
            description: body.description ?? null,
            logoUrl: imageUrl,
            coverImageUrl,
          })
          .returning();
        brand = createdBrand;
      }

      const [store] = await tx
        .insert(stores)
        .values({
          merchantAccountId: merchant.id,
          brandId: brand?.id ?? null,
          name: body.storeName,
          slug: `${slugify(body.storeName)}-${Date.now().toString(36)}`,
          description: body.description ?? null,
          coverImageUrl,
          phone: identity.phoneNumber,
          serviceRadiusKm: body.serviceRadiusKm,
          verificationStatus: 'pending',
          isDiscoverable: false,
        })
        .returning();

      await tx.insert(storeLocations).values({
        storeId: store.id,
        addressLine1: body.addressLine1,
        city: body.city,
        state: body.state,
        postalCode: body.postalCode,
        latitude: body.latitude,
        longitude: body.longitude,
        hideExactAddress: body.businessType === MERCHANT_BUSINESS_TYPES.HOME_KITCHEN,
      });

      if (body.businessType === MERCHANT_BUSINESS_TYPES.HOME_KITCHEN) {
        await tx.insert(homeKitchenProfiles).values({
          merchantAccountId: merchant.id,
          storeId: store.id,
          chefDisplayName: body.ownerName,
          fssaiRegistrationNumber: body.fssaiLicenseNumber ?? null,
          maxDailyOrders: body.maxDailyOrders ?? 20,
        });
      }

      const initialVerticals =
        body.verticals && body.verticals.length > 0
          ? body.verticals
          : inferDefaultVerticalsForBusinessType(body.businessType);
      const uniqueVerticals = Array.from(
        new Map(initialVerticals.map((v) => [v.verticalType, v])).values(),
      );
      if (uniqueVerticals.length > 0) {
        await tx.insert(storeVerticals).values(
          uniqueVerticals.map((v) => {
            const def = VERTICAL_REGISTRY[v.verticalType];
            return {
              storeId: store.id,
              verticalType: v.verticalType,
              verticalSubType: v.verticalSubType ?? null,
              kycStatus: VERIFICATION_STATUSES.PENDING,
              operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
              capabilities: [...def.defaultCapabilities],
              schemaVersion: def.schemaVersion,
            };
          }),
        );
      }

      await tx.insert(merchantMembers).values({
        merchantAccountId: merchant.id,
        userId: identity.userId,
        role: MERCHANT_ROLES.BUSINESS_OWNER,
        brandId: brand?.id ?? null,
        storeId: null,
        status: 'active',
      });

      await tx
        .insert(userAppAccess)
        .values({
          userId: identity.userId,
          appId: APP_IDS.MERCHANT,
          status: 'active',
          onboardingCompleted: true,
        })
        .onConflictDoUpdate({
          target: [userAppAccess.userId, userAppAccess.appId],
          set: { status: 'active', onboardingCompleted: true },
        });

      return { merchant, brand, store };
    });
  }

  async listMerchantStores(identity: AuthenticatedIdentity, merchantId: string) {
    assertMerchantAccess(identity, merchantId, 'merchant:read');
    const db = getDb();
    const allStores = await db
      .select()
      .from(stores)
      .where(eq(stores.merchantAccountId, merchantId));

    const memberships = identity.merchantMemberships.filter(
      (m) => m.merchantAccountId === merchantId,
    );
    const hasOrgWideAccess = memberships.some((m) => !m.storeId && !m.brandId);
    if (hasOrgWideAccess) {
      return allStores;
    }
    const allowedStoreIds = new Set(memberships.map((m) => m.storeId).filter(Boolean));
    const allowedBrandIds = new Set(memberships.map((m) => m.brandId).filter(Boolean));
    return allStores.filter(
      (s) => allowedStoreIds.has(s.id) || (s.brandId ? allowedBrandIds.has(s.brandId) : false),
    );
  }

  async createBrand(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: z.infer<typeof createBrandSchema>,
  ) {
    assertMerchantAccess(identity, merchantId, 'brand:manage');
    const db = getDb();
    const [brand] = await db
      .insert(brands)
      .values({
        merchantAccountId: merchantId,
        name: body.name,
        slug: `${slugify(body.name)}-${Date.now().toString(36)}`,
        description: body.description ?? null,
        logoUrl: body.logoUrl ?? null,
        coverImageUrl: body.coverImageUrl ?? null,
      })
      .returning();
    return brand;
  }

  async createStore(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: z.infer<typeof createStoreSchema>,
  ) {
    if (!body.imageUrl?.trim() || !body.coverImageUrl?.trim()) {
      throw new BadRequestException(
        'Shop profile image (imageUrl) and cover image (coverImageUrl) are required',
      );
    }
    assertMerchantAccess(identity, merchantId, 'store:create', {
      brandId: body.brandId ?? null,
    });
    const db = getDb();
    if (body.brandId) {
      const [brand] = await db
        .select({ id: brands.id })
        .from(brands)
        .where(and(eq(brands.id, body.brandId), eq(brands.merchantAccountId, merchantId)))
        .limit(1);
      if (!brand) {
        throw new NotFoundException('Brand not found for this merchant account');
      }
    }
    return db.transaction(async (tx) => {
      const [store] = await tx
        .insert(stores)
        .values({
          merchantAccountId: merchantId,
          brandId: body.brandId ?? null,
          name: body.name,
          slug: `${slugify(body.name)}-${Date.now().toString(36)}`,
          description: body.description ?? null,
          coverImageUrl: body.coverImageUrl.trim(),
          phone: body.phone ?? null,
          serviceRadiusKm: body.serviceRadiusKm,
          preparationTimeMinutes: body.preparationTimeMinutes,
          verificationStatus: 'pending',
          isDiscoverable: false,
        })
        .returning();

      await tx.insert(storeLocations).values({
        storeId: store.id,
        addressLine1: body.addressLine1,
        city: body.city,
        state: body.state,
        postalCode: body.postalCode,
        latitude: body.latitude,
        longitude: body.longitude,
      });

      const storeVerticalSelections =
        body.verticals && body.verticals.length > 0 ? body.verticals : [];
      if (storeVerticalSelections.length > 0) {
        const uniqueVerticals = Array.from(
          new Map(storeVerticalSelections.map((v) => [v.verticalType, v])).values(),
        );
        await tx.insert(storeVerticals).values(
          uniqueVerticals.map((v) => {
            const def = VERTICAL_REGISTRY[v.verticalType];
            return {
              storeId: store.id,
              verticalType: v.verticalType,
              verticalSubType: v.verticalSubType ?? null,
              kycStatus: VERIFICATION_STATUSES.PENDING,
              operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
              capabilities: [...def.defaultCapabilities],
              schemaVersion: def.schemaVersion,
            };
          }),
        );
      }

      return store;
    });
  }

  async inviteStaff(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: z.infer<typeof inviteMerchantMemberSchema>,
  ) {
    const db = getDb();
    if (body.brandId) {
      const [brand] = await db
        .select({ id: brands.id })
        .from(brands)
        .where(and(eq(brands.id, body.brandId), eq(brands.merchantAccountId, merchantId)))
        .limit(1);
      if (!brand) {
        throw new NotFoundException('Brand not found for this merchant account');
      }
    }
    if (body.storeId) {
      const [store] = await db
        .select({ id: stores.id, brandId: stores.brandId })
        .from(stores)
        .where(and(eq(stores.id, body.storeId), eq(stores.merchantAccountId, merchantId)))
        .limit(1);
      if (!store) {
        throw new NotFoundException('Store not found for this merchant account');
      }
      if (body.brandId && store.brandId !== body.brandId) {
        throw new BadRequestException('The selected store does not belong to the selected brand');
      }
    }
    assertMerchantAccess(identity, merchantId, 'staff:manage', {
      storeId: body.storeId ?? null,
      brandId: body.brandId ?? null,
    });
    const [inv] = await db
      .insert(merchantInvitations)
      .values({
        merchantAccountId: merchantId,
        phoneNumber: body.phoneNumber,
        name: body.name,
        role: body.role,
        brandId: body.brandId ?? null,
        storeId: body.storeId ?? null,
        verticalScopes: body.verticalScopes ?? [],
        invitedBy: identity.userId,
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
      })
      .returning();

    await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.SMS,
      templateKey: 'merchant_staff_invitation',
      recipient: body.phoneNumber,
      body: `Hi ${body.name}, you have been invited to join AllGo Merchant as ${body.role}. Use invitation token: ${inv.id}`,
      metadata: { invitationId: inv.id, merchantAccountId: merchantId },
    });

    return inv;
  }

  async acceptInvitation(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof acceptInvitationSchema>,
  ) {
    const db = getDb();
    const [inv] = await db
      .select()
      .from(merchantInvitations)
      .where(and(eq(merchantInvitations.id, body.token), eq(merchantInvitations.status, 'pending')))
      .limit(1);

    if (!inv) {
      throw new NotFoundException('Invitation not found or already used');
    }
    if (inv.expiresAt < new Date()) {
      throw new BadRequestException('Invitation has expired');
    }

    if (
      !identity.phoneNumber ||
      normalizePhone(inv.phoneNumber) !== normalizePhone(identity.phoneNumber)
    ) {
      throw new ForbiddenException('This invitation was issued for a different phone number');
    }

    await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(merchantInvitations)
        .set({ status: 'accepted' })
        .where(and(eq(merchantInvitations.id, inv.id), eq(merchantInvitations.status, 'pending')))
        .returning();

      if (!claimed) {
        throw new BadRequestException('Invitation has already been accepted');
      }

      await tx
        .insert(merchantMembers)
        .values({
          merchantAccountId: inv.merchantAccountId,
          userId: identity.userId,
          role: inv.role,
          brandId: inv.brandId,
          storeId: inv.storeId,
          verticalScopes: Array.isArray(inv.verticalScopes) ? inv.verticalScopes : [],
          status: 'active',
        })
        .onConflictDoUpdate({
          target: [
            merchantMembers.merchantAccountId,
            merchantMembers.userId,
            merchantMembers.storeId,
          ],
          set: {
            role: inv.role,
            verticalScopes: Array.isArray(inv.verticalScopes) ? inv.verticalScopes : [],
            status: 'active',
          },
        });

      await tx
        .insert(userAppAccess)
        .values({
          userId: identity.userId,
          appId: APP_IDS.MERCHANT,
          status: 'active',
          onboardingCompleted: true,
        })
        .onConflictDoUpdate({
          target: [userAppAccess.userId, userAppAccess.appId],
          set: { status: 'active', onboardingCompleted: true },
        });
    });

    return { accepted: true };
  }

  async uploadDocument(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: z.infer<typeof uploadMerchantDocumentSchema>,
  ) {
    assertMerchantAccess(identity, merchantId, 'compliance:submit');
    const db = getDb();
    const [doc] = await db
      .insert(merchantVerificationDocuments)
      .values({
        merchantAccountId: merchantId,
        storeVerticalId: body.storeVerticalId ?? null,
        documentType: body.documentType,
        documentNumber: body.documentNumber ?? null,
        documentUrl: body.documentUrl,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        status: 'pending',
      })
      .returning();
    return doc;
  }

  async getStudioBootstrap(identity: AuthenticatedIdentity): Promise<StudioBootstrapResponse> {
    const activeMemberships = identity.merchantMemberships.filter((m) => m.status === 'active');
    if (activeMemberships.length === 0) {
      return {
        activeMerchantAccountId: null,
        activeStoreId: null,
        stores: [],
        verticalScopes: [],
      };
    }

    const db = getDb();
    const merchantAccountIds = Array.from(
      new Set(activeMemberships.map((m) => m.merchantAccountId)),
    );
    const allStores = await db
      .select()
      .from(stores)
      .where(inArray(stores.merchantAccountId, merchantAccountIds));

    const authorizedStores = allStores.filter((s) => {
      const memberships = activeMemberships.filter(
        (m) => m.merchantAccountId === s.merchantAccountId,
      );
      const hasOrgWideAccess = memberships.some((m) => !m.storeId && !m.brandId);
      if (hasOrgWideAccess) return true;
      return memberships.some(
        (m) => m.storeId === s.id || (Boolean(s.brandId) && m.brandId === s.brandId),
      );
    });

    const storeIds = authorizedStores.map((s) => s.id);
    const verticalRows =
      storeIds.length > 0
        ? await db.select().from(storeVerticals).where(inArray(storeVerticals.storeId, storeIds))
        : [];

    const verticalsByStore = new Map<string, StoreVerticalSummary[]>();
    for (const row of verticalRows) {
      const summary: StoreVerticalSummary = {
        id: row.id,
        storeId: row.storeId,
        verticalType: row.verticalType as MerchantVertical,
        verticalSubType: (row.verticalSubType as MerchantVerticalSubType | null) ?? null,
        kycStatus: row.kycStatus as VerificationStatus,
        operationalStatus: row.operationalStatus as VerticalOperationalStatus,
        operatingHours:
          row.operatingHours && typeof row.operatingHours === 'object' ? row.operatingHours : {},
        capabilities: Array.isArray(row.capabilities) ? row.capabilities : [],
        schemaVersion: row.schemaVersion,
        rejectionReason: row.rejectionReason ?? null,
        expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
      };
      const existing = verticalsByStore.get(row.storeId) ?? [];
      existing.push(summary);
      verticalsByStore.set(row.storeId, existing);
    }

    const studioStores: StudioStoreSummary[] = authorizedStores.map((s) => {
      const storeMemberships = activeMemberships.filter(
        (m) =>
          m.merchantAccountId === s.merchantAccountId &&
          (!m.storeId || m.storeId === s.id) &&
          (!m.brandId || m.brandId === s.brandId),
      );
      const hasUnrestrictedScope = storeMemberships.some(
        (m) =>
          m.role === MERCHANT_ROLES.BUSINESS_OWNER ||
          !Array.isArray(m.verticalScopes) ||
          m.verticalScopes.length === 0,
      );
      const mergedScopes = hasUnrestrictedScope
        ? null
        : Array.from(new Set(storeMemberships.flatMap((m) => m.verticalScopes ?? [])));

      const verticals = verticalsByStore.get(s.id) ?? [];
      const approvedVerticals = verticals
        .filter((v) => v.kycStatus === VERIFICATION_STATUSES.APPROVED)
        .map((v) => v.verticalType);
      const pendingVerticals = verticals
        .filter((v) => v.kycStatus !== VERIFICATION_STATUSES.APPROVED)
        .map((v) => v.verticalType);
      const accessibleApprovedVerticals = resolveAccessibleApprovedVerticals(
        approvedVerticals,
        mergedScopes,
      );
      const modeResult = resolveDashboardMode(accessibleApprovedVerticals);
      const capabilities = Array.from(
        new Set(
          verticals
            .filter((v) => accessibleApprovedVerticals.includes(v.verticalType))
            .flatMap((v) => v.capabilities),
        ),
      );

      return {
        id: s.id,
        merchantAccountId: s.merchantAccountId,
        brandId: s.brandId ?? null,
        name: s.name,
        isOpen: s.isOpen,
        verificationStatus: s.verificationStatus as VerificationStatus,
        verticals,
        approvedVerticals,
        pendingVerticals,
        accessibleApprovedVerticals,
        dashboardMode: modeResult.mode,
        capabilities,
      };
    });

    const primaryMembership = activeMemberships[0];
    const primaryScopes = Array.isArray(primaryMembership?.verticalScopes)
      ? primaryMembership.verticalScopes
      : [];

    return {
      activeMerchantAccountId: primaryMembership?.merchantAccountId ?? null,
      activeStoreId: studioStores[0]?.id ?? null,
      stores: studioStores,
      verticalScopes: primaryScopes,
    };
  }

  async updateStoreVerticalStatus(
    identity: AuthenticatedIdentity,
    storeId: string,
    vertical: MerchantVertical,
    body: z.infer<typeof updateStoreVerticalStatusSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'store:manage', {
      storeId: store.id,
      brandId: store.brandId,
      vertical,
    });

    const [existingVertical] = await db
      .select()
      .from(storeVerticals)
      .where(and(eq(storeVerticals.storeId, storeId), eq(storeVerticals.verticalType, vertical)))
      .limit(1);

    if (!existingVertical) {
      throw new NotFoundException(`Vertical "${vertical}" is not enabled for this store`);
    }

    if (
      (body.operationalStatus === VERTICAL_OPERATIONAL_STATUSES.ONLINE ||
        body.operationalStatus === VERTICAL_OPERATIONAL_STATUSES.BUSY) &&
      existingVertical.kycStatus !== VERIFICATION_STATUSES.APPROVED
    ) {
      throw new ForbiddenException(
        `Vertical "${vertical}" must pass mandatory KYC verification before going online`,
      );
    }

    const [updated] = await db
      .update(storeVerticals)
      .set({
        operationalStatus: body.operationalStatus,
        ...(body.operatingHours !== undefined ? { operatingHours: body.operatingHours } : {}),
      })
      .where(eq(storeVerticals.id, existingVertical.id))
      .returning();

    this.realtime.emitToUser({
      userId: identity.userId,
      appId: APP_IDS.MERCHANT,
      eventType: 'store.vertical_status_changed',
      title: `${VERTICAL_REGISTRY[vertical].shortLabel} Status Updated`,
      body: `${store.name} (${VERTICAL_REGISTRY[vertical].shortLabel}) is now ${updated.operationalStatus}.`,
      payload: {
        storeId: store.id,
        verticalType: vertical,
        operationalStatus: updated.operationalStatus,
      },
    });

    return updated;
  }

  async submitStoreVerticalKyc(
    identity: AuthenticatedIdentity,
    storeId: string,
    vertical: MerchantVertical,
    body: z.infer<typeof submitStoreVerticalKycSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'compliance:submit', {
      storeId: store.id,
      brandId: store.brandId,
    });

    const def = VERTICAL_REGISTRY[vertical];
    return db.transaction(async (tx) => {
      const [verticalRecord] = await tx
        .insert(storeVerticals)
        .values({
          storeId,
          verticalType: vertical,
          verticalSubType: body.verticalSubType ?? null,
          kycStatus: VERIFICATION_STATUSES.PENDING,
          operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
          capabilities: [...def.defaultCapabilities],
          schemaVersion: def.schemaVersion,
        })
        .onConflictDoUpdate({
          target: [storeVerticals.storeId, storeVerticals.verticalType],
          set: {
            ...(body.verticalSubType !== undefined
              ? { verticalSubType: body.verticalSubType }
              : {}),
            kycStatus: VERIFICATION_STATUSES.PENDING,
            operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
            rejectionReason: null,
          },
        })
        .returning();

      const insertedDocs = await tx
        .insert(merchantVerificationDocuments)
        .values(
          body.documents.map((doc) => ({
            merchantAccountId: store.merchantAccountId,
            storeVerticalId: verticalRecord.id,
            documentType: doc.documentType,
            documentNumber: doc.documentNumber ?? null,
            documentUrl: doc.documentUrl,
            expiresAt: doc.expiresAt ? new Date(doc.expiresAt) : null,
            status: 'pending',
          })),
        )
        .returning();

      return { vertical: verticalRecord, documents: insertedDocs };
    });
  }

  async upsertBusinessHours(
    identity: AuthenticatedIdentity,
    storeId: string,
    body: z.infer<typeof upsertBusinessHoursSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'store:manage', {
      storeId: store.id,
      brandId: store.brandId,
    });

    return db.transaction(async (tx) => {
      await body.hours.reduce<Promise<void>>(
        async (
          previous,
          h: {
            dayOfWeek: number;
            openTime: string;
            closeTime: string;
            isClosed: boolean;
          },
        ) => {
          await previous;
          await tx
            .insert(businessHours)
            .values({
              storeId,
              dayOfWeek: h.dayOfWeek,
              openTime: h.openTime,
              closeTime: h.closeTime,
              isClosed: h.isClosed,
            })
            .onConflictDoUpdate({
              target: [businessHours.storeId, businessHours.dayOfWeek],
              set: {
                openTime: h.openTime,
                closeTime: h.closeTime,
                isClosed: h.isClosed,
              },
            });
        },
        Promise.resolve(),
      );
      return tx.select().from(businessHours).where(eq(businessHours.storeId, storeId));
    });
  }

  async upsertServiceAreas(
    identity: AuthenticatedIdentity,
    storeId: string,
    body: z.infer<typeof upsertServiceAreasSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'store:manage', {
      storeId: store.id,
      brandId: store.brandId,
    });

    return db.transaction(async (tx) => {
      await tx.delete(serviceAreas).where(eq(serviceAreas.storeId, storeId));
      return tx
        .insert(serviceAreas)
        .values(
          body.areas.map(
            (area: {
              name: string;
              city: string;
              centerLatitude: number;
              centerLongitude: number;
              radiusKm: number;
              isActive: boolean;
            }) => ({
              storeId,
              name: area.name,
              city: area.city,
              centerLatitude: area.centerLatitude,
              centerLongitude: area.centerLongitude,
              radiusKm: area.radiusKm,
              isActive: area.isActive,
            }),
          ),
        )
        .returning();
    });
  }

  async createContent(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: z.infer<typeof createMerchantContentSchema>,
  ) {
    assertMerchantAccess(identity, merchantId, 'catalog:manage');
    const db = getDb();
    const [content] = await db
      .insert(merchantContent)
      .values({
        merchantAccountId: merchantId,
        title: body.title,
        body: body.body,
        mediaUrls: body.mediaUrls,
        isPublished: body.isPublished,
      })
      .returning();
    return content;
  }

  async toggleStoreStatus(
    identity: AuthenticatedIdentity,
    storeId: string,
    body: {
      isOpen?: boolean;
      busyDelayMinutes?: number;
      preparationTimeMinutes?: number;
      packagingFee?: number;
    },
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'store:manage', {
      storeId: store.id,
      brandId: store.brandId,
    });

    if (body.isOpen === true && store.verificationStatus !== 'approved') {
      throw new ForbiddenException('Store must be approved by admin before opening for orders');
    }

    const updates: Partial<typeof stores.$inferInsert> = {
      ...(body.isOpen !== undefined ? { isOpen: body.isOpen } : {}),
      ...(body.busyDelayMinutes !== undefined ? { busyDelayMinutes: body.busyDelayMinutes } : {}),
      ...(body.preparationTimeMinutes !== undefined
        ? { preparationTimeMinutes: body.preparationTimeMinutes }
        : {}),
      ...(body.packagingFee !== undefined ? { packagingFee: body.packagingFee.toFixed(2) } : {}),
    };

    if (Object.keys(updates).length === 0) {
      return store;
    }

    const [updated] = await db
      .update(stores)
      .set(updates)
      .where(eq(stores.id, storeId))
      .returning();

    this.realtime.emitToUser({
      userId: identity.userId,
      appId: APP_IDS.MERCHANT,
      eventType: 'store.status_changed',
      title: updated.isOpen ? 'Store Updated' : 'Store Closed',
      body:
        body.busyDelayMinutes !== undefined && body.busyDelayMinutes > 0
          ? `${updated.name} kitchen busy mode active (+${body.busyDelayMinutes} min).`
          : `${updated.name} is now ${updated.isOpen ? 'open' : 'closed'} for orders.`,
      payload: {
        storeId: updated.id,
        isOpen: updated.isOpen,
        busyDelayMinutes: updated.busyDelayMinutes,
      },
    });

    return updated;
  }
}
