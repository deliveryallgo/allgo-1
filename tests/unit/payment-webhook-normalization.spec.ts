import { describe, expect, it } from 'vitest';
import { normalizeProviderWebhookPayload } from '../../libs/payments/src/index';

describe('payment webhook normalization for rides', () => {
  it('preserves ride metadata and currency from Stripe payment intents', () => {
    const normalized = normalizeProviderWebhookPayload('stripe', {
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: 'pi_123',
          amount_received: 12500,
          currency: 'inr',
          metadata: { rideTripId: '123e4567-e89b-12d3-a456-426614174000' },
        },
      },
    });

    expect(normalized).toMatchObject({
      providerTransactionId: 'pi_123',
      status: 'captured',
      rideTripId: '123e4567-e89b-12d3-a456-426614174000',
      amount: 125,
      currency: 'INR',
    });
  });

  it('preserves ride notes and currency from Razorpay payment events', () => {
    const normalized = normalizeProviderWebhookPayload('razorpay', {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_123',
            amount: 12500,
            currency: 'inr',
            notes: { rideTripId: '123e4567-e89b-12d3-a456-426614174000' },
          },
        },
      },
    });

    expect(normalized).toMatchObject({
      providerTransactionId: 'pay_123',
      status: 'captured',
      rideTripId: '123e4567-e89b-12d3-a456-426614174000',
      amount: 125,
      currency: 'INR',
    });
  });
});
