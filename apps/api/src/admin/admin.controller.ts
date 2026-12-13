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
  paginationQuerySchema,
  processPayoutSchema,
} from '@org/validation';
import type { Request as ExpressRequest } from 'express';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity, RequirePlatformPermission } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminService } from './admin.service';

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
  constructor(private readonly service: AdminService) {}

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
  async listMerchants() {
    return this.service.listMerchants();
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
  async listPartners() {
    return this.service.listPartners();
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
  async listAllOrders() {
    return this.service.listAllOrders();
  }

  @Get('rides')
  @RequirePlatformPermission('rides:read')
  async listAllRides() {
    return this.service.listAllRides();
  }

  @Get('subscriptions/plans')
  @RequirePlatformPermission('subscriptions:read')
  async listPlans() {
    return this.service.listPlans();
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
  @RequirePlatformPermission('admin:dashboard:read')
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
  @RequirePlatformPermission('rides:read')
  async updateSafetyEvent(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body(new ZodValidationPipe(updateSafetyEventSchema))
    body: z.infer<typeof updateSafetyEventSchema>,
  ) {
    return this.service.updateSafetyEvent(identity, eventId, body);
  }
}
