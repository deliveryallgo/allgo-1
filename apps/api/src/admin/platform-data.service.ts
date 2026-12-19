import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  and,
  appConfig,
  auditLogs,
  contentPages,
  customerProfiles,
  desc,
  eq,
  faqs,
  getDb,
  offers,
  platformBanners,
  pricingRules,
  serviceCategories,
  supportMessages,
  supportTickets,
} from '@org/database';
import { toMoneyString } from '@org/utils';
import type { AuthenticatedIdentity } from '@org/types';
import {
  createCashbackCreditSchema,
  createContentPageSchema,
  createFaqSchema,
  createPlatformBannerSchema,
  createPlatformCouponSchema,
  createPlatformServiceSchema,
  createSupportMessageSchema,
  pricingServiceTypeSchema,
  supportConfigSchema,
  updateContentPageSchema,
  updateFaqSchema,
  updatePlatformBannerSchema,
  updatePlatformCouponSchema,
  updatePlatformServiceSchema,
  updateSupportTicketSchema,
  upsertAppConfigSchema,
  upsertPricingRuleSchema,
} from '@org/validation';
import { z } from 'zod';
import { WalletService } from '../wallet/wallet.service.js';

type CreatePlatformService = z.infer<typeof createPlatformServiceSchema>;
type UpdatePlatformService = z.infer<typeof updatePlatformServiceSchema>;
type CreatePlatformBanner = z.infer<typeof createPlatformBannerSchema>;
type UpdatePlatformBanner = z.infer<typeof updatePlatformBannerSchema>;
type CreatePlatformCoupon = z.infer<typeof createPlatformCouponSchema>;
type UpdatePlatformCoupon = z.infer<typeof updatePlatformCouponSchema>;
type CreateFaq = z.infer<typeof createFaqSchema>;
type UpdateFaq = z.infer<typeof updateFaqSchema>;
type CreateContentPage = z.infer<typeof createContentPageSchema>;
type UpdateContentPage = z.infer<typeof updateContentPageSchema>;
type UpdateSupportTicket = z.infer<typeof updateSupportTicketSchema>;
type CreateSupportMessage = z.infer<typeof createSupportMessageSchema>;
type UpsertAppConfig = z.infer<typeof upsertAppConfigSchema>;
type UpsertPricingRule = z.infer<typeof upsertPricingRuleSchema>;
type CashbackCredit = z.infer<typeof createCashbackCreditSchema>;

@Injectable()
export class PlatformDataService {
  constructor(private readonly walletService: WalletService) {}

  private async audit(
    identity: AuthenticatedIdentity,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata: Record<string, unknown> = {},
  ) {
    await getDb().insert(auditLogs).values({
      actorUserId: identity.userId,
      action,
      resourceType,
      resourceId,
      metadata,
    });
  }

  async listServices() {
    return getDb().select().from(serviceCategories).orderBy(serviceCategories.sortOrder);
  }

  async createService(identity: AuthenticatedIdentity, body: CreatePlatformService) {
    const [service] = await getDb().insert(serviceCategories).values(body).returning();
    await this.audit(identity, 'service_category.created', 'service_category', service.id, {
      slug: service.slug,
      serviceType: service.serviceType,
    });
    return service;
  }

  async updateService(identity: AuthenticatedIdentity, id: string, body: UpdatePlatformService) {
    if (Object.keys(body).length === 0) {
      throw new BadRequestException('At least one service field is required');
    }
    const [service] = await getDb()
      .update(serviceCategories)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(serviceCategories.id, id))
      .returning();
    if (!service) throw new NotFoundException('Service category not found');
    await this.audit(identity, 'service_category.updated', 'service_category', id, {
      changes: body,
    });
    return service;
  }

  async disableService(identity: AuthenticatedIdentity, id: string) {
    const [service] = await getDb()
      .update(serviceCategories)
      .set({ status: 'disabled', updatedAt: new Date() })
      .where(eq(serviceCategories.id, id))
      .returning();
    if (!service) throw new NotFoundException('Service category not found');
    await this.audit(identity, 'service_category.disabled', 'service_category', id, {
      slug: service.slug,
    });
    return { disabled: true };
  }

  async listBanners() {
    return getDb().select().from(platformBanners).orderBy(platformBanners.sortOrder);
  }

  async createBanner(identity: AuthenticatedIdentity, body: CreatePlatformBanner) {
    const [banner] = await getDb()
      .insert(platformBanners)
      .values({
        ...body,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
      })
      .returning();
    await this.audit(identity, 'platform_banner.created', 'platform_banner', banner.id, {
      placement: banner.placement,
    });
    return banner;
  }

  async updateBanner(identity: AuthenticatedIdentity, id: string, body: UpdatePlatformBanner) {
    if (Object.keys(body).length === 0) {
      throw new BadRequestException('At least one banner field is required');
    }
    const { startsAt, endsAt, ...rest } = body;
    const [banner] = await getDb()
      .update(platformBanners)
      .set({
        ...rest,
        ...(startsAt !== undefined ? { startsAt: startsAt ? new Date(startsAt) : null } : {}),
        ...(endsAt !== undefined ? { endsAt: endsAt ? new Date(endsAt) : null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(platformBanners.id, id))
      .returning();
    if (!banner) throw new NotFoundException('Platform banner not found');
    await this.audit(identity, 'platform_banner.updated', 'platform_banner', id, {
      changes: body,
    });
    return banner;
  }

  async deactivateBanner(identity: AuthenticatedIdentity, id: string) {
    const [banner] = await getDb()
      .update(platformBanners)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(platformBanners.id, id))
      .returning();
    if (!banner) throw new NotFoundException('Platform banner not found');
    await this.audit(identity, 'platform_banner.deactivated', 'platform_banner', id, {
      title: banner.title,
    });
    return { deactivated: true };
  }

  async listAppConfig() {
    return getDb().select().from(appConfig);
  }

  async upsertAppConfig(identity: AuthenticatedIdentity, key: string, body: UpsertAppConfig) {
    if (key !== 'onboardingSlides' && key !== 'support_config') {
      throw new BadRequestException('Unsupported public app-config key');
    }
    const value = key === 'support_config' ? supportConfigSchema.parse(body.value) : body.value;
    const [config] = await getDb()
      .insert(appConfig)
      .values({ key, value })
      .onConflictDoUpdate({
        target: appConfig.key,
        set: { value, updatedAt: new Date() },
      })
      .returning();
    await this.audit(identity, 'app_config.upserted', 'app_config', key);
    return config;
  }

  async listPricingRules() {
    return getDb().select().from(pricingRules).orderBy(pricingRules.serviceType);
  }

  async upsertPricingRule(
    identity: AuthenticatedIdentity,
    serviceType: string,
    body: UpsertPricingRule,
  ) {
    const parsedServiceType = pricingServiceTypeSchema.safeParse(serviceType);
    if (!parsedServiceType.success) {
      throw new BadRequestException('Unsupported pricing service type');
    }
    const [rule] = await getDb()
      .insert(pricingRules)
      .values({ serviceType: parsedServiceType.data, ...body })
      .onConflictDoUpdate({
        target: pricingRules.serviceType,
        set: { ...body, updatedAt: new Date() },
      })
      .returning();
    await this.audit(identity, 'pricing_rule.upserted', 'pricing_rule', rule.id, {
      serviceType: rule.serviceType,
    });
    return rule;
  }

  async creditCustomerCashback(
    identity: AuthenticatedIdentity,
    userId: string,
    body: CashbackCredit,
  ) {
    const [customer] = await getDb()
      .select({ id: customerProfiles.id })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, userId))
      .limit(1);
    if (!customer) throw new NotFoundException('Customer account not found');
    const entry = await this.walletService.creditUser({
      userId,
      amountPaise: body.amountPaise,
      type: 'credit_cashback',
      idempotencyKey: body.idempotencyKey,
      description: body.description,
      referenceType: body.referenceType,
      referenceId: body.referenceId,
    });
    await this.audit(identity, 'wallet.cashback_credited', 'wallet_ledger', entry.id, {
      userId,
      amountPaise: body.amountPaise,
      idempotencyKey: body.idempotencyKey,
    });
    return entry;
  }

  async listCoupons() {
    return getDb()
      .select()
      .from(offers)
      .where(eq(offers.scope, 'platform'))
      .orderBy(desc(offers.createdAt));
  }

  async createCoupon(identity: AuthenticatedIdentity, body: CreatePlatformCoupon) {
    const [existing] = await getDb()
      .select({ id: offers.id })
      .from(offers)
      .where(and(eq(offers.scope, 'platform'), eq(offers.code, body.code.toUpperCase())))
      .limit(1);
    if (existing) throw new BadRequestException('Platform coupon code is already in use');
    const [offer] = await getDb()
      .insert(offers)
      .values({
        storeId: null,
        scope: 'platform',
        title: body.title,
        code: body.code.toUpperCase(),
        discountType: body.discountType,
        discountValue: toMoneyString(body.discountValue),
        minOrderAmount:
          body.minOrderAmount === undefined ? null : toMoneyString(body.minOrderAmount),
        maxRedemptions: body.maxRedemptions ?? null,
        maxRedemptionsPerCustomer: body.maxRedemptionsPerCustomer ?? null,
        startsAt: new Date(body.startsAt),
        endsAt: new Date(body.endsAt),
        isActive: body.isActive,
      })
      .returning();
    await this.audit(identity, 'platform_coupon.created', 'offer', offer.id, {
      code: offer.code,
    });
    return offer;
  }

  async updateCoupon(identity: AuthenticatedIdentity, id: string, body: UpdatePlatformCoupon) {
    if (Object.keys(body).length === 0) {
      throw new BadRequestException('Coupon changes are required');
    }
    const [current] = await getDb()
      .select()
      .from(offers)
      .where(and(eq(offers.id, id), eq(offers.scope, 'platform')))
      .limit(1);
    if (!current) throw new NotFoundException('Platform coupon not found');

    const code = body.code?.toUpperCase();
    if (code && code !== current.code) {
      const [conflict] = await getDb()
        .select({ id: offers.id })
        .from(offers)
        .where(and(eq(offers.scope, 'platform'), eq(offers.code, code)))
        .limit(1);
      if (conflict) throw new BadRequestException('Platform coupon code is already in use');
    }

    const { discountValue, minOrderAmount, startsAt, endsAt, ...rest } = body;
    const [offer] = await getDb()
      .update(offers)
      .set({
        ...rest,
        ...(code ? { code } : {}),
        ...(discountValue !== undefined ? { discountValue: toMoneyString(discountValue) } : {}),
        ...(minOrderAmount !== undefined ? { minOrderAmount: toMoneyString(minOrderAmount) } : {}),
        ...(startsAt !== undefined ? { startsAt: new Date(startsAt) } : {}),
        ...(endsAt !== undefined ? { endsAt: new Date(endsAt) } : {}),
      })
      .where(and(eq(offers.id, id), eq(offers.scope, 'platform')))
      .returning();
    if (!offer) throw new NotFoundException('Platform coupon not found');
    await this.audit(identity, 'platform_coupon.updated', 'offer', id, { changes: body });
    return offer;
  }

  async deactivateCoupon(identity: AuthenticatedIdentity, id: string) {
    const [offer] = await getDb()
      .update(offers)
      .set({ isActive: false })
      .where(and(eq(offers.id, id), eq(offers.scope, 'platform')))
      .returning();
    if (!offer) throw new NotFoundException('Platform coupon not found');
    await this.audit(identity, 'platform_coupon.deactivated', 'offer', id, { code: offer.code });
    return { deactivated: true };
  }

  async listFaqs() {
    return getDb().select().from(faqs).orderBy(faqs.sortOrder);
  }

  async createFaq(identity: AuthenticatedIdentity, body: CreateFaq) {
    const [faq] = await getDb().insert(faqs).values(body).returning();
    await this.audit(identity, 'faq.created', 'faq', faq.id);
    return faq;
  }

  async updateFaq(identity: AuthenticatedIdentity, id: string, body: UpdateFaq) {
    if (Object.keys(body).length === 0) throw new BadRequestException('FAQ changes are required');
    const [faq] = await getDb().update(faqs).set(body).where(eq(faqs.id, id)).returning();
    if (!faq) throw new NotFoundException('FAQ not found');
    await this.audit(identity, 'faq.updated', 'faq', id, { changes: body });
    return faq;
  }

  async deleteFaq(identity: AuthenticatedIdentity, id: string) {
    const [faq] = await getDb().delete(faqs).where(eq(faqs.id, id)).returning();
    if (!faq) throw new NotFoundException('FAQ not found');
    await this.audit(identity, 'faq.deleted', 'faq', id);
    return { deleted: true };
  }

  async listContentPages() {
    return getDb().select().from(contentPages).orderBy(contentPages.slug);
  }

  async createContentPage(identity: AuthenticatedIdentity, body: CreateContentPage) {
    const [page] = await getDb().insert(contentPages).values(body).returning();
    await this.audit(identity, 'content_page.created', 'content_page', page.id, {
      slug: page.slug,
    });
    return page;
  }

  async updateContentPage(identity: AuthenticatedIdentity, id: string, body: UpdateContentPage) {
    if (Object.keys(body).length === 0) {
      throw new BadRequestException('Page changes are required');
    }
    const [page] = await getDb()
      .update(contentPages)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(contentPages.id, id))
      .returning();
    if (!page) throw new NotFoundException('Content page not found');
    await this.audit(identity, 'content_page.updated', 'content_page', id, {
      slug: page.slug,
    });
    return page;
  }

  async deleteContentPage(identity: AuthenticatedIdentity, id: string) {
    const [page] = await getDb().delete(contentPages).where(eq(contentPages.id, id)).returning();
    if (!page) throw new NotFoundException('Content page not found');
    await this.audit(identity, 'content_page.deleted', 'content_page', id, { slug: page.slug });
    return { deleted: true };
  }

  async listSupportTickets() {
    return getDb().select().from(supportTickets).orderBy(desc(supportTickets.updatedAt)).limit(100);
  }

  async updateSupportTicket(
    identity: AuthenticatedIdentity,
    id: string,
    body: UpdateSupportTicket,
  ) {
    const [ticket] = await getDb()
      .update(supportTickets)
      .set({ status: body.status, updatedAt: new Date() })
      .where(eq(supportTickets.id, id))
      .returning();
    if (!ticket) throw new NotFoundException('Support ticket not found');
    await this.audit(identity, 'support_ticket.status_changed', 'support_ticket', id, {
      status: body.status,
    });
    return ticket;
  }

  async replyToSupportTicket(
    identity: AuthenticatedIdentity,
    id: string,
    body: CreateSupportMessage,
  ) {
    const db = getDb();
    const [ticket] = await db
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.id, id))
      .limit(1);
    if (!ticket) throw new NotFoundException('Support ticket not found');
    const [message] = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(supportMessages)
        .values({
          ticketId: id,
          senderId: identity.userId,
          senderRole: 'support',
          body: body.body,
        })
        .returning();
      await tx
        .update(supportTickets)
        .set({ status: 'in_progress', updatedAt: new Date() })
        .where(eq(supportTickets.id, id));
      return inserted;
    });
    await this.audit(identity, 'support_ticket.replied', 'support_ticket', id, {
      messageId: message.id,
      previousStatus: ticket.status,
      status: 'in_progress',
    });
    return message;
  }
}
