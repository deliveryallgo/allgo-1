import type {
  AccountStatus,
  AppId,
  MerchantBusinessType,
  MerchantRole,
  MerchantVertical,
  PartnerCapability,
  PlatformRole,
  VerificationStatus,
} from '@org/constants';
import { getDb, sql } from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { isPlaceholderEmail } from '@org/utils';
import { initAuthServer } from './server.js';

const IDENTITY_CACHE_TTL_MS = 20_000;
const IDENTITY_CACHE_MAX_ENTRIES = 2_000;

interface CachedIdentityEnrichment {
  expiresAt: number;
  userId: string;
  sessionAppId: AppId | null;
  appAccess: AuthenticatedIdentity['appAccess'];
  platformStaff: AuthenticatedIdentity['platformStaff'];
  customerProfile: AuthenticatedIdentity['customerProfile'];
  merchantMemberships: AuthenticatedIdentity['merchantMemberships'];
  mobilityPartner: AuthenticatedIdentity['mobilityPartner'];
}

const identityCache = new Map<string, CachedIdentityEnrichment>();
const userToSessionKeys = new Map<string, Set<string>>();

export function invalidateIdentityCache(sessionId?: string): void {
  if (!sessionId) {
    identityCache.clear();
    userToSessionKeys.clear();
    return;
  }
  const existing = identityCache.get(sessionId);
  identityCache.delete(sessionId);
  if (existing) {
    const keys = userToSessionKeys.get(existing.userId);
    if (keys) {
      keys.delete(sessionId);
      if (keys.size === 0) {
        userToSessionKeys.delete(existing.userId);
      }
    }
  }
}

export function invalidateUserIdentityCache(userId: string): void {
  const keys = userToSessionKeys.get(userId);
  if (!keys) return;
  for (const sessionId of keys) {
    identityCache.delete(sessionId);
  }
  userToSessionKeys.delete(userId);
}

function getCachedEnrichment(sessionId: string): CachedIdentityEnrichment | null {
  const entry = identityCache.get(sessionId);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    invalidateIdentityCache(sessionId);
    return null;
  }
  return entry;
}

function setCachedEnrichment(sessionId: string, entry: CachedIdentityEnrichment): void {
  if (identityCache.size >= IDENTITY_CACHE_MAX_ENTRIES) {
    const oldestKey = identityCache.keys().next().value;
    if (oldestKey !== undefined) {
      invalidateIdentityCache(oldestKey);
    }
  }
  identityCache.set(sessionId, entry);
  let keys = userToSessionKeys.get(entry.userId);
  if (!keys) {
    keys = new Set<string>();
    userToSessionKeys.set(entry.userId, keys);
  }
  keys.add(sessionId);
}

interface ConsolidatedIdentityRow {
  session_app_id: string | null;
  app_access: Array<{
    appId: string;
    status: string;
    onboardingCompleted: boolean;
  }>;
  platform_staff: {
    id: string;
    role: string;
    department: string | null;
    status: string;
  } | null;
  customer_profile: {
    id: string;
    displayName: string;
    contactEmail: string | null;
    avatarUrl: string | null;
    defaultLatitude: number | null;
    defaultLongitude: number | null;
    status: string;
  } | null;
  merchant_memberships: Array<{
    id: string;
    merchantAccountId: string;
    merchantName: string;
    businessType: string;
    role: string;
    brandId: string | null;
    storeId: string | null;
    verticalScopes: unknown;
    status: string;
    verificationStatus: string;
  }>;
  mobility_partner: {
    id: string;
    fullName: string;
    verificationStatus: string;
    status: string;
    capabilities: string[];
    isOnline: boolean;
    activeCapability: string | null;
  } | null;
}

export async function resolveAuthenticatedIdentity(
  headers: Headers,
): Promise<AuthenticatedIdentity | null> {
  const auth = await initAuthServer();
  const sessionResult = await auth.api.getSession({ headers });
  if (!sessionResult?.user || !sessionResult.session) {
    return null;
  }

  const authUser = sessionResult.user;
  const sessionId = sessionResult.session.id;
  const isBanned = Boolean((authUser as { banned?: boolean | null }).banned);

  // Immediately bypass cache for banned users so revocation takes effect instantly
  let enrichment = isBanned ? null : getCachedEnrichment(sessionId);

  if (!enrichment) {
    const db = getDb();
    const result = await db.execute(sql`
      SELECT
        (
          SELECT ds.app_id
          FROM device_sessions ds
          WHERE ds.session_id = ${sessionId}
          LIMIT 1
        ) AS session_app_id,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'appId', uaa.app_id,
                'status', uaa.status,
                'onboardingCompleted', uaa.onboarding_completed
              )
            )
            FROM user_app_access uaa
            WHERE uaa.user_id = ${authUser.id}
          ),
          '[]'::json
        ) AS app_access,
        (
          SELECT json_build_object(
            'id', psp.id,
            'role', psp.role,
            'department', psp.department,
            'status', psp.status
          )
          FROM platform_staff_profiles psp
          WHERE psp.user_id = ${authUser.id}
          LIMIT 1
        ) AS platform_staff,
        (
          SELECT json_build_object(
            'id', cp.id,
            'displayName', cp.display_name,
            'contactEmail', cp.contact_email,
            'avatarUrl', cp.avatar_url,
            'defaultLatitude', cp.default_latitude,
            'defaultLongitude', cp.default_longitude,
            'status', cp.status
          )
          FROM customer_profiles cp
          WHERE cp.user_id = ${authUser.id}
          LIMIT 1
        ) AS customer_profile,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', mm.id,
                'merchantAccountId', mm.merchant_account_id,
                'merchantName', ma.business_name,
                'businessType', ma.business_type,
                'role', mm.role,
                'brandId', mm.brand_id,
                'storeId', mm.store_id,
                'verticalScopes', mm.vertical_scopes,
                'status', mm.status,
                'verificationStatus', ma.verification_status
              )
            )
            FROM merchant_members mm
            INNER JOIN merchant_accounts ma ON ma.id = mm.merchant_account_id
            WHERE mm.user_id = ${authUser.id}
          ),
          '[]'::json
        ) AS merchant_memberships,
        (
          SELECT json_build_object(
            'id', mpp.id,
            'fullName', mpp.full_name,
            'verificationStatus', mpp.verification_status,
            'status', mpp.status,
            'capabilities', COALESCE(
              (
                SELECT json_agg(psc.capability)
                FROM partner_service_capabilities psc
                WHERE psc.partner_id = mpp.id
              ),
              '[]'::json
            ),
            'isOnline', COALESCE(pa.is_online, false),
            'activeCapability', pa.active_capability
          )
          FROM mobility_partner_profiles mpp
          LEFT JOIN partner_availability pa ON pa.partner_id = mpp.id
          WHERE mpp.user_id = ${authUser.id}
          LIMIT 1
        ) AS mobility_partner
    `);

    const row = (result.rows[0] ?? {}) as unknown as ConsolidatedIdentityRow;

    enrichment = {
      expiresAt: Date.now() + IDENTITY_CACHE_TTL_MS,
      userId: authUser.id,
      sessionAppId: (row.session_app_id as AppId | null | undefined) ?? null,
      appAccess: (row.app_access ?? []).map((a) => ({
        appId: a.appId as AppId,
        status: a.status as AccountStatus,
        onboardingCompleted: Boolean(a.onboardingCompleted),
      })),
      platformStaff: row.platform_staff
        ? {
            id: row.platform_staff.id,
            role: row.platform_staff.role as PlatformRole,
            department: row.platform_staff.department,
            status: row.platform_staff.status as AccountStatus,
          }
        : null,
      customerProfile: row.customer_profile
        ? {
            id: row.customer_profile.id,
            displayName: row.customer_profile.displayName,
            contactEmail: row.customer_profile.contactEmail,
            avatarUrl: row.customer_profile.avatarUrl,
            defaultLatitude: row.customer_profile.defaultLatitude,
            defaultLongitude: row.customer_profile.defaultLongitude,
            status: row.customer_profile.status as AccountStatus,
          }
        : null,
      merchantMemberships: (row.merchant_memberships ?? []).map((m) => ({
        id: m.id,
        merchantAccountId: m.merchantAccountId,
        merchantName: m.merchantName,
        businessType: m.businessType as MerchantBusinessType,
        role: m.role as MerchantRole,
        brandId: m.brandId,
        storeId: m.storeId,
        verticalScopes: Array.isArray(m.verticalScopes)
          ? (m.verticalScopes as MerchantVertical[])
          : [],
        status: m.status as AccountStatus,
        verificationStatus: m.verificationStatus as VerificationStatus,
      })),
      mobilityPartner: row.mobility_partner
        ? {
            id: row.mobility_partner.id,
            fullName: row.mobility_partner.fullName,
            verificationStatus: row.mobility_partner.verificationStatus as VerificationStatus,
            status: row.mobility_partner.status as AccountStatus,
            capabilities: (row.mobility_partner.capabilities ?? []) as PartnerCapability[],
            isOnline: Boolean(row.mobility_partner.isOnline),
            activeCapability:
              (row.mobility_partner.activeCapability as PartnerCapability | null) ?? null,
          }
        : null,
    };

    if (!isBanned) {
      setCachedEnrichment(sessionId, enrichment);
    }
  }

  return {
    userId: authUser.id,
    sessionId,
    sessionAppId: enrichment.sessionAppId,
    name: authUser.name,
    email: authUser.email,
    isPlaceholderEmail: isPlaceholderEmail(authUser.email),
    phoneNumber: (authUser as { phoneNumber?: string | null }).phoneNumber ?? null,
    phoneNumberVerified: Boolean(
      (authUser as { phoneNumberVerified?: boolean | null }).phoneNumberVerified,
    ),
    role: (authUser as { role?: string | null }).role ?? null,
    avatarUrl:
      enrichment.customerProfile?.avatarUrl ??
      (authUser as { image?: string | null }).image ??
      null,
    banned: isBanned,
    appAccess: enrichment.appAccess,
    platformStaff: enrichment.platformStaff,
    customerProfile: enrichment.customerProfile,
    merchantMemberships: enrichment.merchantMemberships,
    mobilityPartner: enrichment.mobilityPartner,
  };
}
