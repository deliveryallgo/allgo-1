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

export interface UserAppAccessSummary {
  appId: AppId;
  status: AccountStatus;
  onboardingCompleted: boolean;
}

export interface PlatformStaffSummary {
  id: string;
  role: PlatformRole;
  department: string | null;
  status: AccountStatus;
}

export interface CustomerProfileSummary {
  id: string;
  displayName: string;
  contactEmail: string | null;
  avatarUrl?: string | null;
  defaultLatitude: number | null;
  defaultLongitude: number | null;
  status: AccountStatus;
}

export interface MerchantMembershipSummary {
  id: string;
  merchantAccountId: string;
  merchantName: string;
  businessType: MerchantBusinessType;
  role: MerchantRole;
  brandId: string | null;
  storeId: string | null;
  verticalScopes?: MerchantVertical[] | null;
  status: AccountStatus;
  verificationStatus: VerificationStatus;
}

export interface MobilityPartnerSummary {
  id: string;
  fullName: string;
  verificationStatus: VerificationStatus;
  status?: AccountStatus;
  capabilities: PartnerCapability[];
  isOnline: boolean;
  activeCapability: PartnerCapability | null;
}

export interface AuthenticatedIdentity {
  userId: string;
  sessionId: string;
  sessionAppId?: AppId | null;
  name: string;
  email: string;
  isPlaceholderEmail: boolean;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  role: string | null;
  avatarUrl?: string | null;
  banned: boolean;
  appAccess: UserAppAccessSummary[];
  platformStaff: PlatformStaffSummary | null;
  customerProfile: CustomerProfileSummary | null;
  merchantMemberships: MerchantMembershipSummary[];
  mobilityPartner: MobilityPartnerSummary | null;
}

export interface DeviceSessionSummary {
  id: string;
  sessionId: string;
  deviceId: string;
  deviceName: string;
  deviceType: string;
  os: string | null;
  browser: string | null;
  appId: AppId;
  appVersion: string | null;
  ipAddress: string | null;
  isCurrent: boolean;
  isTrusted: boolean;
  lastActiveAt: string;
  expiresAt: string;
}

export interface NotificationPreferences {
  pushEnabled: boolean;
  orderUpdates: boolean;
  promotions: boolean;
  securityAlerts: boolean;
}
