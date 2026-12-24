import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedIdentity } from '@org/types';
import {
  customerActivityQuerySchema,
  recordConsentSchema,
  reviewKycDocumentSchema,
  submitKycDocumentSchema,
  updateCustomerComplianceProfileSchema,
  updateMerchantCommissionSchema,
  upsertKycRequirementSchema,
  upsertMerchantLegalSchema,
  upsertPartnerPersonalSchema,
  upsertPayoutAccountSchema,
} from '@org/validation';
import { z } from 'zod';
import {
  AuthGuard,
  CurrentIdentity,
  RequirePlatformPermission,
} from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ComplianceService } from './compliance.service.js';

const SUBJECT_TYPES = new Set(['merchant', 'store', 'partner', 'vehicle']);
const PAYOUT_OWNER_TYPES = new Set(['merchant', 'partner']);

@ApiTags('Compliance')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('compliance')
@UseGuards(AuthGuard)
export class ComplianceController {
  constructor(private readonly service: ComplianceService) {}

  @Get('consents/mine')
  listMyConsents(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listMyConsents(identity);
  }

  @Post('consents')
  recordConsent(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(recordConsentSchema))
    body: z.infer<typeof recordConsentSchema>,
  ) {
    return this.service.recordConsent(identity, body);
  }

  @Delete('consents/:consentId')
  withdrawConsent(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('consentId', ParseUUIDPipe) consentId: string,
  ) {
    return this.service.withdrawConsent(identity, consentId);
  }

  @Patch('customer/profile')
  updateCustomerComplianceProfile(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(updateCustomerComplianceProfileSchema))
    body: z.infer<typeof updateCustomerComplianceProfileSchema>,
  ) {
    return this.service.updateCustomerComplianceProfile(identity, body);
  }

  @Get('partners/personal')
  getPartnerPersonal(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getPartnerPersonal(identity);
  }

  @Put('partners/personal')
  upsertPartnerPersonal(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(upsertPartnerPersonalSchema))
    body: z.infer<typeof upsertPartnerPersonalSchema>,
  ) {
    return this.service.upsertPartnerPersonal(identity, body);
  }

  @Get('merchants/:merchantId/legal')
  getMerchantLegal(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
  ) {
    return this.service.getMerchantLegal(identity, merchantId);
  }

  @Put('merchants/:merchantId/legal')
  upsertMerchantLegal(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(upsertMerchantLegalSchema))
    body: z.infer<typeof upsertMerchantLegalSchema>,
  ) {
    return this.service.upsertMerchantLegal(identity, merchantId, body);
  }

  @Get('payout-accounts/:ownerType/:ownerId')
  getPayoutAccount(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('ownerType') ownerType: string,
    @Param('ownerId', ParseUUIDPipe) ownerId: string,
  ) {
    if (!PAYOUT_OWNER_TYPES.has(ownerType)) {
      throw new BadRequestException('ownerType must be merchant or partner');
    }
    return this.service.getPayoutAccount(
      identity,
      ownerType as 'merchant' | 'partner',
      ownerId,
    );
  }

  @Put('payout-accounts')
  upsertPayoutAccount(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(upsertPayoutAccountSchema))
    body: z.infer<typeof upsertPayoutAccountSchema>,
  ) {
    return this.service.upsertPayoutAccount(identity, body);
  }

  @Get('kyc/requirements')
  listKycRequirements(
    @Query('subjectType') subjectType?: string,
    @Query('service') service?: string,
  ) {
    return this.service.listKycRequirements(subjectType, service);
  }

  @Get('kyc/partners/missing')
  getMissingPartnerDocuments(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.getMissingPartnerDocuments(identity);
  }

  @Post('kyc/documents')
  submitKycDocument(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(submitKycDocumentSchema))
    body: z.infer<typeof submitKycDocumentSchema>,
  ) {
    return this.service.submitKycDocument(identity, body);
  }

  @Get('kyc/documents/:subjectType/:subjectId')
  listKycDocumentsForSubject(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('subjectType') subjectType: string,
    @Param('subjectId', ParseUUIDPipe) subjectId: string,
  ) {
    if (!SUBJECT_TYPES.has(subjectType)) {
      throw new BadRequestException('subjectType must be merchant, store, partner, or vehicle');
    }
    return this.service.listKycDocumentsForSubject(
      identity,
      subjectType as 'merchant' | 'store' | 'partner' | 'vehicle',
      subjectId,
    );
  }

  @Get('admin/kyc/documents')
  listAdminKycDocuments(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query('status') status?: string,
    @Query('subjectType') subjectType?: string,
    @Query('docType') docType?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.service.listAdminKycDocuments(identity, {
      status,
      subjectType,
      docType,
      limit,
      offset,
    });
  }

  @Patch('admin/merchants/:merchantId/commission')
  @RequirePlatformPermission('finance:manage')
  updateMerchantCommission(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(updateMerchantCommissionSchema))
    body: z.infer<typeof updateMerchantCommissionSchema>,
  ) {
    return this.service.updateMerchantCommission(identity, merchantId, body.commissionBps);
  }

  @Patch('admin/kyc/documents/:docId/review')
  reviewKycDocument(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Body(new ZodValidationPipe(reviewKycDocumentSchema))
    body: z.infer<typeof reviewKycDocumentSchema>,
  ) {
    return this.service.reviewKycDocument(identity, docId, body);
  }

  @Put('admin/kyc/requirements')
  @RequirePlatformPermission('settings:manage')
  upsertKycRequirement(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(upsertKycRequirementSchema))
    body: z.infer<typeof upsertKycRequirementSchema>,
  ) {
    return this.service.upsertKycRequirement(identity, body);
  }

  @Get('activity/mine')
  listMyActivity(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query(new ZodValidationPipe(customerActivityQuerySchema))
    query: z.infer<typeof customerActivityQuerySchema>,
  ) {
    return this.service.listMyActivity(identity, query);
  }
}
