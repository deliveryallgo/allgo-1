import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { customerSubscribeSchema } from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SubscriptionsService } from './subscriptions.service.js';

const merchantPlanSubscribeSchema = z.object({
  planId: z.string().uuid(),
  billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
});

export type MerchantPlanSubscribePayload = z.infer<typeof merchantPlanSubscribeSchema>;

@ApiTags('Subscriptions')
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly service: SubscriptionsService) {}

  @Get('plans')
  async listMerchantPlans() {
    return this.service.listMerchantPlans();
  }

  @Get('customer/mine')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async listMySubscriptions(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listMySubscriptions(identity);
  }

  @Post('customer/follow')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async followBusiness(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(customerSubscribeSchema))
    body: z.infer<typeof customerSubscribeSchema>,
  ) {
    return this.service.followBusiness(identity, body);
  }

  @Delete('customer/follow/:subscriptionId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async unfollowBusiness(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('subscriptionId', ParseUUIDPipe) subscriptionId: string,
  ) {
    return this.service.unfollowBusiness(identity, subscriptionId);
  }

  @Post('merchant/:merchantId/subscribe')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async subscribeMerchantPlan(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(merchantPlanSubscribeSchema))
    body: z.infer<typeof merchantPlanSubscribeSchema>,
  ) {
    return this.service.subscribeMerchantPlan(identity, merchantId, body);
  }
}
