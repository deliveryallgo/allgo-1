import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_PASS_FEATURES,
  CUSTOMER_PASS_FEATURE_KEYS,
  CUSTOMER_PASS_PLANS,
  CUSTOMER_PASS_TIERS,
  resolveCustomerPassEntitlements,
} from '@org/constants';

describe('Customer AllGo Pass plans and entitlements', () => {
  it('defines all requested subscription features', () => {
    expect(CUSTOMER_PASS_FEATURES[CUSTOMER_PASS_FEATURE_KEYS.NO_ADS].label).toBe('No Ads');
    expect(CUSTOMER_PASS_FEATURES[CUSTOMER_PASS_FEATURE_KEYS.EARLY_FEATURES].label).toBe(
      'Early Feature Access',
    );
    expect(CUSTOMER_PASS_FEATURES[CUSTOMER_PASS_FEATURE_KEYS.COMBO_FOOD_GROCERY].label).toContain(
      'Food + Grocery',
    );
    expect(CUSTOMER_PASS_FEATURES[CUSTOMER_PASS_FEATURE_KEYS.COMBO_RIDE_FOOD].label).toContain(
      'Ride + Food',
    );
    expect(CUSTOMER_PASS_FEATURES[CUSTOMER_PASS_FEATURE_KEYS.COMBO_RIDE_GROCERY].label).toContain(
      'Ride + Grocery',
    );
    expect(CUSTOMER_PASS_FEATURES[CUSTOMER_PASS_FEATURE_KEYS.COMBO_PARCEL_RIDE].label).toContain(
      'Parcel + Ride',
    );
    expect(CUSTOMER_PASS_FEATURES[CUSTOMER_PASS_FEATURE_KEYS.STOP_WISE_RIDE].label).toContain(
      'Stop-Wise Ride',
    );
  });

  it('resolves all entitlements for AllGo Ultra and partial entitlements for AllGo Plus', () => {
    expect(CUSTOMER_PASS_PLANS.length).toBeGreaterThanOrEqual(2);

    const none = resolveCustomerPassEntitlements(null);
    expect(none.noAds).toBe(false);
    expect(none.stopWiseRide).toBe(false);

    const plus = resolveCustomerPassEntitlements(CUSTOMER_PASS_TIERS.PLUS);
    expect(plus.noAds).toBe(true);
    expect(plus.earlyFeatures).toBe(true);
    expect(plus.comboFoodGrocery).toBe(true);
    expect(plus.stopWiseRide).toBe(true);
    expect(plus.comboParcelRide).toBe(false);

    const ultra = resolveCustomerPassEntitlements(CUSTOMER_PASS_TIERS.ULTRA);
    expect(ultra.noAds).toBe(true);
    expect(ultra.earlyFeatures).toBe(true);
    expect(ultra.comboFoodGrocery).toBe(true);
    expect(ultra.comboRideFood).toBe(true);
    expect(ultra.comboRideGrocery).toBe(true);
    expect(ultra.comboParcelRide).toBe(true);
    expect(ultra.stopWiseRide).toBe(true);
  });
});
