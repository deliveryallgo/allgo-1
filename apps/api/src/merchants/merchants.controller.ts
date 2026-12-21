import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { MerchantVertical } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import {
  acceptInvitationSchema,
  createBrandSchema,
  createMerchantContentSchema,
  createStoreSchema,
  inviteMerchantMemberSchema,
  merchantOnboardingSchema,
  merchantVerticalEnum,
  submitStoreVerticalKycSchema,
  updateStoreVerticalStatusSchema,
  uploadMerchantDocumentSchema,
  upsertBusinessHoursSchema,
  upsertServiceAreasSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { MerchantsService } from './merchants.service.js';

@ApiTags('Merchants')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('merchants')
@UseGuards(AuthGuard)
export class MerchantsController {
  constructor(private readonly service: MerchantsService) {}

  @Get('mine')
  getMyMerchants(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getMyMerchants(identity);
  }

  @Get('studio/bootstrap')
  getStudioBootstrap(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getStudioBootstrap(identity);
  }

  @Post('onboard')
  async onboardMerchant(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(merchantOnboardingSchema))
    body: z.infer<typeof merchantOnboardingSchema>,
  ) {
    return this.service.onboardMerchant(identity, body);
  }

  @Get(':merchantId/stores')
  async listMerchantStores(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
  ) {
    return this.service.listMerchantStores(identity, merchantId);
  }

  @Post(':merchantId/brands')
  async createBrand(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(createBrandSchema))
    body: z.infer<typeof createBrandSchema>,
  ) {
    return this.service.createBrand(identity, merchantId, body);
  }

  @Post(':merchantId/stores')
  async createStore(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(createStoreSchema))
    body: z.infer<typeof createStoreSchema>,
  ) {
    return this.service.createStore(identity, merchantId, body);
  }

  @Post(':merchantId/staff/invite')
  async inviteStaff(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(inviteMerchantMemberSchema))
    body: z.infer<typeof inviteMerchantMemberSchema>,
  ) {
    return this.service.inviteStaff(identity, merchantId, body);
  }

  @Post('invitations/accept')
  async acceptInvitation(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(acceptInvitationSchema))
    body: z.infer<typeof acceptInvitationSchema>,
  ) {
    return this.service.acceptInvitation(identity, body);
  }

  @Post(':merchantId/documents')
  async uploadDocument(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(uploadMerchantDocumentSchema))
    body: z.infer<typeof uploadMerchantDocumentSchema>,
  ) {
    return this.service.uploadDocument(identity, merchantId, body);
  }

  @Put('stores/:storeId/hours')
  async upsertBusinessHours(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodValidationPipe(upsertBusinessHoursSchema))
    body: z.infer<typeof upsertBusinessHoursSchema>,
  ) {
    return this.service.upsertBusinessHours(identity, storeId, body);
  }

  @Put('stores/:storeId/service-areas')
  async upsertServiceAreas(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodValidationPipe(upsertServiceAreasSchema))
    body: z.infer<typeof upsertServiceAreasSchema>,
  ) {
    return this.service.upsertServiceAreas(identity, storeId, body);
  }

  @Post(':merchantId/content')
  async createContent(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(createMerchantContentSchema))
    body: z.infer<typeof createMerchantContentSchema>,
  ) {
    return this.service.createContent(identity, merchantId, body);
  }

  @Patch('stores/:storeId/verticals/:vertical/status')
  async updateStoreVerticalStatus(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('vertical', new ZodValidationPipe(merchantVerticalEnum)) vertical: MerchantVertical,
    @Body(new ZodValidationPipe(updateStoreVerticalStatusSchema))
    body: z.infer<typeof updateStoreVerticalStatusSchema>,
  ) {
    return this.service.updateStoreVerticalStatus(identity, storeId, vertical, body);
  }

  @Post('stores/:storeId/verticals/:vertical/kyc')
  async submitStoreVerticalKyc(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('vertical', new ZodValidationPipe(merchantVerticalEnum)) vertical: MerchantVertical,
    @Body(new ZodValidationPipe(submitStoreVerticalKycSchema))
    body: z.infer<typeof submitStoreVerticalKycSchema>,
  ) {
    return this.service.submitStoreVerticalKyc(identity, storeId, vertical, body);
  }

  @Patch('stores/:storeId/status')
  async toggleStoreStatus(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(
      new ZodValidationPipe(
        z.object({
          isOpen: z.boolean().optional(),
          busyDelayMinutes: z.number().int().min(0).max(120).optional(),
          preparationTimeMinutes: z.number().int().min(5).max(180).optional(),
          packagingFee: z.number().min(0).max(500).optional(),
        }),
      ),
    )
    body: {
      isOpen?: boolean;
      busyDelayMinutes?: number;
      preparationTimeMinutes?: number;
      packagingFee?: number;
    },
  ) {
    return this.service.toggleStoreStatus(identity, storeId, body);
  }
}
