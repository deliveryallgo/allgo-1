import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { nearbyDiscoverySchema, nearbyDishesSchema } from '@org/validation';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DiscoveryService } from './discovery.service.js';

const nearbyFastQuerySchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  radiusMeters: z.coerce.number().int().min(100).max(50_000).default(5000),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

@ApiTags('Discovery')
@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly service: DiscoveryService) {}

  @Get('nearby')
  async findNearbyStores(
    @Query(new ZodValidationPipe(nearbyDiscoverySchema))
    query: z.infer<typeof nearbyDiscoverySchema>,
  ) {
    return this.service.findNearbyStores(query);
  }

  @Get('stores/nearby-fast')
  async findNearbyStoresPostGis(
    @Query(new ZodValidationPipe(nearbyFastQuerySchema))
    query: z.infer<typeof nearbyFastQuerySchema>,
  ) {
    return this.service.findNearbyStoresPostGis(query);
  }

  @Get('dishes')
  async findNearbyDishes(
    @Query(new ZodValidationPipe(nearbyDishesSchema))
    query: z.infer<typeof nearbyDishesSchema>,
  ) {
    return this.service.findNearbyDishes(query);
  }

  @Get('brands')
  async listBrands() {
    return this.service.listBrands();
  }
}
