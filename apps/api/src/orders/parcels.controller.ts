import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  createParcelSchema,
  parcelEstimateSchema,
  parcelHandoverProofSchema,
  parcelInvoiceQuerySchema,
  rateParcelSchema,
  triggerRtoSchema,
} from './parcels/parcel.schema.js';
import { ParcelService } from './parcels/parcel.service.js';

@ApiTags('Parcels')
@Controller('parcels')
export class ParcelsController {
  constructor(private readonly parcelService: ParcelService) {}

  @Post('estimate')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async estimateParcel(
    @Body(new ZodValidationPipe(parcelEstimateSchema))
    body: z.infer<typeof parcelEstimateSchema>,
  ) {
    return this.parcelService.estimateParcel(body);
  }

  @Post('request')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async requestParcelDelivery(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createParcelSchema))
    body: z.infer<typeof createParcelSchema>,
  ) {
    return this.parcelService.requestParcelDelivery(identity, body);
  }

  @Get('mine')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async listMyParcels(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.parcelService.listMyParcels(identity);
  }

  @Get('track/:token')
  async trackByToken(@Param('token') token: string) {
    return this.parcelService.trackByToken(token);
  }

  @Get(':id')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async getParcelById(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.parcelService.getParcelById(identity, id);
  }

  @Post(':id/cancel')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async cancelParcel(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.parcelService.cancelParcel(identity, id);
  }

  @Post(':id/rto')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async triggerRto(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(triggerRtoSchema))
    body: z.infer<typeof triggerRtoSchema>,
  ) {
    return this.parcelService.triggerRto(identity, id, body);
  }

  @Get(':id/invoice')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async getParcelInvoice(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(parcelInvoiceQuerySchema))
    query: z.infer<typeof parcelInvoiceQuerySchema>,
  ) {
    return this.parcelService.getParcelInvoice(identity, id, query.gstin);
  }

  @Post(':id/rate')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async rateParcel(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rateParcelSchema))
    body: z.infer<typeof rateParcelSchema>,
  ) {
    return this.parcelService.rateParcel(identity, id, body);
  }

  @Post(':id/proof')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async recordHandoverProof(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(parcelHandoverProofSchema))
    body: z.infer<typeof parcelHandoverProofSchema>,
  ) {
    return this.parcelService.recordHandoverProof(identity, id, body);
  }
}
