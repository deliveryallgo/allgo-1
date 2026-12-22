import { BadRequestException, NotFoundException, Injectable } from '@nestjs/common';
import {
  CUSTOMER_PASS_FEATURES,
  CUSTOMER_PASS_PLANS,
  SUBSCRIPTION_TARGET_TYPES,
  resolveCustomerPassEntitlements,
  type CustomerPassTier,
} from '@org/constants';
import {
  and,
  customerPassSubscriptions,
  customerProfiles,
  customerSubscriptions,
  desc,
  eq,
  getDb,
  merchantPlans,
  merchantPlanSubscriptions,
  sql,
  stores,
  subscriptionPreferences,
} from '@org/database';
import { assertMerchantAccess } from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { customerSubscribeSchema } from '@org/validation';
import { z } from 'zod';
import type { MerchantPlanSubscribePayload } from './subscriptions.controller.js';

@Injectable()
export class SubscriptionsService {
  async listMerchantPlans() {
    const db = getDb();
    return db.select().from(merchantPlans).where(eq(merchantPlans.isActive, true));
  }

  async listMySubscriptions(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      return [];
    }
    const db = getDb();
    return db
      .select({
        id: customerSubscriptions.id,
        targetType: customerSubscriptions.targetType,
        targetId: customerSubscriptions.targetId,
        isActive: customerSubscriptions.isActive,
        createdAt: customerSubscriptions.createdAt,
        notifyNewProducts: subscriptionPreferences.notifyNewProducts,
        notifyOffers: subscriptionPreferences.notifyOffers,
        notifyAnnouncements: subscriptionPreferences.notifyAnnouncements,
        storeName: stores.name,
        coverImageUrl: stores.coverImageUrl,
        isOpen: stores.isOpen,
      })
      .from(customerSubscriptions)
      .leftJoin(
        subscriptionPreferences,
        eq(subscriptionPreferences.subscriptionId, customerSubscriptions.id),
      )
      .leftJoin(
        stores,
        and(
          eq(customerSubscriptions.targetType, SUBSCRIPTION_TARGET_TYPES.STORE),
          eq(stores.id, customerSubscriptions.targetId),
        ),
      )
      .where(
        and(
          eq(customerSubscriptions.customerId, identity.customerProfile.id),
          eq(customerSubscriptions.isActive, true),
        ),
      )
      .orderBy(desc(customerSubscriptions.createdAt));
  }

  async getStoreChannelStats(identity: AuthenticatedIdentity, storeId: string) {
    const db = getDb();
    const [countRow] = await db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(customerSubscriptions)
      .where(
        and(
          eq(customerSubscriptions.targetType, SUBSCRIPTION_TARGET_TYPES.STORE),
          eq(customerSubscriptions.targetId, storeId),
          eq(customerSubscriptions.isActive, true),
        ),
      );

    let subscriptionId: string | null = null;
    if (identity.customerProfile) {
      const [existing] = await db
        .select({ id: customerSubscriptions.id })
        .from(customerSubscriptions)
        .where(
          and(
            eq(customerSubscriptions.customerId, identity.customerProfile.id),
            eq(customerSubscriptions.targetType, SUBSCRIPTION_TARGET_TYPES.STORE),
            eq(customerSubscriptions.targetId, storeId),
            eq(customerSubscriptions.isActive, true),
          ),
        )
        .limit(1);
      subscriptionId = existing?.id ?? null;
    }

    return {
      storeId,
      subscriberCount: Number(countRow?.count ?? 0),
      isFollowing: subscriptionId !== null,
      subscriptionId,
    };
  }

  async listStoreSubscribers(identity: AuthenticatedIdentity, storeId: string) {
    const db = getDb();
    const [store] = await db
      .select({
        id: stores.id,
        name: stores.name,
        merchantAccountId: stores.merchantAccountId,
      })
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1);

    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'merchant:read', {
      storeId,
    });

    const rows = await db
      .select({
        subscriptionId: customerSubscriptions.id,
        customerId: customerProfiles.id,
        displayName: customerProfiles.displayName,
        avatarUrl: customerProfiles.avatarUrl,
        followedAt: customerSubscriptions.createdAt,
        notifyNewProducts: subscriptionPreferences.notifyNewProducts,
        notifyOffers: subscriptionPreferences.notifyOffers,
        notifyAnnouncements: subscriptionPreferences.notifyAnnouncements,
      })
      .from(customerSubscriptions)
      .innerJoin(customerProfiles, eq(customerProfiles.id, customerSubscriptions.customerId))
      .leftJoin(
        subscriptionPreferences,
        eq(subscriptionPreferences.subscriptionId, customerSubscriptions.id),
      )
      .where(
        and(
          eq(customerSubscriptions.targetType, SUBSCRIPTION_TARGET_TYPES.STORE),
          eq(customerSubscriptions.targetId, storeId),
          eq(customerSubscriptions.isActive, true),
        ),
      )
      .orderBy(desc(customerSubscriptions.createdAt));

    return {
      storeId: store.id,
      storeName: store.name,
      totalSubscribers: rows.length,
      subscribers: rows.map((row) => ({
        subscriptionId: row.subscriptionId,
        customerId: row.customerId,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        followedAt: row.followedAt,
        notifyNewProducts: row.notifyNewProducts ?? true,
        notifyOffers: row.notifyOffers ?? true,
        notifyAnnouncements: row.notifyAnnouncements ?? true,
      })),
    };
  }

  async followBusiness(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof customerSubscribeSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();
    return db.transaction(async (tx) => {
      const [sub] = await tx
        .insert(customerSubscriptions)
        .values({
          customerId,
          targetType: body.targetType,
          targetId: body.targetId,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: [
            customerSubscriptions.customerId,
            customerSubscriptions.targetType,
            customerSubscriptions.targetId,
          ],
          set: { isActive: true },
        })
        .returning();

      await tx
        .insert(subscriptionPreferences)
        .values({
          subscriptionId: sub.id,
          notifyNewProducts: body.notifyNewProducts,
          notifyOffers: body.notifyOffers,
          notifyAnnouncements: body.notifyAnnouncements,
        })
        .onConflictDoUpdate({
          target: subscriptionPreferences.subscriptionId,
          set: {
            notifyNewProducts: body.notifyNewProducts,
            notifyOffers: body.notifyOffers,
            notifyAnnouncements: body.notifyAnnouncements,
          },
        });

      return sub;
    });
  }

  async unfollowBusiness(identity: AuthenticatedIdentity, subscriptionId: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [updated] = await db
      .update(customerSubscriptions)
      .set({ isActive: false })
      .where(
        and(
          eq(customerSubscriptions.id, subscriptionId),
          eq(customerSubscriptions.customerId, identity.customerProfile.id),
        ),
      )
      .returning();

    if (!updated) {
      throw new NotFoundException('Subscription not found');
    }
    return updated;
  }

  async subscribeMerchantPlan(
    identity: AuthenticatedIdentity,
    merchantId: string,
    body: MerchantPlanSubscribePayload,
  ) {
    assertMerchantAccess(identity, merchantId, 'subscriptions:manage');
    const db = getDb();
    const [plan] = await db
      .select()
      .from(merchantPlans)
      .where(eq(merchantPlans.id, body.planId))
      .limit(1);

    if (!plan || !plan.isActive) {
      throw new NotFoundException('Active merchant plan not found');
    }

    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + (body.billingCycle === 'annual' ? 12 : 1));

    const sub = await db.transaction(async (tx) => {
      await tx
        .update(merchantPlanSubscriptions)
        .set({ status: 'superseded' })
        .where(
          and(
            eq(merchantPlanSubscriptions.merchantAccountId, merchantId),
            eq(merchantPlanSubscriptions.status, 'active'),
          ),
        );

      const [created] = await tx
        .insert(merchantPlanSubscriptions)
        .values({
          merchantAccountId: merchantId,
          planId: plan.id,
          billingCycle: body.billingCycle,
          status: 'active',
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        })
        .returning();
      return created;
    });

    return { subscription: sub, plan };
  }

  listCustomerPassPlans() {
    return CUSTOMER_PASS_PLANS.map((plan) => ({
      ...plan,
      featureDetails: plan.features.map((key) => CUSTOMER_PASS_FEATURES[key]),
    }));
  }

  async getMyCustomerPass(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      return {
        subscription: null,
        plan: null,
        entitlements: resolveCustomerPassEntitlements(null),
      };
    }

    const db = getDb();
    const [active] = await db
      .select()
      .from(customerPassSubscriptions)
      .where(
        and(
          eq(customerPassSubscriptions.customerId, identity.customerProfile.id),
          eq(customerPassSubscriptions.status, 'active'),
        ),
      )
      .orderBy(desc(customerPassSubscriptions.createdAt))
      .limit(1);

    const isStillValid =
      active && new Date(active.currentPeriodEnd).getTime() > Date.now();
    const effectiveTier = isStillValid ? (active.planTier as CustomerPassTier) : null;
    const plan = effectiveTier
      ? this.listCustomerPassPlans().find((entry) => entry.tier === effectiveTier) ?? null
      : null;

    return {
      subscription: isStillValid ? active : null,
      plan,
      entitlements: resolveCustomerPassEntitlements(effectiveTier),
    };
  }

  async subscribeCustomerPass(
    identity: AuthenticatedIdentity,
    body: { planTier: CustomerPassTier; billingCycle: 'monthly' | 'annual' },
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const plan = CUSTOMER_PASS_PLANS.find((entry) => entry.tier === body.planTier);
    if (!plan) {
      throw new NotFoundException('Selected AllGo Pass plan not found');
    }

    const customerId = identity.customerProfile.id;
    const priceAmount =
      body.billingCycle === 'annual' ? plan.annualPriceInr : plan.monthlyPriceInr;
    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + (body.billingCycle === 'annual' ? 12 : 1));

    const db = getDb();
    const subscription = await db.transaction(async (tx) => {
      await tx
        .update(customerPassSubscriptions)
        .set({ status: 'superseded' })
        .where(
          and(
            eq(customerPassSubscriptions.customerId, customerId),
            eq(customerPassSubscriptions.status, 'active'),
          ),
        );

      const [created] = await tx
        .insert(customerPassSubscriptions)
        .values({
          customerId,
          planTier: plan.tier,
          billingCycle: body.billingCycle,
          priceAmount: priceAmount.toFixed(2),
          currency: plan.currency,
          status: 'active',
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
        })
        .returning();

      return created;
    });

    return {
      subscription,
      plan: {
        ...plan,
        featureDetails: plan.features.map((key) => CUSTOMER_PASS_FEATURES[key]),
      },
      entitlements: resolveCustomerPassEntitlements(plan.tier),
    };
  }

  async cancelCustomerPass(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile required');
    }
    const db = getDb();
    const [updated] = await db
      .update(customerPassSubscriptions)
      .set({ cancelAtPeriodEnd: true })
      .where(
        and(
          eq(customerPassSubscriptions.customerId, identity.customerProfile.id),
          eq(customerPassSubscriptions.status, 'active'),
        ),
      )
      .returning();

    if (!updated) {
      throw new NotFoundException('No active AllGo Pass subscription found');
    }

    return updated;
  }
}
