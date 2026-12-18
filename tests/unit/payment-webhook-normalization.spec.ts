import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  normalizeProviderWebhookPayload,
  verifyProviderWebhookSignature,
} from '../../libs/payments/src/index';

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

describe('Stripe webhook signature replay window', () => {
  const payload = JSON.stringify({ id: 'evt_123', type: 'payment_intent.succeeded' });
  const secret = 'whsec_test_stripe_secret_key';

  function signStripe(timestamp: string): string {
    const v1 = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
    return `t=${timestamp},v1=${v1}`;
  }

  it('accepts fresh timestamps within 300 seconds', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    expect(
      verifyProviderWebhookSignature('stripe', payload, signStripe(String(nowSec)), secret),
    ).toBe(true);
    expect(
      verifyProviderWebhookSignature('stripe', payload, signStripe(String(nowSec - 295)), secret),
    ).toBe(true);
  });

  it('rejects timestamps older than 300 seconds', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    expect(
      verifyProviderWebhookSignature('stripe', payload, signStripe(String(nowSec - 305)), secret),
    ).toBe(false);
  });

  it('rejects future timestamps greater than 300 seconds ahead', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    expect(
      verifyProviderWebhookSignature('stripe', payload, signStripe(String(nowSec + 305)), secret),
    ).toBe(false);
  });

  it('rejects non-numeric t= timestamps even with a matching HMAC', () => {
    for (const badTs of ['not-a-number', 'NaN', 'Infinity', '123abc']) {
      expect(verifyProviderWebhookSignature('stripe', payload, signStripe(badTs), secret)).toBe(
        false,
      );
    }
  });
});
