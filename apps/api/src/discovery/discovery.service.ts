import {
  and,
  asc,
  brands,
  catalogCategories,
  catalogItems,
  desc,
  eq,
  foodItemDetails,
  getDb,
  gte,
  ilike,
  inArray,
  inventory,
  isNull,
  lte,
  merchantAccounts,
  offers,
  or,
  productImages,
  sql,
  storeLocations,
  stores,
} from '@org/database';
import { MERCHANT_BUSINESS_TYPES } from '@org/constants';
import { estimateTravelMinutes, getBoundingBox } from '@org/location';
import type { DishDiscoveryItem, DishDiscoveryResponse, SpotlightRestaurant } from '@org/types';
import { haversineDistanceKm } from '@org/utils';
import { nearbyDiscoverySchema, nearbyDishesSchema } from '@org/validation';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';

@Injectable()
export class DiscoveryService {
  async findNearbyStoresPostGis(query: {
    latitude: number;
    longitude: number;
    radiusMeters: number;
    limit: number;
  }) {
    const db = getDb();
    const result = await db.execute(sql`
      SELECT s.id AS "storeId",
             s.name AS "storeName",
             s.slug,
             s.cover_image_url AS "coverImageUrl",
             s.is_open AS "isOpen",
             s.rating_average AS "ratingAverage",
             s.rating_count AS "ratingCount",
             l.city,
             l.latitude,
             l.longitude,
             round((ST_Distance(l.geog, ST_SetSRID(ST_MakePoint(${query.longitude}, ${query.latitude}), 4326)::geography) / 1000.0)::numeric, 2)::float AS "distanceKm"
      FROM store_locations l
      JOIN stores s ON s.id = l.store_id
      WHERE s.is_discoverable = true
        AND s.verification_status = 'approved'
        AND s.deleted_at IS NULL
        AND ST_DWithin(
          l.geog,
          ST_SetSRID(ST_MakePoint(${query.longitude}, ${query.latitude}), 4326)::geography,
          ${query.radiusMeters}
        )
      ORDER BY "distanceKm" ASC, s.id ASC
      LIMIT ${query.limit}
    `);

    return {
      items: result.rows,
      radiusMeters: query.radiusMeters,
      limit: query.limit,
    };
  }

  async findNearbyStores(query: z.infer<typeof nearbyDiscoverySchema>) {
    const db = getDb();
    const businessTypesByService = {
      food: [
        MERCHANT_BUSINESS_TYPES.RESTAURANT,
        MERCHANT_BUSINESS_TYPES.HOME_KITCHEN,
        MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE,
      ],
      grocery: [
        MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE,
        MERCHANT_BUSINESS_TYPES.INDIVIDUAL_SELLER,
        MERCHANT_BUSINESS_TYPES.BRAND,
        MERCHANT_BUSINESS_TYPES.MULTI_BRANCH,
      ],
    } as const;
    const serviceBusinessTypes = query.serviceType
      ? businessTypesByService[query.serviceType as keyof typeof businessTypesByService]
      : undefined;
    if (query.serviceType && !serviceBusinessTypes) {
      return { items: [], page: query.page, limit: query.limit, total: 0 };
    }

    const bbox = getBoundingBox(
      { latitude: query.latitude, longitude: query.longitude },
      query.radiusKm,
    );

    const conditions = [
      eq(stores.isDiscoverable, true),
      eq(stores.verificationStatus, 'approved'),
      isNull(stores.deletedAt),
      gte(storeLocations.latitude, bbox.minLat),
      lte(storeLocations.latitude, bbox.maxLat),
      gte(storeLocations.longitude, bbox.minLon),
      lte(storeLocations.longitude, bbox.maxLon),
    ];

    if (query.businessType) {
      conditions.push(eq(merchantAccounts.businessType, query.businessType));
    }
    if (serviceBusinessTypes) {
      conditions.push(inArray(merchantAccounts.businessType, [...serviceBusinessTypes]));
    }
    if (query.brandId) {
      conditions.push(eq(stores.brandId, query.brandId));
    }
    if (query.search) {
      conditions.push(ilike(stores.name, `%${query.search}%`));
    }

    const rows = await db
      .select({
        storeId: stores.id,
        storeName: stores.name,
        slug: stores.slug,
        merchantAccountId: stores.merchantAccountId,
        businessType: merchantAccounts.businessType,
        brandId: stores.brandId,
        brandName: brands.name,
        coverImageUrl: stores.coverImageUrl,
        logoUrl: stores.logoUrl,
        brandCoverImageUrl: brands.coverImageUrl,
        brandLogoUrl: brands.logoUrl,
        preparationTimeMinutes: stores.preparationTimeMinutes,
        cuisines: stores.cuisines,
        costForTwo: stores.costForTwo,
        isPureVeg: stores.isPureVeg,
        fssaiLicenseNumber: stores.fssaiLicenseNumber,
        latitude: storeLocations.latitude,
        longitude: storeLocations.longitude,
        city: storeLocations.city,
        hideExactAddress: storeLocations.hideExactAddress,
        addressLine1: storeLocations.addressLine1,
        serviceRadiusKm: stores.serviceRadiusKm,
        isOpen: stores.isOpen,
        ratingAverage: stores.ratingAverage,
        ratingCount: stores.ratingCount,
      })
      .from(stores)
      .innerJoin(merchantAccounts, eq(stores.merchantAccountId, merchantAccounts.id))
      .innerJoin(storeLocations, eq(storeLocations.storeId, stores.id))
      .leftJoin(brands, eq(stores.brandId, brands.id))
      .where(and(...conditions));

    const cuisineTerm = query.cuisine?.trim().toLowerCase();

    const serviceable = rows
      .map((row) => {
        const distanceKm = haversineDistanceKm(
          { latitude: query.latitude, longitude: query.longitude },
          { latitude: row.latitude, longitude: row.longitude },
        );
        const estimatedDeliveryMinutes =
          row.preparationTimeMinutes + estimateTravelMinutes(distanceKm);
        const cuisines = Array.isArray(row.cuisines) ? row.cuisines : [];
        return {
          storeId: row.storeId,
          storeName: row.storeName,
          slug: row.slug,
          merchantAccountId: row.merchantAccountId,
          businessType: row.businessType,
          brandId: row.brandId,
          brandName: row.brandName,
          coverImageUrl: row.coverImageUrl ?? row.brandCoverImageUrl,
          cuisines,
          costForTwo: row.costForTwo ?? null,
          isPureVeg: Boolean(row.isPureVeg),
          fssaiLicenseNumber: row.fssaiLicenseNumber ?? null,
          city: row.city,
          publicArea: row.hideExactAddress ? row.city : row.addressLine1,
          distanceKm,
          serviceRadiusKm: row.serviceRadiusKm,
          isServiceable: distanceKm <= row.serviceRadiusKm,
          isOpen: row.isOpen,
          ratingAverage: row.ratingAverage,
          ratingCount: row.ratingCount,
          estimatedDeliveryMinutes,
        };
      })
      .filter((item) => {
        if (item.distanceKm > query.radiusKm || !item.isServiceable) return false;
        if (query.pureVegOnly && !item.isPureVeg) return false;
        if (query.openNow && !item.isOpen) return false;
        if (
          typeof query.minRating === 'number' &&
          (item.ratingCount <= 0 || item.ratingAverage < query.minRating)
        ) {
          return false;
        }
        if (
          typeof query.maxDeliveryMinutes === 'number' &&
          item.estimatedDeliveryMinutes > query.maxDeliveryMinutes
        ) {
          return false;
        }
        if (
          typeof query.maxCostForTwo === 'number' &&
          (item.costForTwo === null || item.costForTwo > query.maxCostForTwo)
        ) {
          return false;
        }
        if (cuisineTerm) {
          const matchesCuisine = item.cuisines.some((c) => c.toLowerCase().includes(cuisineTerm));
          const matchesStore = item.storeName.toLowerCase().includes(cuisineTerm);
          if (!matchesCuisine && !matchesStore) return false;
        }
        return true;
      });

    const activeOfferByStoreId = new Map<string, string>();
    if (serviceable.length > 0) {
      const now = new Date();
      const storeIds = serviceable.map((item) => item.storeId);
      const activeOffers = await db
        .select({
          storeId: offers.storeId,
          title: offers.title,
          createdAt: offers.createdAt,
        })
        .from(offers)
        .where(
          and(
            inArray(offers.storeId, storeIds),
            eq(offers.scope, 'store'),
            eq(offers.isActive, true),
            or(isNull(offers.startsAt), lte(offers.startsAt, now)),
            or(isNull(offers.endsAt), gte(offers.endsAt, now)),
          ),
        )
        .orderBy(desc(offers.createdAt));

      for (const offer of activeOffers) {
        if (offer.storeId && !activeOfferByStoreId.has(offer.storeId)) {
          activeOfferByStoreId.set(offer.storeId, offer.title);
        }
      }
    }

    const filteredByOffers = query.offersOnly
      ? serviceable.filter((item) => activeOfferByStoreId.has(item.storeId))
      : serviceable;

    const sortedStores = filteredByOffers.toSorted((a, b) => {
      switch (query.sortBy) {
        case 'delivery_time':
          return a.estimatedDeliveryMinutes !== b.estimatedDeliveryMinutes
            ? a.estimatedDeliveryMinutes - b.estimatedDeliveryMinutes
            : a.distanceKm - b.distanceKm;
        case 'rating':
          if (b.ratingAverage !== a.ratingAverage) return b.ratingAverage - a.ratingAverage;
          if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
          return a.distanceKm - b.distanceKm;
        case 'cost_low_to_high': {
          const aCost = a.costForTwo ?? Number.MAX_SAFE_INTEGER;
          const bCost = b.costForTwo ?? Number.MAX_SAFE_INTEGER;
          return aCost !== bCost ? aCost - bCost : a.distanceKm - b.distanceKm;
        }
        case 'cost_high_to_low': {
          const aCost = a.costForTwo ?? -1;
          const bCost = b.costForTwo ?? -1;
          return aCost !== bCost ? bCost - aCost : a.distanceKm - b.distanceKm;
        }
        case 'relevance':
          if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
          return a.distanceKm - b.distanceKm;
        default:
          return a.distanceKm - b.distanceKm;
      }
    });

    const offset = (query.page - 1) * query.limit;
    const pagedItems = sortedStores.slice(offset, offset + query.limit);

    return {
      items: pagedItems.map((item) =>
        Object.assign({}, item, {
          activeOfferTitle: activeOfferByStoreId.get(item.storeId) ?? null,
        }),
      ),
      page: query.page,
      limit: query.limit,
      total: sortedStores.length,
    };
  }

  async findNearbyDishes(
    query: z.infer<typeof nearbyDishesSchema>,
  ): Promise<DishDiscoveryResponse> {
    const db = getDb();
    const bbox = getBoundingBox(
      { latitude: query.latitude, longitude: query.longitude },
      query.radiusKm,
    );

    const storeConditions = [
      eq(stores.isDiscoverable, true),
      eq(stores.verificationStatus, 'approved'),
      eq(stores.isOpen, true),
      isNull(stores.deletedAt),
      gte(storeLocations.latitude, bbox.minLat),
      lte(storeLocations.latitude, bbox.maxLat),
      gte(storeLocations.longitude, bbox.minLon),
      lte(storeLocations.longitude, bbox.maxLon),
    ];

    if (query.storeId) {
      storeConditions.push(eq(stores.id, query.storeId));
    }

    const storeRows = await db
      .select({
        storeId: stores.id,
        storeName: stores.name,
        slug: stores.slug,
        businessType: merchantAccounts.businessType,
        coverImageUrl: stores.coverImageUrl,
        logoUrl: stores.logoUrl,
        brandCoverImageUrl: brands.coverImageUrl,
        brandLogoUrl: brands.logoUrl,
        preparationTimeMinutes: stores.preparationTimeMinutes,
        latitude: storeLocations.latitude,
        longitude: storeLocations.longitude,
        city: storeLocations.city,
        hideExactAddress: storeLocations.hideExactAddress,
        addressLine1: storeLocations.addressLine1,
        serviceRadiusKm: stores.serviceRadiusKm,
        isOpen: stores.isOpen,
        ratingAverage: stores.ratingAverage,
        ratingCount: stores.ratingCount,
      })
      .from(stores)
      .innerJoin(merchantAccounts, eq(stores.merchantAccountId, merchantAccounts.id))
      .innerJoin(storeLocations, eq(storeLocations.storeId, stores.id))
      .leftJoin(brands, eq(stores.brandId, brands.id))
      .where(and(...storeConditions));

    const serviceableStores = storeRows
      .map((row) => {
        const distanceKm = haversineDistanceKm(
          { latitude: query.latitude, longitude: query.longitude },
          { latitude: row.latitude, longitude: row.longitude },
        );
        return {
          storeId: row.storeId,
          storeName: row.storeName,
          slug: row.slug,
          businessType: row.businessType,
          coverImageUrl: row.coverImageUrl ?? row.brandCoverImageUrl ?? null,
          logoUrl: row.logoUrl ?? row.brandLogoUrl ?? null,
          city: row.city,
          publicArea: row.hideExactAddress ? row.city : row.addressLine1,
          distanceKm,
          serviceRadiusKm: row.serviceRadiusKm,
          isOpen: row.isOpen,
          ratingAverage: Number(row.ratingAverage ?? 0),
          ratingCount: Number(row.ratingCount ?? 0),
          estimatedDeliveryMinutes: row.preparationTimeMinutes + estimateTravelMinutes(distanceKm),
        };
      })
      .filter(
        (store) => store.distanceKm <= query.radiusKm && store.distanceKm <= store.serviceRadiusKm,
      );

    if (serviceableStores.length === 0) {
      return {
        items: [],
        spotlightRestaurant: null,
        page: query.page,
        limit: query.limit,
        total: 0,
      };
    }

    const storeById = new Map(serviceableStores.map((store) => [store.storeId, store]));
    const serviceableStoreIds = serviceableStores.map((store) => store.storeId);

    const dishConditions = [
      inArray(catalogItems.storeId, serviceableStoreIds),
      eq(catalogItems.isAvailable, true),
      isNull(catalogItems.deletedAt),
      query.comboOnly
        ? and(
            eq(catalogItems.isCombo, true),
            inArray(catalogItems.itemType, ['food', 'home_food', 'grocery']),
          )
        : inArray(catalogItems.itemType, ['food', 'home_food']),
    ];

    if (query.vegOnly) {
      dishConditions.push(eq(foodItemDetails.isVegetarian, true));
    }

    if (query.search) {
      const pattern = `%${query.search}%`;
      dishConditions.push(
        or(
          ilike(catalogItems.name, pattern),
          ilike(catalogItems.description, pattern),
          ilike(catalogCategories.name, pattern),
        ),
      );
    }

    const dishRows = await db
      .select({
        id: catalogItems.id,
        storeId: catalogItems.storeId,
        name: catalogItems.name,
        description: catalogItems.description,
        itemType: catalogItems.itemType,
        basePrice: catalogItems.basePrice,
        compareAtPrice: catalogItems.compareAtPrice,
        isFeatured: catalogItems.isFeatured,
        isCombo: catalogItems.isCombo,
        comboItems: catalogItems.comboItems,
        categoryName: catalogCategories.name,
        isVegetarian: foodItemDetails.isVegetarian,
      })
      .from(catalogItems)
      .leftJoin(catalogCategories, eq(catalogItems.categoryId, catalogCategories.id))
      .leftJoin(foodItemDetails, eq(foodItemDetails.catalogItemId, catalogItems.id))
      .where(and(...dishConditions));

    if (dishRows.length === 0) {
      return {
        items: [],
        spotlightRestaurant: null,
        page: query.page,
        limit: query.limit,
        total: 0,
      };
    }

    const itemIds = dishRows.map((row) => row.id);
    const [imageRows, inventoryRows] = await Promise.all([
      db
        .select({
          catalogItemId: productImages.catalogItemId,
          url: productImages.url,
          sortOrder: productImages.sortOrder,
        })
        .from(productImages)
        .where(inArray(productImages.catalogItemId, itemIds))
        .orderBy(asc(productImages.sortOrder)),
      db
        .select({
          catalogItemId: inventory.catalogItemId,
          quantityOnHand: inventory.quantityOnHand,
          reservedQuantity: inventory.reservedQuantity,
        })
        .from(inventory)
        .where(inArray(inventory.catalogItemId, itemIds)),
    ]);

    const firstImageByItemId = new Map<string, string>();
    for (const img of imageRows) {
      if (!firstImageByItemId.has(img.catalogItemId)) {
        firstImageByItemId.set(img.catalogItemId, img.url);
      }
    }

    const inventoryByItemId = new Map<string, typeof inventoryRows>();
    for (const inv of inventoryRows) {
      const list = inventoryByItemId.get(inv.catalogItemId);
      if (list) {
        list.push(inv);
      } else {
        inventoryByItemId.set(inv.catalogItemId, [inv]);
      }
    }

    const dishes: DishDiscoveryItem[] = [];
    for (const row of dishRows) {
      const store = storeById.get(row.storeId);
      if (!store) continue;

      const itemInv = inventoryByItemId.get(row.id);
      if (itemInv && itemInv.length > 0) {
        const stockAvailable = itemInv.reduce(
          (sum, invRow) =>
            sum + Math.max(0, Number(invRow.quantityOnHand) - Number(invRow.reservedQuantity ?? 0)),
          0,
        );
        if (stockAvailable <= 0) continue;
      }

      dishes.push({
        id: row.id,
        storeId: row.storeId,
        storeName: store.storeName,
        storeRatingAverage: store.ratingAverage,
        storeRatingCount: store.ratingCount,
        estimatedDeliveryMinutes: store.estimatedDeliveryMinutes,
        distanceKm: store.distanceKm,
        isOpen: store.isOpen,
        name: row.name,
        description: row.description,
        basePrice: row.basePrice,
        compareAtPrice: row.compareAtPrice ?? null,
        isVegetarian: Boolean(row.isVegetarian),
        isFeatured: Boolean(row.isFeatured),
        isCombo: Boolean(row.isCombo),
        comboItems: Array.isArray(row.comboItems) ? row.comboItems : [],
        imageUrl: firstImageByItemId.get(row.id) ?? null,
        categoryName: row.categoryName ?? null,
      });
    }

    dishes.sort((a, b) => {
      if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
      if (b.storeRatingAverage !== a.storeRatingAverage) {
        return b.storeRatingAverage - a.storeRatingAverage;
      }
      if (a.distanceKm !== b.distanceKm) {
        return a.distanceKm - b.distanceKm;
      }
      return a.name.localeCompare(b.name);
    });

    const dishesByStoreId = new Map<string, DishDiscoveryItem[]>();
    for (const dish of dishes) {
      const list = dishesByStoreId.get(dish.storeId);
      if (list) {
        list.push(dish);
      } else {
        dishesByStoreId.set(dish.storeId, [dish]);
      }
    }

    const restaurantBusinessTypes = new Set<string>([
      MERCHANT_BUSINESS_TYPES.RESTAURANT,
      MERCHANT_BUSINESS_TYPES.HOME_KITCHEN,
    ]);
    const storesWithDishes = serviceableStores.filter((store) =>
      dishesByStoreId.has(store.storeId),
    );
    const restaurantCandidates = storesWithDishes.filter((store) =>
      restaurantBusinessTypes.has(store.businessType),
    );
    const spotlightPool = restaurantCandidates.length > 0 ? restaurantCandidates : storesWithDishes;

    const topSpotlightStore =
      spotlightPool.toSorted((a, b) => {
        if (b.ratingAverage !== a.ratingAverage) return b.ratingAverage - a.ratingAverage;
        if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
        return a.distanceKm - b.distanceKm;
      })[0] ?? null;

    let spotlightRestaurant: SpotlightRestaurant | null = null;
    if (topSpotlightStore) {
      const now = new Date();
      const [activeOffer] = await db
        .select({ title: offers.title })
        .from(offers)
        .where(
          and(
            eq(offers.storeId, topSpotlightStore.storeId),
            eq(offers.scope, 'store'),
            eq(offers.isActive, true),
            or(isNull(offers.startsAt), lte(offers.startsAt, now)),
            or(isNull(offers.endsAt), gte(offers.endsAt, now)),
          ),
        )
        .orderBy(desc(offers.createdAt))
        .limit(1);

      const storeDishes = (dishesByStoreId.get(topSpotlightStore.storeId) ?? []).slice(0, 8);
      spotlightRestaurant = {
        storeId: topSpotlightStore.storeId,
        storeName: topSpotlightStore.storeName,
        slug: topSpotlightStore.slug,
        businessType: topSpotlightStore.businessType,
        coverImageUrl: topSpotlightStore.coverImageUrl,
        logoUrl: topSpotlightStore.logoUrl,
        city: topSpotlightStore.city,
        publicArea: topSpotlightStore.publicArea,
        distanceKm: topSpotlightStore.distanceKm,
        isOpen: topSpotlightStore.isOpen,
        ratingAverage: topSpotlightStore.ratingAverage,
        ratingCount: topSpotlightStore.ratingCount,
        estimatedDeliveryMinutes: topSpotlightStore.estimatedDeliveryMinutes,
        activeOfferTitle: activeOffer?.title ?? null,
        dishes: storeDishes,
      };
    }

    const offset = (query.page - 1) * query.limit;
    const pagedItems = dishes.slice(offset, offset + query.limit);

    return {
      items: pagedItems,
      spotlightRestaurant,
      page: query.page,
      limit: query.limit,
      total: dishes.length,
    };
  }

  async listBrands() {
    const db = getDb();
    return db
      .select()
      .from(brands)
      .where(and(eq(brands.isActive, true), isNull(brands.deletedAt)));
  }
}
