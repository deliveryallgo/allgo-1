import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  AuthenticatedIdentity,
  PartnerDocumentSummary,
  PartnerPayoutSummary,
  PartnerRatingSummary,
} from '@org/types';
import {
  deliveryProofSchema,
  paginationQuerySchema,
  partnerAvailabilitySchema,
  partnerOnboardingSchema,
  requestPayoutSchema,
  uploadPartnerDocumentSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PartnersService } from './partners.service.js';

const locationUpdateSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  heading: z.number().optional(),
  speedKmh: z.number().optional(),
  activeJobType: z.enum(['delivery', 'ride']).optional(),
  activeJobId: z.string().uuid().optional(),
});
@ApiTags('Partners')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('partners')
@UseGuards(AuthGuard)
export class PartnersController {
  constructor(private readonly service: PartnersService) {}

  @Get('me')
  getMyPartnerProfile(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getMyPartnerProfile(identity);
  }

  @Post('onboard')
  async onboardPartner(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(partnerOnboardingSchema))
    body: z.infer<typeof partnerOnboardingSchema>,
  ) {
    return this.service.onboardPartner(identity, body);
  }

  @Patch('availability')
  async updateAvailability(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(partnerAvailabilitySchema))
    body: z.infer<typeof partnerAvailabilitySchema>,
  ) {
    return this.service.updateAvailability(identity, body);
  }

  @Post('location')
  async recordLocation(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(locationUpdateSchema))
    body: z.infer<typeof locationUpdateSchema>,
  ) {
    return this.service.recordLocation(identity, body);
  }

  @Get('deliveries/active')
  async listActiveDeliveries(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listActiveDeliveries(identity);
  }

  @Get('deliveries/available')
  async listAvailableDeliveries(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listAvailableDeliveries(identity);
  }

  @Post('deliveries/:jobId/decline')
  async declineDeliveryJob(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.declineDeliveryJob(identity, jobId);
  }

  @Post('deliveries/:jobId/accept')
  async acceptDeliveryJob(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.acceptDeliveryJob(identity, jobId);
  }

  @Post('deliveries/:jobId/arrived-at-merchant')
  async arrivedAtMerchant(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.arrivedAtMerchant(identity, jobId);
  }

  @Post('deliveries/:jobId/pickup')
  async pickupDeliveryJob(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.pickupDeliveryJob(identity, jobId);
  }

  @Post('deliveries/:jobId/arrived-at-customer')
  async arrivedAtCustomer(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.arrivedAtCustomer(identity, jobId);
  }

  @Post('deliveries/:jobId/otp')
  async generateDeliveryOtp(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.generateDeliveryOtp(jobId, identity);
  }

  @Post('deliveries/:jobId/complete')
  async completeDeliveryJob(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body(new ZodValidationPipe(deliveryProofSchema))
    body: z.infer<typeof deliveryProofSchema>,
  ) {
    return this.service.completeDeliveryJob(identity, jobId, body);
  }

  @Get('deliveries/:jobId/stops')
  async listDeliveryStops(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.listDeliveryStops(identity, jobId);
  }

  @Post('deliveries/:jobId/stops/:stopId/complete')
  async completeDeliveryStop(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Param('stopId', ParseUUIDPipe) stopId: string,
  ) {
    return this.service.completeDeliveryStop(identity, jobId, stopId);
  }

  @Get('deliveries/:jobId/ride-eligibility')
  async getRideHandoffEligibility(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.service.getRideHandoffEligibility(identity, jobId);
  }

  @Get('earnings')
  async listEarnings(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listEarnings(identity);
  }

  @Get('earnings/summary')
  async getEarningsSummary(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getEarningsSummary(identity);
  }

  @Post('documents')
  async uploadDocument(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(uploadPartnerDocumentSchema))
    body: z.infer<typeof uploadPartnerDocumentSchema>,
  ): Promise<PartnerDocumentSummary> {
    return this.service.uploadDocument(identity, body);
  }

  @Get('payouts')
  async listPayouts(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query: z.infer<typeof paginationQuerySchema>,
  ): Promise<PartnerPayoutSummary[]> {
    return this.service.listPayouts(identity, query);
  }

  @Post('payouts/request')
  async requestPayout(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(requestPayoutSchema))
    body: z.infer<typeof requestPayoutSchema>,
  ): Promise<PartnerPayoutSummary> {
    return this.service.requestPayout(identity, body);
  }

  @Get('ratings')
  async listRatings(
    @CurrentIdentity() identity: AuthenticatedIdentity,
  ): Promise<PartnerRatingSummary[]> {
    return this.service.listRatings(identity);
  }

  @Get('me/cod-ledger')
  async getCodLedger(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getCodLedger(identity);
  }
}
