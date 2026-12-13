import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DELIVERY_JOB_STATUSES, ORDER_STATUSES, type OrderStatus } from '@org/constants';
import {
  and,
  deliveryJobs,
  eq,
  getDb,
  ne,
  orderBundles,
  orderPayments,
  orders,
  orderStatusHistory,
  paymentTransactions,
} from '@org/database';
import { assertOrderTransition } from '@org/domain';
import { getServerEnv } from '@org/env';
import { verifyWebhookSignature } from '@org/payments';
import { toMoneyString } from '@org/utils';
import { paymentWebhookSchema } from '@org/validation';
import { z } from 'zod';
import {
  clearSubmittedOrderCartLinesInTx,
  deductCapturedInventoryInTx,
  lockEntityInTx,
  resolveOrderPaymentTarget,
  restockOrReleaseOrderInventoryInTx,
} from '../order-transaction.helpers';

@Injectable()
export class PaymentWebhookService {
  async handleWebhook(
    provider: string,
    signature: string | undefined,
    req: { rawBody?: Buffer },

    body: z.infer<typeof paymentWebhookSchema>,
  ) {
    const env = getServerEnv();
    const secret =
      env.PAYMENT_WEBHOOK_SECRET || (env.NODE_ENV === 'test' ? 'allgo-dev-webhook-secret' : '');
    if (!secret) {
      throw new UnauthorizedException('Payment webhook secret is not configured');
    }

    const rawPayload = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(body);

    if (!signature || !verifyWebhookSignature(rawPayload, signature, secret)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }

    if (provider !== env.PAYMENT_PROVIDER) {
      throw new BadRequestException(`Unsupported payment provider: ${provider}`);
    }

    const db = getDb();
    return db.transaction(async (tx) => {
      const [existingTx] = await tx
        .select({ id: paymentTransactions.id })
        .from(paymentTransactions)
        .where(eq(paymentTransactions.providerTransactionId, body.providerTransactionId))
        .limit(1);

      if (existingTx) {
        return { received: true, deduplicated: true };
      }

      let orderPaymentId: string | null = null;

      if (body.orderId) {
        const [initialOrder] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, body.orderId))
          .limit(1);

        if (!initialOrder) {
          throw new NotFoundException('Order not found');
        }

        await lockEntityInTx(tx, initialOrder.bundleId ?? initialOrder.id);

        // Re-read under lock so concurrent webhooks observe committed state
        const [order] = await tx.select().from(orders).where(eq(orders.id, body.orderId)).limit(1);
        if (!order) {
          throw new NotFoundException('Order not found');
        }

        const { targetOrders, bundle, orderPayment } = await resolveOrderPaymentTarget(tx, order);
        const expectedAmount = bundle ? bundle.totalAmount : order.totalAmount;

        if (body.amount === undefined || toMoneyString(body.amount) !== expectedAmount) {
          throw new BadRequestException('Webhook amount does not match order total');
        }

        orderPaymentId = orderPayment?.id ?? null;

        if (body.status === 'captured') {
          if (order.paymentStatus === 'captured' || order.paymentStatus === 'refunded') {
            return { received: true, deduplicated: true };
          }

          if (bundle) {
            await tx
              .update(orderBundles)
              .set({ paymentStatus: 'captured', status: ORDER_STATUSES.CONFIRMED })
              .where(
                and(
                  eq(orderBundles.id, bundle.id),
                  ne(orderBundles.paymentStatus, 'captured'),
                  ne(orderBundles.paymentStatus, 'refunded'),
                ),
              );
          }

          const capturedOrderIds: string[] = [];
          for (const target of targetOrders) {
            if (target.paymentStatus === 'captured' || target.paymentStatus === 'refunded') {
              continue;
            }
            assertOrderTransition(target.status as OrderStatus, ORDER_STATUSES.CONFIRMED);
            // oxlint-disable-next-line eslint/no-await-in-loop
            const [updatedTarget] = await tx
              .update(orders)
              .set({
                paymentStatus: 'captured',
                status: ORDER_STATUSES.CONFIRMED,
              })
              .where(
                and(
                  eq(orders.id, target.id),
                  ne(orders.paymentStatus, 'captured'),
                  ne(orders.paymentStatus, 'refunded'),
                ),
              )
              .returning();

            if (!updatedTarget) {
              continue;
            }

            // oxlint-disable-next-line eslint/no-await-in-loop
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx.insert(orderStatusHistory).values({
              orderId: target.id,
              fromStatus: target.status,
              toStatus: ORDER_STATUSES.CONFIRMED,
              reason: `Payment captured (${body.providerTransactionId})`,
            });
            capturedOrderIds.push(target.id);
          }

          if (capturedOrderIds.length > 0) {
            await deductCapturedInventoryInTx(tx, capturedOrderIds);
            await clearSubmittedOrderCartLinesInTx(
              tx,
              order.customerId,
              targetOrders.filter((t) => capturedOrderIds.includes(t.id)),
            );
          }
        } else if (body.status === 'failed') {
          if (order.paymentStatus === 'captured' || order.paymentStatus === 'refunded') {
            return { received: true, deduplicated: true };
          }
          if (order.status === ORDER_STATUSES.CANCELLED) {
            return { received: true, deduplicated: true };
          }

          if (bundle) {
            await tx
              .update(orderBundles)
              .set({ paymentStatus: 'failed', status: ORDER_STATUSES.CANCELLED })
              .where(
                and(
                  eq(orderBundles.id, bundle.id),
                  ne(orderBundles.paymentStatus, 'captured'),
                  ne(orderBundles.paymentStatus, 'refunded'),
                ),
              );
            await tx
              .update(deliveryJobs)
              .set({ status: DELIVERY_JOB_STATUSES.CANCELLED })
              .where(eq(deliveryJobs.bundleId, bundle.id));
          }

          for (const target of targetOrders) {
            if (
              target.status === ORDER_STATUSES.CANCELLED ||
              target.paymentStatus === 'captured' ||
              target.paymentStatus === 'refunded'
            ) {
              continue;
            }
            assertOrderTransition(target.status as OrderStatus, ORDER_STATUSES.CANCELLED);
            // oxlint-disable-next-line eslint/no-await-in-loop
            const [updatedTarget] = await tx
              .update(orders)
              .set({
                paymentStatus: 'failed',
                status: ORDER_STATUSES.CANCELLED,
              })
              .where(
                and(
                  eq(orders.id, target.id),
                  eq(orders.status, target.status),
                  ne(orders.paymentStatus, 'captured'),
                ),
              )
              .returning();

            if (!updatedTarget) {
              continue;
            }

            // oxlint-disable-next-line eslint/no-await-in-loop
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx.insert(orderStatusHistory).values({
              orderId: target.id,
              fromStatus: target.status,
              toStatus: ORDER_STATUSES.CANCELLED,
              reason: `Payment failed (${body.providerTransactionId})`,
            });

            // oxlint-disable-next-line eslint/no-await-in-loop
            await restockOrReleaseOrderInventoryInTx(tx, target.id, false);
          }
        } else {
          if (order.paymentStatus === 'captured' || order.paymentStatus === 'refunded') {
            return { received: true, deduplicated: true };
          }
          if (bundle) {
            await tx
              .update(orderBundles)
              .set({ paymentStatus: body.status })
              .where(eq(orderBundles.id, bundle.id));
          }
          for (const target of targetOrders) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx
              .update(orders)
              .set({ paymentStatus: body.status })
              .where(eq(orders.id, target.id));
          }
        }

        if (orderPaymentId) {
          await tx
            .update(orderPayments)
            .set({ status: body.status })
            .where(eq(orderPayments.id, orderPaymentId));
        }
      }

      const [insertedTx] = await tx
        .insert(paymentTransactions)
        .values({
          orderPaymentId,
          provider,
          providerTransactionId: body.providerTransactionId,
          transactionType: body.status === 'refunded' ? 'refund' : 'charge',
          amount: toMoneyString(body.amount ?? 0),
          status: body.status,
          rawPayload: body.rawPayload ?? null,
        })
        .onConflictDoNothing()
        .returning();

      if (!insertedTx) {
        return { received: true, deduplicated: true };
      }

      return { received: true, deduplicated: false };
    });
  }
}
