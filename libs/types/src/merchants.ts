import type {
  MerchantBusinessType,
  MerchantVertical,
  MerchantVerticalSubType,
  SubscriptionPlanTier,
  SubscriptionTargetType,
  VerificationStatus,
  VerticalOperationalStatus,
} from '@org/constants';

export interface NearbyStoreResult {
  storeId: string;
  storeName: string;
  slug: string;
  merchantAccountId: string;
  businessType: MerchantBusinessType;
  brandId: string | null;
  brandName: string | null;
  coverImageUrl?: string | null;
  city?: string;
  publicArea?: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  serviceRadiusKm: number;
  isServiceable?: boolean;
  isOpen: boolean;
  isSubscribed: boolean;
  ratingAverage: number;
  ratingCount: number;
  estimatedDeliveryMinutes?: number;
  activeOfferTitle?: string | null;
  cuisines?: string[];
  costForTwo?: number | null;
  isPureVeg?: boolean;
  fssaiLicenseNumber?: string | null;
}

export interface SubscriptionPlanSummary {
  id: string;
  tier: SubscriptionPlanTier;
  name: string;
  monthlyPrice: string;
  annualPrice: string;
  maxStores: number;
  maxStaff: number;
  maxProducts: number;
  maxMonthlyOrders: number;
}

export interface CustomerSubscriptionSummary {
  id: string;
  targetType: SubscriptionTargetType;
  targetId: string;
  targetName: string;
  notifyNewProducts: boolean;
  notifyOffers: boolean;
  notifyAnnouncements: boolean;
  createdAt: string;
}

export interface MerchantDocumentSummary {
  id: string;
  merchantAccountId: string;
  documentType: string;
  documentNumber: string | null;
  documentUrl: string;
  status: string;
  createdAt: string;
}

export interface BusinessHourSummary {
  id: string;
  storeId: string;
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
  isClosed: boolean;
}

export interface ServiceAreaSummary {
  id: string;
  storeId: string | null;
  name: string;
  city: string;
  centerLatitude: number;
  centerLongitude: number;
  radiusKm: number;
  isActive: boolean;
  createdAt: string;
}

export interface MerchantContentSummary {
  id: string;
  merchantAccountId: string;
  title: string;
  body: string;
  mediaUrls: string[];
  isPublished: boolean;
  createdAt: string;
}

export interface StoreVerticalSummary {
  id: string;
  storeId: string;
  verticalType: MerchantVertical;
  verticalSubType: MerchantVerticalSubType | null;
  kycStatus: VerificationStatus;
  operationalStatus: VerticalOperationalStatus;
  operatingHours: Record<string, unknown>;
  capabilities: string[];
  schemaVersion: number;
  rejectionReason: string | null;
  expiresAt: string | null;
}

export interface StudioStoreSummary {
  id: string;
  merchantAccountId: string;
  brandId: string | null;
  name: string;
  isOpen: boolean;
  verificationStatus: VerificationStatus;
  verticals: StoreVerticalSummary[];
  approvedVerticals: MerchantVertical[];
  pendingVerticals: MerchantVertical[];
  accessibleApprovedVerticals: MerchantVertical[];
  dashboardMode: 'none' | 'single' | 'multi';
  capabilities: string[];
}

export interface StudioBootstrapResponse {
  activeMerchantAccountId: string | null;
  activeStoreId: string | null;
  stores: StudioStoreSummary[];
  verticalScopes: MerchantVertical[];
}
