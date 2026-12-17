import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { createParcelSchema, parcelEstimateSchema } from './parcels/parcel.schema';
import { ParcelService } from './parcels/parcel.service';

@ApiTags('Parcels')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('parcels')
@UseGuards(AuthGuard)
export class ParcelsController {
  constructor(private readonly parcelService: ParcelService) {}

  @Post('estimate')
  async estimateParcel(
    @Body(new ZodValidationPipe(parcelEstimateSchema))
    body: z.infer<typeof parcelEstimateSchema>,
  ) {
    return this.parcelService.estimateParcel(body);
  }

  @Post('request')
  async requestParcelDelivery(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createParcelSchema))
    body: z.infer<typeof createParcelSchema>,
  ) {
    return this.parcelService.requestParcelDelivery(identity, body);
  }

  @Get('mine')
  async listMyParcels(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.parcelService.listMyParcels(identity);
  }

  @Get(':id')
  async getParcelById(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.parcelService.getParcelById(identity, id);
  }

  @Post(':id/cancel')
  async cancelParcel(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.parcelService.cancelParcel(identity, id);
  }
}
