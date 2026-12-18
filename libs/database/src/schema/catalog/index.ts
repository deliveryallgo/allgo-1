import { sql } from 'drizzle-orm';
import {
  boolean,
  decimal,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from '../auth/auth-schema.js';
import { stores } from '../merchants/index.js';

export interface ComboItemEntry {
  catalogItemId?: string;
  name: string;
  quantity: number;
  unitLabel?: string;
}

export const catalogCategories = pgTable(
  'catalog_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id').references(() => stores.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    categoryType: text('category_type').notNull().default('general'), // food | grocery | product | home_food
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('catalog_categories_store_idx').on(t.storeId)],
);

export const catalogItems = pgTable(
  'catalog_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => catalogCategories.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    itemType: text('item_type').notNull(), // food | grocery | product | home_food
    basePrice: decimal('base_price', { precision: 12, scale: 2 }).notNull(),
    compareAtPrice: decimal('compare_at_price', { precision: 12, scale: 2 }),
    mrp: decimal('mrp', { precision: 12, scale: 2 }),
    brandName: text('brand_name'),
    unitLabel: text('unit_label'),
    shelfLifeDays: integer('shelf_life_days'),
    countryOfOrigin: text('country_of_origin'),
    currency: text('currency').notNull().default('INR'),
    sku: text('sku'),
    isAvailable: boolean('is_available').notNull().default(true),
    snoozedUntil: timestamp('snoozed_until'),
    isFeatured: boolean('is_featured').notNull().default(false),
    isCombo: boolean('is_combo').notNull().default(false),
    comboItems: jsonb('combo_items').$type<ComboItemEntry[]>().notNull().default([]),
    ratingAverage: doublePrecision('rating_average').notNull().default(0),
    ratingCount: integer('rating_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
  },
  (t) => [
    index('catalog_items_store_idx').on(t.storeId),
    index('catalog_items_type_avail_idx').on(t.itemType, t.isAvailable),
  ],
);

export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sku: text('sku'),
    price: decimal('price', { precision: 12, scale: 2 }).notNull(),
    mrp: decimal('mrp', { precision: 12, scale: 2 }),
    unitLabel: text('unit_label'),
    attributes: jsonb('attributes').$type<Record<string, string>>().notNull().default({}),
    isAvailable: boolean('is_available').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('product_variants_item_idx').on(t.catalogItemId)],
);

export const foodItemDetails = pgTable('food_item_details', {
  id: uuid('id').defaultRandom().primaryKey(),
  catalogItemId: uuid('catalog_item_id')
    .notNull()
    .unique()
    .references(() => catalogItems.id, { onDelete: 'cascade' }),
  preparationTimeMinutes: integer('preparation_time_minutes').notNull().default(20),
  ingredients: jsonb('ingredients').$type<string[]>().notNull().default([]),
  allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
  isVegetarian: boolean('is_vegetarian').notNull().default(false),
  isVegan: boolean('is_vegan').notNull().default(false),
  spiceLevel: text('spice_level'),
  calories: integer('calories'),
});

export const inventory = pgTable(
  'inventory',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id').references(() => productVariants.id, {
      onDelete: 'cascade',
    }),
    quantityOnHand: integer('quantity_on_hand').notNull().default(0),
    reservedQuantity: integer('reserved_quantity').notNull().default(0),
    lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('inventory_store_item_idx').on(t.storeId, t.catalogItemId)],
);

export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    inventoryId: uuid('inventory_id')
      .notNull()
      .references(() => inventory.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(), // restock | order_reserved | order_released | adjustment
    referenceId: text('reference_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('inventory_movements_inv_idx').on(t.inventoryId)],
);

export const menus = pgTable(
  'menus',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    availableFrom: text('available_from'),
    availableTo: text('available_to'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('menus_store_idx').on(t.storeId)],
);

export const modifierGroups = pgTable(
  'modifier_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    selectionType: text('selection_type').notNull().default('single'), // single | multiple
    isRequired: boolean('is_required').notNull().default(false),
    minSelect: integer('min_select').notNull().default(0),
    maxSelect: integer('max_select').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('modifier_groups_item_idx').on(t.catalogItemId)],
);

export const modifierOptions = pgTable(
  'modifier_options',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => modifierGroups.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    priceDelta: decimal('price_delta', { precision: 12, scale: 2 }).notNull().default('0.00'),
    isVegetarian: boolean('is_vegetarian').notNull().default(true),
    isAvailable: boolean('is_available').notNull().default(true),
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('modifier_options_group_idx').on(t.groupId)],
);

export const menuItems = pgTable(
  'menu_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    menuId: uuid('menu_id')
      .notNull()
      .references(() => menus.id, { onDelete: 'cascade' }),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    sectionName: text('section_name').notNull().default('Main'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('menu_items_menu_idx').on(t.menuId)],
);

export const productImages = pgTable(
  'product_images',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    altText: text('alt_text'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('product_images_item_idx').on(t.catalogItemId)],
);

export const offers = pgTable(
  'offers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id').references(() => stores.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull().default('store'), // store | platform
    title: text('title').notNull(),
    code: text('code'),
    discountType: text('discount_type').notNull(), // percentage | flat
    discountValue: decimal('discount_value', { precision: 12, scale: 2 }).notNull(),
    minOrderAmount: decimal('min_order_amount', { precision: 12, scale: 2 }),
    maxRedemptions: integer('max_redemptions'),
    maxRedemptionsPerCustomer: integer('max_redemptions_per_customer'),
    startsAt: timestamp('starts_at').notNull(),
    endsAt: timestamp('ends_at').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('offers_store_idx').on(t.storeId),
    uniqueIndex('offers_platform_code_uidx')
      .on(t.code)
      .where(sql`${t.scope} = 'platform' AND ${t.code} IS NOT NULL`),
    uniqueIndex('offers_store_code_uidx')
      .on(t.storeId, t.code)
      .where(sql`${t.scope} = 'store' AND ${t.code} IS NOT NULL`),
  ],
);

export const promotions = pgTable(
  'promotions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    headline: text('headline').notNull(),
    body: text('body').notNull(),
    bannerImageUrl: text('banner_image_url'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('promotions_store_idx').on(t.storeId)],
);

export const stockAlerts = pgTable(
  'stock_alerts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    notifiedAt: timestamp('notified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('stock_alerts_user_item_uidx').on(t.userId, t.catalogItemId),
    index('stock_alerts_item_notified_idx').on(t.catalogItemId, t.notifiedAt),
    index('stock_alerts_store_idx').on(t.storeId),
  ],
);
