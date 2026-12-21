import type {
  MerchantBusinessType,
  MerchantDocumentType,
  MerchantVertical,
  MerchantVerticalSubType,
} from './index';

export interface MerchantVerticalSelection {
  verticalType: MerchantVertical;
  verticalSubType?: MerchantVerticalSubType;
}

export interface VerticalFieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'select';
  required?: boolean;
  placeholder?: string;
  options?: readonly { label: string; value: string }[];
}

export interface VerticalOrderActionDef {
  key: string;
  label: string;
  fromStatuses: readonly string[];
  nextStatus: string;
  variant: 'primary' | 'secondary' | 'danger';
  requiresSheet?: 'prep_time' | 'substitution' | 'intake_weight' | 'parcel_weight';
}

export interface VerticalKpiDef {
  id: string;
  label: string;
  metricKey:
    | 'new_orders'
    | 'preparing_orders'
    | 'ready_orders'
    | 'revenue_today'
    | 'low_stock_items'
    | 'pending_intake'
    | 'washing_count'
    | 'ready_for_drop'
    | 'pending_dropoffs'
    | 'dispatched_today';
}

export interface VerticalKycDocRule {
  documentType: MerchantDocumentType;
  label: string;
  hint: string;
  required: boolean;
  hasExpiry?: boolean;
  numberLabel?: string;
  numberPlaceholder?: string;
  requiresNumber?: boolean;
}

export type KycDocumentRequirement = VerticalKycDocRule;

export interface VerticalSubTypeConfig {
  code: MerchantVerticalSubType;
  label: string;
  description: string;
  requiresShopLicense: boolean;
  hideExactAddress: boolean;
  supportsDailyOrderCap: boolean;
  extraRequiredDocs: readonly MerchantDocumentType[];
  excludedDocs: readonly MerchantDocumentType[];
}

export interface VerticalQuickActionDef {
  id: string;
  label: string;
  route: string;
}

export interface VerticalDetailPanelDef {
  title: string;
  ticketButtonLabel?: string;
  ticketSheetTitle: string;
  activeStatuses: readonly string[];
  fields: readonly VerticalFieldDef[];
}

export type StudioDashboardMode = MerchantVertical | 'all';

export interface VerticalBusinessTypeOption {
  value: MerchantBusinessType;
  label: string;
}

export interface VerticalDefinition {
  code: MerchantVertical;
  label: string;
  shortLabel: string;
  description: string;
  schemaVersion: number;
  defaultCapabilities: readonly string[];
  businessTypes: readonly VerticalBusinessTypeOption[];
  subTypes: readonly VerticalSubTypeConfig[];
  kycDocuments: readonly VerticalKycDocRule[];
  dashboardKpis: readonly VerticalKpiDef[];
  quickActions: readonly VerticalQuickActionDef[];
  orderActions: readonly VerticalOrderActionDef[];
  detailPanel: VerticalDetailPanelDef;
  catalogFields: readonly VerticalFieldDef[];
}

const COMMON_PAN_DOC: VerticalKycDocRule = {
  documentType: 'pan',
  label: 'PAN Card',
  hint: 'Upload a clear photo of the business or owner PAN card',
  required: true,
  numberLabel: 'PAN Card Number',
  numberPlaceholder: 'e.g. ABCDE1234F',
  requiresNumber: true,
};

const COMMON_BANK_DOC: VerticalKycDocRule = {
  documentType: 'bank_proof',
  label: 'Bank Proof',
  hint: 'Upload a cancelled cheque, passbook front page, or bank statement',
  required: true,
};

const COMMON_TRADE_DOC: VerticalKycDocRule = {
  documentType: 'trade_license',
  label: 'Trade License',
  hint: 'Upload your municipal shop or establishment license',
  required: true,
  hasExpiry: true,
  numberLabel: 'Trade License Number',
  numberPlaceholder: 'Enter trade license number',
  requiresNumber: true,
};

const COMMON_GST_DOC: VerticalKycDocRule = {
  documentType: 'gst',
  label: 'GST Certificate',
  hint: 'Upload GSTIN registration certificate (optional)',
  required: false,
  numberLabel: 'GSTIN Number',
  numberPlaceholder: 'e.g. 22AAAAA0000A1Z5',
  requiresNumber: false,
};

const COMMON_FSSAI_DOC: VerticalKycDocRule = {
  documentType: 'fssai',
  label: 'FSSAI License',
  hint: 'Upload your valid FSSAI registration or license certificate',
  required: true,
  hasExpiry: true,
  numberLabel: 'FSSAI License Number',
  numberPlaceholder: '14-digit FSSAI license number',
  requiresNumber: true,
};

const COMMON_HYGIENE_DOC: VerticalKycDocRule = {
  documentType: 'hygiene_cert',
  label: 'Hygiene Certificate',
  hint: 'Optional hygiene and food safety inspection certificate',
  required: false,
  hasExpiry: true,
};

export const VERTICAL_REGISTRY: Record<MerchantVertical, VerticalDefinition> = {
  food: {
    code: 'food',
    label: 'Food & Kitchen',
    shortLabel: 'Food',
    description: 'Restaurants, cloud kitchens, and home kitchens.',
    schemaVersion: 1,
    defaultCapabilities: ['kot_print', 'prep_timer', 'modifiers', 'veg_flag'],
    businessTypes: [
      { value: 'restaurant', label: 'Restaurant' },
      { value: 'home_kitchen', label: 'Home Kitchen' },
      { value: 'multi_branch', label: 'Multi-Branch' },
      { value: 'brand', label: 'Brand' },
    ],
    subTypes: [
      {
        code: 'restaurant',
        label: 'Restaurant',
        description: 'Dine-in or takeaway restaurant kitchen.',
        requiresShopLicense: true,
        hideExactAddress: false,
        supportsDailyOrderCap: false,
        extraRequiredDocs: [],
        excludedDocs: [],
      },
      {
        code: 'cloud_kitchen',
        label: 'Cloud Kitchen',
        description: 'Delivery-only commercial kitchen.',
        requiresShopLicense: true,
        hideExactAddress: false,
        supportsDailyOrderCap: false,
        extraRequiredDocs: [],
        excludedDocs: [],
      },
      {
        code: 'home_kitchen',
        label: 'Home Kitchen',
        description: 'Home-cooked meals with area-level privacy and daily cap.',
        requiresShopLicense: false,
        hideExactAddress: true,
        supportsDailyOrderCap: true,
        extraRequiredDocs: [],
        excludedDocs: ['trade_license'],
      },
    ],
    kycDocuments: [
      COMMON_PAN_DOC,
      COMMON_FSSAI_DOC,
      COMMON_BANK_DOC,
      COMMON_GST_DOC,
      COMMON_HYGIENE_DOC,
    ],
    dashboardKpis: [
      { id: 'food-new', label: 'New Orders', metricKey: 'new_orders' },
      { id: 'food-prep', label: 'Preparing', metricKey: 'preparing_orders' },
      { id: 'food-ready', label: 'Ready', metricKey: 'ready_orders' },
      { id: 'food-rev', label: 'Revenue', metricKey: 'revenue_today' },
    ],
    quickActions: [
      { id: 'food-offers', label: 'Offers & Promos', route: '/offers' },
      { id: 'food-analytics', label: 'Analytics', route: '/analytics' },
      { id: 'food-earnings', label: 'Earnings', route: '/earnings' },
    ],
    orderActions: [
      {
        key: 'accept',
        label: 'Accept Order',
        fromStatuses: ['confirmed'],
        nextStatus: 'merchant_accepted',
        variant: 'primary',
        requiresSheet: 'prep_time',
      },
      {
        key: 'reject',
        label: 'Reject',
        fromStatuses: ['confirmed'],
        nextStatus: 'cancelled',
        variant: 'danger',
      },
      {
        key: 'prepare',
        label: 'Start Preparing',
        fromStatuses: ['merchant_accepted'],
        nextStatus: 'preparing',
        variant: 'primary',
        requiresSheet: 'prep_time',
      },
      {
        key: 'ready',
        label: 'Mark Ready for Pickup',
        fromStatuses: ['preparing'],
        nextStatus: 'ready_for_pickup',
        variant: 'primary',
      },
    ],
    detailPanel: {
      title: 'Kitchen Prep Time',
      ticketButtonLabel: 'View KOT (Kitchen Ticket)',
      ticketSheetTitle: 'KOT',
      activeStatuses: ['confirmed', 'merchant_accepted'],
      fields: [
        {
          key: 'estimatedPrepMinutes',
          label: 'Prep Time',
          type: 'select',
          options: [
            { label: '15 min', value: '15' },
            { label: '25 min', value: '25' },
            { label: '40 min', value: '40' },
            { label: '60 min', value: '60' },
          ],
        },
      ],
    },
    catalogFields: [
      {
        key: 'preparationTimeMinutes',
        label: 'Prep Time (mins)',
        type: 'number',
        placeholder: '20',
      },
      { key: 'isVegetarian', label: 'Vegetarian', type: 'boolean' },
      {
        key: 'spiceLevel',
        label: 'Spice Level',
        type: 'select',
        options: [
          { label: 'Mild', value: 'mild' },
          { label: 'Medium', value: 'medium' },
          { label: 'Spicy', value: 'spicy' },
        ],
      },
    ],
  },
  grocery: {
    code: 'grocery',
    label: 'Grocery & Retail',
    shortLabel: 'Grocery',
    description: 'Supermarkets, kirana stores, and daily retail essentials.',
    schemaVersion: 1,
    defaultCapabilities: ['sku_inventory', 'barcode_scan', 'substitutions', 'mrp_discount'],
    businessTypes: [
      { value: 'independent_store', label: 'Independent Store' },
      { value: 'multi_branch', label: 'Multi-Branch' },
      { value: 'brand', label: 'Brand' },
      { value: 'individual_seller', label: 'Individual Seller' },
    ],
    subTypes: [
      {
        code: 'supermarket',
        label: 'Supermarket',
        description: 'Multi-aisle grocery and household store.',
        requiresShopLicense: true,
        hideExactAddress: false,
        supportsDailyOrderCap: false,
        extraRequiredDocs: ['fssai'],
        excludedDocs: [],
      },
      {
        code: 'kirana',
        label: 'Kirana Store',
        description: 'Neighborhood grocery and staples store.',
        requiresShopLicense: true,
        hideExactAddress: false,
        supportsDailyOrderCap: false,
        extraRequiredDocs: ['fssai'],
        excludedDocs: [],
      },
      {
        code: 'retail_product',
        label: 'Retail Products',
        description: 'Non-food retail goods and everyday products.',
        requiresShopLicense: true,
        hideExactAddress: false,
        supportsDailyOrderCap: false,
        extraRequiredDocs: [],
        excludedDocs: ['fssai'],
      },
    ],
    kycDocuments: [
      COMMON_PAN_DOC,
      COMMON_TRADE_DOC,
      COMMON_FSSAI_DOC,
      COMMON_BANK_DOC,
      COMMON_GST_DOC,
    ],
    dashboardKpis: [
      { id: 'groc-new', label: 'To Pick', metricKey: 'new_orders' },
      { id: 'groc-prep', label: 'Packing', metricKey: 'preparing_orders' },
      { id: 'groc-low', label: 'Low Stock', metricKey: 'low_stock_items' },
      { id: 'groc-rev', label: 'Revenue', metricKey: 'revenue_today' },
    ],
    quickActions: [
      { id: 'groc-inventory', label: 'Inventory', route: '/inventory' },
      { id: 'groc-offers', label: 'Offers & Promos', route: '/offers' },
      { id: 'groc-analytics', label: 'Analytics', route: '/analytics' },
    ],
    orderActions: [
      {
        key: 'accept',
        label: 'Accept & Pick',
        fromStatuses: ['confirmed'],
        nextStatus: 'merchant_accepted',
        variant: 'primary',
      },
      {
        key: 'reject',
        label: 'Reject',
        fromStatuses: ['confirmed'],
        nextStatus: 'cancelled',
        variant: 'danger',
      },
      {
        key: 'pack',
        label: 'Start Packing',
        fromStatuses: ['merchant_accepted'],
        nextStatus: 'preparing',
        variant: 'primary',
        requiresSheet: 'substitution',
      },
      {
        key: 'ready',
        label: 'Mark Packed & Ready',
        fromStatuses: ['preparing'],
        nextStatus: 'ready_for_pickup',
        variant: 'primary',
      },
    ],
    detailPanel: {
      title: 'Picking & Packing',
      ticketButtonLabel: 'View Packing Slip',
      ticketSheetTitle: 'Packing Slip',
      activeStatuses: ['confirmed', 'merchant_accepted', 'preparing'],
      fields: [{ key: 'bagCount', label: 'Bag Count', type: 'number', placeholder: '1' }],
    },
    catalogFields: [
      { key: 'sku', label: 'SKU / Barcode', type: 'text', placeholder: 'e.g. 8901234567890' },
      {
        key: 'unitLabel',
        label: 'Unit / Pack Size',
        type: 'text',
        placeholder: 'e.g. 1 kg, 500 ml',
      },
      { key: 'mrp', label: 'MRP (INR)', type: 'number', placeholder: '0.00' },
      {
        key: 'stockQuantity',
        label: 'Stock Quantity',
        type: 'number',
        required: true,
        placeholder: '20',
      },
    ],
  },
  laundry: {
    code: 'laundry',
    label: 'Laundry & Care',
    shortLabel: 'Laundry',
    description: 'Wash & fold, ironing, dry cleaning, and shoe care.',
    schemaVersion: 1,
    defaultCapabilities: ['dual_slots', 'intake_weight', 'garment_tags', 'processing_stages'],
    businessTypes: [
      { value: 'independent_store', label: 'Independent Store' },
      { value: 'multi_branch', label: 'Multi-Branch' },
      { value: 'brand', label: 'Brand' },
    ],
    subTypes: [],
    kycDocuments: [COMMON_PAN_DOC, COMMON_TRADE_DOC, COMMON_BANK_DOC, COMMON_GST_DOC],
    dashboardKpis: [
      { id: 'laun-intake', label: 'Pending Intake', metricKey: 'pending_intake' },
      { id: 'laun-wash', label: 'In Processing', metricKey: 'washing_count' },
      { id: 'laun-ready', label: 'Ready', metricKey: 'ready_for_drop' },
      { id: 'laun-rev', label: 'Revenue', metricKey: 'revenue_today' },
    ],
    quickActions: [
      { id: 'laun-ops', label: 'Laundry Ops', route: '/laundry' },
      { id: 'laun-offers', label: 'Offers & Promos', route: '/offers' },
      { id: 'laun-analytics', label: 'Analytics', route: '/analytics' },
    ],
    orderActions: [
      {
        key: 'accept',
        label: 'Accept Booking',
        fromStatuses: ['booking_placed', 'confirmed'],
        nextStatus: 'accepted',
        variant: 'primary',
      },
      {
        key: 'intake',
        label: 'Record Intake Weight',
        fromStatuses: ['picked_up'],
        nextStatus: 'intake',
        variant: 'primary',
        requiresSheet: 'intake_weight',
      },
      {
        key: 'wash',
        label: 'Start Washing',
        fromStatuses: ['accepted', 'intake'],
        nextStatus: 'processing',
        variant: 'primary',
      },
      {
        key: 'ready',
        label: 'QC & Mark Ready',
        fromStatuses: ['processing'],
        nextStatus: 'ready',
        variant: 'primary',
      },
    ],
    detailPanel: {
      title: 'Intake & Processing',
      ticketButtonLabel: 'View Garment Slip',
      ticketSheetTitle: 'Garment Slip',
      activeStatuses: ['picked_up', 'intake', 'processing'],
      fields: [
        { key: 'actualWeightKg', label: 'Actual Weight (kg)', type: 'number', placeholder: '4.5' },
        { key: 'garmentTagCode', label: 'Garment Tag', type: 'text', placeholder: 'TAG-101' },
      ],
    },
    catalogFields: [
      {
        key: 'category',
        label: 'Service Category',
        type: 'select',
        required: true,
        options: [
          { label: 'Wash & Fold', value: 'wash_fold' },
          { label: 'Wash & Iron', value: 'wash_iron' },
          { label: 'Dry Clean', value: 'dry_clean' },
          { label: 'Steam Iron', value: 'steam_iron' },
          { label: 'Shoe Clean', value: 'shoe_clean' },
        ],
      },
      {
        key: 'unitType',
        label: 'Pricing Unit',
        type: 'select',
        required: true,
        options: [
          { label: 'Per Piece', value: 'piece' },
          { label: 'Per Kg', value: 'kg' },
          { label: 'Per Pair', value: 'pair' },
        ],
      },
      { key: 'estimatedHours', label: 'Turnaround (hrs)', type: 'number', placeholder: '24' },
    ],
  },
  parcel: {
    code: 'parcel',
    label: 'Parcel Hub',
    shortLabel: 'Parcel',
    description: 'Local parcel drop-off, weighing, labeling, and dispatch hub.',
    schemaVersion: 1,
    defaultCapabilities: ['weight_tariff', 'awb_label', 'multi_stop_dispatch'],
    businessTypes: [
      { value: 'independent_store', label: 'Independent Store' },
      { value: 'multi_branch', label: 'Multi-Branch' },
      { value: 'individual_seller', label: 'Individual Seller' },
    ],
    subTypes: [],
    kycDocuments: [COMMON_PAN_DOC, COMMON_TRADE_DOC, COMMON_BANK_DOC, COMMON_GST_DOC],
    dashboardKpis: [
      { id: 'parc-in', label: 'Drop-offs', metricKey: 'pending_dropoffs' },
      { id: 'parc-disp', label: 'Dispatched', metricKey: 'dispatched_today' },
      { id: 'parc-ready', label: 'Ready', metricKey: 'ready_orders' },
      { id: 'parc-rev', label: 'Revenue', metricKey: 'revenue_today' },
    ],
    quickActions: [
      { id: 'parc-analytics', label: 'Analytics', route: '/analytics' },
      { id: 'parc-earnings', label: 'Earnings', route: '/earnings' },
      { id: 'parc-compliance', label: 'Compliance', route: '/verification' },
    ],
    orderActions: [
      {
        key: 'accept',
        label: 'Accept Drop-off',
        fromStatuses: ['confirmed'],
        nextStatus: 'merchant_accepted',
        variant: 'primary',
      },
      {
        key: 'weigh',
        label: 'Weigh & Label',
        fromStatuses: ['merchant_accepted'],
        nextStatus: 'preparing',
        variant: 'primary',
        requiresSheet: 'parcel_weight',
      },
      {
        key: 'ready',
        label: 'Ready for Dispatch',
        fromStatuses: ['preparing'],
        nextStatus: 'ready_for_pickup',
        variant: 'primary',
      },
    ],
    detailPanel: {
      title: 'Weighing & Dispatch',
      ticketButtonLabel: 'View Dispatch Slip',
      ticketSheetTitle: 'Dispatch Slip',
      activeStatuses: ['confirmed', 'merchant_accepted', 'preparing'],
      fields: [
        {
          key: 'billableWeightKg',
          label: 'Actual Weight (kg)',
          type: 'number',
          placeholder: '2.0',
        },
      ],
    },
    catalogFields: [
      {
        key: 'maxWeightKg',
        label: 'Max Weight (kg)',
        type: 'number',
        required: true,
        placeholder: '25',
      },
      { key: 'zoneName', label: 'Service Zone', type: 'text', placeholder: 'e.g. City Core' },
    ],
  },
};

export interface DefaultVerticalSelection {
  verticalType: MerchantVertical;
  verticalSubType: MerchantVerticalSubType | null;
}

export function inferDefaultVerticalsForBusinessType(
  businessType: MerchantBusinessType | string,
): DefaultVerticalSelection[] {
  switch (businessType) {
    case 'home_kitchen':
      return [{ verticalType: 'food', verticalSubType: 'home_kitchen' }];
    case 'restaurant':
      return [{ verticalType: 'food', verticalSubType: 'restaurant' }];
    case 'independent_store':
    case 'individual_seller':
    case 'brand':
    case 'multi_branch':
    default:
      return [{ verticalType: 'grocery', verticalSubType: 'supermarket' }];
  }
}

export function toggleVerticalSelection(
  current: readonly MerchantVerticalSelection[],
  verticalType: MerchantVertical,
): MerchantVerticalSelection[] {
  const exists = current.some((entry) => entry.verticalType === verticalType);
  if (exists) {
    if (current.length <= 1) {
      return [...current];
    }
    return current.filter((entry) => entry.verticalType !== verticalType);
  }
  const def = VERTICAL_REGISTRY[verticalType];
  const defaultSubType = def.subTypes[0]?.code;
  return [
    ...current,
    defaultSubType ? { verticalType, verticalSubType: defaultSubType } : { verticalType },
  ];
}

export function resolveRequiredKycDocuments(
  verticals: ReadonlyArray<{ verticalType: MerchantVertical; verticalSubType?: string | null }>,
): VerticalKycDocRule[] {
  const byType = new Map<MerchantDocumentType, VerticalKycDocRule>();
  const excludedByAll = new Set<MerchantDocumentType>();
  let first = true;

  for (const selection of verticals) {
    const def = VERTICAL_REGISTRY[selection.verticalType];
    if (!def) continue;
    const sub = def.subTypes.find((s) => s.code === selection.verticalSubType);
    const localExcluded = new Set(sub?.excludedDocs ?? []);
    const extraRequired = new Set(sub?.extraRequiredDocs ?? []);

    if (first) {
      for (const docType of localExcluded) excludedByAll.add(docType);
      first = false;
    } else {
      for (const docType of Array.from(excludedByAll)) {
        if (!localExcluded.has(docType)) excludedByAll.delete(docType);
      }
    }

    for (const rule of def.kycDocuments) {
      if (localExcluded.has(rule.documentType)) continue;
      const isRequired = rule.required || extraRequired.has(rule.documentType);
      const existing = byType.get(rule.documentType);
      if (!existing) {
        byType.set(rule.documentType, { ...rule, required: isRequired });
      } else if (isRequired && !existing.required) {
        byType.set(rule.documentType, { ...existing, required: true });
      }
    }
  }

  for (const docType of excludedByAll) {
    byType.delete(docType);
  }

  return Array.from(byType.values());
}

export function resolveAccessibleApprovedVerticals(
  approvedVerticals: readonly MerchantVertical[],
  verticalScopes?: readonly string[] | null,
): MerchantVertical[] {
  const uniqueApproved = Array.from(new Set(approvedVerticals));
  if (!verticalScopes || verticalScopes.length === 0) {
    return uniqueApproved;
  }
  const scopeSet = new Set(verticalScopes);
  return uniqueApproved.filter((vertical) => scopeSet.has(vertical));
}

export type DashboardModeResult =
  | { mode: 'none' }
  | { mode: 'single'; vertical: MerchantVertical }
  | { mode: 'multi'; verticals: MerchantVertical[] };

export function resolveDashboardMode(
  accessibleApprovedVerticals: readonly MerchantVertical[],
): DashboardModeResult {
  if (accessibleApprovedVerticals.length === 0) {
    return { mode: 'none' };
  }
  if (accessibleApprovedVerticals.length === 1) {
    return { mode: 'single', vertical: accessibleApprovedVerticals[0] };
  }
  return { mode: 'multi', verticals: [...accessibleApprovedVerticals] };
}

export function mapOrderTypeToMerchantVertical(orderType: string): MerchantVertical | null {
  switch (orderType) {
    case 'food':
    case 'home_food':
      return 'food';
    case 'grocery':
    case 'product':
      return 'grocery';
    case 'laundry':
      return 'laundry';
    case 'parcel':
      return 'parcel';
    default:
      return null;
  }
}

const DEFAULT_ALL_QUICK_ACTIONS: readonly VerticalQuickActionDef[] = [
  { id: 'all-offers', label: 'Offers & Promos', route: '/offers' },
  { id: 'all-inventory', label: 'Inventory', route: '/inventory' },
  { id: 'all-analytics', label: 'Analytics', route: '/analytics' },
];

export function resolveActiveDashboardMode(
  accessibleApprovedVerticals: readonly MerchantVertical[],
  preferredMode?: StudioDashboardMode | null,
): StudioDashboardMode | null {
  if (accessibleApprovedVerticals.length === 0) {
    return null;
  }
  if (accessibleApprovedVerticals.length === 1) {
    return accessibleApprovedVerticals[0];
  }
  if (
    preferredMode === 'all' ||
    (preferredMode && accessibleApprovedVerticals.includes(preferredMode))
  ) {
    return preferredMode;
  }
  return 'all';
}

export function buildModeKpiItems(
  mode: StudioDashboardMode,
  metrics: Partial<Record<VerticalKpiDef['metricKey'] | 'total_orders', number | string>>,
): Array<{ id: string; label: string; value: string }> {
  const formatMetric = (key: VerticalKpiDef['metricKey'] | 'total_orders') => {
    const raw = metrics[key];
    if (key === 'revenue_today') {
      if (typeof raw === 'string') return raw;
      const num = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
      return `₹${num.toFixed(0)}`;
    }
    if (typeof raw === 'string') return raw;
    return String(typeof raw === 'number' && Number.isFinite(raw) ? raw : 0);
  };

  if (mode === 'all') {
    return [
      { id: 'total-orders', label: 'Total Orders', value: formatMetric('total_orders') },
      { id: 'pending-orders', label: 'Pending', value: formatMetric('new_orders') },
      { id: 'preparing-orders', label: 'In Progress', value: formatMetric('preparing_orders') },
      { id: 'revenue', label: 'Revenue', value: formatMetric('revenue_today') },
    ];
  }

  return VERTICAL_REGISTRY[mode].dashboardKpis.map((kpi) => ({
    id: kpi.id,
    label: kpi.label,
    value: formatMetric(kpi.metricKey),
  }));
}

export function getModeQuickActions(mode: StudioDashboardMode): readonly VerticalQuickActionDef[] {
  if (mode === 'all') {
    return DEFAULT_ALL_QUICK_ACTIONS;
  }
  return VERTICAL_REGISTRY[mode].quickActions;
}

export function getOrderActionsForVertical(
  vertical: MerchantVertical | null,
  status: string,
): VerticalOrderActionDef[] {
  const def = vertical ? VERTICAL_REGISTRY[vertical] : VERTICAL_REGISTRY.food;
  return def.orderActions.filter((action) => action.fromStatuses.includes(status));
}

export function getDetailPanelForVertical(
  vertical: MerchantVertical | null,
): VerticalDetailPanelDef {
  return (vertical ? VERTICAL_REGISTRY[vertical] : VERTICAL_REGISTRY.food).detailPanel;
}

export function getDefaultItemTypeForVertical(
  vertical: MerchantVertical,
): 'food' | 'grocery' | 'product' | 'home_food' {
  switch (vertical) {
    case 'food':
      return 'food';
    case 'grocery':
      return 'grocery';
    case 'laundry':
    case 'parcel':
    default:
      return 'product';
  }
}

export function getCatalogFieldsForVertical(
  vertical: MerchantVertical,
): readonly VerticalFieldDef[] {
  return VERTICAL_REGISTRY[vertical].catalogFields;
}

export function mapCatalogItemTypeToVertical(itemType?: string | null): MerchantVertical {
  switch (itemType) {
    case 'food':
    case 'home_food':
      return 'food';
    case 'laundry':
      return 'laundry';
    case 'parcel':
      return 'parcel';
    default:
      return 'grocery';
  }
}

export interface CreateTargetResult {
  target: MerchantVertical | null;
  needsPicker: boolean;
}

export function resolveCreateTargetVertical(
  accessibleApprovedVerticals: readonly MerchantVertical[],
  activeMode: StudioDashboardMode | null,
): CreateTargetResult {
  if (accessibleApprovedVerticals.length === 0) {
    return { target: null, needsPicker: false };
  }
  if (accessibleApprovedVerticals.length === 1) {
    return { target: accessibleApprovedVerticals[0], needsPicker: false };
  }
  if (activeMode && activeMode !== 'all' && accessibleApprovedVerticals.includes(activeMode)) {
    return { target: activeMode, needsPicker: false };
  }
  return { target: null, needsPicker: true };
}
