import {
  MERCHANT_VERTICALS,
  getCatalogFieldsForVertical,
  getDefaultItemTypeForVertical,
  mapCatalogItemTypeToVertical,
  resolveCreateTargetVertical,
} from '@org/constants';
import { describe, expect, it } from 'vitest';

describe('Slice 5 — Unified Catalog Vertical Config Helpers', () => {
  it('resolves + Create target directly for single-mode and opens picker only for multi-mode all view', () => {
    expect(resolveCreateTargetVertical([], 'all')).toEqual({ target: null, needsPicker: false });
    expect(resolveCreateTargetVertical([MERCHANT_VERTICALS.FOOD], 'all')).toEqual({
      target: MERCHANT_VERTICALS.FOOD,
      needsPicker: false,
    });
    expect(
      resolveCreateTargetVertical([MERCHANT_VERTICALS.FOOD, MERCHANT_VERTICALS.GROCERY], 'all'),
    ).toEqual({
      target: null,
      needsPicker: true,
    });
    expect(
      resolveCreateTargetVertical(
        [MERCHANT_VERTICALS.FOOD, MERCHANT_VERTICALS.GROCERY],
        MERCHANT_VERTICALS.GROCERY,
      ),
    ).toEqual({
      target: MERCHANT_VERTICALS.GROCERY,
      needsPicker: false,
    });
  });

  it('maps vertical defaults and item types accurately', () => {
    expect(getDefaultItemTypeForVertical(MERCHANT_VERTICALS.FOOD)).toBe('food');
    expect(getDefaultItemTypeForVertical(MERCHANT_VERTICALS.GROCERY)).toBe('grocery');
    expect(getDefaultItemTypeForVertical(MERCHANT_VERTICALS.LAUNDRY)).toBe('product');
    expect(getDefaultItemTypeForVertical(MERCHANT_VERTICALS.PARCEL)).toBe('product');

    expect(mapCatalogItemTypeToVertical('food')).toBe(MERCHANT_VERTICALS.FOOD);
    expect(mapCatalogItemTypeToVertical('home_food')).toBe(MERCHANT_VERTICALS.FOOD);
    expect(mapCatalogItemTypeToVertical('grocery')).toBe(MERCHANT_VERTICALS.GROCERY);
    expect(mapCatalogItemTypeToVertical('product')).toBe(MERCHANT_VERTICALS.GROCERY);
  });

  it('exposes schema-driven catalog fields for every active vertical', () => {
    expect(getCatalogFieldsForVertical(MERCHANT_VERTICALS.FOOD).map((f) => f.key)).toContain(
      'preparationTimeMinutes',
    );
    expect(getCatalogFieldsForVertical(MERCHANT_VERTICALS.GROCERY).map((f) => f.key)).toContain(
      'sku',
    );
    expect(getCatalogFieldsForVertical(MERCHANT_VERTICALS.LAUNDRY).map((f) => f.key)).toContain(
      'category',
    );
    expect(getCatalogFieldsForVertical(MERCHANT_VERTICALS.PARCEL).map((f) => f.key)).toContain(
      'maxWeightKg',
    );
  });
});
