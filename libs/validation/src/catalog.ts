import { z } from 'zod';
import { imageUrlSchema } from './auth';

export const comboItemEntrySchema = z.object({
  catalogItemId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(160),
  quantity: z.number().int().min(1).max(100),
  unitLabel: z.string().trim().max(40).optional(),
});

function hasMinimumComboUnits(items: Array<{ quantity: number }> | undefined): boolean {
  if (!items || items.length === 0) return false;
  const totalUnits = items.reduce((sum, entry) => sum + entry.quantity, 0);
  return totalUnits >= 2;
}

export const createCatalogItemSchema = z
  .object({
    storeId: z.string().uuid(),
    categoryId: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().max(1500).optional(),
    itemType: z.enum(['food', 'grocery', 'product', 'home_food']),
    imageUrl: imageUrlSchema,
    imageUrls: z.array(imageUrlSchema).max(6).optional(),
    basePrice: z.number().nonnegative(),
    compareAtPrice: z.number().nonnegative().nullable().optional(),
    mrp: z.number().nonnegative().nullable().optional(),
    brandName: z.string().trim().max(120).nullable().optional(),
    unitLabel: z.string().trim().max(64).nullable().optional(),
    shelfLifeDays: z.number().int().min(1).max(3650).nullable().optional(),
    countryOfOrigin: z.string().trim().max(80).nullable().optional(),
    sku: z.string().trim().max(64).optional(),
    stockQuantity: z.number().int().min(0).default(100),
    preparationTimeMinutes: z.number().int().min(1).max(240).optional(),
    ingredients: z.array(z.string().trim().max(80)).optional(),
    allergens: z.array(z.string().trim().max(80)).optional(),
    isVegetarian: z.boolean().optional(),
    isVegan: z.boolean().optional(),
    spiceLevel: z.string().trim().max(32).nullable().optional(),
    calories: z.number().int().min(0).max(20000).nullable().optional(),
    isCombo: z.boolean().optional(),
    comboItems: z.array(comboItemEntrySchema).max(50).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.isCombo && !hasMinimumComboUnits(data.comboItems)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comboItems'],
        message: 'A combo must include at least 2 total items or units',
      });
    }
  });

export const createCatalogCategorySchema = z.object({
  storeId: z.string().uuid(),
  parentId: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(120),
  categoryType: z.enum(['food', 'grocery', 'product', 'home_food', 'general']).default('general'),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

export const updateCatalogItemSchema = z
  .object({
    categoryId: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().max(1500).nullable().optional(),
    basePrice: z.number().nonnegative().optional(),
    compareAtPrice: z.number().nonnegative().nullable().optional(),
    mrp: z.number().nonnegative().nullable().optional(),
    brandName: z.string().trim().max(120).nullable().optional(),
    unitLabel: z.string().trim().max(64).nullable().optional(),
    shelfLifeDays: z.number().int().min(1).max(3650).nullable().optional(),
    countryOfOrigin: z.string().trim().max(80).nullable().optional(),
    sku: z.string().trim().max(64).nullable().optional(),
    stockQuantity: z.number().int().min(0).optional(),
    preparationTimeMinutes: z.number().int().min(1).max(240).optional(),
    ingredients: z.array(z.string().trim().max(80)).optional(),
    allergens: z.array(z.string().trim().max(80)).optional(),
    isVegetarian: z.boolean().optional(),
    isVegan: z.boolean().optional(),
    spiceLevel: z.string().trim().max(32).nullable().optional(),
    calories: z.number().int().min(0).max(20000).nullable().optional(),
    isAvailable: z.boolean().optional(),
    isFeatured: z.boolean().optional(),
    isCombo: z.boolean().optional(),
    comboItems: z.array(comboItemEntrySchema).max(50).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.isCombo === true && !hasMinimumComboUnits(data.comboItems)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comboItems'],
        message: 'A combo must include at least 2 total items or units',
      });
    }
  });

export const createProductVariantSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().max(64).optional(),
  price: z.number().nonnegative(),
  mrp: z.number().nonnegative().nullable().optional(),
  unitLabel: z.string().trim().max(64).nullable().optional(),
  attributes: z.record(z.string(), z.string()).default({}),
  isAvailable: z.boolean().default(true),
  stockQuantity: z.number().int().min(0).optional(),
});

export const bulkImportCatalogItemSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(1500).nullable().optional(),
  itemType: z.enum(['food', 'grocery', 'product', 'home_food']).optional(),
  imageUrl: imageUrlSchema.optional(),
  basePrice: z.number().nonnegative(),
  mrp: z.number().nonnegative().nullable().optional(),
  unitLabel: z.string().trim().max(64).nullable().optional(),
  brandName: z.string().trim().max(120).nullable().optional(),
  shelfLifeDays: z.number().int().min(1).max(3650).nullable().optional(),
  countryOfOrigin: z.string().trim().max(80).nullable().optional(),
  stockQuantity: z.number().int().min(0).optional(),
  isAvailable: z.boolean().optional(),
});

export const bulkImportCatalogSchema = z.object({
  items: z.array(bulkImportCatalogItemSchema).min(1).max(500),
});

export const addProductImageSchema = z.object({
  url: imageUrlSchema,
  altText: z.string().trim().max(255).optional(),
  sortOrder: z.number().int().min(0).default(0),
  isPrimary: z.boolean().optional(),
});

export const createMenuSchema = z.object({
  storeId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  availableFrom: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'Use HH:MM 24-hour format')
    .optional(),
  availableTo: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'Use HH:MM 24-hour format')
    .optional(),
  isActive: z.boolean().default(true),
  items: z
    .array(
      z.object({
        catalogItemId: z.string().uuid(),
        sectionName: z.string().trim().min(1).max(80).default('Main'),
        sortOrder: z.number().int().min(0).default(0),
      }),
    )
    .optional(),
});

export const createOfferSchema = z.object({
  storeId: z.string().uuid(),
  title: z.string().trim().min(2).max(160),
  code: z.string().trim().min(2).max(64).optional(),
  discountType: z.enum(['percentage', 'flat']),
  discountValue: z.number().positive(),
  minOrderAmount: z.number().nonnegative().optional(),
  maxRedemptions: z.number().int().positive().optional(),
  maxRedemptionsPerCustomer: z.number().int().positive().optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  isActive: z.boolean().default(true),
});

export const createPromotionSchema = z.object({
  storeId: z.string().uuid(),
  headline: z.string().trim().min(2).max(160),
  body: z.string().trim().min(2).max(1000),
  bannerImageUrl: z.string().trim().url().max(2048).optional(),
  isActive: z.boolean().default(true),
});

export const createModifierOptionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  priceDelta: z.number().min(0).max(10000).default(0),
  isVegetarian: z.boolean().default(true),
  isAvailable: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  sortOrder: z.number().int().min(0).default(0),
});

export const createModifierGroupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  selectionType: z.enum(['single', 'multiple']).default('single'),
  isRequired: z.boolean().default(false),
  minSelect: z.number().int().min(0).max(20).default(0),
  maxSelect: z.number().int().min(1).max(20).default(1),
  sortOrder: z.number().int().min(0).default(0),
  options: z.array(createModifierOptionSchema).min(1).max(30),
});
