import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  and,
  brands,
  desc,
  eq,
  getDb,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  merchantAccounts,
  offers,
  storeLocations,
  stores,
} from '@org/database';
import { estimateTravelMinutes, getBoundingBox } from '@org/location';
import { MERCHANT_BUSINESS_TYPES } from '@org/constants';
import { haversineDistanceKm } from '@org/utils';
import { nearbyDiscoverySchema } from '@org/validation';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';

@ApiTags('Discovery')
@Controller('discovery')
export class DiscoveryController {
  @Get('nearby')
  async findNearbyStores(
    @Query(new ZodValidationPipe(nearbyDiscoverySchema))
    query: z.infer<typeof nearbyDiscoverySchema>,
  ) {
    const db = getDb();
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
    if (query.serviceType) {
      const businessTypes =
        query.serviceType === 'food'
          ? [
              MERCHANT_BUSINESS_TYPES.RESTAURANT,
              MERCHANT_BUSINESS_TYPES.HOME_KITCHEN,
              MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE,
            ]
          : query.serviceType === 'grocery'
            ? [
                MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE,
                MERCHANT_BUSINESS_TYPES.INDIVIDUAL_SELLER,
                MERCHANT_BUSINESS_TYPES.BRAND,
                MERCHANT_BUSINESS_TYPES.MULTI_BRANCH,
              ]
            : undefined;
      if (businessTypes) conditions.push(inArray(merchantAccounts.businessType, businessTypes));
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
          brandCoverImageUrl: brands.coverImageUrl,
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
        .where(and(...conditions));

    const supportedServiceTypes = new Set(['food', 'grocery']);
    if (query.serviceType && !supportedServiceTypes.has(query.serviceType)) {
      return { items: [], page: query.page, limit: query.limit, total: 0 };
    }

    const serviceable = rows
      .map((row) => {
        const distanceKm = haversineDistanceKm(
          { latitude: query.latitude, longitude: query.longitude },
          { latitude: row.latitude, longitude: row.longitude },
        );
        return {
          storeId: row.storeId,
          storeName: row.storeName,
          slug: row.slug,
          merchantAccountId: row.merchantAccountId,
          businessType: row.businessType,
          brandId: row.brandId,
          brandName: row.brandName,
          coverImageUrl: row.coverImageUrl ?? row.brandCoverImageUrl,
          city: row.city,
          // Never expose exact address when hideExactAddress is enabled (e.g. home kitchens)
          publicArea: row.hideExactAddress ? row.city : row.addressLine1,
          distanceKm,
          serviceRadiusKm: row.serviceRadiusKm,
          isServiceable: distanceKm <= row.serviceRadiusKm,
          isOpen: row.isOpen,
          ratingAverage: row.ratingAverage,
          ratingCount: row.ratingCount,
          estimatedDeliveryMinutes: row.preparationTimeMinutes + estimateTravelMinutes(distanceKm),
        };
      })
      .filter((item) => item.distanceKm <= query.radiusKm && item.isServiceable)
      .toSorted((a, b) => a.distanceKm - b.distanceKm);
    const offset = (query.page - 1) * query.limit;
    const pagedItems = serviceable.slice(offset, offset + query.limit);

    const activeOfferByStoreId = new Map<string, string>();
    if (pagedItems.length > 0) {
      const now = new Date();
      const pagedStoreIds = pagedItems.map((item) => item.storeId);
      const activeOffers = await db
        .select({
          storeId: offers.storeId,
          title: offers.title,
          createdAt: offers.createdAt,
        })
        .from(offers)
        .where(
          and(
            inArray(offers.storeId, pagedStoreIds),
            eq(offers.scope, 'store'),
            eq(offers.isActive, true),
            lte(offers.startsAt, now),
            gte(offers.endsAt, now),
          ),
        )
        .orderBy(desc(offers.createdAt));

      for (const offer of activeOffers) {
        if (offer.storeId && !activeOfferByStoreId.has(offer.storeId)) {
          activeOfferByStoreId.set(offer.storeId, offer.title);
        }
      }
    }

    return {
      items: pagedItems.map((item) =>
        Object.assign({}, item, {
          activeOfferTitle: activeOfferByStoreId.get(item.storeId) ?? null,
        }),
      ),
      page: query.page,
      limit: query.limit,
      total: serviceable.length,
    };
  }

  @Get('brands')
  async listBrands() {
    const db = getDb();
    return db
      .select()
      .from(brands)
      .where(and(eq(brands.isActive, true), isNull(brands.deletedAt)));
  }
}
