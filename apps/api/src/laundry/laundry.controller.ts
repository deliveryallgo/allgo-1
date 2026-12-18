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
  createLaundryBookingSchema,
  createLaundryServiceSchema,
  intakeLaundryBookingSchema,
  rateLaundryBookingSchema,
  updateLaundryBookingStatusSchema,
  updateLaundryServiceSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { LaundryService } from './laundry.service';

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
  ) {
    return this.laundryService.completeDriverLeg(identity, bookingId, leg);
  }

  @Get('admin/bookings')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  listAllBookingsAdmin(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.laundryService.listAllBookingsAdmin(identity);
  }
}
