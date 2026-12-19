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
import { customerOnboardingSchema, toggleFavoriteSchema } from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { UsersService } from './users.service.js';

const createAddressSchema = z.object({
  label: z.string().trim().min(1).max(40),
  addressLine1: z.string().trim().min(3).max(200),
  addressLine2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  postalCode: z.string().trim().min(3).max(20),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  isDefault: z.boolean().default(false),
});

const updateAddressSchema = createAddressSchema.partial();

const updateCustomerProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(100),
  contactEmail: z.string().trim().email().optional().or(z.literal('')),
});

export type CreateAddressPayload = z.infer<typeof createAddressSchema>;
export type UpdateAddressPayload = z.infer<typeof updateAddressSchema>;
export type UpdateCustomerProfilePayload = z.infer<typeof updateCustomerProfileSchema>;

@ApiTags('Users')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller()
@UseGuards(AuthGuard)
export class UsersController {
  constructor(private readonly service: UsersService) {}

  @Get('me')
  getMe(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getMe(identity);
  }

  @Post('customers/onboard')
  async onboardCustomer(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(customerOnboardingSchema))
    body: z.infer<typeof customerOnboardingSchema>,
  ) {
    return this.service.onboardCustomer(identity, body);
  }

  @Get('customers/addresses')
  async listAddresses(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listAddresses(identity);
  }

  @Post('customers/addresses')
  async createAddress(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createAddressSchema))
    body: z.infer<typeof createAddressSchema>,
  ) {
    return this.service.createAddress(identity, body);
  }

  @Patch('customers/addresses/:addressId')
  async updateAddress(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('addressId', ParseUUIDPipe) addressId: string,
    @Body(new ZodValidationPipe(updateAddressSchema))
    body: z.infer<typeof updateAddressSchema>,
  ) {
    return this.service.updateAddress(identity, addressId, body);
  }

  @Delete('customers/addresses/:addressId')
  async deleteAddress(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('addressId', ParseUUIDPipe) addressId: string,
  ) {
    return this.service.deleteAddress(identity, addressId);
  }

  @Patch('customers/profile')
  async updateProfile(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(updateCustomerProfileSchema))
    body: z.infer<typeof updateCustomerProfileSchema>,
  ) {
    return this.service.updateProfile(identity, body);
  }

  @Delete('customers/account')
  async deleteCustomerAccount(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.deleteCustomerAccount(identity);
  }

  @Get('customers/favorites')
  async listFavorites(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listFavorites(identity);
  }

  @Post('customers/favorites/toggle')
  async toggleFavorite(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(toggleFavoriteSchema))
    body: z.infer<typeof toggleFavoriteSchema>,
  ) {
    return this.service.toggleFavorite(identity, body);
  }
}
