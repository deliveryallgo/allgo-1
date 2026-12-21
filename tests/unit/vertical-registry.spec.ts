import {
  ALL_MERCHANT_VERTICALS,
  APP_IDS,
  FOOD_SUB_TYPES,
  GROCERY_SUB_TYPES,
  MERCHANT_BUSINESS_TYPES,
  MERCHANT_DOCUMENT_TYPES,
  MERCHANT_ROLES,
  MERCHANT_VERTICALS,
  ORDER_TYPES,
  PARTNER_CAPABILITIES,
  VERIFICATION_STATUSES,
} from '@org/constants';
import {
  VERTICAL_REGISTRY,
  inferDefaultVerticalsForBusinessType,
  mapOrderTypeToMerchantVertical,
  resolveAccessibleApprovedVerticals,
  resolveDashboardMode,
  resolveRequiredKycDocuments,
} from '@org/domain';
import { AuthorizationError, assertMerchantAccess } from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { describe, expect, it } from 'vitest';

function makeMerchantIdentity(
  overrides: Partial<AuthenticatedIdentity['merchantMemberships'][number]> = {},
): AuthenticatedIdentity {
  return {
    userId: 'user-1',
    sessionId: 'sess-1',
    name: 'Test Merchant',
    email: 'merchant@allgo.test',
    isPlaceholderEmail: false,
    phoneNumber: '+919876543210',
    phoneNumberVerified: true,
    role: 'merchant',
    banned: false,
    appAccess: [{ appId: APP_IDS.MERCHANT, status: 'active', onboardingCompleted: true }],
    platformStaff: null,
    customerProfile: null,
    merchantMemberships: [
      {
        id: 'mem-1',
        merchantAccountId: 'merch-1',
        merchantName: 'Test Store',
        businessType: MERCHANT_BUSINESS_TYPES.RESTAURANT,
        role: MERCHANT_ROLES.BUSINESS_OWNER,
        brandId: null,
        storeId: null,
        verticalScopes: [],
        status: 'active',
        verificationStatus: VERIFICATION_STATUSES.APPROVED,
        ...overrides,
      },
    ],
    mobilityPartner: null,
  };
}

describe('Vertical Registry & Studio Domain Rules', () => {
  it('defines complete data entries for food, grocery, laundry, and parcel (medicine deferred)', () => {
    expect(Object.keys(VERTICAL_REGISTRY).toSorted()).toEqual([
      MERCHANT_VERTICALS.FOOD,
      MERCHANT_VERTICALS.GROCERY,
      MERCHANT_VERTICALS.LAUNDRY,
      MERCHANT_VERTICALS.PARCEL,
    ]);
    expect(PARTNER_CAPABILITIES.PARCEL).toBe('parcel');
    expect(PARTNER_CAPABILITIES.RIDE).toBe('ride');
    expect(ORDER_TYPES.LAUNDRY).toBe('laundry');

    for (const code of ALL_MERCHANT_VERTICALS) {
      const vertical = VERTICAL_REGISTRY[code];
      expect(vertical.schemaVersion).toBe(1);
      expect(vertical.defaultCapabilities.length).toBeGreaterThan(0);
      expect(vertical.businessTypes.length).toBeGreaterThan(0);
      expect(vertical.dashboardKpis.length).toBeGreaterThan(0);
      expect(vertical.orderActions.length).toBeGreaterThan(0);
      expect(vertical.catalogFields.length).toBeGreaterThan(0);
    }

    const foodBiz = VERTICAL_REGISTRY.food.businessTypes.map((b) => b.value);
    expect(foodBiz).toContain(MERCHANT_BUSINESS_TYPES.RESTAURANT);
    expect(foodBiz).toContain(MERCHANT_BUSINESS_TYPES.HOME_KITCHEN);
    expect(foodBiz).not.toContain(MERCHANT_BUSINESS_TYPES.INDIVIDUAL_SELLER);

    for (const nonFood of [
      MERCHANT_VERTICALS.GROCERY,
      MERCHANT_VERTICALS.LAUNDRY,
      MERCHANT_VERTICALS.PARCEL,
    ]) {
      const bizValues = VERTICAL_REGISTRY[nonFood].businessTypes.map((b) => b.value);
      expect(bizValues).not.toContain(MERCHANT_BUSINESS_TYPES.RESTAURANT);
      expect(bizValues).not.toContain(MERCHANT_BUSINESS_TYPES.HOME_KITCHEN);
    }
  });

  it('infers default verticals from legacy business types', () => {
    expect(inferDefaultVerticalsForBusinessType(MERCHANT_BUSINESS_TYPES.HOME_KITCHEN)).toEqual([
      {
        verticalType: MERCHANT_VERTICALS.FOOD,
        verticalSubType: FOOD_SUB_TYPES.HOME_KITCHEN,
      },
    ]);
    expect(inferDefaultVerticalsForBusinessType(MERCHANT_BUSINESS_TYPES.RESTAURANT)).toEqual([
      {
        verticalType: MERCHANT_VERTICALS.FOOD,
        verticalSubType: FOOD_SUB_TYPES.RESTAURANT,
      },
    ]);
    expect(inferDefaultVerticalsForBusinessType(MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE)).toEqual(
      [
        {
          verticalType: MERCHANT_VERTICALS.GROCERY,
          verticalSubType: GROCERY_SUB_TYPES.SUPERMARKET,
        },
      ],
    );
  });

  it('deduplicates India KYC documents and enforces Home Kitchen & Grocery rules', () => {
    const homeKitchenDocs = resolveRequiredKycDocuments([
      { verticalType: MERCHANT_VERTICALS.FOOD, verticalSubType: FOOD_SUB_TYPES.HOME_KITCHEN },
    ]);
    const homeTypes = homeKitchenDocs.map((d) => d.documentType);
    expect(homeTypes).toContain(MERCHANT_DOCUMENT_TYPES.FSSAI);
    expect(homeTypes).toContain(MERCHANT_DOCUMENT_TYPES.PAN);
    expect(homeTypes).toContain(MERCHANT_DOCUMENT_TYPES.BANK_PROOF);
    expect(homeTypes).not.toContain(MERCHANT_DOCUMENT_TYPES.TRADE_LICENSE);

    const retailOnlyDocs = resolveRequiredKycDocuments([
      {
        verticalType: MERCHANT_VERTICALS.GROCERY,
        verticalSubType: GROCERY_SUB_TYPES.RETAIL_PRODUCT,
      },
    ]);
    expect(retailOnlyDocs.map((d) => d.documentType)).not.toContain(MERCHANT_DOCUMENT_TYPES.FSSAI);

    const combinedDocs = resolveRequiredKycDocuments([
      { verticalType: MERCHANT_VERTICALS.FOOD, verticalSubType: FOOD_SUB_TYPES.RESTAURANT },
      { verticalType: MERCHANT_VERTICALS.GROCERY, verticalSubType: GROCERY_SUB_TYPES.SUPERMARKET },
    ]);
    const fssaiMatches = combinedDocs.filter(
      (d) => d.documentType === MERCHANT_DOCUMENT_TYPES.FSSAI,
    );
    expect(fssaiMatches).toHaveLength(1);
    expect(fssaiMatches[0].required).toBe(true);
    expect(combinedDocs.map((d) => d.documentType)).toContain(
      MERCHANT_DOCUMENT_TYPES.TRADE_LICENSE,
    );
  });

  it('resolves staff-scoped approved verticals and single vs multi dashboard mode', () => {
    const approved = [MERCHANT_VERTICALS.FOOD, MERCHANT_VERTICALS.GROCERY];

    // Owner / unrestricted staff sees both -> multi mode
    const ownerAccessible = resolveAccessibleApprovedVerticals(approved, []);
    expect(ownerAccessible).toEqual(approved);
    expect(resolveDashboardMode(ownerAccessible)).toEqual({ mode: 'multi', verticals: approved });

    // Chef scoped to food at a multi-vertical store sees only food -> single mode
    const chefAccessible = resolveAccessibleApprovedVerticals(approved, [MERCHANT_VERTICALS.FOOD]);
    expect(chefAccessible).toEqual([MERCHANT_VERTICALS.FOOD]);
    expect(resolveDashboardMode(chefAccessible)).toEqual({
      mode: 'single',
      vertical: MERCHANT_VERTICALS.FOOD,
    });

    // Staff scoped to an unapproved vertical sees none
    const unapprovedAccessible = resolveAccessibleApprovedVerticals(
      [MERCHANT_VERTICALS.FOOD],
      [MERCHANT_VERTICALS.LAUNDRY],
    );
    expect(resolveDashboardMode(unapprovedAccessible)).toEqual({ mode: 'none' });
  });

  it('maps order types to top-level merchant verticals', () => {
    expect(mapOrderTypeToMerchantVertical(ORDER_TYPES.FOOD)).toBe(MERCHANT_VERTICALS.FOOD);
    expect(mapOrderTypeToMerchantVertical(ORDER_TYPES.HOME_FOOD)).toBe(MERCHANT_VERTICALS.FOOD);
    expect(mapOrderTypeToMerchantVertical(ORDER_TYPES.GROCERY)).toBe(MERCHANT_VERTICALS.GROCERY);
    expect(mapOrderTypeToMerchantVertical(ORDER_TYPES.PRODUCT)).toBe(MERCHANT_VERTICALS.GROCERY);
    expect(mapOrderTypeToMerchantVertical(ORDER_TYPES.LAUNDRY)).toBe(MERCHANT_VERTICALS.LAUNDRY);
    expect(mapOrderTypeToMerchantVertical(ORDER_TYPES.PARCEL)).toBe(MERCHANT_VERTICALS.PARCEL);
    expect(mapOrderTypeToMerchantVertical('unknown')).toBeNull();
  });

  it('enforces vertical scopes and compliance:submit bypass in assertMerchantAccess', () => {
    const pendingOwner = makeMerchantIdentity({
      verificationStatus: VERIFICATION_STATUSES.PENDING,
    });

    // Pending owner CAN submit KYC documents
    expect(() => assertMerchantAccess(pendingOwner, 'merch-1', 'compliance:submit')).not.toThrow();

    // Pending owner CANNOT perform operational actions
    expect(() => assertMerchantAccess(pendingOwner, 'merch-1', 'orders:fulfill')).toThrow(
      AuthorizationError,
    );

    const chef = makeMerchantIdentity({
      role: MERCHANT_ROLES.CHEF,
      verticalScopes: [MERCHANT_VERTICALS.FOOD],
    });

    // Chef can fulfill food orders, blocked from grocery orders
    expect(() =>
      assertMerchantAccess(chef, 'merch-1', 'orders:fulfill', {
        vertical: MERCHANT_VERTICALS.FOOD,
      }),
    ).not.toThrow();
    expect(() =>
      assertMerchantAccess(chef, 'merch-1', 'orders:fulfill', {
        vertical: MERCHANT_VERTICALS.GROCERY,
      }),
    ).toThrow(AuthorizationError);
  });
});
