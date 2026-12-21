import {
  FOOD_SUB_TYPES,
  GROCERY_SUB_TYPES,
  MERCHANT_BUSINESS_TYPES,
  MERCHANT_DOCUMENT_TYPES,
  MERCHANT_VERTICALS,
  resolveRequiredKycDocuments,
  toggleVerticalSelection,
} from '@org/constants';
import { merchantOnboardingSchema } from '@org/validation';
import { describe, expect, it } from 'vitest';

describe('Slice 2 — Merchant Onboarding & Compliance Center Rules', () => {
  it('toggleVerticalSelection adds defaults, removes extras, and prevents empty selection', () => {
    const initial = [
      {
        verticalType: MERCHANT_VERTICALS.FOOD,
        verticalSubType: FOOD_SUB_TYPES.RESTAURANT,
      },
    ];

    // Cannot deselect the last remaining vertical
    expect(toggleVerticalSelection(initial, MERCHANT_VERTICALS.FOOD)).toEqual(initial);

    // Adding grocery attaches its default sub-type (supermarket)
    const withGrocery = toggleVerticalSelection(initial, MERCHANT_VERTICALS.GROCERY);
    expect(withGrocery).toEqual([
      initial[0],
      {
        verticalType: MERCHANT_VERTICALS.GROCERY,
        verticalSubType: GROCERY_SUB_TYPES.SUPERMARKET,
      },
    ]);

    // Adding laundry attaches no sub-type
    const withLaundry = toggleVerticalSelection(withGrocery, MERCHANT_VERTICALS.LAUNDRY);
    expect(withLaundry).toHaveLength(3);
    expect(withLaundry[2]).toEqual({ verticalType: MERCHANT_VERTICALS.LAUNDRY });

    // Removing grocery leaves food + laundry
    const withoutGrocery = toggleVerticalSelection(withLaundry, MERCHANT_VERTICALS.GROCERY);
    expect(withoutGrocery.map((v) => v.verticalType)).toEqual([
      MERCHANT_VERTICALS.FOOD,
      MERCHANT_VERTICALS.LAUNDRY,
    ]);
  });

  it('merchantOnboardingSchema accepts imageUrl, coverImageUrl, and verticals and rejects missing imageUrl', () => {
    const validPayload = {
      ownerName: 'Priya Nair',
      businessName: 'Spice & Mart',
      businessType: MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE,
      imageUrl: 'https://cdn.example.com/logo.jpg',
      coverImageUrl: 'https://cdn.example.com/cover.jpg',
      storeName: 'Spice & Mart Main',
      addressLine1: '12 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      latitude: 12.9716,
      longitude: 77.5946,
      serviceRadiusKm: 5,
      verticals: [
        {
          verticalType: MERCHANT_VERTICALS.FOOD,
          verticalSubType: FOOD_SUB_TYPES.HOME_KITCHEN,
        },
        {
          verticalType: MERCHANT_VERTICALS.GROCERY,
          verticalSubType: GROCERY_SUB_TYPES.KIRANA,
        },
      ],
    };

    expect(merchantOnboardingSchema.safeParse(validPayload).success).toBe(true);

    const missingImage = { ...validPayload, imageUrl: '' };
    expect(merchantOnboardingSchema.safeParse(missingImage).success).toBe(false);
  });

  it('resolves exact mandatory India KYC docs per vertical and deduplicates multi-vertical stores', () => {
    const homeKitchen = resolveRequiredKycDocuments([
      { verticalType: MERCHANT_VERTICALS.FOOD, verticalSubType: FOOD_SUB_TYPES.HOME_KITCHEN },
    ]);
    const homeRequired = homeKitchen.filter((d) => d.required).map((d) => d.documentType);
    expect(homeRequired).toContain(MERCHANT_DOCUMENT_TYPES.PAN);
    expect(homeRequired).toContain(MERCHANT_DOCUMENT_TYPES.FSSAI);
    expect(homeRequired).toContain(MERCHANT_DOCUMENT_TYPES.BANK_PROOF);
    expect(homeKitchen.map((d) => d.documentType)).not.toContain(
      MERCHANT_DOCUMENT_TYPES.TRADE_LICENSE,
    );

    const grocerySupermarket = resolveRequiredKycDocuments([
      { verticalType: MERCHANT_VERTICALS.GROCERY, verticalSubType: GROCERY_SUB_TYPES.SUPERMARKET },
    ]);
    const groceryRequired = grocerySupermarket.filter((d) => d.required).map((d) => d.documentType);
    expect(groceryRequired).toEqual(
      expect.arrayContaining([
        MERCHANT_DOCUMENT_TYPES.PAN,
        MERCHANT_DOCUMENT_TYPES.TRADE_LICENSE,
        MERCHANT_DOCUMENT_TYPES.FSSAI,
        MERCHANT_DOCUMENT_TYPES.BANK_PROOF,
      ]),
    );

    const laundryOnly = resolveRequiredKycDocuments([{ verticalType: MERCHANT_VERTICALS.LAUNDRY }]);
    expect(laundryOnly.map((d) => d.documentType)).not.toContain(MERCHANT_DOCUMENT_TYPES.FSSAI);

    const combined = resolveRequiredKycDocuments([
      { verticalType: MERCHANT_VERTICALS.FOOD, verticalSubType: FOOD_SUB_TYPES.RESTAURANT },
      { verticalType: MERCHANT_VERTICALS.GROCERY, verticalSubType: GROCERY_SUB_TYPES.SUPERMARKET },
    ]);
    expect(combined.filter((d) => d.documentType === MERCHANT_DOCUMENT_TYPES.FSSAI)).toHaveLength(
      1,
    );
  });
});
