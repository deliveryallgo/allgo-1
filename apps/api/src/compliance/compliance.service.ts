import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  auditLogs,
  consents,
  customerActivity,
  customerProfiles,
  desc,
  eq,
  getDb,
  inArray,
  isNull,
  kycDocuments,
  kycRequirements,
  lt,
  merchantLegal,
  or,
  partnerPersonal,
  partnerVehicles,
  payoutAccounts,
  sql,
  stores,
} from '@org/database';
import {
  assertMerchantAccess,
  assertPartnerOwnership,
  assertPlatformPermission,
  AuthorizationError,
  hasPlatformPermission,
} from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import {
  customerActivityQuerySchema,
  recordConsentSchema,
  reviewKycDocumentSchema,
  submitKycDocumentSchema,
  updateCustomerComplianceProfileSchema,
  upsertKycRequirementSchema,
  upsertMerchantLegalSchema,
  upsertPartnerPersonalSchema,
  upsertPayoutAccountSchema,
} from '@org/validation';
import { z } from 'zod';
import { encryptKycNumber } from './kyc-crypto.js';

function isAtLeast18YearsOld(isoDate: string): boolean {
  const dob = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dob.getTime())) return false;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age--;
  }
  return age >= 18;
}

function toSafeKycDocumentView(row: {
  id: string;
  subjectType: string;
  subjectId: string;
  docType: string;
  numberLast4: string | null;
  fileKey: string | null;
  verifyMethod: string | null;
  verifyRef: string | null;
  status: string;
  validUntil: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    docType: row.docType,
    numberLast4: row.numberLast4,
    hasFile: Boolean(row.fileKey),
    verifyMethod: row.verifyMethod,
    verifyRef: row.verifyRef,
    status: row.status,
    validUntil: row.validUntil,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class ComplianceService {
  // ---------------- DPDP Consents ----------------

  async listMyConsents(identity: AuthenticatedIdentity) {
    const db = getDb();
    return db
      .select()
      .from(consents)
      .where(eq(consents.userId, identity.userId))
      .orderBy(desc(consents.givenAt));
  }

  async recordConsent(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof recordConsentSchema>,
  ) {
    const db = getDb();
    const [created] = await db
      .insert(consents)
      .values({
        userId: identity.userId,
        purpose: body.purpose,
        noticeVersion: body.noticeVersion,
      })
      .returning();
    return created;
  }

  async withdrawConsent(identity: AuthenticatedIdentity, consentId: string) {
    const db = getDb();
    const [updated] = await db
      .update(consents)
      .set({ withdrawnAt: new Date() })
      .where(
        and(
          eq(consents.id, consentId),
          eq(consents.userId, identity.userId),
          isNull(consents.withdrawnAt),
        ),
      )
      .returning();
    if (!updated) {
      throw new NotFoundException('Active consent record not found');
    }
    return updated;
  }

  // ---------------- Customer Profile Extras ----------------

  async updateCustomerComplianceProfile(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof updateCustomerComplianceProfileSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const patch: Record<string, unknown> = {};
    if (body.adultConfirmed === true) patch['adultConfirmedAt'] = new Date();
    if (body.language !== undefined) patch['language'] = body.language;
    if (body.emergencyName !== undefined) patch['emergencyName'] = body.emergencyName;
    if (body.emergencyPhone !== undefined) patch['emergencyPhone'] = body.emergencyPhone;

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('No profile fields provided to update');
    }

    const [updated] = await db
      .update(customerProfiles)
      .set(patch)
      .where(eq(customerProfiles.id, identity.customerProfile.id))
      .returning();
    return updated;
  }

  // ---------------- Partner Personal & Welfare ----------------

  async getPartnerPersonal(identity: AuthenticatedIdentity) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [row] = await db
      .select()
      .from(partnerPersonal)
      .where(eq(partnerPersonal.partnerId, identity.mobilityPartner.id))
      .limit(1);
    return row ?? null;
  }

  async upsertPartnerPersonal(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof upsertPartnerPersonalSchema>,
  ) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    if (!isAtLeast18YearsOld(body.dateOfBirth)) {
      throw new BadRequestException('Partners must be at least 18 years old');
    }
    const partnerId = identity.mobilityPartner.id;
    const db = getDb();
    const values = {
      partnerId,
      dateOfBirth: body.dateOfBirth,
      gender: body.gender ?? null,
      alternatePhone: body.alternatePhone ?? null,
      currentAddress: body.currentAddress,
      permanentAddress: body.permanentAddress ?? null,
      languages: body.languages ?? null,
      emergencyName: body.emergencyName,
      emergencyPhone: body.emergencyPhone,
      bloodGroup: body.bloodGroup ?? null,
      nomineeName: body.nomineeName ?? null,
      nomineeRelation: body.nomineeRelation ?? null,
      eshramUan: body.eshramUan ?? null,
    };

    const [saved] = await db
      .insert(partnerPersonal)
      .values(values)
      .onConflictDoUpdate({
        target: partnerPersonal.partnerId,
        set: {
          dateOfBirth: values.dateOfBirth,
          gender: values.gender,
          alternatePhone: values.alternatePhone,
          currentAddress: values.currentAddress,
          permanentAddress: values.permanentAddress,
          languages: values.languages,
          emergencyName: values.emergencyName,
          emergencyPhone: values.emergencyPhone,
          bloodGroup: values.bloodGroup,
          nomineeName: values.nomineeName,
          nomineeRelation: values.nomineeRelation,
          eshramUan: values.eshramUan,
        },
      })
      .returning();
    return saved;
  }

  // ---------------- Merchant Legal & Agreement ----------------

  async getMerchantLegal(identity: AuthenticatedIdentity, merchantId: string) {
    assertMerchantAccess(identity, merchantId, 'merchant:read', { allowUnverified: true });
    const db = getDb();
    const [row] = await db
      .select()
      .from(merchantLegal)
      .where(eq(merchantLegal.merchantAccountId, merchantId))
      .limit(1);
    return row ?? null;
  }

  async upsertMerchantLegal(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: z.infer<typeof upsertMerchantLegalSchema>,
  ) {
    assertMerchantAccess(identity, merchantId, 'compliance:submit', { allowUnverified: true });
    const db = getDb();
    const acceptedAt = body.agreementAccepted ? new Date() : null;
    const [saved] = await db
      .insert(merchantLegal)
      .values({
        merchantAccountId: merchantId,
        legalName: body.legalName,
        constitution: body.constitution,
        registeredAddress: body.registeredAddress,
        ownerName: body.ownerName,
        ownerPhone: body.ownerPhone,
        ownerEmail: body.ownerEmail ?? null,
        agreementVersion: body.agreementVersion ?? null,
        agreementAcceptedAt: acceptedAt,
      })
      .onConflictDoUpdate({
        target: merchantLegal.merchantAccountId,
        set: {
          legalName: body.legalName,
          constitution: body.constitution,
          registeredAddress: body.registeredAddress,
          ownerName: body.ownerName,
          ownerPhone: body.ownerPhone,
          ownerEmail: body.ownerEmail ?? null,
          agreementVersion: body.agreementVersion ?? null,
          ...(acceptedAt ? { agreementAcceptedAt: acceptedAt } : {}),
        },
      })
      .returning();
    return saved;
  }

  async updateMerchantCommission(
    identity: AuthenticatedIdentity,
    merchantId: string,
    commissionBps: number,
  ) {
    assertPlatformPermission(identity, 'finance:manage');
    const db = getDb();
    const [updated] = await db
      .update(merchantLegal)
      .set({ commissionBps })
      .where(eq(merchantLegal.merchantAccountId, merchantId))
      .returning();
    if (!updated) {
      throw new NotFoundException('Merchant legal profile not found');
    }
    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'merchant.commission.updated',
      resourceType: 'merchant_legal',
      resourceId: merchantId,
      metadata: { commissionBps },
    });
    return updated;
  }

  // ---------------- Payout Accounts ----------------

  private async assertPayoutAccess(
    identity: AuthenticatedIdentity,
    ownerType: 'merchant' | 'partner',
    ownerId: string,
    mode: 'read' | 'write',
  ): Promise<void> {
    if (identity.platformStaff?.status === 'active') {
      assertPlatformPermission(
        identity,
        ownerType === 'merchant' ? 'merchants:read' : 'partners:read',
      );
      return;
    }
    if (ownerType === 'merchant') {
      assertMerchantAccess(
        identity,
        ownerId,
        mode === 'write' ? 'compliance:submit' : 'settlements:read',
        { allowUnverified: true },
      );
      return;
    }
    assertPartnerOwnership(identity, ownerId);
  }

  async getPayoutAccount(
    identity: AuthenticatedIdentity,
    ownerType: 'merchant' | 'partner',
    ownerId: string,
  ) {
    await this.assertPayoutAccess(identity, ownerType, ownerId, 'read');
    const db = getDb();
    const [row] = await db
      .select()
      .from(payoutAccounts)
      .where(
        and(
          eq(payoutAccounts.ownerType, ownerType),
          eq(payoutAccounts.ownerId, ownerId),
          eq(payoutAccounts.isActive, true),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async upsertPayoutAccount(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof upsertPayoutAccountSchema>,
  ) {
    await this.assertPayoutAccess(identity, body.ownerType, body.ownerId, 'write');
    const db = getDb();
    return db.transaction(async (tx) => {
      await tx
        .update(payoutAccounts)
        .set({ isActive: false })
        .where(
          and(
            eq(payoutAccounts.ownerType, body.ownerType),
            eq(payoutAccounts.ownerId, body.ownerId),
            eq(payoutAccounts.isActive, true),
          ),
        );

      const [created] = await tx
        .insert(payoutAccounts)
        .values({
          ownerType: body.ownerType,
          ownerId: body.ownerId,
          holderName: body.holderName,
          ifsc: body.ifsc ?? null,
          accountLast4: body.accountLast4 ?? null,
          upiId: body.upiId ?? null,
          providerAccountRef: body.providerAccountRef ?? null,
          isActive: true,
        })
        .returning();
      return created;
    });
  }

  // ---------------- KYC Requirements & Documents ----------------

  async listKycRequirements(subjectType?: string, service?: string) {
    const db = getDb();
    const conditions = [];
    if (subjectType) conditions.push(eq(kycRequirements.subjectType, subjectType));
    if (service) conditions.push(eq(kycRequirements.service, service));
    return conditions.length > 0
      ? db.select().from(kycRequirements).where(and(...conditions))
      : db.select().from(kycRequirements);
  }

  async getMissingPartnerDocuments(identity: AuthenticatedIdentity) {
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const result = await db.execute(
      sql`SELECT service, subject, doc_type AS "docType" FROM missing_partner_documents(${identity.mobilityPartner.id}::uuid)`,
    );
    return {
      partnerId: identity.mobilityPartner.id,
      missing: result.rows,
    };
  }

  private async assertSubjectAccess(
    identity: AuthenticatedIdentity,
    subjectType: 'merchant' | 'store' | 'partner' | 'vehicle',
    subjectId: string,
    mode: 'read' | 'write',
  ): Promise<void> {
    if (identity.platformStaff?.status === 'active') {
      assertPlatformPermission(
        identity,
        subjectType === 'merchant' || subjectType === 'store'
          ? 'merchants:verify'
          : 'partners:verify',
      );
      return;
    }

    const db = getDb();
    if (subjectType === 'merchant') {
      assertMerchantAccess(
        identity,
        subjectId,
        mode === 'write' ? 'compliance:submit' : 'merchant:read',
        { allowUnverified: true },
      );
      return;
    }
    if (subjectType === 'store') {
      const [store] = await db
        .select({ merchantAccountId: stores.merchantAccountId })
        .from(stores)
        .where(eq(stores.id, subjectId))
        .limit(1);
      if (!store) throw new NotFoundException('Store not found');
      assertMerchantAccess(
        identity,
        store.merchantAccountId,
        mode === 'write' ? 'compliance:submit' : 'merchant:read',
        { storeId: subjectId, allowUnverified: true },
      );
      return;
    }
    if (subjectType === 'partner') {
      assertPartnerOwnership(identity, subjectId);
      return;
    }
    const [vehicle] = await db
      .select({ partnerId: partnerVehicles.partnerId })
      .from(partnerVehicles)
      .where(eq(partnerVehicles.id, subjectId))
      .limit(1);
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    assertPartnerOwnership(identity, vehicle.partnerId);
  }

  async submitKycDocument(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof submitKycDocumentSchema>,
  ) {
    if (body.docType === 'aadhaar' && (body.documentNumber || body.fileKey)) {
      throw new BadRequestException(
        'Aadhaar numbers and copies must not be stored. Submit verification result only.',
      );
    }
    await this.assertSubjectAccess(identity, body.subjectType, body.subjectId, 'write');

    const encrypted =
      body.docType !== 'aadhaar' && body.documentNumber
        ? encryptKycNumber(body.documentNumber)
        : null;

    const db = getDb();
    const [created] = await db
      .insert(kycDocuments)
      .values({
        subjectType: body.subjectType,
        subjectId: body.subjectId,
        docType: body.docType,
        numberEncrypted: encrypted?.encrypted ?? null,
        numberLast4: encrypted?.last4 ?? null,
        fileKey: body.docType === 'aadhaar' ? null : (body.fileKey ?? null),
        verifyMethod: body.verifyMethod ?? null,
        verifyRef: body.verifyRef ?? null,
        status: 'uploaded',
        validUntil: body.validUntil ?? null,
      })
      .returning();

    return toSafeKycDocumentView(created);
  }

  async listKycDocumentsForSubject(
    identity: AuthenticatedIdentity,
    subjectType: 'merchant' | 'store' | 'partner' | 'vehicle',
    subjectId: string,
  ) {
    await this.assertSubjectAccess(identity, subjectType, subjectId, 'read');
    const db = getDb();
    const rows = await db
      .select()
      .from(kycDocuments)
      .where(
        and(eq(kycDocuments.subjectType, subjectType), eq(kycDocuments.subjectId, subjectId)),
      )
      .orderBy(desc(kycDocuments.createdAt));

    return rows.map(toSafeKycDocumentView);
  }

  // ---------------- Admin KYC Review ----------------

  async listAdminKycDocuments(
    identity: AuthenticatedIdentity,
    filters: {
      status?: string;
      subjectType?: string;
      docType?: string;
      limit?: string | number;
      offset?: string | number;
    },
  ) {
    if (!identity.platformStaff || identity.platformStaff.status !== 'active') {
      throw new ForbiddenException('Admin staff access required');
    }
    const role = identity.platformStaff.role;
    const canVerifyMerchants = hasPlatformPermission(role, 'merchants:verify');
    const canVerifyPartners = hasPlatformPermission(role, 'partners:verify');

    if (filters.subjectType === 'merchant' || filters.subjectType === 'store') {
      assertPlatformPermission(identity, 'merchants:verify');
    } else if (filters.subjectType === 'partner' || filters.subjectType === 'vehicle') {
      assertPlatformPermission(identity, 'partners:verify');
    } else if (!canVerifyMerchants && !canVerifyPartners) {
      throw new AuthorizationError('Missing platform permission: merchants:verify or partners:verify');
    }

    const parsedLimit = Math.min(200, Math.max(1, Number(filters.limit) || 50));
    const parsedOffset = Math.max(0, Number(filters.offset) || 0);

    const db = getDb();
    const conditions = [];
    if (filters.status) conditions.push(eq(kycDocuments.status, filters.status));
    if (filters.subjectType) {
      conditions.push(eq(kycDocuments.subjectType, filters.subjectType));
    } else if (canVerifyMerchants && !canVerifyPartners) {
      conditions.push(inArray(kycDocuments.subjectType, ['merchant', 'store']));
    } else if (canVerifyPartners && !canVerifyMerchants) {
      conditions.push(inArray(kycDocuments.subjectType, ['partner', 'vehicle']));
    }
    if (filters.docType) conditions.push(eq(kycDocuments.docType, filters.docType));

    const rows = await (conditions.length > 0
      ? db.select().from(kycDocuments).where(and(...conditions))
      : db.select().from(kycDocuments)
    )
      .orderBy(desc(kycDocuments.createdAt))
      .limit(parsedLimit)
      .offset(parsedOffset);

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'kyc.queue.view',
      resourceType: 'kyc_documents',
      metadata: {
        filters: {
          status: filters.status ?? null,
          subjectType: filters.subjectType ?? null,
          docType: filters.docType ?? null,
          limit: parsedLimit,
          offset: parsedOffset,
        },
        count: rows.length,
      },
    });

    return rows.map(toSafeKycDocumentView);
  }

  async reviewKycDocument(
    identity: AuthenticatedIdentity,
    docId: string,
    body: z.infer<typeof reviewKycDocumentSchema>,
  ) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(kycDocuments)
      .where(eq(kycDocuments.id, docId))
      .limit(1);
    if (!existing) {
      throw new NotFoundException('KYC document not found');
    }

    assertPlatformPermission(
      identity,
      existing.subjectType === 'merchant' || existing.subjectType === 'store'
        ? 'merchants:verify'
        : 'partners:verify',
    );

    const [updated] = await db
      .update(kycDocuments)
      .set({
        status: body.status,
        ...(body.validUntil !== undefined ? { validUntil: body.validUntil } : {}),
        verifiedBy: identity.userId,
        verifiedAt: new Date(),
      })
      .where(eq(kycDocuments.id, docId))
      .returning();

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: `kyc.document.${body.status}`,
      resourceType: 'kyc_documents',
      resourceId: docId,
      metadata: {
        subjectType: existing.subjectType,
        subjectId: existing.subjectId,
        docType: existing.docType,
        notes: body.notes ?? null,
      },
    });

    return toSafeKycDocumentView(updated);
  }

  async upsertKycRequirement(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof upsertKycRequirementSchema>,
  ) {
    assertPlatformPermission(identity, 'settings:manage');
    const db = getDb();
    const [saved] = await db
      .insert(kycRequirements)
      .values({
        subjectType: body.subjectType,
        service: body.service,
        docType: body.docType,
        motorOnly: body.motorOnly,
      })
      .onConflictDoUpdate({
        target: [kycRequirements.subjectType, kycRequirements.service, kycRequirements.docType],
        set: { motorOnly: body.motorOnly },
      })
      .returning();

    await db.insert(auditLogs).values({
      actorUserId: identity.userId,
      action: 'kyc.requirement.upsert',
      resourceType: 'kyc_requirements',
      metadata: body,
    });

    return saved;
  }

  // ---------------- Unified Customer Activity History ----------------

  async listMyActivity(
    identity: AuthenticatedIdentity,
    query: z.infer<typeof customerActivityQuerySchema>,
  ) {
    if (!identity.customerProfile) {
      return { items: [], nextCursor: null };
    }
    const db = getDb();
    const conditions = [eq(customerActivity.customerId, identity.customerProfile.id)];
    if (query.activityType) {
      conditions.push(eq(customerActivity.activityType, query.activityType));
    }
    if (query.cursorCreatedAt && query.cursorSourceId) {
      const cursorDate = new Date(query.cursorCreatedAt);
      conditions.push(
        or(
          lt(customerActivity.createdAt, cursorDate),
          and(
            eq(customerActivity.createdAt, cursorDate),
            lt(customerActivity.sourceId, query.cursorSourceId),
          ),
        )!,
      );
    }

    const rows = await db
      .select()
      .from(customerActivity)
      .where(and(...conditions))
      .orderBy(desc(customerActivity.createdAt), desc(customerActivity.sourceId))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      nextCursor:
        hasMore && last
          ? {
              cursorCreatedAt: last.createdAt.toISOString(),
              cursorSourceId: last.sourceId,
            }
          : null,
    };
  }
}
