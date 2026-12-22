export const CUSTOMER_PASS_FEATURE_KEYS = {
  NO_ADS: 'no_ads',
  EARLY_FEATURES: 'early_features',
  COMBO_FOOD_GROCERY: 'combo_food_grocery',
  COMBO_RIDE_FOOD: 'combo_ride_food',
  COMBO_RIDE_GROCERY: 'combo_ride_grocery',
  COMBO_PARCEL_RIDE: 'combo_parcel_ride',
  STOP_WISE_RIDE: 'stop_wise_ride',
} as const;

export type CustomerPassFeatureKey =
  (typeof CUSTOMER_PASS_FEATURE_KEYS)[keyof typeof CUSTOMER_PASS_FEATURE_KEYS];

export interface CustomerPassFeatureDefinition {
  key: CustomerPassFeatureKey;
  label: string;
  description: string;
  category: 'experience' | 'combo' | 'ride';
}

export const CUSTOMER_PASS_FEATURES: Record<
  CustomerPassFeatureKey,
  CustomerPassFeatureDefinition
> = {
  no_ads: {
    key: 'no_ads',
    label: 'No Ads',
    description: 'Ad-free browsing across Food, Grocery, Rides, Parcel, and Home.',
    category: 'experience',
  },
  early_features: {
    key: 'early_features',
    label: 'Early Feature Access',
    description: 'Unlock new AllGo features, beta tools, and priority drops first.',
    category: 'experience',
  },
  combo_food_grocery: {
    key: 'combo_food_grocery',
    label: 'Food + Grocery Combo',
    description: 'Combine restaurant meals and groceries in one checkout with bundled savings.',
    category: 'combo',
  },
  combo_ride_food: {
    key: 'combo_ride_food',
    label: 'Ride + Food Combo',
    description: 'Pair your ride with food pickup or delivery in a single bundled flow.',
    category: 'combo',
  },
  combo_ride_grocery: {
    key: 'combo_ride_grocery',
    label: 'Ride + Grocery Combo',
    description: 'Bundle your ride with grocery delivery or store pickup seamlessly.',
    category: 'combo',
  },
  combo_parcel_ride: {
    key: 'combo_parcel_ride',
    label: 'Parcel + Ride Combo',
    description: 'Send or pick up a parcel alongside your ride with combo pricing.',
    category: 'combo',
  },
  stop_wise_ride: {
    key: 'stop_wise_ride',
    label: 'Stop-Wise Ride',
    description: 'Book multi-stop rides with intermediate pickup and drop-off stops.',
    category: 'ride',
  },
};

export const CUSTOMER_PASS_TIERS = {
  PLUS: 'allgo_plus',
  ULTRA: 'allgo_ultra',
} as const;

export type CustomerPassTier =
  (typeof CUSTOMER_PASS_TIERS)[keyof typeof CUSTOMER_PASS_TIERS];

export interface CustomerPassPlanDefinition {
  tier: CustomerPassTier;
  name: string;
  tagline: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  currency: 'INR';
  recommended?: boolean;
  features: CustomerPassFeatureKey[];
}

export const CUSTOMER_PASS_PLANS: CustomerPassPlanDefinition[] = [
  {
    tier: CUSTOMER_PASS_TIERS.PLUS,
    name: 'AllGo Plus',
    tagline: 'Ad-free experience, early features, Food + Grocery combo & Stop-Wise Ride',
    monthlyPriceInr: 149,
    annualPriceInr: 1299,
    currency: 'INR',
    features: [
      CUSTOMER_PASS_FEATURE_KEYS.NO_ADS,
      CUSTOMER_PASS_FEATURE_KEYS.EARLY_FEATURES,
      CUSTOMER_PASS_FEATURE_KEYS.COMBO_FOOD_GROCERY,
      CUSTOMER_PASS_FEATURE_KEYS.STOP_WISE_RIDE,
    ],
  },
  {
    tier: CUSTOMER_PASS_TIERS.ULTRA,
    name: 'AllGo Ultra',
    tagline: 'All-in-one pass: No Ads, Early Features, Stop-Wise Ride & every Ride + Order combo',
    monthlyPriceInr: 299,
    annualPriceInr: 2499,
    currency: 'INR',
    recommended: true,
    features: [
      CUSTOMER_PASS_FEATURE_KEYS.NO_ADS,
      CUSTOMER_PASS_FEATURE_KEYS.EARLY_FEATURES,
      CUSTOMER_PASS_FEATURE_KEYS.COMBO_FOOD_GROCERY,
      CUSTOMER_PASS_FEATURE_KEYS.COMBO_RIDE_FOOD,
      CUSTOMER_PASS_FEATURE_KEYS.COMBO_RIDE_GROCERY,
      CUSTOMER_PASS_FEATURE_KEYS.COMBO_PARCEL_RIDE,
      CUSTOMER_PASS_FEATURE_KEYS.STOP_WISE_RIDE,
    ],
  },
];

export interface CustomerPassEntitlements {
  noAds: boolean;
  earlyFeatures: boolean;
  comboFoodGrocery: boolean;
  comboRideFood: boolean;
  comboRideGrocery: boolean;
  comboParcelRide: boolean;
  stopWiseRide: boolean;
}

export function resolveCustomerPassEntitlements(
  tier: CustomerPassTier | null | undefined,
): CustomerPassEntitlements {
  const plan = CUSTOMER_PASS_PLANS.find((entry) => entry.tier === tier);
  const featureSet = new Set<CustomerPassFeatureKey>(plan?.features ?? []);
  return {
    noAds: featureSet.has(CUSTOMER_PASS_FEATURE_KEYS.NO_ADS),
    earlyFeatures: featureSet.has(CUSTOMER_PASS_FEATURE_KEYS.EARLY_FEATURES),
    comboFoodGrocery: featureSet.has(CUSTOMER_PASS_FEATURE_KEYS.COMBO_FOOD_GROCERY),
    comboRideFood: featureSet.has(CUSTOMER_PASS_FEATURE_KEYS.COMBO_RIDE_FOOD),
    comboRideGrocery: featureSet.has(CUSTOMER_PASS_FEATURE_KEYS.COMBO_RIDE_GROCERY),
    comboParcelRide: featureSet.has(CUSTOMER_PASS_FEATURE_KEYS.COMBO_PARCEL_RIDE),
    stopWiseRide: featureSet.has(CUSTOMER_PASS_FEATURE_KEYS.STOP_WISE_RIDE),
  };
}
