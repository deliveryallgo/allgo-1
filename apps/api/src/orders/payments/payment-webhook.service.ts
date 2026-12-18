import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import {
  DELIVERY_JOB_STATUSES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  RIDE_STATUSES,
  type OrderStatus,
} from '@org/constants';
import {
  and,
  deliveryJobs,
  eq,
  getDb,
  laundryBookings,
  ne,
  orderBundles,
  orderPayments,
  orders,
  orderStatusHistory,
  paymentTransactions,
  partnerEarnings,
  refunds,
  rideFares,
  ridePayments,
  rideTrips,
} from '@org/database';
import { assertOrderTransition } from '@org/domain';
import { getServerEnv } from '@org/env';
import { verifyProviderWebhookSignature } from '@org/payments';
import { toMoneyString } from '@org/utils';
import { paymentWebhookSchema } from '@org/validation';
import { z } from 'zod';
import { EventBusService } from '../../events/event-bus.interface';
import {
  clearSubmittedOrderCartLinesInTx,
  deductCapturedInventoryInTx,
  lockEntityInTx,
  resolveOrderPaymentTarget,
  restockOrReleaseOrderInventoryInTx,
} from '../order-transaction.helpers';

@Injectable()
export class PaymentWebhookService {
  constructor(@Optional() private readonly eventBus?: EventBusService) {}

  async handleWebhook(
    provider: string,
    signature: string | undefined,
    req: { rawBody?: Buffer },

    body: z.infer<typeof paymentWebhookSchema> & {
      rideTripId?: string;
      laundryBookingId?: string;
      currency?: string;
    },
  ) {
    const env = getServerEnv();
    const secret =
      provider === 'razorpay'
        ? process.env['RAZORPAY_WEBHOOK_SECRET']?.trim() || env.PAYMENT_WEBHOOK_SECRET
        : provider === 'stripe'
          ? process.env['STRIPE_WEBHOOK_SECRET']?.trim() || env.PAYMENT_WEBHOOK_SECRET
          : env.PAYMENT_WEBHOOK_SECRET;
    if (!secret) {
      throw new UnauthorizedException('Payment webhook secret is not configured');
    }

    if (!req.rawBody && env.NODE_ENV !== 'test') {
      throw new BadRequestException(
        'Raw request body is required for webhook signature verification',
      );
    }
    const rawPayload = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(body);

    if (!signature || !verifyProviderWebhookSignature(provider, rawPayload, signature, secret)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }

    if (provider !== env.PAYMENT_PROVIDER) {
      throw new BadRequestException(`Unsupported payment provider: ${provider}`);
    }
    const targetCount = [body.orderId, body.rideTripId, body.laundryBookingId].filter(Boolean).length;
    if (targetCount !== 1) {
      throw new BadRequestException(
        'Webhook must reference exactly one order, ride trip, or laundry booking',
      );
    }

    const db = getDb();
    const updatedEvents: Array<{
      id: string;
      orderNumber: string;
      customerId: string;
      storeId: string;
      merchantAccountId: string;
      status: string;
      previousStatus: string;
      paymentStatus: string;
    }> = [];

    const txResult = await db.transaction(async (tx) => {
      const [existingTx] = await tx
        .select({ id: paymentTransactions.id })
        .from(paymentTransactions)
        .where(eq(paymentTransactions.providerTransactionId, body.providerTransactionId))
        .limit(1);

      if (existingTx) {
        return { received: true, deduplicated: true };
      }

      let orderPaymentId: string | null = null;

      if (body.rideTripId) {
        await lockEntityInTx(tx, `ride_payment:${body.rideTripId}`);
        const [trip] = await tx
          .select()
          .from(rideTrips)
          .where(eq(rideTrips.id, body.rideTripId))
          .limit(1);
        if (!trip) {
          throw new NotFoundException('Ride trip not found');
        }
        if (trip.status !== RIDE_STATUSES.COMPLETED) {
          throw new BadRequestException('Ride payment webhook is only valid for completed trips');
        }

        const [ridePayment] = await tx
          .select()
          .from(ridePayments)
          .where(eq(ridePayments.rideTripId, trip.id))
          .limit(1);
        if (!ridePayment || ridePayment.paymentMethod !== 'online') {
          throw new BadRequestException('Online ride payment record not found');
        }
        if (
          body.amount === undefined ||
          toMoneyString(body.amount) !== ridePayment.amount ||
          (body.currency && body.currency.toUpperCase() !== trip.currency.toUpperCase())
        ) {
          throw new BadRequestException('Webhook amount or currency does not match ride payment');
        }

        if (body.status === 'captured') {
          if (ridePayment.status !== PAYMENT_STATUSES.CAPTURED) {
            const [captured] = await tx
              .update(ridePayments)
              .set({
                status: PAYMENT_STATUSES.CAPTURED,
                providerTransactionId: body.providerTransactionId,
              })
              .where(
                and(
                  eq(ridePayments.id, ridePayment.id),
                  ne(ridePayments.status, PAYMENT_STATUSES.CAPTURED),
                  ne(ridePayments.status, PAYMENT_STATUSES.REFUNDED),
                ),
              )
              .returning();
            if (!captured) {
              throw new BadRequestException('Ride payment status changed concurrently');
            }

            if (trip.partnerId) {
              const [fare] = await tx
                .select()
                .from(rideFares)
                .where(eq(rideFares.rideTripId, trip.id))
                .limit(1);
              const [earning] = await tx
                .select({ id: partnerEarnings.id })
                .from(partnerEarnings)
                .where(
                  and(
                    eq(partnerEarnings.sourceType, 'ride'),
                    eq(partnerEarnings.sourceId, trip.id),
                  ),
                )
                .limit(1);
              if (fare && !earning) {
                await tx.insert(partnerEarnings).values({
                  partnerId: trip.partnerId,
                  sourceType: 'ride',
                  sourceId: trip.id,
                  grossAmount: fare.totalFare,
                  platformCommission: fare.platformCommission,
                  netAmount: fare.partnerEarnings,
                  currency: fare.currency,
                });
              }
            }
          }
        } else if (body.status === 'refunded') {
          if (ridePayment.status !== PAYMENT_STATUSES.CAPTURED) {
            throw new BadRequestException('Cannot refund a ride payment that was not captured');
          }
          await tx
            .update(ridePayments)
            .set({ status: PAYMENT_STATUSES.REFUNDED })
            .where(eq(ridePayments.id, ridePayment.id));
        } else if (ridePayment.status !== PAYMENT_STATUSES.CAPTURED) {
          await tx
            .update(ridePayments)
            .set({ status: body.status })
            .where(eq(ridePayments.id, ridePayment.id));
        }
      }

      if (body.laundryBookingId) {
        await lockEntityInTx(tx, `laundry_payment:${body.laundryBookingId}`);
        const [booking] = await tx
          .select()
          .from(laundryBookings)
          .where(eq(laundryBookings.id, body.laundryBookingId))
          .limit(1);
        if (!booking) {
          throw new NotFoundException('Laundry booking not found');
        }
        if (booking.paymentMethod !== 'online') {
          throw new BadRequestException(
            'Online payment webhook is only valid for online laundry bookings',
          );
        }

        const expectedAmount = toMoneyString(
          Number.parseFloat(booking.adjustedTotalAmount ?? booking.totalAmount),
        );
        if (body.status === 'refunded') {
          const parsedAmount = body.amount ?? 0;
          if (
            parsedAmount <= 0 ||
            parsedAmount > Number.parseFloat(expectedAmount) ||
            (body.currency && body.currency.toUpperCase() !== 'INR')
          ) {
            throw new BadRequestException(
              'Webhook refund amount or currency is invalid for laundry booking',
            );
          }
        } else if (
          body.amount === undefined ||
          toMoneyString(body.amount) !== expectedAmount ||
          (body.currency && body.currency.toUpperCase() !== 'INR')
        ) {
          throw new BadRequestException(
            'Webhook amount or currency does not match laundry booking total',
          );
        }

        if (body.status === 'captured') {
          if (booking.paymentStatus === 'captured' || booking.paymentStatus === 'refunded') {
            return { received: true, deduplicated: true };
          }
          const [captured] = await tx
            .update(laundryBookings)
            .set({ paymentStatus: 'captured', updatedAt: new Date() })
            .where(
              and(
                eq(laundryBookings.id, booking.id),
                ne(laundryBookings.paymentStatus, 'captured'),
                ne(laundryBookings.paymentStatus, 'refunded'),
              ),
            )
            .returning();
          if (!captured) {
            throw new BadRequestException('Laundry booking payment status changed concurrently');
          }
        } else if (body.status === 'failed') {
          if (booking.paymentStatus === 'captured' || booking.paymentStatus === 'refunded') {
            return { received: true, deduplicated: true };
          }
          await tx
            .update(laundryBookings)
            .set({ paymentStatus: 'failed', updatedAt: new Date() })
            .where(
              and(
                eq(laundryBookings.id, booking.id),
                ne(laundryBookings.paymentStatus, 'captured'),
                ne(laundryBookings.paymentStatus, 'refunded'),
              ),
            );
        } else if (body.status === 'refunded') {
          if (booking.paymentStatus !== 'captured') {
            throw new BadRequestException(
              'Cannot refund a laundry booking payment that was not captured',
            );
          }
          await tx
            .update(laundryBookings)
            .set({ paymentStatus: 'refunded', updatedAt: new Date() })
            .where(eq(laundryBookings.id, booking.id));
        } else if (
          booking.paymentStatus !== 'captured' &&
          booking.paymentStatus !== 'refunded'
        ) {
          await tx
            .update(laundryBookings)
            .set({ paymentStatus: body.status, updatedAt: new Date() })
            .where(eq(laundryBookings.id, booking.id));
        }
      }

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

        if (body.status === 'refunded') {
          const parsedAmount = body.amount ?? 0;
          if (parsedAmount <= 0 || parsedAmount > Number.parseFloat(expectedAmount)) {
            throw new BadRequestException('Webhook refund amount is invalid for order total');
          }
        } else if (body.amount === undefined || toMoneyString(body.amount) !== expectedAmount) {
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
            updatedEvents.push({
              id: target.id,
              orderNumber: target.orderNumber,
              customerId: target.customerId,
              storeId: target.storeId,
              merchantAccountId: target.merchantAccountId,
              status: ORDER_STATUSES.CONFIRMED,
              previousStatus: target.status,
              paymentStatus: 'captured',
            });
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
            updatedEvents.push({
              id: target.id,
              orderNumber: target.orderNumber,
              customerId: target.customerId,
              storeId: target.storeId,
              merchantAccountId: target.merchantAccountId,
              status: ORDER_STATUSES.CANCELLED,
              previousStatus: target.status,
              paymentStatus: 'failed',
            });
          }
        } else if (body.status === 'refunded') {
          const [pendingRefund] = await tx
            .select()
            .from(refunds)
            .where(and(eq(refunds.orderId, order.id), eq(refunds.status, 'pending')))
            .limit(1);

          if (pendingRefund) {
            await tx
              .update(refunds)
              .set({ status: 'processed' })
              .where(and(eq(refunds.id, pendingRefund.id), eq(refunds.status, 'pending')));
          } else if (order.paymentStatus === 'refunded') {
            return { received: true, deduplicated: true };
          }

          if (bundle) {
            await tx
              .update(orderBundles)
              .set({ paymentStatus: 'refunded' })
              .where(eq(orderBundles.id, bundle.id));
          }
          for (const target of targetOrders) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx
              .update(orders)
              .set({ paymentStatus: 'refunded' })
              .where(eq(orders.id, target.id));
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

    if (txResult && !txResult.deduplicated) {
      for (const evt of updatedEvents) {
        this.eventBus?.publish({
          entityType: 'order',
          entityId: evt.id,
          eventType: 'order.status_changed',
          status: evt.status,
          previousStatus: evt.previousStatus,
          payload: {
            orderId: evt.id,
            orderNumber: evt.orderNumber,
            paymentStatus: evt.paymentStatus,
          },
          audience: {
            customerIds: [evt.customerId],
            storeIds: [evt.storeId],
            merchantAccountIds: [evt.merchantAccountId],
            broadcastAdmins: true,
          },
        });
      }
    }

    return txResult;
  }
}
