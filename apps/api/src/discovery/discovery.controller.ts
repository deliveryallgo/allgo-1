import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { nearbyDiscoverySchema } from '@org/validation';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DiscoveryService } from './discovery.service';

@ApiTags('Discovery')
@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly service: DiscoveryService) {}

  @Get('nearby')
  async findNearbyStores(
    @Query(new ZodValidationPipe(nearbyDiscoverySchema))
    query: z.infer<typeof nearbyDiscoverySchema>,
  ) {
    const rows = await this.service.findNearbyStores(query);
    return rows.map((row) => ({
      storeId: row.storeId,
      storeName: row.storeName,
      slug: row.slug,
      merchantAccountId: row.merchantAccountId,
      businessType: row.businessType,
      brandId: row.brandId,
      brandName: row.brandName,
      city: row.city,
      // Never expose exact address when hideExactAddress is enabled (e.g. home kitchens)
      publicArea: row.hideExactAddress ? row.city : row.addressLine1,
      distanceKm: row.distanceKm,
      serviceRadiusKm: row.serviceRadiusKm,
      isServiceable: row.distanceKm <= row.serviceRadiusKm,
      isOpen: row.isOpen,
      ratingAverage: row.ratingAverage,
      ratingCount: row.ratingCount,
    }));
  }

  @Get('brands')
  async listBrands() {
    return this.service.listBrands();
  }
}
