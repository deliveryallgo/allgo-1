import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  DEFAULT_CURRENCY,
  DELIVERY_JOB_STATUSES,
  DELIVERY_STOP_STATUSES,
  DELIVERY_STOP_TYPES,
  MAX_BUNDLE_DISTANCE_KM,
  ORDER_STATUSES,
  type OrderStatus,
} from '@org/constants';
import {
  and,
  cartItems,
  catalogItems,
  customerAddresses,
  customerProfiles,
  customerReviews,
  deliveryJobs,
  deliveryStops,
  desc,
  dishRatings,
  eq,
  getDb,
  gte,
  inArray,
  inAppNotifications,
  inventory,
  inventoryMovements,
  isNull,
  lte,
  mobilityPartnerProfiles,
  modifierGroups,
  modifierOptions,
  ne,
  offerRedemptions,
  offers,
  pricingRules,
  orderBundles,
  orderItems,
  orderPayments,
  orders,
  orderStatusHistory,
  partnerAvailability,
  partnerVehicles,
  paymentTransactions,
  productVariants,
  refunds,
  shoppingCarts,
  sql,
  storeLocations,
  stores,
  supportMessages,
  supportTickets,
  user,
  type SelectedModifierSnapshot,
} from '@org/database';
import {
  assertOrderTransition,
  calculateBundleOrderPricing,
  mapOrderTypeToMerchantVertical,
  type BundlePricingConfig,
} from '@org/domain';
import { getServerEnv } from '@org/env';
import {
  UnsupportedPaymentProviderError,
  calculateCommissionBreakdown,
  createMockOrProviderPaymentIntent,
  refundGatewayPayment,
} from '@org/payments';
import { assertCustomerOwnership, assertMerchantAccess } from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { generateOrderNumber, haversineDistanceKm, roundMoney, toMoneyString } from '@org/utils';
import {
  addToCartSchema,
  createBundleOrderSchema,
  createOrderSchema,
  createRefundSchema,
  createReviewSchema,
  quoteBundleOrderSchema,
  reportOrderIssueSchema,
  updateCartItemSchema,
} from '@org/validation';
import { z } from 'zod';
import { EventBusService } from '../events/event-bus.interface.js';
import { RealtimeService } from '../notifications/realtime.service.js';
import { scopeIdempotencyKey } from './idempotency.util.js';
import { WalletService } from '../wallet/wallet.service.js';
import {
  clearSubmittedOrderCartLinesInTx,
  deductCapturedInventoryInTx,
  lockEntityInTx,
  resolveOrderPaymentTarget,
  restockOrReleaseOrderInventoryInTx,
} from './order-transaction.helpers.js';

export { scopeIdempotencyKey } from './idempotency.util.js';

export async function assertOfferRedemptionLimits(
  dbOrTx: Pick<ReturnType<typeof getDb>, 'select'>,
  offer: {
    id: string;
    maxRedemptions: number | null;
    maxRedemptionsPerCustomer: number | null;
  },
  customerId: string,
): Promise<void> {
  if (offer.maxRedemptions !== null) {
    const allRedemptions = await dbOrTx
      .select({ id: offerRedemptions.id })
      .from(offerRedemptions)
      .where(eq(offerRedemptions.offerId, offer.id));
    if (allRedemptions.length >= offer.maxRedemptions) {
      throw new BadRequestException('Offer redemption limit reached');
    }
  }
  if (offer.maxRedemptionsPerCustomer !== null) {
    const customerRedemptions = await dbOrTx
      .select({ id: offerRedemptions.id })
      .from(offerRedemptions)
      .where(
        and(eq(offerRedemptions.offerId, offer.id), eq(offerRedemptions.customerId, customerId)),
      );
    if (customerRedemptions.length >= offer.maxRedemptionsPerCustomer) {
      throw new BadRequestException('Per-customer offer redemption limit reached');
    }
  }
}

export function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === '23505' || candidate.cause?.code === '23505';
}

export async function loadBundleReplayResult(
  db: ReturnType<typeof getDb>,
  bundle: typeof orderBundles.$inferSelect,
) {
  const bundleOrders = await db.select().from(orders).where(eq(orders.bundleId, bundle.id));
  const [deliveryJob] = await db
    .select()
    .from(deliveryJobs)
    .where(eq(deliveryJobs.bundleId, bundle.id))
    .limit(1);
  return {
    bundle,
    orders: bundleOrders,
    deliveryJob: deliveryJob ?? null,
  };
}

export function validateStoreForOrder(
  store: {
    name: string;
    isOpen: boolean;
    verificationStatus: string;
    serviceRadiusKm: number;
  },
  storeLoc: { latitude: number; longitude: number } | undefined,
  address: { latitude: number; longitude: number },
): number {
  if (store.verificationStatus !== 'approved') {
    throw new BadRequestException(`Store ${store.name} is not approved for orders`);
  }
  if (!store.isOpen) {
    throw new BadRequestException(`Store ${store.name} is currently closed`);
  }
  if (!storeLoc) {
    return 2;
  }
  const distanceKm = haversineDistanceKm(
    { latitude: storeLoc.latitude, longitude: storeLoc.longitude },
    { latitude: address.latitude, longitude: address.longitude },
  );
  if (distanceKm > store.serviceRadiusKm) {
    throw new BadRequestException(
      `Delivery address is outside ${store.name} service radius (${store.serviceRadiusKm} km)`,
    );
  }
  return distanceKm;
}

export function buildValidatedOrderLineItems(
  storeId: string,
  itemsInCart: Array<{
    id: string;
    catalogItemId: string;
    variantId: string | null;
    quantity: number;
    version?: number;
    itemName: string;
    basePrice: string;
    itemStoreId: string;
    itemIsAvailable: boolean;
    variantCatalogItemId: string | null;
    variantPrice: string | null;
    variantIsAvailable: boolean | null;
    selectedModifiers?: SelectedModifierSnapshot[] | null;
  }>,
) {
  let subtotal = 0;
  const lineItems = itemsInCart.map((ci) => {
    if (ci.itemStoreId !== storeId) {
      throw new BadRequestException(`Item ${ci.itemName} does not belong to this store`);
    }
    if (!ci.itemIsAvailable) {
      throw new BadRequestException(`Item ${ci.itemName} is currently unavailable`);
    }
    if (ci.variantId) {
      if (ci.variantCatalogItemId !== ci.catalogItemId) {
        throw new BadRequestException(`Selected variant does not belong to ${ci.itemName}`);
      }
      if (ci.variantIsAvailable === false) {
        throw new BadRequestException(`Selected variant for ${ci.itemName} is unavailable`);
      }
    }
    const baseOrVariantPrice = Number.parseFloat(
      ci.variantId && ci.variantPrice ? ci.variantPrice : ci.basePrice,
    );
    const modifiersList = Array.isArray(ci.selectedModifiers) ? ci.selectedModifiers : [];
    const modifiersDelta = modifiersList.reduce(
      (sum, entry) => sum + (Number.parseFloat(entry.priceDelta || '0') || 0),
      0,
    );
    const unitPrice = roundMoney(baseOrVariantPrice + modifiersDelta);
    const lineTotal = roundMoney(unitPrice * ci.quantity);
    subtotal = roundMoney(subtotal + lineTotal);
    return {
      id: ci.id,
      catalogItemId: ci.catalogItemId,
      variantId: ci.variantId,
      quantity: ci.quantity,
      version: ci.version ?? 1,
      itemName: ci.itemName,
      basePrice: ci.basePrice,
      unitPrice,
      lineTotal,
      selectedModifiers: modifiersList,
    };
  });
  return { lineItems, subtotal };
}

type ReservedStockItem = {
  inventoryId: string;
  catalogItemId: string;
  quantity: number;
};

export async function releaseReservedStock(
  db: Pick<ReturnType<typeof getDb>, 'update'>,
  reserved: ReservedStockItem[],
) {
  for (const item of reserved) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    await db
      .update(inventory)
      .set({
        reservedQuantity: sql`GREATEST(0, ${inventory.reservedQuantity} - ${item.quantity})`,
      })
      .where(eq(inventory.id, item.inventoryId));
  }
}

export async function reserveStockSequentially(
  db: Pick<ReturnType<typeof getDb>, 'select' | 'update'>,
  items: Array<{ catalogItemId: string; quantity: number; itemName: string }>,
): Promise<ReservedStockItem[]> {
  const reserved: ReservedStockItem[] = [];
  try {
    for (const li of items) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const [updated] = await db
        .update(inventory)
        .set({
          reservedQuantity: sql`${inventory.reservedQuantity} + ${li.quantity}`,
        })
        .where(
          and(
            eq(inventory.catalogItemId, li.catalogItemId),
            sql`${inventory.quantityOnHand} - ${inventory.reservedQuantity} >= ${li.quantity}`,
          ),
        )
        .returning();

      if (updated) {
        reserved.push({
          inventoryId: updated.id,
          catalogItemId: li.catalogItemId,
          quantity: li.quantity,
        });
        continue;
      }

      // oxlint-disable-next-line eslint/no-await-in-loop
      const [existing] = await db
        .select({ id: inventory.id })
        .from(inventory)
        .where(eq(inventory.catalogItemId, li.catalogItemId))
        .limit(1);

      if (existing) {
        throw new BadRequestException(`Insufficient stock for ${li.itemName}`);
      }
    }
    return reserved;
  } catch (err) {
    await releaseReservedStock(db, reserved);
    throw err;
  }
}

async function finalizeReservedStockInTx(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  reserved: ReservedStockItem[],
  orderId: string,
  paymentCaptured: boolean,
) {
  for (const res of reserved) {
    if (paymentCaptured) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx
        .update(inventory)
        .set({
          quantityOnHand: sql`GREATEST(0, ${inventory.quantityOnHand} - ${res.quantity})`,
          reservedQuantity: sql`GREATEST(0, ${inventory.reservedQuantity} - ${res.quantity})`,
        })
        .where(eq(inventory.id, res.inventoryId));

      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx.insert(inventoryMovements).values({
        inventoryId: res.inventoryId,
        delta: -res.quantity,
        reason: 'order_deducted',
        referenceId: orderId,
      });
    } else {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx.insert(inventoryMovements).values({
        inventoryId: res.inventoryId,
        delta: -res.quantity,
        reason: 'order_reserved',
        referenceId: orderId,
      });
    }
  }
}

async function lockOfferInTx(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  offerId: string,
) {
  await lockEntityInTx(tx, offerId);
}

const PENDING_PAYMENT_TTL_MS = 15 * 60 * 1000;
const INITIATING_STALE_MS = 2 * 60 * 1000;

function calculateSingleOrderPricing(
  subtotal: number,
  distanceKm: number,
  discountAmount: number,
  config: { baseDeliveryFee: number; perKmFee: number; platformFee: number; taxRateBps: number },
  extras?: {
    packagingFee?: number;
    deliveryTip?: number;
    handlingFee?: number;
    smallCartFee?: number;
  },
) {
  const deliveryFee = roundMoney(Math.max(config.baseDeliveryFee, distanceKm * config.perKmFee));
  const discountedSubtotal = roundMoney(Math.max(0, subtotal - discountAmount));
  const packagingFee = roundMoney(Math.max(0, extras?.packagingFee ?? 0));
  const deliveryTip = roundMoney(Math.max(0, extras?.deliveryTip ?? 0));
  const handlingFee = roundMoney(Math.max(0, extras?.handlingFee ?? 0));
  const smallCartFee = roundMoney(Math.max(0, extras?.smallCartFee ?? 0));
  const taxAmount = roundMoney((discountedSubtotal + packagingFee) * (config.taxRateBps / 10_000));
  const totalAmount = roundMoney(
    discountedSubtotal +
      packagingFee +
      deliveryFee +
      config.platformFee +
      handlingFee +
      smallCartFee +
      taxAmount +
      deliveryTip,
  );
  return {
    subtotal,
    deliveryFee,
    platformFee: config.platformFee,
    packagingFee,
    deliveryTip,
    handlingFee,
    smallCartFee,
    discountAmount,
    discountedSubtotal,
    taxAmount,
    totalAmount,
  };
}

class DefinitePaymentFailureException extends BadRequestException {}

function isDefiniteProviderFailure(err: unknown): boolean {
  if (
    err instanceof UnsupportedPaymentProviderError ||
    err instanceof DefinitePaymentFailureException
  ) {
    return true;
  }
  return err instanceof Error && err.message === 'Payment amount cannot be negative';
}

function isReconciliationRequiredTx(txRow: {
  status: string;
  rawPayload?: Record<string, unknown> | null;
}): boolean {
  return (
    txRow.status === 'pending' &&
    Boolean(txRow.rawPayload && txRow.rawPayload['reconciliationRequired'] === true)
  );
}

function isStaleInitiatingTx(txRow: { status: string; createdAt?: Date | string | null }): boolean {
  if (txRow.status !== 'initiating') return false;
  if (!txRow.createdAt) return true;
  const createdMs =
    txRow.createdAt instanceof Date ? txRow.createdAt.getTime() : Date.parse(txRow.createdAt);
  return !Number.isFinite(createdMs) || Date.now() - createdMs >= INITIATING_STALE_MS;
}

function isRecoverablePendingTx(txRow: {
  status: string;
  rawPayload?: Record<string, unknown> | null;
  createdAt?: Date | string | null;
}): boolean {
  if (txRow.status !== 'pending' && txRow.status !== 'authorized') {
    return false;
  }
  const payload = txRow.rawPayload;
  if (!payload || payload['recoverable'] !== true) {
    return false;
  }
  if (!txRow.createdAt) {
    return false;
  }
  const createdMs =
    txRow.createdAt instanceof Date ? txRow.createdAt.getTime() : Date.parse(txRow.createdAt);
  return Number.isFinite(createdMs) && Date.now() - createdMs < PENDING_PAYMENT_TTL_MS;
}

const cancelOrderSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  scope: z.enum(['order', 'bundle']).optional(),
});

const transitionOrderSchema = z.object({
  status: z.enum([
    ORDER_STATUSES.MERCHANT_ACCEPTED,
    ORDER_STATUSES.PREPARING,
    ORDER_STATUSES.READY_FOR_PICKUP,
    ORDER_STATUSES.CANCELLED,
  ]),
  reason: z.string().max(300).optional(),
  estimatedPrepMinutes: z.number().int().min(5).max(180).optional(),
  expectedVersion: z.number().int().positive().optional(),
});

const quoteOrderSchema = z.object({
  storeId: z.string().uuid(),
  addressId: z.string().uuid(),
  offerCode: z.string().trim().max(64).optional(),
  deliveryTip: z.number().min(0).max(500).optional(),
  substitutionPreference: z.enum(['call_me', 'best_match', 'refund_item']).optional(),
  deliverySlotStart: z.string().datetime().optional(),
  deliverySlotEnd: z.string().datetime().optional(),
  items: z
    .array(
      z.object({
        catalogItemId: z.string().uuid(),
        variantId: z.string().uuid().optional(),
        quantity: z.number().int().min(1).max(50),
      }),
    )
    .min(1)
    .optional(),
});

export interface GroceryOrderOptions {
  substitutionPreference?: 'call_me' | 'best_match' | 'refund_item';
  deliverySlotStart?: string;
  deliverySlotEnd?: string;
}

export interface SubstituteOrderItemInput {
  action: 'substitute' | 'remove';
  substituteCatalogItemId?: string;
  substituteVariantId?: string;
  substituteQuantity?: number;
  reason?: string;
}

function parseDeliverySlotWindow(
  startIso?: string,
  endIso?: string,
): {
  deliverySlotStart: Date | null;
  deliverySlotEnd: Date | null;
} {
  if (!startIso && !endIso) {
    return { deliverySlotStart: null, deliverySlotEnd: null };
  }
  if (!startIso || !endIso) {
    throw new BadRequestException('Both deliverySlotStart and deliverySlotEnd are required');
  }
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new BadRequestException('Invalid delivery slot window');
  }
  return { deliverySlotStart: start, deliverySlotEnd: end };
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly walletService: WalletService = new WalletService(),
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  private async getSingleOrderPricingConfig(
    db: Pick<ReturnType<typeof getDb>, 'select'>,
    serviceType: string,
  ) {
    const [specificRule] = await db
      .select()
      .from(pricingRules)
      .where(and(eq(pricingRules.serviceType, serviceType), eq(pricingRules.isActive, true)))
      .limit(1);
    const [defaultRule] = specificRule
      ? [specificRule]
      : await db
          .select()
          .from(pricingRules)
          .where(and(eq(pricingRules.serviceType, 'default'), eq(pricingRules.isActive, true)))
          .limit(1);

    const extraMultipliers = defaultRule?.sizeMultipliers ?? {};
    const handlingFeePaise = Number(extraMultipliers['handlingFeePaise'] ?? 0);
    const smallCartFeePaise = Number(extraMultipliers['smallCartFeePaise'] ?? 0);
    const smallCartThresholdPaise = Number(extraMultipliers['smallCartThresholdPaise'] ?? 0);

    return {
      baseDeliveryFee: defaultRule ? defaultRule.baseDeliveryFeePaise / 100 : 25,
      perKmFee: defaultRule ? defaultRule.perKmFeePaise / 100 : 8,
      platformFee: defaultRule ? defaultRule.platformFeePaise / 100 : 0,
      taxRateBps: defaultRule?.taxRateBps ?? 500,
      handlingFee: Number.isFinite(handlingFeePaise) && handlingFeePaise > 0 ? handlingFeePaise / 100 : 0,
      smallCartFee:
        Number.isFinite(smallCartFeePaise) && smallCartFeePaise > 0 ? smallCartFeePaise / 100 : 0,
      smallCartThreshold:
        Number.isFinite(smallCartThresholdPaise) && smallCartThresholdPaise > 0
          ? smallCartThresholdPaise / 100
          : 0,
    };
  }

  async listMyCarts(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      return [];
    }
    const db = getDb();
    const carts = await db
      .select({
        cartId: shoppingCarts.id,
        storeId: shoppingCarts.storeId,
        storeName: stores.name,
      })
      .from(shoppingCarts)
      .innerJoin(stores, eq(shoppingCarts.storeId, stores.id))
      .where(eq(shoppingCarts.customerId, identity.customerProfile.id));

    const results = [];
    for (const c of carts) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const items = await db
        .select({
          id: cartItems.id,
          catalogItemId: cartItems.catalogItemId,
          variantId: cartItems.variantId,
          quantity: cartItems.quantity,
          unitPrice: cartItems.unitPrice,
          selectedModifiers: cartItems.selectedModifiers,
          notes: cartItems.notes,
          itemName: catalogItems.name,
          itemType: catalogItems.itemType,
        })
        .from(cartItems)
        .innerJoin(catalogItems, eq(cartItems.catalogItemId, catalogItems.id))
        .where(eq(cartItems.cartId, c.cartId));
      if (items.length === 0) continue;
      const subtotal = roundMoney(
        items.reduce((sum, i) => sum + Number.parseFloat(i.unitPrice) * i.quantity, 0),
      );
      results.push({
        cartId: c.cartId,
        storeId: c.storeId,
        storeName: c.storeName,
        itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
        subtotal,
        items,
      });
    }
    return results;
  }

  async clearStoreCart(identity: AuthenticatedIdentity, storeId: string) {
    if (!identity.customerProfile) {
      return { cleared: true };
    }
    const db = getDb();
    const [cart] = await db
      .select({ id: shoppingCarts.id })
      .from(shoppingCarts)
      .where(
        and(
          eq(shoppingCarts.customerId, identity.customerProfile.id),
          eq(shoppingCarts.storeId, storeId),
        ),
      )
      .limit(1);
    if (cart) {
      await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    }
    return { cleared: true };
  }

  async quoteOrder(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof quoteOrderSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();

    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    const [storeLoc] = await db
      .select()
      .from(storeLocations)
      .where(eq(storeLocations.storeId, store.id))
      .limit(1);
    const [address] = await db
      .select()
      .from(customerAddresses)
      .where(
        and(
          eq(customerAddresses.id, body.addressId),
          eq(customerAddresses.customerId, customerId),
          isNull(customerAddresses.deletedAt),
        ),
      )
      .limit(1);
    if (!address) {
      throw new NotFoundException('Delivery address not found');
    }

    const distanceKm = validateStoreForOrder(store, storeLoc, address);

    const [cart] = await db
      .select()
      .from(shoppingCarts)
      .where(and(eq(shoppingCarts.customerId, customerId), eq(shoppingCarts.storeId, store.id)))
      .limit(1);
    if (!cart) {
      throw new BadRequestException('Shopping cart is empty');
    }
    const itemsInCart = await db
      .select({
        id: cartItems.id,
        catalogItemId: cartItems.catalogItemId,
        variantId: cartItems.variantId,
        quantity: cartItems.quantity,
        version: cartItems.version,
        itemName: catalogItems.name,
        basePrice: catalogItems.basePrice,
        itemStoreId: catalogItems.storeId,
        itemIsAvailable: catalogItems.isAvailable,
        variantCatalogItemId: productVariants.catalogItemId,
        variantPrice: productVariants.price,
        variantIsAvailable: productVariants.isAvailable,
        selectedModifiers: cartItems.selectedModifiers,
      })
      .from(cartItems)
      .innerJoin(catalogItems, eq(cartItems.catalogItemId, catalogItems.id))
      .leftJoin(productVariants, eq(cartItems.variantId, productVariants.id))
      .where(eq(cartItems.cartId, cart.id));
    if (itemsInCart.length === 0) {
      throw new BadRequestException('Shopping cart is empty');
    }

    if (body.items && body.items.length > 0) {
      if (body.items.length !== itemsInCart.length) {
        throw new BadRequestException('Submitted items do not match your active cart');
      }
      const cartKeyCounts = new Map<string, number>();
      for (const ci of itemsInCart) {
        const key = `${ci.catalogItemId}:${ci.variantId ?? ''}:${ci.quantity}`;
        cartKeyCounts.set(key, (cartKeyCounts.get(key) ?? 0) + 1);
      }
      for (const reqItem of body.items) {
        const key = `${reqItem.catalogItemId}:${reqItem.variantId ?? ''}:${reqItem.quantity}`;
        const count = cartKeyCounts.get(key) ?? 0;
        if (count <= 0) {
          throw new BadRequestException('Submitted items do not match your active cart');
        }
        cartKeyCounts.set(key, count - 1);
      }
    }

    const subtotal = buildValidatedOrderLineItems(store.id, itemsInCart).subtotal;

    let discountAmount = 0;
    let appliedOfferCode: string | null = null;
    if (body.offerCode) {
      const now = new Date();
      const [offer] = await db
        .select()
        .from(offers)
        .where(
          and(
            eq(offers.storeId, store.id),
            eq(offers.code, body.offerCode),
            eq(offers.isActive, true),
            lte(offers.startsAt, now),
            gte(offers.endsAt, now),
          ),
        )
        .limit(1);
      if (!offer) {
        throw new BadRequestException('Invalid or expired offer code');
      }
      const minOrder = offer.minOrderAmount ? Number.parseFloat(offer.minOrderAmount) : 0;
      if (subtotal < minOrder) {
        throw new BadRequestException(
          `Minimum order amount of ${minOrder} required for this offer`,
        );
      }
      await assertOfferRedemptionLimits(db, offer, customerId);
      const discountVal = Number.parseFloat(offer.discountValue);
      discountAmount =
        offer.discountType === 'percentage'
          ? roundMoney(subtotal * (discountVal / 100))
          : roundMoney(Math.min(subtotal, discountVal));
      appliedOfferCode = offer.code;
    }

    const pricingConfig = await this.getSingleOrderPricingConfig(db, 'default');
    const storePackagingFee = Number.parseFloat(store.packagingFee ?? '0') || 0;
    const requestedTip = body.deliveryTip ?? 0;
    const serverHandlingFee = pricingConfig.handlingFee;
    const serverSmallCartFee =
      pricingConfig.smallCartThreshold > 0 && subtotal < pricingConfig.smallCartThreshold
        ? pricingConfig.smallCartFee
        : 0;
    parseDeliverySlotWindow(body.deliverySlotStart, body.deliverySlotEnd);
    const pricing = calculateSingleOrderPricing(
      subtotal,
      distanceKm,
      discountAmount,
      pricingConfig,
      {
        packagingFee: storePackagingFee,
        deliveryTip: requestedTip,
        handlingFee: serverHandlingFee,
        smallCartFee: serverSmallCartFee,
      },
    );

    return {
      storeId: store.id,
      distanceKm: Math.round(distanceKm * 100) / 100,
      subtotal: pricing.subtotal,
      packagingFee: pricing.packagingFee,
      deliveryFee: pricing.deliveryFee,
      platformFee: pricing.platformFee,
      handlingFee: pricing.handlingFee,
      smallCartFee: pricing.smallCartFee,
      deliveryTip: pricing.deliveryTip,
      discountAmount: pricing.discountAmount,
      taxAmount: pricing.taxAmount,
      totalAmount: pricing.totalAmount,
      lines: [
        { label: 'Items subtotal', amount: pricing.subtotal },
        ...(pricing.packagingFee > 0
          ? [{ label: 'Restaurant packaging', amount: pricing.packagingFee }]
          : []),
        { label: 'Delivery fee', amount: pricing.deliveryFee },
        { label: 'Platform fee', amount: pricing.platformFee },
        ...(pricing.handlingFee > 0
          ? [{ label: 'Handling fee', amount: pricing.handlingFee }]
          : []),
        ...(pricing.smallCartFee > 0
          ? [{ label: 'Small cart fee', amount: pricing.smallCartFee }]
          : []),
        { label: 'Discount', amount: -pricing.discountAmount },
        { label: 'Taxes', amount: pricing.taxAmount },
        ...(pricing.deliveryTip > 0
          ? [{ label: 'Delivery partner tip', amount: pricing.deliveryTip }]
          : []),
      ],
      appliedOfferCode,
      currency: DEFAULT_CURRENCY,
    };
  }

  async getCart(identity: AuthenticatedIdentity, storeId: string) {
    if (!identity.customerProfile) {
      return { cart: null, items: [] };
    }
    const db = getDb();
    const [cart] = await db
      .select()
      .from(shoppingCarts)
      .where(
        and(
          eq(shoppingCarts.customerId, identity.customerProfile.id),
          eq(shoppingCarts.storeId, storeId),
        ),
      )
      .limit(1);

    if (!cart) {
      return { cart: null, items: [] };
    }

    const items = await db
      .select({
        id: cartItems.id,
        catalogItemId: cartItems.catalogItemId,
        variantId: cartItems.variantId,
        quantity: cartItems.quantity,
        unitPrice: cartItems.unitPrice,
        selectedModifiers: cartItems.selectedModifiers,
        notes: cartItems.notes,
        itemName: catalogItems.name,
        itemType: catalogItems.itemType,
      })
      .from(cartItems)
      .innerJoin(catalogItems, eq(cartItems.catalogItemId, catalogItems.id))
      .where(eq(cartItems.cartId, cart.id));

    return { cart, items };
  }

  async addToCart(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof addToCartSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();

    const [item] = await db
      .select()
      .from(catalogItems)
      .where(
        and(
          eq(catalogItems.id, body.catalogItemId),
          eq(catalogItems.storeId, body.storeId),
          eq(catalogItems.isAvailable, true),
        ),
      )
      .limit(1);

    if (!item) {
      throw new NotFoundException('Catalog item not available in this store');
    }

    let resolvedUnitPrice = item.basePrice;
    if (body.variantId) {
      const [variant] = await db
        .select()
        .from(productVariants)
        .where(
          and(
            eq(productVariants.id, body.variantId),
            eq(productVariants.catalogItemId, item.id),
            eq(productVariants.isAvailable, true),
          ),
        )
        .limit(1);
      if (!variant) {
        throw new BadRequestException('Selected product variant is unavailable for this item');
      }
      resolvedUnitPrice = variant.price;
    }

    let selectedModifiers: SelectedModifierSnapshot[] = [];
    const requestedModifierOptionIds = Array.from(new Set(body.selectedModifierOptionIds ?? []));
    if (requestedModifierOptionIds.length > 0) {
      const itemGroups = await db
        .select()
        .from(modifierGroups)
        .where(and(eq(modifierGroups.catalogItemId, item.id), eq(modifierGroups.isActive, true)));
      if (itemGroups.length === 0) {
        throw new BadRequestException('Selected modifiers are not configured for this item');
      }
      const groupIds = itemGroups.map((g) => g.id);
      const groupOptions = await db
        .select()
        .from(modifierOptions)
        .where(
          and(inArray(modifierOptions.groupId, groupIds), eq(modifierOptions.isAvailable, true)),
        );

      const optionById = new Map(groupOptions.map((o) => [o.id, o]));
      const countsByGroupId = new Map<string, number>();

      for (const optionId of requestedModifierOptionIds) {
        const option = optionById.get(optionId);
        if (!option) {
          throw new BadRequestException('One or more selected add-on options are unavailable');
        }
        const group = itemGroups.find((g) => g.id === option.groupId);
        if (!group) {
          throw new BadRequestException('Selected add-on does not belong to this item');
        }
        countsByGroupId.set(group.id, (countsByGroupId.get(group.id) ?? 0) + 1);
        selectedModifiers.push({
          groupId: group.id,
          groupName: group.name,
          optionId: option.id,
          optionName: option.name,
          priceDelta: option.priceDelta,
        });
      }

      for (const group of itemGroups) {
        const count = countsByGroupId.get(group.id) ?? 0;
        const effectiveMin = group.isRequired ? Math.max(1, group.minSelect) : group.minSelect;
        if (count < effectiveMin) {
          throw new BadRequestException(
            `Please select at least ${effectiveMin} option(s) for ${group.name}`,
          );
        }
        if (count > group.maxSelect) {
          throw new BadRequestException(
            `Select at most ${group.maxSelect} option(s) for ${group.name}`,
          );
        }
      }

      const deltaTotal = selectedModifiers.reduce(
        (sum, mod) => sum + (Number.parseFloat(mod.priceDelta || '0') || 0),
        0,
      );
      resolvedUnitPrice = toMoneyString(Number.parseFloat(resolvedUnitPrice) + deltaTotal);
      selectedModifiers = selectedModifiers.toSorted((a, b) =>
        a.optionId.localeCompare(b.optionId),
      );
    }

    return db.transaction(async (tx) => {
      let [cart] = await tx
        .select()
        .from(shoppingCarts)
        .where(
          and(eq(shoppingCarts.customerId, customerId), eq(shoppingCarts.storeId, body.storeId)),
        )
        .limit(1);

      if (!cart) {
        const [insertedCart] = await tx
          .insert(shoppingCarts)
          .values({
            customerId,
            storeId: body.storeId,
          })
          .onConflictDoNothing()
          .returning();
        cart =
          insertedCart ??
          (
            await tx
              .select()
              .from(shoppingCarts)
              .where(
                and(
                  eq(shoppingCarts.customerId, customerId),
                  eq(shoppingCarts.storeId, body.storeId),
                ),
              )
              .limit(1)
          )[0];
      }

      const variantFilter = body.variantId
        ? eq(cartItems.variantId, body.variantId)
        : isNull(cartItems.variantId);
      const candidateLines = await tx
        .select()
        .from(cartItems)
        .where(
          and(eq(cartItems.cartId, cart.id), eq(cartItems.catalogItemId, item.id), variantFilter),
        )
        .limit(50);
      const requestedSignature = selectedModifiers.map((m) => m.optionId).join(',');
      const existingLine = Array.isArray(candidateLines)
        ? candidateLines.find((line) => {
            const lineSig = Array.isArray(line.selectedModifiers)
              ? line.selectedModifiers
                  .map((m) => m.optionId)
                  .toSorted()
                  .join(',')
              : '';
            return lineSig === requestedSignature;
          })
        : undefined;

      const [added] = existingLine
        ? await tx
            .update(cartItems)
            .set({
              quantity: body.quantity,
              unitPrice: resolvedUnitPrice,
              selectedModifiers,
              notes: body.notes ?? existingLine.notes,
              version: sql`${cartItems.version} + 1`,
            })
            .where(eq(cartItems.id, existingLine.id))
            .returning()
        : await tx
            .insert(cartItems)
            .values({
              cartId: cart.id,
              catalogItemId: item.id,
              variantId: body.variantId ?? null,
              quantity: body.quantity,
              unitPrice: resolvedUnitPrice,
              selectedModifiers,
              notes: body.notes ?? null,
            })
            .returning();

      return { cart, item: added };
    });
  }

  async createOrder(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof createOrderSchema> & GroceryOrderOptions,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();
    const env = getServerEnv();

    const scopedKey = scopeIdempotencyKey(customerId, body.idempotencyKey);

    // Idempotency check (scoped per customer)
    const [existingOrder] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.customerId, customerId), eq(orders.idempotencyKey, scopedKey)))
      .limit(1);

    if (existingOrder) {
      return existingOrder;
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);

    if (!store) {
      throw new NotFoundException('Store not found');
    }

    const [storeLoc] = await db
      .select()
      .from(storeLocations)
      .where(eq(storeLocations.storeId, store.id))
      .limit(1);

    const [address] = await db
      .select()
      .from(customerAddresses)
      .where(
        and(
          eq(customerAddresses.id, body.addressId),
          eq(customerAddresses.customerId, customerId),
          isNull(customerAddresses.deletedAt),
        ),
      )
      .limit(1);

    if (!address) {
      throw new NotFoundException('Delivery address not found');
    }

    const [cart] = await db
      .select()
      .from(shoppingCarts)
      .where(and(eq(shoppingCarts.customerId, customerId), eq(shoppingCarts.storeId, store.id)))
      .limit(1);

    if (!cart) {
      throw new BadRequestException('Shopping cart is empty');
    }

    const itemsInCart = await db
      .select({
        id: cartItems.id,
        catalogItemId: cartItems.catalogItemId,
        variantId: cartItems.variantId,
        quantity: cartItems.quantity,
        version: cartItems.version,
        itemName: catalogItems.name,
        basePrice: catalogItems.basePrice,
        itemStoreId: catalogItems.storeId,
        itemIsAvailable: catalogItems.isAvailable,
        variantCatalogItemId: productVariants.catalogItemId,
        variantPrice: productVariants.price,
        variantIsAvailable: productVariants.isAvailable,
        selectedModifiers: cartItems.selectedModifiers,
      })
      .from(cartItems)
      .innerJoin(catalogItems, eq(cartItems.catalogItemId, catalogItems.id))
      .leftJoin(productVariants, eq(cartItems.variantId, productVariants.id))
      .where(eq(cartItems.cartId, cart.id));

    if (itemsInCart.length === 0) {
      throw new BadRequestException('Shopping cart is empty');
    }

    const distanceKm = validateStoreForOrder(store, storeLoc, address);
    const { lineItems, subtotal } = buildValidatedOrderLineItems(store.id, itemsInCart);

    let discountAmount = 0;
    let appliedOffer: typeof offers.$inferSelect | null = null;
    if (body.offerCode) {
      const now = new Date();
      const [offer] = await db
        .select()
        .from(offers)
        .where(
          and(
            eq(offers.storeId, store.id),
            eq(offers.code, body.offerCode),
            eq(offers.isActive, true),
            lte(offers.startsAt, now),
            gte(offers.endsAt, now),
          ),
        )
        .limit(1);

      if (!offer) {
        throw new BadRequestException('Invalid or expired offer code');
      }

      const minOrder = offer.minOrderAmount ? Number.parseFloat(offer.minOrderAmount) : 0;
      if (subtotal < minOrder) {
        throw new BadRequestException(
          `Minimum order amount of ${minOrder} required for this offer`,
        );
      }

      await assertOfferRedemptionLimits(db, offer, customerId);
      appliedOffer = offer;

      const discountVal = Number.parseFloat(offer.discountValue);
      discountAmount =
        offer.discountType === 'percentage'
          ? roundMoney(subtotal * (discountVal / 100))
          : roundMoney(Math.min(subtotal, discountVal));
    }

    const pricingConfig = await this.getSingleOrderPricingConfig(db, body.orderType);
    const storePackagingFee = Number.parseFloat(store.packagingFee ?? '0') || 0;
    const requestedTip = body.deliveryTip ?? 0;
    const serverHandlingFee = pricingConfig.handlingFee;
    const serverSmallCartFee =
      pricingConfig.smallCartThreshold > 0 && subtotal < pricingConfig.smallCartThreshold
        ? pricingConfig.smallCartFee
        : 0;
    const { deliverySlotStart, deliverySlotEnd } = parseDeliverySlotWindow(
      body.deliverySlotStart,
      body.deliverySlotEnd,
    );
    const {
      deliveryFee,
      platformFee,
      packagingFee,
      deliveryTip,
      handlingFee,
      smallCartFee,
      discountedSubtotal,
      taxAmount,
      totalAmount,
    } = calculateSingleOrderPricing(subtotal, distanceKm, discountAmount, pricingConfig, {
      packagingFee: storePackagingFee,
      deliveryTip: requestedTip,
      handlingFee: serverHandlingFee,
      smallCartFee: serverSmallCartFee,
    });

    if (
      body.expectedTotalAmount !== undefined &&
      toMoneyString(body.expectedTotalAmount) !== toMoneyString(totalAmount)
    ) {
      throw new ConflictException({
        code: 'PRICE_CHANGED',
        message:
          'Order total has changed since your quote. Please review and confirm the updated total.',
        quote: {
          storeId: store.id,
          distanceKm: Math.round(distanceKm * 100) / 100,
          subtotal,
          packagingFee,
          deliveryFee,
          platformFee,
          handlingFee,
          smallCartFee,
          deliveryTip,
          discountAmount,
          taxAmount,
          totalAmount,
          lines: [
            { label: 'Items subtotal', amount: subtotal },
            ...(packagingFee > 0 ? [{ label: 'Restaurant packaging', amount: packagingFee }] : []),
            { label: 'Delivery fee', amount: deliveryFee },
            { label: 'Platform fee', amount: platformFee },
            ...(handlingFee > 0 ? [{ label: 'Handling fee', amount: handlingFee }] : []),
            ...(smallCartFee > 0 ? [{ label: 'Small cart fee', amount: smallCartFee }] : []),
            { label: 'Discount', amount: -discountAmount },
            { label: 'Taxes', amount: taxAmount },
            ...(deliveryTip > 0 ? [{ label: 'Delivery partner tip', amount: deliveryTip }] : []),
          ],
          appliedOfferCode: appliedOffer?.code ?? null,
          currency: DEFAULT_CURRENCY,
        },
      });
    }
    const commission = calculateCommissionBreakdown(discountedSubtotal, 15);

    const isCod = body.paymentMethod === 'cod';
    const isWallet = body.paymentMethod === 'wallet';
    const initialOrderStatus =
      isCod || isWallet ? ORDER_STATUSES.CONFIRMED : ORDER_STATUSES.PAYMENT_PENDING;

    let committedOrder: typeof orders.$inferSelect;
    let committedPaymentId: string;
    try {
      const txResult = await db.transaction(async (tx) => {
        if (isWallet) {
          await this.walletService.debitUser(
            {
              userId: identity.userId,
              amountPaise: Math.round(totalAmount * 100),
              idempotencyKey: `debit:order:${customerId}:${body.idempotencyKey}`,
              description: `Payment for order at ${store.name}`,
              referenceType: 'order',
              referenceId: scopedKey,
            },
            tx,
          );
        }
        const reservedStock = await reserveStockSequentially(tx, lineItems);

        if (appliedOffer) {
          await lockOfferInTx(tx, appliedOffer.id);
          await assertOfferRedemptionLimits(tx, appliedOffer, customerId);
        }

        const [orderRow] = await tx
          .insert(orders)
          .values({
            orderNumber: generateOrderNumber('ORD'),
            idempotencyKey: scopedKey,
            customerId,
            merchantAccountId: store.merchantAccountId,
            storeId: store.id,
            storeNameSnapshot: store.name,
            deliveryAddressId: address.id,
            deliveryAddressSnapshot: {
              label: address.label,
              addressLine1: address.addressLine1,
              city: address.city,
              state: address.state,
              postalCode: address.postalCode,
            },
            deliveryLatitude: address.latitude,
            deliveryLongitude: address.longitude,
            orderType: body.orderType,
            status: initialOrderStatus,
            paymentStatus: isWallet ? 'captured' : 'pending',
            paymentMethod: body.paymentMethod,
            subtotal: toMoneyString(subtotal),
            packagingFee: toMoneyString(packagingFee),
            deliveryFee: toMoneyString(deliveryFee),
            platformFee: toMoneyString(platformFee),
            handlingFee: toMoneyString(handlingFee),
            smallCartFee: toMoneyString(smallCartFee),
            deliveryTip: toMoneyString(deliveryTip),
            substitutionPreference: body.substitutionPreference ?? 'call_me',
            deliverySlotStart,
            deliverySlotEnd,
            taxAmount: toMoneyString(taxAmount),
            discountAmount: toMoneyString(discountAmount),
            platformCommission: toMoneyString(commission.platformCommission),
            totalAmount: toMoneyString(totalAmount),
            cutleryRequested: body.cutleryRequested ?? true,
            deliveryInstructions: body.deliveryInstructions ?? [],
            recipientName: body.recipientName ?? null,
            recipientPhone: body.recipientPhone ?? null,
            notes: body.notes ?? null,
          })
          .returning();

        const createdOrder = orderRow;
        await tx.insert(orderItems).values(
          lineItems.map((li) => ({
            orderId: createdOrder.id,
            catalogItemId: li.catalogItemId,
            variantId: li.variantId,
            sourceCartItemId: li.id,
            sourceCartItemVersion: li.version,
            itemNameSnapshot: li.itemName,
            quantity: li.quantity,
            unitPrice: toMoneyString(li.unitPrice),
            lineTotal: toMoneyString(li.lineTotal),
            selectedModifiers: li.selectedModifiers,
          })),
        );

        await finalizeReservedStockInTx(tx, reservedStock, createdOrder.id, false);

        if (appliedOffer) {
          await tx.insert(offerRedemptions).values({
            offerId: appliedOffer.id,
            customerId,
            orderId: createdOrder.id,
            discountAmount: toMoneyString(discountAmount),
          });
        }

        await tx.insert(orderStatusHistory).values({
          orderId: createdOrder.id,
          fromStatus: null,
          toStatus: createdOrder.status,
          changedByUserId: identity.userId,
        });

        const [orderPayment] = await tx
          .insert(orderPayments)
          .values({
            orderId: createdOrder.id,
            provider: isCod ? 'cod' : isWallet ? 'wallet' : env.PAYMENT_PROVIDER,
            paymentMethod: body.paymentMethod,
            amount: toMoneyString(totalAmount),
            status: isWallet ? 'captured' : 'pending',
            idempotencyKey: scopedKey,
          })
          .returning();

        if (isCod || isWallet) {
          await tx.insert(paymentTransactions).values({
            orderPaymentId: orderPayment.id,
            provider: isWallet ? 'wallet' : 'cod',
            providerTransactionId: isWallet
              ? `wallet_${scopedKey}`
              : `cod_${body.storeId.slice(0, 8)}_${scopedKey.slice(0, 12)}`,
            transactionType: 'charge',
            amount: toMoneyString(totalAmount),
            status: isWallet ? 'captured' : 'pending',
          });
        }
        if (isWallet) {
          await deductCapturedInventoryInTx(tx, [createdOrder.id]);
        }
        if (isCod || isWallet) {
          await clearSubmittedOrderCartLinesInTx(tx, customerId, [createdOrder]);
        }

        await tx.insert(inAppNotifications).values({
          userId: identity.userId,
          appId: 'customer',
          title: `Order ${createdOrder.orderNumber} placed`,
          body:
            isCod || isWallet
              ? `Your order at ${store.name} has been confirmed.`
              : `Your order at ${store.name} is awaiting payment.`,
          eventType: 'order.created',
        });

        return { createdOrder, orderPaymentId: orderPayment.id };
      });
      committedOrder = txResult.createdOrder;
      committedPaymentId = txResult.orderPaymentId;
    } catch (err) {
      if (isUniqueViolation(err)) {
        const [replayedOrder] = await db
          .select()
          .from(orders)
          .where(and(eq(orders.customerId, customerId), eq(orders.idempotencyKey, scopedKey)))
          .limit(1);
        if (replayedOrder) {
          return replayedOrder;
        }
      }
      throw err;
    }

    if (!isCod && !isWallet) {
      try {
        const paymentResult = await createMockOrProviderPaymentIntent(env.PAYMENT_PROVIDER, {
          amount: totalAmount,
          referenceId: body.storeId.slice(0, 8),
          idempotencyKey: scopedKey,
          customerUserId: identity.userId,
          metadata: { orderId: committedOrder.id },
        });
        if (paymentResult.status === 'failed') {
          throw new DefinitePaymentFailureException('Payment failed');
        }

        committedOrder = await db.transaction(async (tx) => {
          const nextStatus =
            paymentResult.status === 'captured'
              ? ORDER_STATUSES.CONFIRMED
              : ORDER_STATUSES.PAYMENT_PENDING;

          let finalOrder = committedOrder;
          if (paymentResult.status === 'captured') {
            const [updated] = await tx
              .update(orders)
              .set({ paymentStatus: 'captured', status: nextStatus })
              .where(
                and(
                  eq(orders.id, committedOrder.id),
                  eq(orders.status, ORDER_STATUSES.PAYMENT_PENDING),
                ),
              )
              .returning();
            if (updated) {
              finalOrder = updated;
              // oxlint-disable-next-line eslint/no-await-in-loop
              await tx.insert(orderStatusHistory).values({
                orderId: committedOrder.id,
                fromStatus: ORDER_STATUSES.PAYMENT_PENDING,
                toStatus: ORDER_STATUSES.CONFIRMED,
                changedByUserId: identity.userId,
                reason: `Payment captured (${paymentResult.providerTransactionId})`,
              });
              await deductCapturedInventoryInTx(tx, [committedOrder.id]);
              await clearSubmittedOrderCartLinesInTx(tx, customerId, [committedOrder]);
            }
          }

          await tx
            .update(orderPayments)
            .set({ status: paymentResult.status })
            .where(eq(orderPayments.id, committedPaymentId));

          await tx
            .insert(paymentTransactions)
            .values({
              orderPaymentId: committedPaymentId,
              provider: paymentResult.provider,
              providerTransactionId: paymentResult.providerTransactionId,
              transactionType: 'charge',
              amount: toMoneyString(totalAmount),
              status: paymentResult.status,
            })
            .onConflictDoNothing();

          return finalOrder;
        });
      } catch (err) {
        if (isDefiniteProviderFailure(err)) {
          const failedOrderKey = `${scopedKey}:failed:${committedOrder.id.slice(0, 8)}`;
          await db
            .transaction(async (tx) => {
              await tx
                .update(orders)
                .set({
                  status: ORDER_STATUSES.CANCELLED,
                  paymentStatus: 'failed',
                  idempotencyKey: failedOrderKey,
                })
                .where(
                  and(
                    eq(orders.id, committedOrder.id),
                    eq(orders.status, ORDER_STATUSES.PAYMENT_PENDING),
                  ),
                );
              await tx
                .update(orderPayments)
                .set({ status: 'failed', idempotencyKey: failedOrderKey })
                .where(eq(orderPayments.id, committedPaymentId));
              await restockOrReleaseOrderInventoryInTx(tx, committedOrder.id, false);
              await tx
                .delete(offerRedemptions)
                .where(eq(offerRedemptions.orderId, committedOrder.id));
            })
            .catch(() => undefined);
        } else {
          // Ambiguous outcome (timeout / network error): keep order & stock reserved, mark reconcilable
          await db
            .transaction(async (tx) => {
              await tx
                .insert(paymentTransactions)
                .values({
                  orderPaymentId: committedPaymentId,
                  provider: env.PAYMENT_PROVIDER,
                  providerTransactionId: scopedKey,
                  transactionType: 'charge',
                  amount: toMoneyString(totalAmount),
                  status: 'pending',
                  rawPayload: {
                    reconciliationRequired: true,
                    reason: err instanceof Error ? err.message : 'Ambiguous provider error',
                  },
                })
                .onConflictDoNothing();
            })
            .catch(() => undefined);
        }
        throw err;
      }
    }

    try {
      await this.realtime.notifyOrderParties({
        orderId: committedOrder.id,
        eventType: 'order.created',
        merchantTitle: `New Order ${committedOrder.orderNumber}`,
        merchantBody: `New order received at ${store.name}. Tap to accept & prepare.`,
        payload: { status: committedOrder.status, orderNumber: committedOrder.orderNumber },
      });
    } catch {
      // Post-commit notification failure must not fail a committed order.
    }

    this.eventBus?.publish({
      entityType: 'order',
      entityId: committedOrder.id,
      eventType: 'order.created',
      status: committedOrder.status,
      previousStatus: null,
      payload: {
        orderId: committedOrder.id,
        orderNumber: committedOrder.orderNumber,
        storeId: committedOrder.storeId,
        paymentStatus: committedOrder.paymentStatus,
      },
      audience: {
        customerIds: [committedOrder.customerId],
        storeIds: [committedOrder.storeId],
        merchantAccountIds: [committedOrder.merchantAccountId],
        broadcastAdmins: true,
      },
    });

    return committedOrder;
  }

  private async prepareBundledOrderContext(
    db: ReturnType<typeof getDb>,
    customerId: string,
    body: {
      stores: Array<{ storeId: string; orderType: 'food' | 'grocery' | 'product' | 'home_food' }>;
      addressId: string;
      offerCode?: string;
    },
  ) {
    if (body.offerCode) {
      throw new BadRequestException('Offer codes are not supported for bundled orders');
    }

    const [pricingRule] = await db
      .select()
      .from(pricingRules)
      .where(and(eq(pricingRules.serviceType, 'default'), eq(pricingRules.isActive, true)))
      .limit(1);
    if (!pricingRule) {
      throw new InternalServerErrorException('No active bundle pricing rule is configured');
    }
    const pricingConfig: BundlePricingConfig = {
      baseDeliveryFee: pricingRule.baseDeliveryFeePaise / 100,
      perKmFee: pricingRule.perKmFeePaise / 100,
      extraStopFee: pricingRule.extraStopFeePaise / 100,
      platformFee: pricingRule.platformFeePaise / 100,
      taxRateBps: pricingRule.taxRateBps,
    };

    const uniqueStoreIds = new Set(body.stores.map((s) => s.storeId));
    if (uniqueStoreIds.size !== body.stores.length) {
      throw new BadRequestException('Duplicate store IDs are not allowed in a bundle');
    }

    const [address] = await db
      .select()
      .from(customerAddresses)
      .where(
        and(
          eq(customerAddresses.id, body.addressId),
          eq(customerAddresses.customerId, customerId),
          isNull(customerAddresses.deletedAt),
        ),
      )
      .limit(1);

    if (!address) {
      throw new NotFoundException('Delivery address not found');
    }

    const storeEntries = await Promise.all(
      body.stores.map(async (entry) => {
        const [store] = await db.select().from(stores).where(eq(stores.id, entry.storeId)).limit(1);
        if (!store) {
          throw new NotFoundException(`Store ${entry.storeId} not found`);
        }
        const [storeLoc] = await db
          .select()
          .from(storeLocations)
          .where(eq(storeLocations.storeId, store.id))
          .limit(1);
        const [cart] = await db
          .select()
          .from(shoppingCarts)
          .where(and(eq(shoppingCarts.customerId, customerId), eq(shoppingCarts.storeId, store.id)))
          .limit(1);
        if (!cart) {
          throw new BadRequestException(`Shopping cart is empty for store ${store.name}`);
        }
        const itemsInCart = await db
          .select({
            id: cartItems.id,
            catalogItemId: cartItems.catalogItemId,
            variantId: cartItems.variantId,
            quantity: cartItems.quantity,
            version: cartItems.version,
            itemName: catalogItems.name,
            basePrice: catalogItems.basePrice,
            itemStoreId: catalogItems.storeId,
            itemIsAvailable: catalogItems.isAvailable,
            variantCatalogItemId: productVariants.catalogItemId,
            variantPrice: productVariants.price,
            variantIsAvailable: productVariants.isAvailable,
            selectedModifiers: cartItems.selectedModifiers,
          })
          .from(cartItems)
          .innerJoin(catalogItems, eq(cartItems.catalogItemId, catalogItems.id))
          .leftJoin(productVariants, eq(cartItems.variantId, productVariants.id))
          .where(eq(cartItems.cartId, cart.id));
        if (itemsInCart.length === 0) {
          throw new BadRequestException(`Shopping cart is empty for store ${store.name}`);
        }

        validateStoreForOrder(store, storeLoc, address);
        const { lineItems, subtotal: storeSubtotal } = buildValidatedOrderLineItems(
          store.id,
          itemsInCart,
        );

        return {
          store,
          orderType: entry.orderType,
          latitude: storeLoc?.latitude ?? address.latitude,
          longitude: storeLoc?.longitude ?? address.longitude,
          addressLabel: storeLoc ? `${store.name} (${storeLoc.addressLine1})` : store.name,
          cartId: cart.id,
          subtotal: storeSubtotal,
          lineItems,
        };
      }),
    );

    // Ensure bundled stores are reasonably close to one another for a single rider route
    for (let i = 1; i < storeEntries.length; i++) {
      const dist = haversineDistanceKm(
        { latitude: storeEntries[0].latitude, longitude: storeEntries[0].longitude },
        { latitude: storeEntries[i].latitude, longitude: storeEntries[i].longitude },
      );
      if (dist > MAX_BUNDLE_DISTANCE_KM) {
        throw new BadRequestException(
          `Stores in a single delivery bundle must be within ${MAX_BUNDLE_DISTANCE_KM} km of each other`,
        );
      }
    }

    const pricing = calculateBundleOrderPricing(
      storeEntries.map((se) => ({
        storeId: se.store.id,
        storeName: se.store.name,
        orderType: se.orderType,
        subtotal: se.subtotal,
        location: { latitude: se.latitude, longitude: se.longitude },
      })),
      { latitude: address.latitude, longitude: address.longitude },
      pricingConfig,
    );

    return { address, storeEntries, pricing };
  }

  async quoteBundledOrder(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof quoteBundleOrderSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const { storeEntries, pricing } = await this.prepareBundledOrderContext(
      db,
      identity.customerProfile.id,
      body,
    );

    return {
      currency: DEFAULT_CURRENCY,
      routeDistanceKm: Math.round(pricing.routeDistanceKm * 100) / 100,
      subtotal: pricing.subtotal,
      discountAmount: pricing.discountAmount,
      taxAmount: pricing.taxAmount,
      deliveryFee: pricing.deliveryFee,
      extraStopCount: pricing.extraStopCount,
      extraStopSurcharge: pricing.extraStopSurcharge,
      totalAmount: pricing.totalAmount,
      appliedOfferCode: null,
      offerSupported: false,
      quotedAt: new Date().toISOString(),
      orderedStops: pricing.orderedStops.map((stop, idx) => ({
        storeId: stop.storeId,
        storeName: stop.storeName,
        orderType: stop.orderType,
        stopSequence: idx + 1,
      })),
      stores: pricing.stores.map((s) => {
        const entry = storeEntries.find((se) => se.store.id === s.storeId);
        return {
          storeId: s.storeId,
          storeName: s.storeName,
          orderType: s.orderType,
          subtotal: s.subtotal,
          deliveryFee: s.deliveryFee,
          taxAmount: s.taxAmount,
          discountAmount: s.discountAmount,
          totalAmount: s.totalAmount,
          itemCount: entry ? entry.lineItems.reduce((sum, li) => sum + li.quantity, 0) : 0,
        };
      }),
    };
  }

  async createBundledOrder(
    identity: AuthenticatedIdentity,

    body: z.infer<typeof createBundleOrderSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    if (body.offerCode) {
      throw new BadRequestException('Offer codes are not supported for bundled orders');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();
    const env = getServerEnv();

    const scopedKey = scopeIdempotencyKey(customerId, body.idempotencyKey);

    const [existingBundle] = await db
      .select()
      .from(orderBundles)
      .where(
        and(eq(orderBundles.customerId, customerId), eq(orderBundles.idempotencyKey, scopedKey)),
      )
      .limit(1);

    if (existingBundle) {
      return loadBundleReplayResult(db, existingBundle);
    }

    const { address, storeEntries, pricing } = await this.prepareBundledOrderContext(
      db,
      customerId,
      body,
    );
    const {
      orderedStops,
      routeDistanceKm,
      deliveryFee,
      subtotal: bundleSubtotal,
      taxAmount: bundleTax,
      totalAmount: bundleTotal,
      platformFee,
    } = pricing;

    if (
      body.expectedTotalAmount !== undefined &&
      toMoneyString(body.expectedTotalAmount) !== toMoneyString(bundleTotal)
    ) {
      throw new ConflictException({
        code: 'PRICE_CHANGED',
        message:
          'Bundle total has changed since your quote. Please review and confirm the updated total.',
        quote: {
          currency: DEFAULT_CURRENCY,
          routeDistanceKm: Math.round(routeDistanceKm * 100) / 100,
          subtotal: bundleSubtotal,
          discountAmount: pricing.discountAmount,
          taxAmount: bundleTax,
          deliveryFee,
          platformFee,
          extraStopCount: pricing.extraStopCount,
          extraStopSurcharge: pricing.extraStopSurcharge,
          totalAmount: bundleTotal,
          appliedOfferCode: null,
          offerSupported: false,
          quotedAt: new Date().toISOString(),
          orderedStops: orderedStops.map((stop, idx) => ({
            storeId: stop.storeId,
            storeName: stop.storeName,
            orderType: stop.orderType,
            stopSequence: idx + 1,
          })),
          stores: pricing.stores.map((s) => {
            const entry = storeEntries.find((se) => se.store.id === s.storeId);
            return {
              storeId: s.storeId,
              storeName: s.storeName,
              orderType: s.orderType,
              subtotal: s.subtotal,
              deliveryFee: s.deliveryFee,
              taxAmount: s.taxAmount,
              discountAmount: s.discountAmount,
              totalAmount: s.totalAmount,
              itemCount: entry ? entry.lineItems.reduce((sum, li) => sum + li.quantity, 0) : 0,
            };
          }),
        },
      });
    }

    const isCod = body.paymentMethod === 'cod';
    const isWallet = body.paymentMethod === 'wallet';
    const initialStatus =
      isCod || isWallet ? ORDER_STATUSES.CONFIRMED : ORDER_STATUSES.PAYMENT_PENDING;

    let result: {
      bundle: typeof orderBundles.$inferSelect;
      orders: Array<typeof orders.$inferSelect>;
      deliveryJob: typeof deliveryJobs.$inferSelect;
    };
    let committedPaymentId: string;
    try {
      const txResult = await db.transaction(async (tx) => {
        if (isWallet) {
          await this.walletService.debitUser(
            {
              userId: identity.userId,
              amountPaise: Math.round(bundleTotal * 100),
              idempotencyKey: `debit:bundle:${customerId}:${body.idempotencyKey}`,
              description: 'Payment for bundled order',
              referenceType: 'order_bundle',
              referenceId: scopedKey,
            },
            tx,
          );
        }
        const reservedByStore = new Map<string, ReservedStockItem[]>();
        for (const se of storeEntries) {
          // oxlint-disable-next-line eslint/no-await-in-loop
          const storeReserved = await reserveStockSequentially(tx, se.lineItems);
          reservedByStore.set(se.store.id, storeReserved);
        }

        const [bundle] = await tx
          .insert(orderBundles)
          .values({
            bundleNumber: generateOrderNumber('BND'),
            idempotencyKey: scopedKey,
            customerId,
            deliveryAddressId: address.id,
            deliveryAddressSnapshot: {
              label: address.label,
              addressLine1: address.addressLine1,
              city: address.city,
              state: address.state,
              postalCode: address.postalCode,
            },
            deliveryLatitude: address.latitude,
            deliveryLongitude: address.longitude,
            subtotal: toMoneyString(bundleSubtotal),
            deliveryFee: toMoneyString(deliveryFee),
            platformFee: toMoneyString(platformFee),
            taxAmount: toMoneyString(bundleTax),
            discountAmount: '0.00',
            totalAmount: toMoneyString(bundleTotal),
            paymentMethod: body.paymentMethod,
            paymentStatus: isWallet ? 'captured' : 'pending',
            status: initialStatus,
          })
          .returning();

        const createdOrdersByStore = new Map<string, typeof orders.$inferSelect>();

        for (const se of storeEntries) {
          const storePricing = pricing.stores.find((s) => s.storeId === se.store.id)!;
          const storeTax = storePricing.taxAmount;
          const storeCommission = calculateCommissionBreakdown(se.subtotal, 15);
          const allocatedDelivery = storePricing.deliveryFee;
          const allocatedPlatformFee = storePricing.platformFee;
          const storeTotal = storePricing.totalAmount;

          // oxlint-disable-next-line eslint/no-await-in-loop
          const [createdOrder] = await tx
            .insert(orders)
            .values({
              orderNumber: generateOrderNumber('ORD'),
              idempotencyKey: `${scopedKey}:${se.store.id}`,
              customerId,
              bundleId: bundle.id,
              merchantAccountId: se.store.merchantAccountId,
              storeId: se.store.id,
              storeNameSnapshot: se.store.name,
              deliveryAddressId: address.id,
              deliveryAddressSnapshot: bundle.deliveryAddressSnapshot,
              deliveryLatitude: address.latitude,
              deliveryLongitude: address.longitude,
              orderType: se.orderType,
              status: initialStatus,
              paymentStatus: isWallet ? 'captured' : 'pending',
              paymentMethod: body.paymentMethod,
              subtotal: toMoneyString(se.subtotal),
              deliveryFee: toMoneyString(allocatedDelivery),
              platformFee: toMoneyString(allocatedPlatformFee),
              taxAmount: toMoneyString(storeTax),
              discountAmount: '0.00',
              platformCommission: toMoneyString(storeCommission.platformCommission),
              totalAmount: toMoneyString(storeTotal),
              notes: body.notes ?? null,
            })
            .returning();

          createdOrdersByStore.set(se.store.id, createdOrder);

          // oxlint-disable-next-line eslint/no-await-in-loop
          await tx.insert(orderItems).values(
            se.lineItems.map((li) => ({
              orderId: createdOrder.id,
              catalogItemId: li.catalogItemId,
              variantId: li.variantId,
              sourceCartItemId: li.id,
              sourceCartItemVersion: li.version,
              itemNameSnapshot: li.itemName,
              quantity: li.quantity,
              unitPrice: toMoneyString(li.unitPrice),
              lineTotal: toMoneyString(li.lineTotal),
            })),
          );

          // oxlint-disable-next-line eslint/no-await-in-loop
          await finalizeReservedStockInTx(
            tx,
            reservedByStore.get(se.store.id) ?? [],
            createdOrder.id,
            false,
          );

          // oxlint-disable-next-line eslint/no-await-in-loop
          await tx.insert(orderStatusHistory).values({
            orderId: createdOrder.id,
            fromStatus: null,
            toStatus: createdOrder.status,
            changedByUserId: identity.userId,
          });
        }

        if (isWallet) {
          await deductCapturedInventoryInTx(
            tx,
            Array.from(createdOrdersByStore.values()).map((order) => order.id),
          );
        }
        if (isCod || isWallet) {
          await clearSubmittedOrderCartLinesInTx(
            tx,
            customerId,
            Array.from(createdOrdersByStore.values()),
          );
        }

        const firstStop = orderedStops[0];
        const [deliveryJob] = await tx
          .insert(deliveryJobs)
          .values({
            bundleId: bundle.id,
            status: DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT,
            pickupLatitude: firstStop.location.latitude,
            pickupLongitude: firstStop.location.longitude,
            dropoffLatitude: address.latitude,
            dropoffLongitude: address.longitude,
            estimatedDistanceKm: routeDistanceKm,
            payoutAmount: toMoneyString(
              Math.max(25, routeDistanceKm * 7 + (orderedStops.length - 1) * 12),
            ),
          })
          .returning();

        const stopRows: Array<typeof deliveryStops.$inferInsert> = orderedStops.map(
          (stop, index) => {
            const entry = storeEntries.find((se) => se.store.id === stop.storeId)!;
            const childOrder = createdOrdersByStore.get(stop.storeId)!;
            return {
              deliveryJobId: deliveryJob.id,
              orderId: childOrder.id,
              storeId: stop.storeId,
              stopType: DELIVERY_STOP_TYPES.PICKUP,
              sequence: index + 1,
              addressLabel: entry.addressLabel,
              latitude: stop.location.latitude,
              longitude: stop.location.longitude,
              status: DELIVERY_STOP_STATUSES.PENDING,
            };
          },
        );

        stopRows.push({
          deliveryJobId: deliveryJob.id,
          orderId: createdOrdersByStore.get(firstStop.storeId)!.id,
          storeId: firstStop.storeId,
          stopType: DELIVERY_STOP_TYPES.DROPOFF,
          sequence: orderedStops.length + 1,
          addressLabel: `${address.label}: ${address.addressLine1}`,
          latitude: address.latitude,
          longitude: address.longitude,
          status: DELIVERY_STOP_STATUSES.PENDING,
        });

        await tx.insert(deliveryStops).values(stopRows);

        const firstOrder = Array.from(createdOrdersByStore.values())[0];
        const [orderPayment] = await tx
          .insert(orderPayments)
          .values({
            orderId: firstOrder.id,
            provider: isCod ? 'cod' : isWallet ? 'wallet' : env.PAYMENT_PROVIDER,
            paymentMethod: body.paymentMethod,
            amount: toMoneyString(bundleTotal),
            status: isWallet ? 'captured' : 'pending',
            idempotencyKey: scopedKey,
          })
          .returning();

        if (isCod || isWallet) {
          await tx.insert(paymentTransactions).values({
            orderPaymentId: orderPayment.id,
            provider: isWallet ? 'wallet' : 'cod',
            providerTransactionId: isWallet
              ? `wallet_${scopedKey}`
              : `cod_bnd_${customerId.slice(0, 6)}_${scopedKey.slice(0, 12)}`,
            transactionType: 'charge',
            amount: toMoneyString(bundleTotal),
            status: isWallet ? 'captured' : 'pending',
          });
        }

        await tx.insert(inAppNotifications).values({
          userId: identity.userId,
          appId: 'customer',
          title: `Bundle ${bundle.bundleNumber} placed`,
          body:
            isCod || isWallet
              ? `Your single-delivery order across ${storeEntries.length} stores is confirmed.`
              : `Your single-delivery order across ${storeEntries.length} stores is awaiting payment.`,
          eventType: 'order.bundle.created',
        });

        return {
          bundle,
          orders: Array.from(createdOrdersByStore.values()),
          deliveryJob,
          orderPaymentId: orderPayment.id,
        };
      });
      result = {
        bundle: txResult.bundle,
        orders: txResult.orders,
        deliveryJob: txResult.deliveryJob,
      };
      committedPaymentId = txResult.orderPaymentId;
    } catch (err) {
      if (isUniqueViolation(err)) {
        const [replayedBundle] = await db
          .select()
          .from(orderBundles)
          .where(
            and(
              eq(orderBundles.customerId, customerId),
              eq(orderBundles.idempotencyKey, scopedKey),
            ),
          )
          .limit(1);
        if (replayedBundle) {
          return loadBundleReplayResult(db, replayedBundle);
        }
      }
      throw err;
    }

    if (!isCod && !isWallet) {
      try {
        const paymentResult = await createMockOrProviderPaymentIntent(env.PAYMENT_PROVIDER, {
          amount: bundleTotal,
          referenceId: `BND_${customerId.slice(0, 6)}`,
          idempotencyKey: scopedKey,
          customerUserId: identity.userId,
          metadata: { bundleId: result.bundle.id },
        });
        if (paymentResult.status === 'failed') {
          throw new DefinitePaymentFailureException('Payment failed');
        }

        result = await db.transaction(async (tx) => {
          let updatedBundle = result.bundle;
          let updatedOrders = result.orders;
          const childIds = result.orders.map((o) => o.id);

          if (paymentResult.status === 'captured') {
            const [bRow] = await tx
              .update(orderBundles)
              .set({ paymentStatus: 'captured', status: ORDER_STATUSES.CONFIRMED })
              .where(
                and(
                  eq(orderBundles.id, result.bundle.id),
                  eq(orderBundles.status, ORDER_STATUSES.PAYMENT_PENDING),
                ),
              )
              .returning();
            if (bRow) {
              updatedBundle = bRow;
            }

            const oRows = await tx
              .update(orders)
              .set({ paymentStatus: 'captured', status: ORDER_STATUSES.CONFIRMED })
              .where(
                and(
                  eq(orders.bundleId, result.bundle.id),
                  eq(orders.status, ORDER_STATUSES.PAYMENT_PENDING),
                ),
              )
              .returning();
            if (oRows.length > 0) {
              updatedOrders = oRows;
              for (const child of oRows) {
                // oxlint-disable-next-line eslint/no-await-in-loop
                // oxlint-disable-next-line eslint/no-await-in-loop
                await tx.insert(orderStatusHistory).values({
                  orderId: child.id,
                  fromStatus: ORDER_STATUSES.PAYMENT_PENDING,
                  toStatus: ORDER_STATUSES.CONFIRMED,
                  changedByUserId: identity.userId,
                  reason: `Payment captured (${paymentResult.providerTransactionId})`,
                });
              }
              await deductCapturedInventoryInTx(tx, childIds);
              await clearSubmittedOrderCartLinesInTx(tx, customerId, updatedOrders);
            }
          }

          await tx
            .update(orderPayments)
            .set({ status: paymentResult.status })
            .where(eq(orderPayments.id, committedPaymentId));

          await tx
            .insert(paymentTransactions)
            .values({
              orderPaymentId: committedPaymentId,
              provider: paymentResult.provider,
              providerTransactionId: paymentResult.providerTransactionId,
              transactionType: 'charge',
              amount: toMoneyString(bundleTotal),
              status: paymentResult.status,
            })
            .onConflictDoNothing();

          return {
            bundle: updatedBundle,
            orders: updatedOrders,
            deliveryJob: result.deliveryJob,
          };
        });
      } catch (err) {
        if (isDefiniteProviderFailure(err)) {
          const failedSuffix = `failed:${result.bundle.id.slice(0, 8)}`;
          await db
            .transaction(async (tx) => {
              await tx
                .update(orderBundles)
                .set({
                  status: ORDER_STATUSES.CANCELLED,
                  paymentStatus: 'failed',
                  idempotencyKey: `${scopedKey}:${failedSuffix}`,
                })
                .where(
                  and(
                    eq(orderBundles.id, result.bundle.id),
                    eq(orderBundles.status, ORDER_STATUSES.PAYMENT_PENDING),
                  ),
                );
              for (const child of result.orders) {
                // oxlint-disable-next-line eslint/no-await-in-loop
                await tx
                  .update(orders)
                  .set({
                    status: ORDER_STATUSES.CANCELLED,
                    paymentStatus: 'failed',
                    idempotencyKey: `${scopedKey}:${child.storeId}:${failedSuffix}`,
                  })
                  .where(
                    and(eq(orders.id, child.id), eq(orders.status, ORDER_STATUSES.PAYMENT_PENDING)),
                  );
                // oxlint-disable-next-line eslint/no-await-in-loop
                await restockOrReleaseOrderInventoryInTx(tx, child.id, false);
              }
              await tx
                .update(deliveryJobs)
                .set({ status: DELIVERY_JOB_STATUSES.CANCELLED })
                .where(eq(deliveryJobs.bundleId, result.bundle.id));
              await tx
                .update(orderPayments)
                .set({ status: 'failed', idempotencyKey: `${scopedKey}:${failedSuffix}` })
                .where(eq(orderPayments.id, committedPaymentId));
            })
            .catch(() => undefined);
        } else {
          await db
            .transaction(async (tx) => {
              await tx
                .insert(paymentTransactions)
                .values({
                  orderPaymentId: committedPaymentId,
                  provider: env.PAYMENT_PROVIDER,
                  providerTransactionId: scopedKey,
                  transactionType: 'charge',
                  amount: toMoneyString(bundleTotal),
                  status: 'pending',
                  rawPayload: {
                    reconciliationRequired: true,
                    reason: err instanceof Error ? err.message : 'Ambiguous provider error',
                  },
                })
                .onConflictDoNothing();
            })
            .catch(() => undefined);
        }
        throw err;
      }
    }

    try {
      await this.realtime.notifyBundleParties({
        bundleId: result.bundle.id,
        eventType: 'order.bundle.created',
        merchantTitle: `New Bundle Order ${result.bundle.bundleNumber}`,
        merchantBody: `New bundled order received across ${result.orders.length} stores.`,
        payload: { bundleId: result.bundle.id, deliveryJobId: result.deliveryJob.id },
      });
      if (initialStatus === ORDER_STATUSES.CONFIRMED) {
        await this.realtime.broadcastToOnlinePartners({
          eventType: 'delivery.available',
          title: 'New Bundled Delivery Available',
          body: `Multi-store bundle (${result.orders.length} stops) ready to accept.`,
          payload: { deliveryJobId: result.deliveryJob.id, bundleId: result.bundle.id },
        });
      }
    } catch {
      // Post-commit notification failure must not fail a committed bundle order.
    }

    for (const childOrder of result.orders) {
      this.eventBus?.publish({
        entityType: 'order',
        entityId: childOrder.id,
        eventType: 'order.created',
        status: childOrder.status,
        previousStatus: null,
        payload: {
          orderId: childOrder.id,
          bundleId: result.bundle.id,
          orderNumber: childOrder.orderNumber,
          storeId: childOrder.storeId,
        },
        audience: {
          customerIds: [childOrder.customerId],
          storeIds: [childOrder.storeId],
          merchantAccountIds: [childOrder.merchantAccountId],
          broadcastDrivers: result.bundle.status === ORDER_STATUSES.CONFIRMED,
          broadcastAdmins: true,
        },
      });
    }

    return result;
  }

  async listCustomerOrders(
    identity: AuthenticatedIdentity,
    limitParam?: string,
    offsetParam?: string,
  ) {
    if (!identity.customerProfile) {
      return [];
    }
    const parsedLimit = Number.parseInt(limitParam ?? '50', 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(50, Math.max(1, parsedLimit)) : 50;
    const parsedOffset = Number.parseInt(offsetParam ?? '0', 10);
    const offset = Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0;

    const db = getDb();
    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.customerId, identity.customerProfile.id))
      .orderBy(desc(orders.createdAt))
      .limit(limit)
      .offset(offset);

    return Promise.all(
      rows.map(async (order) => {
        const [job] = await db
          .select({ id: deliveryJobs.id, status: deliveryJobs.status })
          .from(deliveryJobs)
          .where(
            order.bundleId
              ? eq(deliveryJobs.bundleId, order.bundleId)
              : eq(deliveryJobs.orderId, order.id),
          )
          .limit(1);
        return Object.assign(order, {
          deliveryJobId: job?.id ?? null,
          deliveryStatus: job?.status ?? null,
        });
      }),
    );
  }

  async getOrderTrackingDetail(identity: AuthenticatedIdentity, orderId: string) {
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const isCustomerOwner = identity.customerProfile?.id === order.customerId;
    if (!isCustomerOwner) {
      assertMerchantAccess(identity, order.merchantAccountId, 'orders:read', {
        storeId: order.storeId,
      });
    }

    const [items, timeline, jobRows] = await Promise.all([
      db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
      db
        .select()
        .from(orderStatusHistory)
        .where(eq(orderStatusHistory.orderId, order.id))
        .orderBy(desc(orderStatusHistory.createdAt)),
      db
        .select()
        .from(deliveryJobs)
        .where(
          order.bundleId
            ? eq(deliveryJobs.bundleId, order.bundleId)
            : eq(deliveryJobs.orderId, order.id),
        )
        .limit(1),
    ]);

    const job = jobRows[0] ?? null;
    const isTerminal =
      order.status === ORDER_STATUSES.DELIVERED ||
      order.status === ORDER_STATUSES.CANCELLED ||
      job?.status === DELIVERY_JOB_STATUSES.DELIVERED ||
      job?.status === DELIVERY_JOB_STATUSES.CANCELLED;
    let driver:
      | {
          id: string;
          name: string;
          phone: string | null;
          vehicleType: string | null;
          vehicleNumber: string | null;
          latitude: number | null;
          longitude: number | null;
          lastHeartbeatAt: string | null;
        }
      | {
          id: string;
          name: string;
          vehicleType: string | null;
          lastHeartbeatAt: string | null;
        }
      | null = null;

    if (job?.partnerId) {
      const [partnerRow] = await db
        .select({
          id: mobilityPartnerProfiles.id,
          name: mobilityPartnerProfiles.fullName,
          phone: user.phoneNumber,
          latitude: partnerAvailability.currentLatitude,
          longitude: partnerAvailability.currentLongitude,
          lastHeartbeatAt: partnerAvailability.lastHeartbeatAt,
        })
        .from(mobilityPartnerProfiles)
        .innerJoin(user, eq(mobilityPartnerProfiles.userId, user.id))
        .leftJoin(
          partnerAvailability,
          eq(partnerAvailability.partnerId, mobilityPartnerProfiles.id),
        )
        .where(eq(mobilityPartnerProfiles.id, job.partnerId))
        .limit(1);

      const [vehicleRow] = await db
        .select({
          vehicleType: partnerVehicles.vehicleType,
          registrationNumber: partnerVehicles.registrationNumber,
        })
        .from(partnerVehicles)
        .where(eq(partnerVehicles.partnerId, job.partnerId))
        .limit(1);

      if (partnerRow) {
        const lastHeartbeatAt =
          !isTerminal && partnerRow.lastHeartbeatAt
            ? partnerRow.lastHeartbeatAt.toISOString()
            : null;
        driver = isCustomerOwner
          ? {
              id: partnerRow.id,
              name: partnerRow.name,
              phone: partnerRow.phone ?? null,
              vehicleType: vehicleRow?.vehicleType ?? null,
              vehicleNumber: vehicleRow?.registrationNumber ?? null,
              latitude: isTerminal ? null : (partnerRow.latitude ?? null),
              longitude: isTerminal ? null : (partnerRow.longitude ?? null),
              lastHeartbeatAt,
            }
          : {
              id: partnerRow.id,
              name: partnerRow.name,
              vehicleType: vehicleRow?.vehicleType ?? null,
              lastHeartbeatAt,
            };
      }
    }

    return {
      ...order,
      items,
      timeline,
      deliveryJobId: job?.id ?? null,
      deliveryStatus: job?.status ?? null,
      pickedUpAt: job?.pickedUpAt ? job.pickedUpAt.toISOString() : null,
      deliveredAt: job?.deliveredAt ? job.deliveredAt.toISOString() : null,
      rideHandoffEligible: job?.rideHandoffEligible ?? false,
      rideHandoffExpiresAt: job?.rideHandoffExpiresAt
        ? job.rideHandoffExpiresAt.toISOString()
        : null,
      driver,
    };
  }

  async reorder(identity: AuthenticatedIdentity, orderId: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (order.customerId !== identity.customerProfile.id) {
      throw new ForbiddenException('You can only reorder your own orders');
    }

    const prevItems = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    if (prevItems.length === 0) {
      throw new BadRequestException('No items found to reorder');
    }

    const catalogItemIds = Array.from(
      new Set(
        prevItems.map((item) => item.catalogItemId).filter((id): id is string => Boolean(id)),
      ),
    );
    const variantIds = Array.from(
      new Set(prevItems.map((item) => item.variantId).filter((id): id is string => Boolean(id))),
    );

    const [liveCatalogItems, liveVariants] = await Promise.all([
      catalogItemIds.length > 0
        ? db.select().from(catalogItems).where(inArray(catalogItems.id, catalogItemIds))
        : Promise.resolve([]),
      variantIds.length > 0
        ? db.select().from(productVariants).where(inArray(productVariants.id, variantIds))
        : Promise.resolve([]),
    ]);

    const itemById = new Map(liveCatalogItems.map((i) => [i.id, i]));
    const variantById = new Map(liveVariants.map((v) => [v.id, v]));

    let addedCount = 0;
    const skippedItems: Array<{ itemName: string; reason: string }> = [];

    for (const prev of prevItems) {
      if (!prev.catalogItemId) {
        skippedItems.push({
          itemName: prev.itemNameSnapshot,
          reason: 'Item is no longer in catalog',
        });
        continue;
      }
      const catalogItem = itemById.get(prev.catalogItemId);
      if (!catalogItem || !catalogItem.isAvailable) {
        skippedItems.push({
          itemName: prev.itemNameSnapshot,
          reason: 'Item is currently unavailable',
        });
        continue;
      }
      if (prev.variantId) {
        const variant = variantById.get(prev.variantId);
        if (!variant || !variant.isAvailable) {
          skippedItems.push({
            itemName: prev.itemNameSnapshot,
            reason: 'Selected variant is currently unavailable',
          });
          continue;
        }
      }

      const selectedModifierOptionIds = Array.isArray(prev.selectedModifiers)
        ? prev.selectedModifiers
            .map((m) => m.optionId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];

      try {
        // oxlint-disable-next-line eslint/no-await-in-loop
        await this.addToCart(identity, {
          storeId: order.storeId,
          catalogItemId: prev.catalogItemId,
          ...(prev.variantId ? { variantId: prev.variantId } : {}),
          ...(selectedModifierOptionIds.length > 0 ? { selectedModifierOptionIds } : {}),
          quantity: Math.max(1, Math.min(50, prev.quantity)),
        });
        addedCount += 1;
      } catch (err) {
        skippedItems.push({
          itemName: prev.itemNameSnapshot,
          reason: err instanceof Error ? err.message : 'Unable to add item to cart',
        });
      }
    }

    return {
      storeId: order.storeId,
      addedCount,
      skippedItems,
    };
  }

  async listStoreOrders(identity: AuthenticatedIdentity, storeId: string) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);

    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'orders:read', {
      storeId: store.id,
      brandId: store.brandId,
    });

    const storeOrders = await db
      .select()
      .from(orders)
      .where(eq(orders.storeId, storeId))
      .orderBy(desc(orders.createdAt))
      .limit(50);

    if (storeOrders.length === 0) {
      return [];
    }

    const orderIds = storeOrders.map((o) => o.id);
    const allItems = await db
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, orderIds));

    const itemsByOrderId = new Map<string, typeof allItems>();
    for (const item of allItems) {
      const arr = itemsByOrderId.get(item.orderId) ?? [];
      arr.push(item);
      itemsByOrderId.set(item.orderId, arr);
    }

    return storeOrders.map((o) =>
      Object.assign(o, {
        items: itemsByOrderId.get(o.id) ?? [],
      }),
    );
  }

  async initiateOrderPayment(identity: AuthenticatedIdentity, orderId: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const env = getServerEnv();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);

    if (!order) {
      throw new NotFoundException('Order not found');
    }
    assertCustomerOwnership(identity, order.customerId);

    if (
      order.status !== ORDER_STATUSES.PAYMENT_PENDING &&
      order.status !== ORDER_STATUSES.CREATED
    ) {
      throw new BadRequestException(
        `Payment cannot be initiated in order status "${order.status}"`,
      );
    }

    const attemptScopeId = order.bundleId ?? order.id;

    // Step 1: Acquire DB-level advisory lock, recover valid session or reserve a deterministic attempt row
    const prep = await db.transaction(async (tx) => {
      await lockEntityInTx(tx, attemptScopeId);

      const [freshOrder] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      if (!freshOrder) {
        throw new NotFoundException('Order not found');
      }
      if (
        freshOrder.status !== ORDER_STATUSES.PAYMENT_PENDING &&
        freshOrder.status !== ORDER_STATUSES.CREATED
      ) {
        throw new BadRequestException(
          `Payment cannot be initiated in order status "${freshOrder.status}"`,
        );
      }

      const resolved = await resolveOrderPaymentTarget(tx, freshOrder);
      const payableAmountStr = resolved.bundle
        ? resolved.bundle.totalAmount
        : freshOrder.totalAmount;

      let paymentId = resolved.orderPayment?.id ?? null;
      let failedAttempts = 0;

      if (paymentId) {
        const existingTxs = await tx
          .select()
          .from(paymentTransactions)
          .where(eq(paymentTransactions.orderPaymentId, paymentId));

        const capturedTx = existingTxs.find(
          (t) => t.transactionType === 'charge' && t.status === 'captured',
        );
        if (capturedTx) {
          return {
            kind: 'existing' as const,
            response: {
              orderId: freshOrder.id,
              provider: capturedTx.provider,
              providerTransactionId: capturedTx.providerTransactionId,
              status: capturedTx.status,
              amount: payableAmountStr,
              currency: freshOrder.currency,
            },
          };
        }

        const recoverablePending = existingTxs.find(
          (t) => t.transactionType === 'charge' && isRecoverablePendingTx(t),
        );
        if (recoverablePending) {
          return {
            kind: 'existing' as const,
            response: {
              orderId: freshOrder.id,
              provider: recoverablePending.provider,
              providerTransactionId: recoverablePending.providerTransactionId,
              status: recoverablePending.status,
              amount: payableAmountStr,
              currency: freshOrder.currency,
            },
          };
        }

        const activeInitiating = existingTxs.find(
          (t) => t.transactionType === 'charge' && t.status === 'initiating',
        );
        if (activeInitiating && !isStaleInitiatingTx(activeInitiating)) {
          throw new BadRequestException('Payment initiation is already in progress');
        }

        const reconcileTarget =
          (activeInitiating && isStaleInitiatingTx(activeInitiating) ? activeInitiating : null) ??
          existingTxs.find((t) => t.transactionType === 'charge' && isReconciliationRequiredTx(t));

        if (reconcileTarget && paymentId) {
          // Replay the exact same providerTransactionId rather than creating an independent charge
          await tx
            .update(paymentTransactions)
            .set({ status: 'initiating' })
            .where(eq(paymentTransactions.id, reconcileTarget.id));

          return {
            kind: 'proceed' as const,
            freshOrder,
            targetOrders: resolved.targetOrders,
            bundle: resolved.bundle,
            paymentId,
            attemptTxId: reconcileTarget.id,
            stableAttemptKey: reconcileTarget.providerTransactionId,
            payableAmountStr,
          };
        }

        // Expire any stale pending/authorized rows that lack a recoverable gateway session
        for (const stale of existingTxs) {
          if (
            stale.transactionType === 'charge' &&
            (stale.status === 'pending' || stale.status === 'authorized')
          ) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx
              .update(paymentTransactions)
              .set({ status: 'failed' })
              .where(eq(paymentTransactions.id, stale.id));
            failedAttempts += 1;
          } else if (stale.transactionType === 'charge' && stale.status === 'failed') {
            failedAttempts += 1;
          }
        }
      }

      const stableAttemptKey = `pay_${attemptScopeId}_${failedAttempts + 1}`;
      if (!paymentId) {
        const [createdPay] = await tx
          .insert(orderPayments)
          .values({
            orderId: freshOrder.id,
            provider: env.PAYMENT_PROVIDER,
            paymentMethod: freshOrder.paymentMethod,
            amount: payableAmountStr,
            status: 'pending',
            idempotencyKey: stableAttemptKey,
          })
          .returning();
        paymentId = createdPay.id;
      }

      const [attemptTx] = await tx
        .insert(paymentTransactions)
        .values({
          orderPaymentId: paymentId,
          provider: env.PAYMENT_PROVIDER,
          providerTransactionId: stableAttemptKey,
          transactionType: 'charge',
          amount: payableAmountStr,
          status: 'initiating',
        })
        .returning();

      return {
        kind: 'proceed' as const,
        freshOrder,
        targetOrders: resolved.targetOrders,
        bundle: resolved.bundle,
        paymentId,
        attemptTxId: attemptTx.id,
        stableAttemptKey,
        payableAmountStr,
      };
    });

    if (prep.kind === 'existing') {
      return prep.response;
    }

    const total = Number.parseFloat(prep.payableAmountStr);
    let paymentResult: Awaited<ReturnType<typeof createMockOrProviderPaymentIntent>>;
    try {
      paymentResult = await createMockOrProviderPaymentIntent(env.PAYMENT_PROVIDER, {
        amount: total,
        referenceId: attemptScopeId.slice(0, 8),
        idempotencyKey: prep.stableAttemptKey,
        customerUserId: identity.userId,
        metadata: { orderId: prep.freshOrder.id },
      });
      if (paymentResult.status === 'failed') {
        throw new DefinitePaymentFailureException('Payment initiation failed');
      }
    } catch (err) {
      await db
        .transaction(async (tx) => {
          if (isDefiniteProviderFailure(err)) {
            await tx
              .update(paymentTransactions)
              .set({ status: 'failed' })
              .where(eq(paymentTransactions.id, prep.attemptTxId));
          } else {
            await tx
              .update(paymentTransactions)
              .set({
                status: 'pending',
                rawPayload: {
                  reconciliationRequired: true,
                  reason: err instanceof Error ? err.message : 'Ambiguous provider error',
                },
              })
              .where(eq(paymentTransactions.id, prep.attemptTxId));
          }
        })
        .catch(() => undefined);
      throw err;
    }

    await db.transaction(async (tx) => {
      await lockEntityInTx(tx, attemptScopeId);

      await tx
        .update(orderPayments)
        .set({ status: paymentResult.status })
        .where(eq(orderPayments.id, prep.paymentId));

      await tx
        .update(paymentTransactions)
        .set({
          provider: paymentResult.provider,
          providerTransactionId: paymentResult.providerTransactionId,
          status: paymentResult.status,
          ...(paymentResult.checkoutPayload || paymentResult.clientSecret
            ? {
                rawPayload: {
                  recoverable: true,
                  ...paymentResult.checkoutPayload,
                  ...(paymentResult.clientSecret
                    ? { clientSecret: paymentResult.clientSecret }
                    : {}),
                },
              }
            : {}),
        })
        .where(eq(paymentTransactions.id, prep.attemptTxId));

      if (paymentResult.status === 'captured') {
        if (prep.bundle) {
          await tx
            .update(orderBundles)
            .set({ paymentStatus: 'captured', status: ORDER_STATUSES.CONFIRMED })
            .where(
              and(eq(orderBundles.id, prep.bundle.id), ne(orderBundles.paymentStatus, 'captured')),
            );
        }

        const updatedChildIds: string[] = [];
        for (const target of prep.targetOrders) {
          assertOrderTransition(target.status as OrderStatus, ORDER_STATUSES.CONFIRMED);
          // oxlint-disable-next-line eslint/no-await-in-loop
          const [updatedOrder] = await tx
            .update(orders)
            .set({ paymentStatus: 'captured', status: ORDER_STATUSES.CONFIRMED })
            .where(
              and(
                eq(orders.id, target.id),
                eq(orders.status, target.status),
                ne(orders.paymentStatus, 'captured'),
              ),
            )
            .returning();
          if (!updatedOrder) {
            throw new BadRequestException('Order status changed concurrently; please refresh');
          }
          updatedChildIds.push(updatedOrder.id);
          // oxlint-disable-next-line eslint/no-await-in-loop
          // oxlint-disable-next-line eslint/no-await-in-loop
          await tx.insert(orderStatusHistory).values({
            orderId: target.id,
            fromStatus: target.status,
            toStatus: ORDER_STATUSES.CONFIRMED,
            changedByUserId: identity.userId,
            reason: `Payment captured (${paymentResult.providerTransactionId})`,
          });
        }

        await deductCapturedInventoryInTx(tx, updatedChildIds);
        await clearSubmittedOrderCartLinesInTx(tx, prep.freshOrder.customerId, prep.targetOrders);
      }
    });

    if (paymentResult.status === 'captured') {
      try {
        await this.realtime.notifyOrderParties({
          orderId: prep.freshOrder.id,
          eventType: 'order.created',
          merchantTitle: `Order ${prep.freshOrder.orderNumber} Paid`,
          merchantBody: `Payment captured for order ${prep.freshOrder.orderNumber}. Tap to accept & prepare.`,
          payload: { status: ORDER_STATUSES.CONFIRMED, orderNumber: prep.freshOrder.orderNumber },
        });
      } catch {
        // Post-commit notification failure must not fail payment capture.
      }

      for (const target of prep.targetOrders) {
        this.eventBus?.publish({
          entityType: 'order',
          entityId: target.id,
          eventType: 'order.status_changed',
          status: ORDER_STATUSES.CONFIRMED,
          previousStatus: target.status,
          payload: {
            orderId: target.id,
            orderNumber: target.orderNumber,
            paymentStatus: 'captured',
          },
          audience: {
            customerIds: [target.customerId],
            storeIds: [target.storeId],
            merchantAccountIds: [target.merchantAccountId],
            broadcastAdmins: true,
          },
        });
      }
    }

    return {
      orderId: prep.freshOrder.id,
      provider: paymentResult.provider,
      providerTransactionId: paymentResult.providerTransactionId,
      status: paymentResult.status,
      amount: prep.payableAmountStr,
      currency: prep.freshOrder.currency,
      ...(paymentResult.clientSecret ? { clientSecret: paymentResult.clientSecret } : {}),
      ...(paymentResult.checkoutPayload ? { checkoutPayload: paymentResult.checkoutPayload } : {}),
    };
  }

  private async cancelBundleChildOrderInTx(
    tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
    params: {
      order: typeof orders.$inferSelect;
      bundle: typeof orderBundles.$inferSelect;
      allBundleOrders: (typeof orders.$inferSelect)[];
      payment: typeof orderPayments.$inferSelect | null;
      changedByUserId: string;
      reason: string;
    },
  ) {
    const { order, bundle, allBundleOrders, payment, changedByUserId, reason } = params;
    const [cancelled] = await tx
      .update(orders)
      .set({ status: ORDER_STATUSES.CANCELLED })
      .where(and(eq(orders.id, order.id), eq(orders.status, order.status)))
      .returning();

    if (!cancelled) {
      throw new BadRequestException('Order status changed concurrently; please refresh');
    }

    await tx.insert(orderStatusHistory).values({
      orderId: order.id,
      fromStatus: order.status,
      toStatus: ORDER_STATUSES.CANCELLED,
      changedByUserId,
      reason,
    });

    const wasCaptured = (bundle.paymentStatus ?? order.paymentStatus) === 'captured';
    await restockOrReleaseOrderInventoryInTx(tx, order.id, wasCaptured);
    await tx.delete(offerRedemptions).where(eq(offerRedemptions.orderId, order.id));

    await tx
      .update(deliveryStops)
      .set({ status: 'cancelled' })
      .where(and(eq(deliveryStops.orderId, order.id), ne(deliveryStops.status, 'completed')));

    const remainingActive = allBundleOrders.filter(
      (o) => o.id !== order.id && o.status !== ORDER_STATUSES.CANCELLED,
    );
    const isLastActiveOrder = remainingActive.length === 0;

    if (isLastActiveOrder) {
      await tx
        .update(orderBundles)
        .set({ status: ORDER_STATUSES.CANCELLED })
        .where(eq(orderBundles.id, bundle.id));
      await tx
        .update(deliveryJobs)
        .set({ status: DELIVERY_JOB_STATUSES.CANCELLED })
        .where(
          and(
            eq(deliveryJobs.bundleId, bundle.id),
            eq(deliveryJobs.status, DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT),
          ),
        );
    }

    if (wasCaptured) {
      const bundleOrderIds = allBundleOrders.map((o) => o.id);
      const existingRefunds = await tx
        .select({ orderId: refunds.orderId, amount: refunds.amount, status: refunds.status })
        .from(refunds)
        .where(inArray(refunds.orderId, bundleOrderIds));

      const activeRefunds = existingRefunds.filter(
        (r) => r.status === 'processed' || r.status === 'pending' || r.status === 'wallet_credited',
      );
      const alreadyRefundedForOrder = activeRefunds.some((r) => r.orderId === order.id);
      if (!alreadyRefundedForOrder) {
        const totalAlreadyRefunded = activeRefunds.reduce(
          (sum, r) => sum + Number.parseFloat(r.amount),
          0,
        );
        const capturedTotal = Number.parseFloat(bundle.totalAmount);
        const maxRemaining = roundMoney(Math.max(0, capturedTotal - totalAlreadyRefunded));

        const childSubtotalPlusTax = roundMoney(
          Number.parseFloat(
            (order as { subtotal?: string; subtotalAmount?: string }).subtotal ??
              (order as { subtotalAmount?: string }).subtotalAmount ??
              '0',
          ) + Number.parseFloat(order.taxAmount ?? '0'),
        );
        const targetRefund = isLastActiveOrder
          ? maxRemaining
          : Math.min(
              childSubtotalPlusTax > 0
                ? childSubtotalPlusTax
                : Number.parseFloat(order.totalAmount),
              maxRemaining,
            );

        if (targetRefund > 0) {
          const walletPayment = order.paymentMethod === 'wallet' || payment?.provider === 'wallet';
          const refundStatus = walletPayment ? 'wallet_credited' : 'pending';
          const [refund] = await tx
            .insert(refunds)
            .values({
              orderId: order.id,
              orderPaymentId: payment?.id ?? null,
              amount: toMoneyString(targetRefund),
              reason,
              status: refundStatus,
              processedByUserId: changedByUserId,
            })
            .returning();

          if (walletPayment) {
            const [customer] = await tx
              .select({ userId: customerProfiles.userId })
              .from(customerProfiles)
              .where(eq(customerProfiles.id, order.customerId))
              .limit(1);
            if (!customer) {
              throw new NotFoundException('Customer account not found');
            }
            await this.walletService.creditUser(
              {
                userId: customer.userId,
                amountPaise: Math.round(targetRefund * 100),
                type: 'credit_refund',
                idempotencyKey: `refund:${refund.id}`,
                description: isLastActiveOrder
                  ? 'Refund for cancelled bundle order'
                  : 'Partial refund for cancelled bundle item',
                referenceType: 'order',
                referenceId: order.id,
              },
              tx,
            );
          }

          const paymentStatus = walletPayment ? 'wallet_credited' : 'refund_pending';
          await tx.update(orders).set({ paymentStatus }).where(eq(orders.id, order.id));
          Object.assign(cancelled, { paymentStatus });

          if (isLastActiveOrder) {
            await tx
              .update(orderBundles)
              .set({ paymentStatus })
              .where(eq(orderBundles.id, bundle.id));
            if (payment) {
              await tx
                .update(orderPayments)
                .set({ status: refundStatus })
                .where(eq(orderPayments.id, payment.id));
            }
          }
        }
      }
    }

    return cancelled;
  }

  async cancelCustomerOrder(
    identity: AuthenticatedIdentity,
    orderId: string,

    body: z.infer<typeof cancelOrderSchema> = {},
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    assertCustomerOwnership(identity, order.customerId);

    try {
      assertOrderTransition(order.status as OrderStatus, ORDER_STATUSES.CANCELLED);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Order cannot be cancelled in its current status',
      );
    }

    const updated = await db.transaction(async (tx) => {
      await lockEntityInTx(tx, order.bundleId ?? order.id);

      const resolved = await resolveOrderPaymentTarget(tx, order);
      if (resolved.bundle && body?.scope === 'order') {
        return this.cancelBundleChildOrderInTx(tx, {
          order,
          bundle: resolved.bundle,
          allBundleOrders: resolved.targetOrders,
          payment: resolved.orderPayment,
          changedByUserId: identity.userId,
          reason: body?.reason ?? 'Cancelled by customer',
        });
      }

      const targetOrders = resolved.targetOrders;
      const bundle = resolved.bundle;

      for (const target of targetOrders) {
        try {
          assertOrderTransition(target.status as OrderStatus, ORDER_STATUSES.CANCELLED);
        } catch (err) {
          throw new BadRequestException(
            err instanceof Error ? err.message : 'Order cannot be cancelled in its current status',
          );
        }
      }

      let primaryCancelled: typeof orders.$inferSelect | null = null;
      const wasCaptured = (bundle?.paymentStatus ?? order.paymentStatus) === 'captured';

      for (const target of targetOrders) {
        // oxlint-disable-next-line eslint/no-await-in-loop
        const [cancelled] = await tx
          .update(orders)
          .set({ status: ORDER_STATUSES.CANCELLED })
          .where(and(eq(orders.id, target.id), eq(orders.status, target.status)))
          .returning();

        if (!cancelled) {
          throw new BadRequestException('Order status changed concurrently; please refresh');
        }
        if (target.id === order.id) {
          primaryCancelled = cancelled;
        }

        // oxlint-disable-next-line eslint/no-await-in-loop
        await tx.insert(orderStatusHistory).values({
          orderId: target.id,
          fromStatus: target.status,
          toStatus: ORDER_STATUSES.CANCELLED,
          changedByUserId: identity.userId,
          reason: body?.reason ?? 'Cancelled by customer',
        });

        // oxlint-disable-next-line eslint/no-await-in-loop
        await restockOrReleaseOrderInventoryInTx(tx, target.id, wasCaptured);

        // Release single-use offer redemption so customer is not penalized on cancellation
        // oxlint-disable-next-line eslint/no-await-in-loop
        await tx.delete(offerRedemptions).where(eq(offerRedemptions.orderId, target.id));
      }

      if (bundle) {
        await tx
          .update(orderBundles)
          .set({ status: ORDER_STATUSES.CANCELLED })
          .where(eq(orderBundles.id, bundle.id));
        await tx
          .update(deliveryJobs)
          .set({ status: DELIVERY_JOB_STATUSES.CANCELLED })
          .where(
            and(
              eq(deliveryJobs.bundleId, bundle.id),
              eq(deliveryJobs.status, DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT),
            ),
          );
      } else {
        await tx
          .update(deliveryJobs)
          .set({ status: DELIVERY_JOB_STATUSES.CANCELLED })
          .where(
            and(
              eq(deliveryJobs.orderId, order.id),
              eq(deliveryJobs.status, DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT),
            ),
          );
      }

      if (wasCaptured) {
        const targetIds = targetOrders.map((t) => t.id);
        const existingRefunds = await tx
          .select({ amount: refunds.amount, status: refunds.status })
          .from(refunds)
          .where(inArray(refunds.orderId, targetIds));
        const alreadyRefunded = existingRefunds
          .filter(
            (r) =>
              r.status === 'processed' || r.status === 'pending' || r.status === 'wallet_credited',
          )
          .reduce((sum, r) => sum + Number.parseFloat(r.amount), 0);
        const payableTotal = Number.parseFloat(bundle ? bundle.totalAmount : order.totalAmount);
        const remaining = roundMoney(Math.max(0, payableTotal - alreadyRefunded));

        if (remaining > 0) {
          const payment = resolved.orderPayment;
          const walletPayment = order.paymentMethod === 'wallet' || payment?.provider === 'wallet';
          const refundStatus = walletPayment ? 'wallet_credited' : 'pending';
          const [refund] = await tx
            .insert(refunds)
            .values({
              orderId: order.id,
              orderPaymentId: payment?.id ?? null,
              amount: toMoneyString(remaining),
              reason: body?.reason ?? 'Customer cancelled order',
              status: refundStatus,
              processedByUserId: identity.userId,
            })
            .returning();

          if (walletPayment) {
            const [customer] = await tx
              .select({ userId: customerProfiles.userId })
              .from(customerProfiles)
              .where(eq(customerProfiles.id, order.customerId))
              .limit(1);
            if (!customer) {
              throw new NotFoundException('Customer account not found');
            }
            await this.walletService.creditUser(
              {
                userId: customer.userId,
                amountPaise: Math.round(remaining * 100),
                type: 'credit_refund',
                idempotencyKey: `refund:${refund.id}`,
                description: 'Refund for cancelled order',
                referenceType: 'order',
                referenceId: order.id,
              },
              tx,
            );
          }

          const paymentStatus = walletPayment ? 'wallet_credited' : 'refund_pending';
          if (bundle) {
            await tx
              .update(orderBundles)
              .set({ paymentStatus })
              .where(eq(orderBundles.id, bundle.id));
          }
          for (const target of targetOrders) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx.update(orders).set({ paymentStatus }).where(eq(orders.id, target.id));
          }

          if (payment) {
            await tx
              .update(orderPayments)
              .set({ status: refundStatus })
              .where(eq(orderPayments.id, payment.id));
            await tx.insert(paymentTransactions).values({
              orderPaymentId: payment.id,
              provider: walletPayment ? 'wallet' : payment.provider,
              providerTransactionId: `ref_${refund.id}`,
              transactionType: 'refund',
              amount: toMoneyString(remaining),
              status: refundStatus,
            });
          }
          if (primaryCancelled) {
            Object.assign(primaryCancelled, { paymentStatus });
          }
        }
      }

      return primaryCancelled!;
    });

    try {
      await this.realtime.notifyOrderParties({
        orderId: updated.id,
        eventType: 'order.cancelled',
        merchantTitle: `Order ${updated.orderNumber} Cancelled`,
        merchantBody: `Customer cancelled order ${updated.orderNumber}.`,
        payload: { status: updated.status },
      });
    } catch {
      // Post-commit notification failure must not fail cancellation.
    }

    this.eventBus?.publish({
      entityType: 'order',
      entityId: updated.id,
      eventType: 'order.cancelled',
      status: updated.status,
      previousStatus: order.status,
      payload: { orderId: updated.id, orderNumber: updated.orderNumber },
      audience: {
        customerIds: [updated.customerId],
        storeIds: [updated.storeId],
        merchantAccountIds: [updated.merchantAccountId],
        broadcastAdmins: true,
      },
    });

    return updated;
  }

  async transitionOrderStatus(
    identity: AuthenticatedIdentity,
    orderId: string,

    body: z.infer<typeof transitionOrderSchema>,
  ) {
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const [orderStore] = await db
      .select({ brandId: stores.brandId })
      .from(stores)
      .where(eq(stores.id, order.storeId))
      .limit(1);

    assertMerchantAccess(identity, order.merchantAccountId, 'orders:fulfill', {
      storeId: order.storeId,
      brandId: orderStore?.brandId ?? null,
      vertical: mapOrderTypeToMerchantVertical(order.orderType),
    });

    if (body.expectedVersion !== undefined && (order.version ?? 1) !== body.expectedVersion) {
      throw new ConflictException('Order was updated concurrently; please refresh');
    }

    const MERCHANT_ALLOWED_STATUSES = new Set<OrderStatus>([
      ORDER_STATUSES.MERCHANT_ACCEPTED,
      ORDER_STATUSES.PREPARING,
      ORDER_STATUSES.READY_FOR_PICKUP,
      ORDER_STATUSES.CANCELLED,
    ]);
    if (!MERCHANT_ALLOWED_STATUSES.has(body.status)) {
      throw new BadRequestException(`Merchants cannot transition orders to "${body.status}"`);
    }

    try {
      assertOrderTransition(order.status as OrderStatus, body.status);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Invalid order status transition',
      );
    }

    return db
      .transaction(async (tx) => {
        if (body.status === ORDER_STATUSES.CANCELLED && order.bundleId) {
          await lockEntityInTx(tx, order.bundleId);
          const resolved = await resolveOrderPaymentTarget(tx, order);
          if (resolved.bundle) {
            return this.cancelBundleChildOrderInTx(tx, {
              order,
              bundle: resolved.bundle,
              allBundleOrders: resolved.targetOrders,
              payment: resolved.orderPayment,
              changedByUserId: identity.userId,
              reason: body.reason ?? 'Cancelled by merchant',
            });
          }
        }

        const [updated] = await tx
          .update(orders)
          .set({
            status: body.status,
            version: sql`${orders.version} + 1`,
            ...(body.estimatedPrepMinutes !== undefined
              ? { estimatedPrepMinutes: body.estimatedPrepMinutes }
              : {}),
            ...(body.status === ORDER_STATUSES.CANCELLED
              ? { rejectionReason: body.reason ?? 'Cancelled by merchant' }
              : {}),
          })
          .where(
            and(
              eq(orders.id, order.id),
              eq(orders.status, order.status),
              ...(body.expectedVersion !== undefined
                ? [eq(orders.version, body.expectedVersion)]
                : []),
            ),
          )
          .returning();

        if (!updated) {
          throw new ConflictException('Order status changed concurrently; please refresh');
        }

        await tx.insert(orderStatusHistory).values({
          orderId: order.id,
          fromStatus: order.status,
          toStatus: body.status,
          changedByUserId: identity.userId,
          reason: body.reason ?? null,
        });

        if (body.status === ORDER_STATUSES.CANCELLED) {
          const wasCaptured = order.paymentStatus === 'captured';
          await restockOrReleaseOrderInventoryInTx(tx, order.id, wasCaptured);
          await tx.delete(offerRedemptions).where(eq(offerRedemptions.orderId, order.id));
          if (!order.bundleId) {
            await tx
              .update(deliveryJobs)
              .set({ status: DELIVERY_JOB_STATUSES.CANCELLED })
              .where(
                and(
                  eq(deliveryJobs.orderId, order.id),
                  eq(deliveryJobs.status, DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT),
                ),
              );
          }
          if (wasCaptured) {
            const existingRefunds = await tx
              .select({ amount: refunds.amount, status: refunds.status })
              .from(refunds)
              .where(eq(refunds.orderId, order.id));
            const alreadyRefunded = existingRefunds
              .filter(
                (r) =>
                  r.status === 'processed' ||
                  r.status === 'pending' ||
                  r.status === 'wallet_credited',
              )
              .reduce((sum, r) => sum + Number.parseFloat(r.amount), 0);
            const remaining = roundMoney(
              Math.max(0, Number.parseFloat(order.totalAmount) - alreadyRefunded),
            );
            if (remaining > 0) {
              const [payment] = await tx
                .select()
                .from(orderPayments)
                .where(eq(orderPayments.orderId, order.id))
                .limit(1);
              const walletPayment =
                order.paymentMethod === 'wallet' || payment?.provider === 'wallet';
              const refundStatus = walletPayment ? 'wallet_credited' : 'pending';
              const [refund] = await tx
                .insert(refunds)
                .values({
                  orderId: order.id,
                  orderPaymentId: payment?.id ?? null,
                  amount: toMoneyString(remaining),
                  reason: body.reason ?? 'Cancelled by merchant',
                  status: refundStatus,
                  processedByUserId: identity.userId,
                })
                .returning();
              if (walletPayment) {
                const [customer] = await tx
                  .select({ userId: customerProfiles.userId })
                  .from(customerProfiles)
                  .where(eq(customerProfiles.id, order.customerId))
                  .limit(1);
                if (!customer) {
                  throw new NotFoundException('Customer account not found');
                }
                await this.walletService.creditUser(
                  {
                    userId: customer.userId,
                    amountPaise: Math.round(remaining * 100),
                    type: 'credit_refund',
                    idempotencyKey: `refund:${refund.id}`,
                    description: 'Refund for merchant-cancelled order',
                    referenceType: 'order',
                    referenceId: order.id,
                  },
                  tx,
                );
              }
              const paymentStatus = walletPayment ? 'wallet_credited' : 'refund_pending';
              await tx.update(orders).set({ paymentStatus }).where(eq(orders.id, order.id));
              Object.assign(updated, { paymentStatus });
              if (payment) {
                await tx
                  .update(orderPayments)
                  .set({ status: refundStatus })
                  .where(eq(orderPayments.id, payment.id));
                await tx.insert(paymentTransactions).values({
                  orderPaymentId: payment.id,
                  provider: walletPayment ? 'wallet' : payment.provider,
                  providerTransactionId: `ref_${refund.id}`,
                  transactionType: 'refund',
                  amount: toMoneyString(remaining),
                  status: refundStatus,
                });
              }
            }
          }
        }

        if (body.status === ORDER_STATUSES.READY_FOR_PICKUP && !order.bundleId) {
          const [storeLoc] = await tx
            .select()
            .from(storeLocations)
            .where(eq(storeLocations.storeId, order.storeId))
            .limit(1);

          const pickupLat = storeLoc?.latitude ?? order.deliveryLatitude;
          const pickupLon = storeLoc?.longitude ?? order.deliveryLongitude;
          const distKm = haversineDistanceKm(
            { latitude: pickupLat, longitude: pickupLon },
            { latitude: order.deliveryLatitude, longitude: order.deliveryLongitude },
          );

          await tx
            .insert(deliveryJobs)
            .values({
              orderId: order.id,
              status: DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT,
              pickupLatitude: pickupLat,
              pickupLongitude: pickupLon,
              dropoffLatitude: order.deliveryLatitude,
              dropoffLongitude: order.deliveryLongitude,
              estimatedDistanceKm: distKm,
              payoutAmount: toMoneyString(
                Math.max(20, distKm * 7) + (Number.parseFloat(order.deliveryTip ?? '0') || 0),
              ),
            })
            .onConflictDoNothing();
        }

        return updated;
      })
      .then(async (updated) => {
        const statusLabels: Record<string, string> = {
          [ORDER_STATUSES.MERCHANT_ACCEPTED]: 'Merchant accepted your order!',
          [ORDER_STATUSES.PREPARING]: 'Your order is now being prepared.',
          [ORDER_STATUSES.READY_FOR_PICKUP]: 'Your order is packed and ready for driver pickup.',
          [ORDER_STATUSES.CANCELLED]: 'Your order was cancelled.',
        };

        await this.realtime.notifyOrderParties({
          orderId: updated.id,
          eventType: 'order.status_changed',
          customerTitle: `Order ${updated.orderNumber} Update`,
          customerBody: statusLabels[updated.status] ?? `Order status is now ${updated.status}`,
          payload: { status: updated.status },
        });

        if (updated.status === ORDER_STATUSES.READY_FOR_PICKUP && !updated.bundleId) {
          await this.realtime.broadcastToOnlinePartners({
            eventType: 'delivery.available',
            title: 'New Delivery Job Available',
            body: `Order ${updated.orderNumber} is ready for pickup.`,
            payload: { orderId: updated.id },
          });
        }

        this.eventBus?.publish({
          entityType: 'order',
          entityId: updated.id,
          eventType: 'order.status_changed',
          status: updated.status,
          previousStatus: order.status,
          payload: {
            orderId: updated.id,
            orderNumber: updated.orderNumber,
            storeId: updated.storeId,
          },
          audience: {
            customerIds: [updated.customerId],
            storeIds: [updated.storeId],
            merchantAccountIds: [updated.merchantAccountId],
            broadcastDrivers:
              updated.status === ORDER_STATUSES.READY_FOR_PICKUP && !updated.bundleId,
            broadcastAdmins: true,
          },
        });

        return updated;
      });
  }

  async updateCartItem(
    identity: AuthenticatedIdentity,
    itemId: string,

    body: z.infer<typeof updateCartItemSchema>,
  ) {
    const db = getDb();
    const [existing] = await db
      .select({
        id: cartItems.id,
        cartId: cartItems.cartId,
        customerId: shoppingCarts.customerId,
      })
      .from(cartItems)
      .innerJoin(shoppingCarts, eq(cartItems.cartId, shoppingCarts.id))
      .where(eq(cartItems.id, itemId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException('Cart item not found');
    }

    assertCustomerOwnership(identity, existing.customerId);

    const [updated] = await db
      .update(cartItems)
      .set({
        quantity: body.quantity,
        notes: body.notes ?? null,
        version: sql`${cartItems.version} + 1`,
      })
      .where(eq(cartItems.id, itemId))
      .returning();

    return updated;
  }

  async removeCartItem(identity: AuthenticatedIdentity, itemId: string) {
    const db = getDb();
    const [existing] = await db
      .select({
        id: cartItems.id,
        customerId: shoppingCarts.customerId,
      })
      .from(cartItems)
      .innerJoin(shoppingCarts, eq(cartItems.cartId, shoppingCarts.id))
      .where(eq(cartItems.id, itemId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException('Cart item not found');
    }

    assertCustomerOwnership(identity, existing.customerId);

    await db.delete(cartItems).where(eq(cartItems.id, itemId));
    return { removed: true };
  }

  async refundOrder(
    identity: AuthenticatedIdentity,
    orderId: string,

    body: z.infer<typeof createRefundSchema>,
  ) {
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const [refundStore] = await db
      .select({ brandId: stores.brandId })
      .from(stores)
      .where(eq(stores.id, order.storeId))
      .limit(1);

    assertMerchantAccess(identity, order.merchantAccountId, 'orders:refund', {
      storeId: order.storeId,
      brandId: refundStore?.brandId ?? null,
    });

    const REFUNDABLE_ORDER_STATUSES = new Set<OrderStatus>([
      ORDER_STATUSES.CANCELLED,
      ORDER_STATUSES.DELIVERED,
    ]);
    if (!REFUNDABLE_ORDER_STATUSES.has(order.status as OrderStatus)) {
      throw new BadRequestException('Only cancelled or delivered orders can be refunded');
    }

    const payoutMethod = body.payoutMethod ?? 'wallet';

    if (
      payoutMethod === 'original_source'
        ? order.paymentStatus !== 'captured' && order.paymentStatus !== 'refunded'
        : order.paymentStatus !== 'captured' && order.paymentStatus !== 'wallet_credited'
    ) {
      throw new BadRequestException('Only orders with captured payments can be refunded');
    }

    if (body.amount <= 0) {
      throw new BadRequestException('Refund amount must be positive');
    }

    if (payoutMethod === 'original_source') {
      if (order.paymentMethod !== 'online') {
        throw new BadRequestException(
          'Original source refund requires a captured online payment transaction',
        );
      }

      const prep = await db.transaction(async (tx) => {
        await lockEntityInTx(tx, order.bundleId ?? order.id);

        const resolved = await resolveOrderPaymentTarget(tx, order);
        const targetOrders = resolved.targetOrders;
        const targetOrderIds = targetOrders.map((t) => t.id);
        const refundAmount = toMoneyString(body.amount);
        const existingRefunds = await tx
          .select()
          .from(refunds)
          .where(inArray(refunds.orderId, targetOrderIds));

        const duplicateRefund = existingRefunds.find(
          (refund) =>
            refund.orderId === order.id &&
            refund.amount === refundAmount &&
            refund.reason === body.reason &&
            refund.processedByUserId === identity.userId &&
            refund.status === 'processed',
        );
        if (duplicateRefund) {
          return {
            kind: 'existing' as const,
            refund: { ...duplicateRefund, payoutMethod: 'original_source' as const },
          };
        }

        const inFlightRefund = existingRefunds.find(
          (refund) =>
            refund.orderId === order.id &&
            refund.amount === refundAmount &&
            refund.reason === body.reason &&
            refund.processedByUserId === identity.userId &&
            refund.status === 'pending',
        );
        if (inFlightRefund) {
          throw new ConflictException('A gateway refund for this order is already in progress');
        }

        if (order.paymentStatus !== 'captured') {
          throw new BadRequestException('Only captured orders can receive an additional refund');
        }

        const payment = resolved.orderPayment;
        if (!payment?.id) {
          throw new BadRequestException(
            'Original source refund requires a captured online payment transaction',
          );
        }

        const paymentTxs = await tx
          .select()
          .from(paymentTransactions)
          .where(eq(paymentTransactions.orderPaymentId, payment.id));
        const chargeTx = paymentTxs.find(
          (t) => t.transactionType === 'charge' && t.status === 'captured',
        );
        if (!chargeTx) {
          throw new BadRequestException(
            'Original source refund requires a captured online payment transaction',
          );
        }

        const total = Number.parseFloat(
          resolved.bundle ? resolved.bundle.totalAmount : order.totalAmount,
        );
        const alreadyRefunded = roundMoney(
          existingRefunds
            .filter(
              (r) =>
                r.status === 'processed' ||
                r.status === 'pending' ||
                r.status === 'wallet_credited',
            )
            .reduce((sum, r) => sum + Number.parseFloat(r.amount), 0),
        );
        const remaining = roundMoney(Math.max(0, total - alreadyRefunded));

        if (body.amount > remaining) {
          throw new BadRequestException(
            `Refund amount exceeds remaining refundable balance (${toMoneyString(remaining)})`,
          );
        }

        const [pendingRefund] = await tx
          .insert(refunds)
          .values({
            orderId: order.id,
            orderPaymentId: payment.id,
            amount: refundAmount,
            reason: body.reason,
            status: 'pending',
            processedByUserId: identity.userId,
          })
          .returning();

        return {
          kind: 'proceed' as const,
          refundId: pendingRefund.id,
          refundAmount,
          paymentId: payment.id,
          provider: payment.provider,
          providerTransactionId: chargeTx.providerTransactionId,
          bundleId: resolved.bundle?.id ?? null,
          targetOrderIds,
          total,
          alreadyRefunded,
        };
      });

      if (prep.kind === 'existing') {
        return prep.refund;
      }

      let gatewayResult: Awaited<ReturnType<typeof refundGatewayPayment>>;
      try {
        gatewayResult = await refundGatewayPayment(prep.provider, {
          providerTransactionId: prep.providerTransactionId,
          amount: body.amount,
          currency: order.currency,
          reason: body.reason,
          idempotencyKey: `refund:${order.id}:${body.amount}:${body.reason}`,
        });
        if (gatewayResult.status === 'failed') {
          throw new BadRequestException('Payment gateway rejected the refund');
        }
      } catch (err) {
        await db
          .transaction(async (tx) => {
            await tx.update(refunds).set({ status: 'failed' }).where(eq(refunds.id, prep.refundId));
          })
          .catch(() => undefined);
        throw err;
      }

      return db.transaction(async (tx) => {
        await lockEntityInTx(tx, order.bundleId ?? order.id);

        const [updatedRefund] = await tx
          .update(refunds)
          .set({ status: gatewayResult.status })
          .where(eq(refunds.id, prep.refundId))
          .returning();

        await tx
          .insert(paymentTransactions)
          .values({
            orderPaymentId: prep.paymentId,
            provider: gatewayResult.provider,
            providerTransactionId: gatewayResult.refundTransactionId,
            transactionType: 'refund',
            amount: prep.refundAmount,
            status: gatewayResult.status,
            ...(gatewayResult.rawPayload ? { rawPayload: gatewayResult.rawPayload } : {}),
          })
          .onConflictDoNothing();

        if (
          gatewayResult.status === 'processed' &&
          roundMoney(prep.alreadyRefunded + body.amount) >= prep.total
        ) {
          if (prep.bundleId) {
            await tx
              .update(orderBundles)
              .set({ paymentStatus: 'refunded' })
              .where(eq(orderBundles.id, prep.bundleId));
          }
          for (const targetId of prep.targetOrderIds) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx
              .update(orders)
              .set({ paymentStatus: 'refunded' })
              .where(eq(orders.id, targetId));
          }
          await tx
            .update(orderPayments)
            .set({ status: 'refunded' })
            .where(eq(orderPayments.id, prep.paymentId));
        }

        return { ...updatedRefund, payoutMethod: 'original_source' as const };
      });
    }

    return db.transaction(async (tx) => {
      await lockEntityInTx(tx, order.bundleId ?? order.id);

      const resolved = await resolveOrderPaymentTarget(tx, order);
      const targetOrders = resolved.targetOrders;
      const targetOrderIds = targetOrders.map((t) => t.id);
      const refundAmount = toMoneyString(body.amount);
      const existingRefunds = await tx
        .select()
        .from(refunds)
        .where(inArray(refunds.orderId, targetOrderIds));
      const duplicateRefund = existingRefunds.find(
        (refund) =>
          refund.orderId === order.id &&
          refund.amount === refundAmount &&
          refund.reason === body.reason &&
          refund.processedByUserId === identity.userId &&
          refund.status === 'wallet_credited',
      );
      if (duplicateRefund) {
        return { ...duplicateRefund, payoutMethod: 'wallet' };
      }
      if (order.paymentStatus !== 'captured') {
        throw new BadRequestException('Only captured orders can receive an additional refund');
      }

      const total = Number.parseFloat(
        resolved.bundle ? resolved.bundle.totalAmount : order.totalAmount,
      );

      const alreadyRefunded = roundMoney(
        existingRefunds
          .filter(
            (r) =>
              r.status === 'processed' || r.status === 'pending' || r.status === 'wallet_credited',
          )
          .reduce((sum, r) => sum + Number.parseFloat(r.amount), 0),
      );
      const remaining = roundMoney(Math.max(0, total - alreadyRefunded));

      if (body.amount > remaining) {
        throw new BadRequestException(
          `Refund amount exceeds remaining refundable balance (${toMoneyString(remaining)})`,
        );
      }

      const payment = resolved.orderPayment;

      const [refund] = await tx
        .insert(refunds)
        .values({
          orderId: order.id,
          orderPaymentId: payment?.id ?? null,
          amount: refundAmount,
          reason: body.reason,
          status: 'wallet_credited',
          processedByUserId: identity.userId,
        })
        .returning();

      const [customer] = await tx
        .select({ userId: customerProfiles.userId })
        .from(customerProfiles)
        .where(eq(customerProfiles.id, order.customerId))
        .limit(1);
      if (!customer) {
        throw new NotFoundException('Customer account not found');
      }
      await this.walletService.creditUser(
        {
          userId: customer.userId,
          amountPaise: Math.round(body.amount * 100),
          type: 'credit_refund',
          idempotencyKey: `refund:${refund.id}`,
          description: body.reason,
          referenceType: 'order',
          referenceId: order.id,
        },
        tx,
      );

      if (roundMoney(alreadyRefunded + body.amount) >= total) {
        if (resolved.bundle) {
          await tx
            .update(orderBundles)
            .set({ paymentStatus: 'wallet_credited' })
            .where(eq(orderBundles.id, resolved.bundle.id));
        }
        for (const target of targetOrders) {
          // oxlint-disable-next-line eslint/no-await-in-loop
          await tx
            .update(orders)
            .set({ paymentStatus: 'wallet_credited' })
            .where(eq(orders.id, target.id));
        }
        if (payment) {
          await tx
            .update(orderPayments)
            .set({ status: 'wallet_credited' })
            .where(eq(orderPayments.id, payment.id));
        }
      }

      if (payment) {
        await tx.insert(paymentTransactions).values({
          orderPaymentId: payment.id,
          provider: 'wallet',
          providerTransactionId: `ref_${refund.id}`,
          transactionType: 'refund',
          amount: toMoneyString(body.amount),
          status: 'wallet_credited',
        });
      }

      return { ...refund, payoutMethod: 'wallet' };
    });
  }

  async reviewOrder(
    identity: AuthenticatedIdentity,
    orderId: string,

    body: z.infer<typeof createReviewSchema>,
  ) {
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    assertCustomerOwnership(identity, order.customerId);

    if (order.status !== ORDER_STATUSES.DELIVERED) {
      throw new BadRequestException('Only delivered orders can be reviewed');
    }

    try {
      const [review] = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(customerReviews)
          .values({
            customerId: order.customerId,
            storeId: order.storeId,
            orderId: order.id,
            rating: body.rating,
            packagingRating: body.packagingRating ?? null,
            deliveryRating: body.deliveryRating ?? null,
            feedbackTags: body.feedbackTags ?? [],
            comment: body.comment ?? null,
          })
          .returning();

        const [agg] = await tx
          .select({
            avgRating: sql<number>`coalesce(avg(${customerReviews.rating}), 0)::float`,
            totalCount: sql<number>`count(*)::int`,
          })
          .from(customerReviews)
          .where(eq(customerReviews.storeId, order.storeId));

        if (agg) {
          await tx
            .update(stores)
            .set({
              ratingAverage: Math.round(agg.avgRating * 100) / 100,
              ratingCount: agg.totalCount,
            })
            .where(eq(stores.id, order.storeId));
        }

        if (body.itemRatings && body.itemRatings.length > 0) {
          const itemRatingRows = body.itemRatings.map((itemRating) => ({
            orderId: order.id,
            catalogItemId: itemRating.catalogItemId,
            customerId: order.customerId,
            rating: itemRating.rating,
          }));
          await tx.insert(dishRatings).values(itemRatingRows).onConflictDoNothing();

          const ratedItemIds = Array.from(
            new Set(body.itemRatings.map((itemRating) => itemRating.catalogItemId)),
          );
          for (const catalogItemId of ratedItemIds) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            const [itemAgg] = await tx
              .select({
                avgRating: sql<number>`coalesce(avg(${dishRatings.rating}), 0)::float`,
                totalCount: sql<number>`count(*)::int`,
              })
              .from(dishRatings)
              .where(eq(dishRatings.catalogItemId, catalogItemId));

            if (itemAgg) {
              // oxlint-disable-next-line eslint/no-await-in-loop
              await tx
                .update(catalogItems)
                .set({
                  ratingAverage: Math.round(itemAgg.avgRating * 100) / 100,
                  ratingCount: itemAgg.totalCount,
                })
                .where(eq(catalogItems.id, catalogItemId));
            }
          }
        }

        return [inserted];
      });

      return review;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new BadRequestException('This order has already been reviewed');
      }
      throw err;
    }
  }

  async getOrderInvoice(identity: AuthenticatedIdentity, orderId: string) {
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const isCustomerOwner = identity.customerProfile?.id === order.customerId;
    if (!isCustomerOwner) {
      assertMerchantAccess(identity, order.merchantAccountId, 'orders:read', {
        storeId: order.storeId,
      });
    }

    const [[store], items] = await Promise.all([
      db
        .select({
          id: stores.id,
          name: stores.name,
          fssaiLicenseNumber: stores.fssaiLicenseNumber,
        })
        .from(stores)
        .where(eq(stores.id, order.storeId))
        .limit(1),
      db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    ]);

    const tax = Number.parseFloat(order.taxAmount) || 0;
    const cgstAmount = roundMoney(tax / 2);
    const sgstAmount = roundMoney(tax - cgstAmount);

    return {
      invoiceNumber: `INV-${order.orderNumber}`,
      issuedAt:
        order.createdAt instanceof Date ? order.createdAt.toISOString() : String(order.createdAt),
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderType: order.orderType,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      currency: order.currency,
      store: {
        id: order.storeId,
        name: store?.name ?? order.storeNameSnapshot,
        fssaiLicenseNumber: store?.fssaiLicenseNumber ?? null,
      },
      deliveryAddress: order.deliveryAddressSnapshot,
      items: items.map((item) => ({
        id: item.id,
        name: item.itemNameSnapshot,
        variantName: item.variantNameSnapshot ?? null,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
        selectedModifiers: item.selectedModifiers ?? [],
      })),
      taxBreakdown: {
        cgstRatePercent: 2.5,
        cgstAmount,
        sgstRatePercent: 2.5,
        sgstAmount,
        totalTaxAmount: roundMoney(tax),
      },
      subtotal: Number.parseFloat(order.subtotal) || 0,
      packagingFee: Number.parseFloat(order.packagingFee ?? '0') || 0,
      deliveryFee: Number.parseFloat(order.deliveryFee) || 0,
      platformFee: Number.parseFloat(order.platformFee ?? '0') || 0,
      handlingFee: Number.parseFloat(order.handlingFee ?? '0') || 0,
      smallCartFee: Number.parseFloat(order.smallCartFee ?? '0') || 0,
      deliveryTip: Number.parseFloat(order.deliveryTip ?? '0') || 0,
      discountAmount: Number.parseFloat(order.discountAmount ?? '0') || 0,
      totalAmount: Number.parseFloat(order.totalAmount) || 0,
    };
  }

  async reportOrderIssue(
    identity: AuthenticatedIdentity,
    orderId: string,
    body: z.infer<typeof reportOrderIssueSchema>,
  ) {
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    assertCustomerOwnership(identity, order.customerId);

    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const affectedIds = new Set(body.affectedItemIds ?? []);
    const affectedItemNames =
      affectedIds.size > 0
        ? items
            .filter(
              (item) =>
                affectedIds.has(item.id) ||
                (item.catalogItemId ? affectedIds.has(item.catalogItemId) : false),
            )
            .map((item) => `${item.quantity}x ${item.itemNameSnapshot}`)
        : [];

    const issueLabels: Record<z.infer<typeof reportOrderIssueSchema>['issueType'], string> = {
      missing_item: 'Missing Item',
      wrong_item: 'Wrong Item Delivered',
      damaged_packaging: 'Damaged / Spilled Packaging',
      quality_issue: 'Food Quality Issue',
      late_delivery: 'Late Delivery',
    };

    const subject = `Order #${order.orderNumber}: ${issueLabels[body.issueType]}`;
    const bodyParts = [
      `Issue type: ${issueLabels[body.issueType]}`,
      ...(affectedItemNames.length > 0 ? [`Affected items: ${affectedItemNames.join(', ')}`] : []),
      `Details: ${body.description}`,
      ...(body.photoUrl ? [`Evidence photo: ${body.photoUrl}`] : []),
    ];

    return db.transaction(async (tx) => {
      const [ticket] = await tx
        .insert(supportTickets)
        .values({
          userId: identity.userId,
          subject,
          category: 'order_issue',
          orderId: order.id,
          status: 'open',
        })
        .returning();

      const [message] = await tx
        .insert(supportMessages)
        .values({
          ticketId: ticket.id,
          senderId: identity.userId,
          senderRole: 'customer',
          body: bodyParts.join('\n'),
        })
        .returning();

      return { ticket, message };
    });
  }

  async substituteOrderItem(
    identity: AuthenticatedIdentity,
    orderId: string,
    orderItemId: string,
    body: SubstituteOrderItemInput,
  ) {
    const db = getDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const [store] = await db
      .select({ id: stores.id, brandId: stores.brandId })
      .from(stores)
      .where(eq(stores.id, order.storeId))
      .limit(1);

    assertMerchantAccess(identity, order.merchantAccountId, 'orders:fulfill', {
      storeId: order.storeId,
      brandId: store?.brandId ?? null,
    });

    const NON_SUBSTITUTABLE_STATUSES = new Set<string>([
      ORDER_STATUSES.PICKED_UP,
      ORDER_STATUSES.IN_TRANSIT,
      ORDER_STATUSES.DELIVERED,
      ORDER_STATUSES.CANCELLED,
      ORDER_STATUSES.FAILED_DELIVERY,
      ORDER_STATUSES.REFUNDED,
    ]);
    if (NON_SUBSTITUTABLE_STATUSES.has(order.status)) {
      throw new BadRequestException(
        `Cannot substitute or remove items once order is in status "${order.status}"`,
      );
    }

    if (body.action === 'substitute' && !body.substituteCatalogItemId) {
      throw new BadRequestException(
        'substituteCatalogItemId is required when substituting an item',
      );
    }

    return db.transaction(async (tx) => {
      await lockEntityInTx(tx, order.bundleId ?? order.id);

      const [lockedOrder] = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1);
      if (!lockedOrder) {
        throw new NotFoundException('Order not found');
      }

      const [targetItem] = await tx
        .select()
        .from(orderItems)
        .where(and(eq(orderItems.id, orderItemId), eq(orderItems.orderId, lockedOrder.id)))
        .limit(1);
      if (!targetItem) {
        throw new NotFoundException('Order item not found');
      }

      const isPaid = lockedOrder.paymentStatus === 'captured';
      const oldLineTotal = Number.parseFloat(targetItem.lineTotal);
      let newLineTotal = 0;
      let actionSummary = '';

      if (targetItem.catalogItemId) {
        const [origInv] = await tx
          .select()
          .from(inventory)
          .where(
            and(
              eq(inventory.catalogItemId, targetItem.catalogItemId),
              targetItem.variantId
                ? eq(inventory.variantId, targetItem.variantId)
                : isNull(inventory.variantId),
            ),
          )
          .limit(1);
        if (origInv) {
          if (isPaid) {
            await tx
              .update(inventory)
              .set({
                quantityOnHand: sql`${inventory.quantityOnHand} + ${targetItem.quantity}`,
              })
              .where(eq(inventory.id, origInv.id));
            await tx.insert(inventoryMovements).values({
              inventoryId: origInv.id,
              delta: targetItem.quantity,
              reason: 'order_restocked',
              referenceId: lockedOrder.id,
            });
          } else {
            await tx
              .update(inventory)
              .set({
                reservedQuantity: sql`GREATEST(0, ${inventory.reservedQuantity} - ${targetItem.quantity})`,
              })
              .where(eq(inventory.id, origInv.id));
            await tx.insert(inventoryMovements).values({
              inventoryId: origInv.id,
              delta: targetItem.quantity,
              reason: 'order_released',
              referenceId: lockedOrder.id,
            });
          }
        }
      }

      if (body.action === 'remove') {
        await tx.delete(orderItems).where(eq(orderItems.id, targetItem.id));
        actionSummary =
          body.reason?.trim() ||
          `Removed unavailable item ${targetItem.quantity}x ${targetItem.itemNameSnapshot}`;
      } else {
        const subId = body.substituteCatalogItemId!;
        const [subItem] = await tx
          .select()
          .from(catalogItems)
          .where(
            and(
              eq(catalogItems.id, subId),
              eq(catalogItems.storeId, lockedOrder.storeId),
              isNull(catalogItems.deletedAt),
            ),
          )
          .limit(1);
        if (!subItem) {
          throw new NotFoundException('Substitute catalog item not found in this store');
        }
        if (!subItem.isAvailable) {
          throw new BadRequestException(`Substitute item ${subItem.name} is unavailable`);
        }

        let subVariant: typeof productVariants.$inferSelect | null = null;
        if (body.substituteVariantId) {
          const [foundVariant] = await tx
            .select()
            .from(productVariants)
            .where(
              and(
                eq(productVariants.id, body.substituteVariantId),
                eq(productVariants.catalogItemId, subItem.id),
              ),
            )
            .limit(1);
          if (!foundVariant) {
            throw new NotFoundException('Substitute variant not found');
          }
          if (!foundVariant.isAvailable) {
            throw new BadRequestException(`Substitute variant ${foundVariant.name} is unavailable`);
          }
          subVariant = foundVariant;
        }

        const subQty = body.substituteQuantity ?? targetItem.quantity;
        const subUnitPrice = Number.parseFloat(subVariant ? subVariant.price : subItem.basePrice);
        newLineTotal = roundMoney(subUnitPrice * subQty);

        const [subInv] = await tx
          .select()
          .from(inventory)
          .where(
            and(
              eq(inventory.catalogItemId, subItem.id),
              subVariant ? eq(inventory.variantId, subVariant.id) : isNull(inventory.variantId),
            ),
          )
          .limit(1);
        if (subInv) {
          const avail = subInv.quantityOnHand - subInv.reservedQuantity;
          if (avail < subQty) {
            throw new BadRequestException(`Insufficient stock for substitute item ${subItem.name}`);
          }
          if (isPaid) {
            await tx
              .update(inventory)
              .set({
                quantityOnHand: sql`GREATEST(0, ${inventory.quantityOnHand} - ${subQty})`,
              })
              .where(eq(inventory.id, subInv.id));
            await tx.insert(inventoryMovements).values({
              inventoryId: subInv.id,
              delta: -subQty,
              reason: 'order_deducted',
              referenceId: lockedOrder.id,
            });
          } else {
            await tx
              .update(inventory)
              .set({
                reservedQuantity: sql`${inventory.reservedQuantity} + ${subQty}`,
              })
              .where(eq(inventory.id, subInv.id));
            await tx.insert(inventoryMovements).values({
              inventoryId: subInv.id,
              delta: -subQty,
              reason: 'order_reserved',
              referenceId: lockedOrder.id,
            });
          }
        }

        await tx
          .update(orderItems)
          .set({
            catalogItemId: subItem.id,
            variantId: subVariant?.id ?? null,
            itemNameSnapshot: subItem.name,
            variantNameSnapshot: subVariant?.name ?? null,
            quantity: subQty,
            unitPrice: toMoneyString(subUnitPrice),
            lineTotal: toMoneyString(newLineTotal),
            selectedModifiers: [],
          })
          .where(eq(orderItems.id, targetItem.id));

        actionSummary =
          body.reason?.trim() ||
          `Substituted ${targetItem.itemNameSnapshot} with ${subQty}x ${subItem.name}`;
      }

      const oldSubtotal = Number.parseFloat(lockedOrder.subtotal);
      const newSubtotal = roundMoney(Math.max(0, oldSubtotal - oldLineTotal + newLineTotal));
      const oldDiscount = Number.parseFloat(lockedOrder.discountAmount ?? '0') || 0;
      const newDiscount = roundMoney(Math.min(newSubtotal, oldDiscount));
      const packagingFee = Number.parseFloat(lockedOrder.packagingFee ?? '0') || 0;
      const deliveryFee = Number.parseFloat(lockedOrder.deliveryFee ?? '0') || 0;
      const platformFee = Number.parseFloat(lockedOrder.platformFee ?? '0') || 0;
      const handlingFee = Number.parseFloat(lockedOrder.handlingFee ?? '0') || 0;
      const smallCartFee = Number.parseFloat(lockedOrder.smallCartFee ?? '0') || 0;
      const deliveryTip = Number.parseFloat(lockedOrder.deliveryTip ?? '0') || 0;
      const oldTaxableBase = Math.max(0, oldSubtotal - oldDiscount) + packagingFee;
      const oldTax = Number.parseFloat(lockedOrder.taxAmount ?? '0') || 0;
      const effectiveTaxRate = oldTaxableBase > 0 ? oldTax / oldTaxableBase : 0.05;
      const newDiscountedSubtotal = roundMoney(Math.max(0, newSubtotal - newDiscount));
      const newTaxAmount = roundMoney((newDiscountedSubtotal + packagingFee) * effectiveTaxRate);
      const newTotalAmount = roundMoney(
        newDiscountedSubtotal +
          packagingFee +
          deliveryFee +
          platformFee +
          handlingFee +
          smallCartFee +
          newTaxAmount +
          deliveryTip,
      );
      const oldTotalAmount = Number.parseFloat(lockedOrder.totalAmount);

      if (isPaid && newTotalAmount > oldTotalAmount) {
        throw new BadRequestException(
          'Substitute item total cannot exceed original item total on a paid order',
        );
      }

      let refundedAmount = 0;
      let createdRefund: typeof refunds.$inferSelect | null = null;
      const refundDue = roundMoney(Math.max(0, oldTotalAmount - newTotalAmount));

      if (isPaid && refundDue > 0) {
        const resolved = await resolveOrderPaymentTarget(tx, lockedOrder);
        const targetOrderIds = resolved.targetOrders.map((t) => t.id);
        const existingRefunds = await tx
          .select()
          .from(refunds)
          .where(inArray(refunds.orderId, targetOrderIds));
        const originalTotal = Number.parseFloat(
          resolved.bundle ? resolved.bundle.totalAmount : lockedOrder.totalAmount,
        );
        const alreadyRefunded = roundMoney(
          existingRefunds
            .filter(
              (r) =>
                r.status === 'processed' ||
                r.status === 'pending' ||
                r.status === 'wallet_credited',
            )
            .reduce((sum, r) => sum + Number.parseFloat(r.amount), 0),
        );
        const remaining = roundMoney(Math.max(0, originalTotal - alreadyRefunded));
        refundedAmount = roundMoney(Math.min(refundDue, remaining));

        if (refundedAmount > 0) {
          const [refundRow] = await tx
            .insert(refunds)
            .values({
              orderId: lockedOrder.id,
              orderPaymentId: resolved.orderPayment?.id ?? null,
              amount: toMoneyString(refundedAmount),
              reason: actionSummary,
              status: 'wallet_credited',
              processedByUserId: identity.userId,
            })
            .returning();
          createdRefund = refundRow;

          const [customer] = await tx
            .select({ userId: customerProfiles.userId })
            .from(customerProfiles)
            .where(eq(customerProfiles.id, lockedOrder.customerId))
            .limit(1);
          if (!customer) {
            throw new NotFoundException('Customer account not found');
          }

          await this.walletService.creditUser(
            {
              userId: customer.userId,
              amountPaise: Math.round(refundedAmount * 100),
              type: 'credit_refund',
              idempotencyKey: `sub-refund:${refundRow.id}`,
              description: actionSummary,
              referenceType: 'order',
              referenceId: lockedOrder.id,
            },
            tx,
          );
        }
      }

      const [updatedOrder] = await tx
        .update(orders)
        .set({
          subtotal: toMoneyString(newSubtotal),
          discountAmount: toMoneyString(newDiscount),
          taxAmount: toMoneyString(newTaxAmount),
          totalAmount: toMoneyString(newTotalAmount),
          ...(isPaid && newSubtotal === 0 ? { paymentStatus: 'wallet_credited' } : {}),
        })
        .where(eq(orders.id, lockedOrder.id))
        .returning();

      await tx.insert(orderStatusHistory).values({
        orderId: lockedOrder.id,
        fromStatus: lockedOrder.status,
        toStatus: lockedOrder.status,
        changedByUserId: identity.userId,
        reason: actionSummary,
      });

      const [customer] = await tx
        .select({ userId: customerProfiles.userId })
        .from(customerProfiles)
        .where(eq(customerProfiles.id, lockedOrder.customerId))
        .limit(1);
      if (customer) {
        await tx.insert(inAppNotifications).values({
          userId: customer.userId,
          appId: 'customer',
          title: `Order ${lockedOrder.orderNumber} updated`,
          body:
            refundedAmount > 0
              ? `${actionSummary}. ₹${toMoneyString(refundedAmount)} credited to your wallet.`
              : actionSummary,
          eventType: 'order.item_substituted',
        });
      }

      return {
        order: updatedOrder,
        action: body.action,
        orderItemId,
        refundedAmount,
        refund: createdRefund,
      };
    });
  }
}
