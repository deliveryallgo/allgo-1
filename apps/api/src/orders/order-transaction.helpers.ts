import {
  and,
  cartItems,
  eq,
  getDb,
  inArray,
  inventory,
  inventoryMovements,
  orderBundles,
  orderItems,
  orderPayments,
  orders,
  sql,
} from '@org/database';

export async function restockOrReleaseOrderInventoryInTx(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  orderId: string,
  wasCaptured: boolean,
) {
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  for (const oi of items) {
    if (!oi.catalogItemId) continue;
    // oxlint-disable-next-line eslint/no-await-in-loop
    const [inv] = await tx
      .select()
      .from(inventory)
      .where(eq(inventory.catalogItemId, oi.catalogItemId))
      .limit(1);
    if (!inv) continue;

    if (wasCaptured) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx
        .update(inventory)
        .set({
          quantityOnHand: sql`${inventory.quantityOnHand} + ${oi.quantity}`,
        })
        .where(eq(inventory.id, inv.id));
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx.insert(inventoryMovements).values({
        inventoryId: inv.id,
        delta: oi.quantity,
        reason: 'order_restocked',
        referenceId: orderId,
      });
    } else {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx
        .update(inventory)
        .set({
          reservedQuantity: sql`GREATEST(0, ${inventory.reservedQuantity} - ${oi.quantity})`,
        })
        .where(eq(inventory.id, inv.id));
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx.insert(inventoryMovements).values({
        inventoryId: inv.id,
        delta: oi.quantity,
        reason: 'order_released',
        referenceId: orderId,
      });
    }
  }
}

export async function deductCapturedInventoryInTx(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  orderIds: string[],
) {
  for (const targetOrderId of orderIds) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, targetOrderId));
    for (const oi of items) {
      if (!oi.catalogItemId) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop
      const [inv] = await tx
        .select()
        .from(inventory)
        .where(eq(inventory.catalogItemId, oi.catalogItemId))
        .limit(1);
      if (!inv) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx
        .update(inventory)
        .set({
          quantityOnHand: sql`GREATEST(0, ${inventory.quantityOnHand} - ${oi.quantity})`,
          reservedQuantity: sql`GREATEST(0, ${inventory.reservedQuantity} - ${oi.quantity})`,
        })
        .where(eq(inventory.id, inv.id));
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx.insert(inventoryMovements).values({
        inventoryId: inv.id,
        delta: -oi.quantity,
        reason: 'order_deducted',
        referenceId: targetOrderId,
      });
    }
  }
}

export async function lockEntityInTx(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  entityId: string,
) {
  const txWithExec = tx as { execute?: (query: unknown) => Promise<unknown> };
  if (typeof txWithExec.execute === 'function') {
    await txWithExec.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${entityId}))`);
  }
}

export async function clearSubmittedOrderCartLinesInTx(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  _customerId: string,
  targetOrders: Array<{ id: string; storeId: string }>,
) {
  for (const target of targetOrders) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    const submittedLines = await tx
      .select({
        sourceCartItemId: orderItems.sourceCartItemId,
        sourceCartItemVersion: orderItems.sourceCartItemVersion,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, target.id));

    for (const sub of submittedLines) {
      if (
        !sub.sourceCartItemId ||
        sub.sourceCartItemVersion === null ||
        sub.sourceCartItemVersion === undefined
      ) {
        continue;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop
      await tx
        .delete(cartItems)
        .where(
          and(
            eq(cartItems.id, sub.sourceCartItemId),
            eq(cartItems.version, sub.sourceCartItemVersion),
          ),
        );
    }
  }
}

export async function resolveOrderPaymentTarget(
  dbOrTx: Pick<ReturnType<typeof getDb>, 'select'>,
  order: typeof orders.$inferSelect,
): Promise<{
  targetOrders: Array<typeof orders.$inferSelect>;
  bundle: typeof orderBundles.$inferSelect | null;
  orderPayment: typeof orderPayments.$inferSelect | null;
}> {
  if (!order.bundleId) {
    const [payment] = await dbOrTx
      .select()
      .from(orderPayments)
      .where(eq(orderPayments.orderId, order.id))
      .limit(1);
    return {
      targetOrders: [order],
      bundle: null,
      orderPayment: payment ?? null,
    };
  }

  const [bundle] = await dbOrTx
    .select()
    .from(orderBundles)
    .where(eq(orderBundles.id, order.bundleId))
    .limit(1);
  const siblingOrders = await dbOrTx
    .select()
    .from(orders)
    .where(eq(orders.bundleId, order.bundleId));
  const targetOrders = siblingOrders.length > 0 ? siblingOrders : [order];
  const siblingIds = targetOrders.map((o) => o.id);
  const [payment] = await dbOrTx
    .select()
    .from(orderPayments)
    .where(inArray(orderPayments.orderId, siblingIds))
    .limit(1);

  return {
    targetOrders,
    bundle: bundle ?? null,
    orderPayment: payment ?? null,
  };
}
