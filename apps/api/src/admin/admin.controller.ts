import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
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
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import {
  acceptInvitationSchema,
  adminInviteSchema,
  createCashbackCreditSchema,
  createContentPageSchema,
  createFaqSchema,
  createPlatformBannerSchema,
  createPlatformCouponSchema,
  createPlatformServiceSchema,
  createSupportMessageSchema,
  paginationQuerySchema,
  processPayoutSchema,
  updateContentPageSchema,
  updateFaqSchema,
  updatePlatformBannerSchema,
  updatePlatformCouponSchema,
  updatePlatformServiceSchema,
  updateSupportTicketSchema,
  upsertAppConfigSchema,
  upsertPricingRuleSchema,
} from '@org/validation';
import type { Request as ExpressRequest } from 'express';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity, RequirePlatformPermission } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AdminService } from './admin.service.js';
import { PlatformDataService } from './platform-data.service.js';

const verifyEntitySchema = z.object({
  status: z.enum(['approved', 'rejected', 'suspended']),
  reason: z.string().max(500).optional(),
});

const suspendUserSchema = z.object({
  banned: z.boolean(),
  reason: z.string().max(500).optional(),
  banExpiresInSeconds: z.number().int().positive().nullable().optional(),
});

const createUserSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  phoneNumber: z.string().min(8).max(24).optional(),
  role: z.string().min(2).max(60).default('customer'),
  department: z.string().max(80).optional(),
});

const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  email: z.string().email().optional(),
  phoneNumber: z.string().min(8).max(24).nullable().optional(),
  role: z.string().min(2).max(60).optional(),
  emailVerified: z.boolean().optional(),
  phoneNumberVerified: z.boolean().optional(),
  department: z.string().max(80).nullable().optional(),
  staffStatus: z.enum(['active', 'inactive', 'suspended']).optional(),
});

const setUserPasswordSchema = z.object({
  newPassword: z.string().min(8).max(128),
});

const upsertSettingSchema = z.object({
  category: z.string().min(2).max(60),
  value: z.record(z.string(), z.unknown()),
});

const updateSafetyEventSchema = z.object({
  status: z.enum(['open', 'acknowledged', 'resolved', 'false_alarm']),
  notes: z.string().trim().max(500).optional(),
});

export type CreateUserPayload = z.infer<typeof createUserSchema>;
export type UpdateUserPayload = z.infer<typeof updateUserSchema>;
export type SetUserPasswordPayload = z.infer<typeof setUserPasswordSchema>;
export type VerifyEntityPayload = z.infer<typeof verifyEntitySchema>;
export type SuspendUserPayload = z.infer<typeof suspendUserSchema>;
export type UpsertSettingPayload = z.infer<typeof upsertSettingSchema>;
export type UpdateSafetyEventPayload = z.infer<typeof updateSafetyEventSchema>;

@ApiTags('Admin')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('admin')
@UseGuards(AuthGuard)
export class AdminController {
  constructor(
    private readonly service: AdminService,
    private readonly platformDataService: PlatformDataService,
  ) {}

  @Get('dashboard')
  @RequirePlatformPermission('admin:dashboard:read')
  async getDashboard() {
    return this.service.getDashboard();
  }

  @Get('users')
  @RequirePlatformPermission('users:read')
  async listUsers(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listUsers(query);
  }

  @Post('users')
  @RequirePlatformPermission('users:invite_admin')
  async createUser(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createUserSchema))
    body: z.infer<typeof createUserSchema>,
  ) {
    return this.service.createUser(identity, body);
  }

  @Get('users/:userId')
  @RequirePlatformPermission('users:read')
  async getUserDetails(@Param('userId') userId: string) {
    return this.service.getUserDetails(userId);
  }

  @Patch('users/:userId')
  @RequirePlatformPermission('users:suspend')
  async updateUser(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(updateUserSchema))
    body: z.infer<typeof updateUserSchema>,
  ) {
    return this.service.updateUser(identity, userId, body);
  }

  @Post('users/:userId/password')
  @RequirePlatformPermission('users:suspend')
  async setUserPassword(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Req() req: ExpressRequest,
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(setUserPasswordSchema))
    body: z.infer<typeof setUserPasswordSchema>,
  ) {
    return this.service.setUserPassword(identity, req, userId, body);
  }

  @Delete('users/:userId/sessions')
  @RequirePlatformPermission('users:sessions:revoke')
  async revokeAllUserSessions(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId') userId: string,
  ) {
    return this.service.revokeAllUserSessions(identity, userId);
  }

  @Patch('users/:userId/status')
  @RequirePlatformPermission('users:suspend')
  async updateUserStatus(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(suspendUserSchema))
    body: z.infer<typeof suspendUserSchema>,
  ) {
    return this.service.updateUserStatus(identity, userId, body);
  }

  @Delete('users/:userId')
  @RequirePlatformPermission('users:suspend')
  async removeUser(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Req() req: ExpressRequest,
    @Param('userId') userId: string,
  ) {
    return this.service.removeUser(identity, req, userId);
  }

  @Get('users/:userId/sessions')
  @RequirePlatformPermission('users:read')
  async listUserSessions(@Param('userId') userId: string) {
    return this.service.listUserSessions(userId);
  }

  @Delete('users/:userId/sessions/:sessionId')
  @RequirePlatformPermission('users:sessions:revoke')
  async revokeUserSession(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId') userId: string,
    @Param('sessionId') sessionId: string,
  ) {
    return this.service.revokeUserSession(identity, userId, sessionId);
  }

  @Post('invitations')
  @RequirePlatformPermission('users:invite_admin')
  async inviteAdmin(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(adminInviteSchema))
    body: z.infer<typeof adminInviteSchema>,
  ) {
    return this.service.inviteAdmin(identity, body);
  }

  @Post('invitations/accept')
  async acceptInvitation(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(acceptInvitationSchema))
    body: z.infer<typeof acceptInvitationSchema>,
  ) {
    return this.service.acceptInvitation(identity, body);
  }

  @Get('merchants')
  @RequirePlatformPermission('merchants:read')
  async listMerchants(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query?: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listMerchants(query);
  }

  @Patch('merchants/:merchantId/verify')
  @RequirePlatformPermission('merchants:verify')
  async verifyMerchant(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Body(new ZodValidationPipe(verifyEntitySchema))
    body: z.infer<typeof verifyEntitySchema>,
  ) {
    return this.service.verifyMerchant(identity, merchantId, body);
  }

  @Get('partners')
  @RequirePlatformPermission('partners:read')
  async listPartners(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query?: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listPartners(query);
  }

  @Patch('partners/:partnerId/verify')
  @RequirePlatformPermission('partners:verify')
  async verifyPartner(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body(new ZodValidationPipe(verifyEntitySchema))
    body: z.infer<typeof verifyEntitySchema>,
  ) {
    return this.service.verifyPartner(identity, partnerId, body);
  }

  @Get('orders')
  @RequirePlatformPermission('orders:read')
  async listAllOrders(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query?: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listAllOrders(query);
  }

  @Get('rides')
  @RequirePlatformPermission('rides:read')
  async listAllRides(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query?: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listAllRides(query);
  }

  @Get('subscriptions/plans')
  @RequirePlatformPermission('subscriptions:read')
  async listPlans(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query?: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listPlans(query);
  }

  @Get('services')
  @RequirePlatformPermission('settings:read')
  async listPlatformServices() {
    return this.platformDataService.listServices();
  }

  @Post('services')
  @RequirePlatformPermission('settings:manage')
  async createPlatformService(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createPlatformServiceSchema))
    body: z.infer<typeof createPlatformServiceSchema>,
  ) {
    return this.platformDataService.createService(identity, body);
  }

  @Patch('services/:id')
  @RequirePlatformPermission('settings:manage')
  async updatePlatformService(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updatePlatformServiceSchema))
    body: z.infer<typeof updatePlatformServiceSchema>,
  ) {
    return this.platformDataService.updateService(identity, id, body);
  }

  @Delete('services/:id')
  @RequirePlatformPermission('settings:manage')
  async disablePlatformService(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.platformDataService.disableService(identity, id);
  }

  @Get('banners')
  @RequirePlatformPermission('settings:read')
  async listPlatformBanners() {
    return this.platformDataService.listBanners();
  }

  @Post('banners')
  @RequirePlatformPermission('settings:manage')
  async createPlatformBanner(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createPlatformBannerSchema))
    body: z.infer<typeof createPlatformBannerSchema>,
  ) {
    return this.platformDataService.createBanner(identity, body);
  }

  @Patch('banners/:id')
  @RequirePlatformPermission('settings:manage')
  async updatePlatformBanner(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updatePlatformBannerSchema))
    body: z.infer<typeof updatePlatformBannerSchema>,
  ) {
    return this.platformDataService.updateBanner(identity, id, body);
  }

  @Delete('banners/:id')
  @RequirePlatformPermission('settings:manage')
  async deactivatePlatformBanner(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.platformDataService.deactivateBanner(identity, id);
  }

  @Get('app-config')
  @RequirePlatformPermission('settings:read')
  async listAppConfig() {
    return this.platformDataService.listAppConfig();
  }

  @Put('app-config/:key')
  @RequirePlatformPermission('settings:manage')
  async upsertAppConfig(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(upsertAppConfigSchema))
    body: z.infer<typeof upsertAppConfigSchema>,
  ) {
    return this.platformDataService.upsertAppConfig(identity, key, body);
  }

  @Get('pricing-rules')
  @RequirePlatformPermission('settings:read')
  async listPricingRules() {
    return this.platformDataService.listPricingRules();
  }

  @Put('pricing-rules/:serviceType')
  @RequirePlatformPermission('settings:manage')
  async upsertPricingRule(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('serviceType') serviceType: string,
    @Body(new ZodValidationPipe(upsertPricingRuleSchema))
    body: z.infer<typeof upsertPricingRuleSchema>,
  ) {
    return this.platformDataService.upsertPricingRule(identity, serviceType, body);
  }

  @Post('wallets/:userId/cashback')
  @RequirePlatformPermission('finance:manage')
  async creditCustomerCashback(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(createCashbackCreditSchema))
    body: z.infer<typeof createCashbackCreditSchema>,
  ) {
    return this.platformDataService.creditCustomerCashback(identity, userId, body);
  }

  @Get('coupons')
  @RequirePlatformPermission('settings:read')
  async listPlatformCoupons() {
    return this.platformDataService.listCoupons();
  }

  @Post('coupons')
  @RequirePlatformPermission('settings:manage')
  async createPlatformCoupon(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createPlatformCouponSchema))
    body: z.infer<typeof createPlatformCouponSchema>,
  ) {
    return this.platformDataService.createCoupon(identity, body);
  }

  @Patch('coupons/:id')
  @RequirePlatformPermission('settings:manage')
  async updatePlatformCoupon(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updatePlatformCouponSchema))
    body: z.infer<typeof updatePlatformCouponSchema>,
  ) {
    return this.platformDataService.updateCoupon(identity, id, body);
  }

  @Delete('coupons/:id')
  @RequirePlatformPermission('settings:manage')
  async deactivatePlatformCoupon(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.platformDataService.deactivateCoupon(identity, id);
  }

  @Get('faqs')
  @RequirePlatformPermission('content:moderate')
  async listFaqs() {
    return this.platformDataService.listFaqs();
  }

  @Post('faqs')
  @RequirePlatformPermission('content:moderate')
  async createFaq(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createFaqSchema))
    body: z.infer<typeof createFaqSchema>,
  ) {
    return this.platformDataService.createFaq(identity, body);
  }

  @Patch('faqs/:id')
  @RequirePlatformPermission('content:moderate')
  async updateFaq(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateFaqSchema))
    body: z.infer<typeof updateFaqSchema>,
  ) {
    return this.platformDataService.updateFaq(identity, id, body);
  }

  @Delete('faqs/:id')
  @RequirePlatformPermission('content:moderate')
  async deleteFaq(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.platformDataService.deleteFaq(identity, id);
  }

  @Get('content-pages')
  @RequirePlatformPermission('content:moderate')
  async listContentPages() {
    return this.platformDataService.listContentPages();
  }

  @Post('content-pages')
  @RequirePlatformPermission('content:moderate')
  async createContentPage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createContentPageSchema))
    body: z.infer<typeof createContentPageSchema>,
  ) {
    return this.platformDataService.createContentPage(identity, body);
  }

  @Patch('content-pages/:id')
  @RequirePlatformPermission('content:moderate')
  async updateContentPage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateContentPageSchema))
    body: z.infer<typeof updateContentPageSchema>,
  ) {
    return this.platformDataService.updateContentPage(identity, id, body);
  }

  @Delete('content-pages/:id')
  @RequirePlatformPermission('content:moderate')
  async deleteContentPage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.platformDataService.deleteContentPage(identity, id);
  }

  @Get('support/tickets')
  @RequirePlatformPermission('orders:read')
  async listSupportTickets() {
    return this.platformDataService.listSupportTickets();
  }

  @Patch('support/tickets/:id')
  @RequirePlatformPermission('orders:manage')
  async updateSupportTicket(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateSupportTicketSchema))
    body: z.infer<typeof updateSupportTicketSchema>,
  ) {
    return this.platformDataService.updateSupportTicket(identity, id, body);
  }

  @Post('support/tickets/:id/messages')
  @RequirePlatformPermission('orders:manage')
  async replyToSupportTicket(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(createSupportMessageSchema))
    body: z.infer<typeof createSupportMessageSchema>,
  ) {
    return this.platformDataService.replyToSupportTicket(identity, id, body);
  }

  @Get('settings')
  @RequirePlatformPermission('settings:read')
  async listSettings() {
    return this.service.listSettings();
  }

  @Put('settings/:key')
  @RequirePlatformPermission('settings:manage')
  async upsertSetting(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(upsertSettingSchema))
    body: z.infer<typeof upsertSettingSchema>,
  ) {
    return this.service.upsertSetting(identity, key, body);
  }

  @Get('audit-logs')
  @RequirePlatformPermission('settings:read')
  async listAuditLogs(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listAuditLogs(query);
  }

  @Get('payouts')
  @RequirePlatformPermission('partners:payouts:manage')
  async listPayouts(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listPayouts(query);
  }

  @Patch('payouts/:payoutId')
  @RequirePlatformPermission('partners:payouts:manage')
  async processPayout(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body(new ZodValidationPipe(processPayoutSchema))
    body: z.infer<typeof processPayoutSchema>,
  ) {
    return this.service.processPayout(identity, payoutId, body);
  }

  @Get('safety-events')
  @RequirePlatformPermission('rides:read')
  async listSafetyEvents(
    @Query(new ZodValidationPipe(paginationQuerySchema))
    query: z.infer<typeof paginationQuerySchema>,
  ) {
    return this.service.listSafetyEvents(query);
  }

  @Patch('safety-events/:eventId')
  @RequirePlatformPermission('rides:manage')
  async updateSafetyEvent(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body(new ZodValidationPipe(updateSafetyEventSchema))
    body: z.infer<typeof updateSafetyEventSchema>,
  ) {
    return this.service.updateSafetyEvent(identity, eventId, body);
  }
}
