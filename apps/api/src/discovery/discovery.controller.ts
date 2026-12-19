import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { nearbyDiscoverySchema, nearbyDishesSchema } from '@org/validation';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DiscoveryService } from './discovery.service.js';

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
