import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedIdentity } from '@org/types';
import {
  completeLaundryDriverLegSchema,
  createLaundryBookingSchema,
  createLaundryClaimSchema,
  createLaundryServiceSchema,
  intakeLaundryBookingSchema,
  rateLaundryBookingSchema,
  refundLaundryBookingSchema,
  rescheduleLaundryBookingSchema,
  respondLaundryIntakeSchema,
  updateLaundryBookingStatusSchema,
  updateLaundryServiceSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { LaundryService } from './laundry.service.js';

@ApiTags('Laundry')
@Controller('laundry')
export class LaundryController {
  constructor(private readonly laundryService: LaundryService) {}

  @Get('shops')
  listShops() {
    return this.laundryService.listShops();
  }

  @Get('shops/:storeId/services')
  listStoreServices(@Param('storeId') storeId: string) {
    return this.laundryService.listStoreServices(storeId);
  }

  @Post('services')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  createService(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createLaundryServiceSchema))
    body: z.infer<typeof createLaundryServiceSchema>,
  ) {
    return this.laundryService.createService(identity, body);
  }

  @Patch('services/:serviceId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  updateService(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('serviceId') serviceId: string,
    @Body(new ZodValidationPipe(updateLaundryServiceSchema))
    body: z.infer<typeof updateLaundryServiceSchema>,
  ) {
    return this.laundryService.updateService(identity, serviceId, body);
  }

  @Delete('services/:serviceId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  deleteService(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('serviceId') serviceId: string,
  ) {
    return this.laundryService.deleteService(identity, serviceId);
  }

  @Post('bookings')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  createBooking(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createLaundryBookingSchema))
    body: z.infer<typeof createLaundryBookingSchema>,
  ) {
    return this.laundryService.createBooking(identity, body);
  }

  @Get('bookings')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  listCustomerBookings(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.laundryService.listCustomerBookings(identity);
  }

  @Get('bookings/:bookingId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  getBooking(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId') bookingId: string,
  ) {
    return this.laundryService.getBooking(identity, bookingId);
  }

  @Post('bookings/:bookingId/cancel')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  cancelBooking(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId') bookingId: string,
  ) {
    return this.laundryService.cancelBooking(identity, bookingId);
  }

  @Post('bookings/:bookingId/payment/initiate')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  initiateBookingPayment(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.laundryService.initiateBookingPayment(identity, bookingId);
  }

  @Post('bookings/:bookingId/rate')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  rateBooking(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId') bookingId: string,
    @Body(new ZodValidationPipe(rateLaundryBookingSchema))
    body: z.infer<typeof rateLaundryBookingSchema>,
  ) {
    return this.laundryService.rateBooking(identity, bookingId, body);
  }

  @Get('stores/:storeId/bookings')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  listStoreBookings(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId') storeId: string,
  ) {
    return this.laundryService.listStoreBookings(identity, storeId);
  }

  @Patch('bookings/:bookingId/status')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  updateBookingStatus(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId') bookingId: string,
    @Body(new ZodValidationPipe(updateLaundryBookingStatusSchema))
    body: z.infer<typeof updateLaundryBookingStatusSchema>,
  ) {
    return this.laundryService.updateBookingStatus(identity, bookingId, body);
  }

  @Patch('bookings/:bookingId/intake')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  intakeBooking(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body(new ZodValidationPipe(intakeLaundryBookingSchema))
    body: z.infer<typeof intakeLaundryBookingSchema>,
  ) {
    return this.laundryService.intakeBooking(identity, bookingId, body);
  }

  @Post('bookings/:bookingId/intake-respond')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  respondToIntake(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body(new ZodValidationPipe(respondLaundryIntakeSchema))
    body: z.infer<typeof respondLaundryIntakeSchema>,
  ) {
    return this.laundryService.respondToIntake(identity, bookingId, body);
  }

  @Post('bookings/:bookingId/reschedule')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  rescheduleBooking(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body(new ZodValidationPipe(rescheduleLaundryBookingSchema))
    body: z.infer<typeof rescheduleLaundryBookingSchema>,
  ) {
    return this.laundryService.rescheduleBooking(identity, bookingId, body);
  }

  @Post('bookings/:bookingId/otp/:leg')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  regenerateHandoverOtp(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Param('leg') leg: 'pickup' | 'delivery',
  ) {
    return this.laundryService.regenerateHandoverOtp(identity, bookingId, leg);
  }

  @Get('bookings/:bookingId/invoice')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  getBookingInvoice(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.laundryService.getBookingInvoice(identity, bookingId);
  }

  @Post('bookings/:bookingId/refund')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  refundBooking(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body(new ZodValidationPipe(refundLaundryBookingSchema))
    body: z.infer<typeof refundLaundryBookingSchema>,
  ) {
    return this.laundryService.refundBooking(identity, bookingId, body);
  }

  @Post('bookings/:bookingId/claim')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  createClaim(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body(new ZodValidationPipe(createLaundryClaimSchema))
    body: z.infer<typeof createLaundryClaimSchema>,
  ) {
    return this.laundryService.createClaim(identity, bookingId, body);
  }

  @Get('driver/available')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  listAvailableDriverLegs(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.laundryService.listAvailableDriverLegs(identity);
  }

  @Post('bookings/:bookingId/driver/:leg/accept')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  acceptDriverLeg(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId') bookingId: string,
    @Param('leg') leg: 'pickup' | 'delivery',
  ) {
    return this.laundryService.acceptDriverLeg(identity, bookingId, leg);
  }

  @Post('bookings/:bookingId/driver/:leg/complete')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  completeDriverLeg(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('bookingId') bookingId: string,
    @Param('leg') leg: 'pickup' | 'delivery',
    @Body(new ZodValidationPipe(completeLaundryDriverLegSchema))
    body?: z.infer<typeof completeLaundryDriverLegSchema>,
  ) {
    return this.laundryService.completeDriverLeg(identity, bookingId, leg, body);
  }

  @Get('admin/bookings')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  listAllBookingsAdmin(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.laundryService.listAllBookingsAdmin(identity);
  }
}
