import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { AuthenticatedIdentity, RideQuoteSummary, RideTripSummary } from '@org/types';
import {
  completeRideTripSchema,
  rateRideTripSchema,
  recordRideChargesSchema,
  reportRideLostItemSchema,
  rideEstimateSchema,
  rideHandoffRequestSchema,
  rideHandoffRespondSchema,
  rideRequestSchema,
  startRideTripSchema,
  tipRideTripSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { type RideInvoiceReceiptData, RidesService } from './rides.service.js';

const safetyEventSchema = z.object({
  eventType: z.enum(['sos', 'route_deviation', 'support_alert']),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  notes: z.string().max(500).optional(),
});

const cancelRideSchema = z.object({
  reason: z.string().min(2).max(300),
});

const completeRideTripWithPaymentSchema = completeRideTripSchema.extend({
  cashCollected: z.boolean().optional(),
  providerTransactionId: z.string().trim().min(3).max(200).optional(),
});

const confirmRidePaymentSchema = z.object({
  cashCollected: z.boolean().optional(),
  providerTransactionId: z.string().trim().min(3).max(200).optional(),
});
@ApiTags('Rides')
@Controller('rides')
export class RidesController {
  constructor(private readonly service: RidesService) {}

  @Get('categories')
  async listCategories() {
    return this.service.listCategories();
  }

  @Get('share/:shareToken')
  @ApiOperation({ summary: 'Public sanitized live trip tracking via share token' })
  async getSharedTrip(@Param('shareToken') shareToken: string) {
    return this.service.getShareTripByToken(shareToken);
  }

  @Post('estimate')
  async estimateFares(
    @Body(new ZodValidationPipe(rideEstimateSchema))
    body: z.infer<typeof rideEstimateSchema>,
  ) {
    return this.service.estimateFares(body);
  }

  @Post('quotes')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createQuotes(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(rideEstimateSchema))
    body: z.infer<typeof rideEstimateSchema>,
  ): Promise<RideQuoteSummary[]> {
    return this.service.createQuotes(identity, body);
  }

  @Post('request')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async requestRide(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(rideRequestSchema))
    body: z.infer<typeof rideRequestSchema>,
  ) {
    return this.service.requestRide(identity, body);
  }

  @Post('handoff')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async requestRideHandoff(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(rideHandoffRequestSchema))
    body: z.infer<typeof rideHandoffRequestSchema>,
  ) {
    return this.service.requestRideHandoff(identity, body);
  }

  @Post(':requestId/handoff-respond')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async respondToRideHandoff(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body(new ZodValidationPipe(rideHandoffRespondSchema))
    body: z.infer<typeof rideHandoffRespondSchema>,
  ) {
    return this.service.respondToRideHandoff(identity, requestId, body);
  }

  @Get('partner/active')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async getPartnerActiveRide(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getPartnerActiveRide(identity);
  }

  @Get('available')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async listAvailableRideRequests(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listAvailableRideRequests(identity);
  }

  @Post(':requestId/accept')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async acceptRideRequest(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.service.acceptRideRequest(identity, requestId);
  }

  @Post('trips/:tripId/arrived')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async arriveAtPickup(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
  ) {
    return this.service.arriveAtPickup(identity, tripId);
  }

  @Post('trips/:tripId/start')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async startTrip(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(startRideTripSchema))
    body: z.infer<typeof startRideTripSchema>,
  ) {
    return this.service.startTrip(identity, tripId, body);
  }

  @Post('trips/:tripId/complete')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async completeTrip(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(completeRideTripWithPaymentSchema))
    body?: z.infer<typeof completeRideTripWithPaymentSchema>,
  ) {
    return this.service.completeTrip(identity, tripId, body);
  }

  @Post('trips/:tripId/payment/intent')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  @ApiOperation({ summary: 'Create or retry online payment intent for completed ride' })
  async createOnlinePaymentIntent(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
  ) {
    return this.service.createOnlinePaymentIntent(identity, tripId);
  }

  @Post('trips/:tripId/payment/confirm')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async confirmRidePayment(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(confirmRidePaymentSchema))
    body: z.infer<typeof confirmRidePaymentSchema>,
  ) {
    return this.service.confirmRidePayment(identity, tripId, body);
  }

  @Post('trips/:tripId/cancel')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async cancelTripByPartner(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(cancelRideSchema))
    body: z.infer<typeof cancelRideSchema>,
  ) {
    return this.service.cancelTripByPartner(identity, tripId, body);
  }

  @Post(':requestId/cancel')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async cancelRide(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body(new ZodValidationPipe(cancelRideSchema))
    body: z.infer<typeof cancelRideSchema>,
  ) {
    return this.service.cancelRide(identity, requestId, body);
  }

  @Post('trips/:tripId/rate')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async rateTrip(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(rateRideTripSchema))
    body: z.infer<typeof rateRideTripSchema>,
  ) {
    return this.service.rateTrip(identity, tripId, body);
  }

  @Post('trips/:tripId/safety-event')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async reportSafetyEvent(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(safetyEventSchema))
    body: z.infer<typeof safetyEventSchema>,
  ) {
    return this.service.reportSafetyEvent(identity, tripId, body);
  }

  @Post('trips/:tripId/charges')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async recordTripCharges(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(recordRideChargesSchema))
    body: z.infer<typeof recordRideChargesSchema>,
  ) {
    return this.service.recordTripCharges(identity, tripId, body);
  }

  @Post('trips/:tripId/share')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createShareLink(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
  ) {
    return this.service.createOrGetShareLink(identity, tripId);
  }

  @Post('trips/:tripId/tip')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async tipTrip(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(tipRideTripSchema))
    body: z.infer<typeof tipRideTripSchema>,
  ) {
    return this.service.tipTrip(identity, tripId, body);
  }

  @Get('trips/:tripId/receipt')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async getTripReceipt(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
  ): Promise<RideInvoiceReceiptData> {
    return this.service.getTripReceipt(identity, tripId);
  }

  @Post('trips/:tripId/lost-item')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async reportLostItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body(new ZodValidationPipe(reportRideLostItemSchema))
    body: z.infer<typeof reportRideLostItemSchema>,
  ) {
    return this.service.reportLostItem(identity, tripId, body);
  }

  @Get('requests/:requestId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async getRideRequest(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.service.getRideRequest(identity, requestId);
  }

  @Get('trips/:tripId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async getTrip(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('tripId', ParseUUIDPipe) tripId: string,
  ): Promise<RideTripSummary> {
    return this.service.getTrip(identity, tripId);
  }

  @Get('mine')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async listCustomerRides(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listCustomerRides(identity);
  }
}
