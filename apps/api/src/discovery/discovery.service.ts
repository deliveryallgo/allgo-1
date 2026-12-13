import {
  and,
  brands,
  eq,
  getDb,
  gte,
  ilike,
  isNull,
  lte,
  merchantAccounts,
  storeLocations,
  stores,
} from '@org/database';
import { getBoundingBox } from '@org/location';
import { haversineDistanceKm } from '@org/utils';
import { nearbyDiscoverySchema } from '@org/validation';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';

@Injectable()
export class DiscoveryService {
  async findNearbyStores(query: z.infer<typeof nearbyDiscoverySchema>) {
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
      .where(and(...conditions))
      .limit(100);

    return rows
      .map((row) =>
        Object.assign(row, {
          distanceKm: haversineDistanceKm(
            { latitude: query.latitude, longitude: query.longitude },
            { latitude: row.latitude, longitude: row.longitude },
          ),
        }),
      )
      .filter((item) => item.distanceKm <= query.radiusKm)
      .toSorted((a, b) => a.distanceKm - b.distanceKm);
  }

  async listBrands() {
    const db = getDb();
    return db
      .select()
      .from(brands)
      .where(and(eq(brands.isActive, true), isNull(brands.deletedAt)));
  }
}
