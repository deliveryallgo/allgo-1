import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PaymentsController } from '../../apps/api/src/orders/payments.controller';
import { buildHostedCheckoutUrl } from '../../packages/ui/mobile/src/components/commerce/payment-checkout-url';

describe('Hosted Mobile Payment Checkout Bridge & URL Builder', () => {
  it('renders escaped Razorpay checkout HTML and rejects invalid parameters', () => {
    const controller = new PaymentsController({ handleWebhook: vi.fn() } as never);

    const res = { setHeader: vi.fn() } as never;
    const html = controller.renderRazorpayCheckout(
      {
        orderId: 'order_Test12345',
        keyId: 'rzp_test_1234567890',
        amountPaise: '28500',
        currency: 'INR',
        title: 'AllGo <Order>',
      },
      res,
    );

    expect(html).toContain('https://checkout.razorpay.com/v1/checkout.js');
    expect(html).toContain('AllGo &lt;Order&gt;');
    expect(html).toContain('order_Test12345');
    expect(html).not.toContain('<Order>');

    expect(() =>
      controller.renderRazorpayCheckout(
        {
          orderId: '<script>alert(1)</script>',
          keyId: 'rzp_test_1234567890',
        },
        res,
      ),
    ).toThrow(BadRequestException);

    expect(() =>
      controller.renderRazorpayCheckout(
        {
          orderId: 'order_Test12345',
          keyId: 'bad_key',
        },
        res,
      ),
    ).toThrow(BadRequestException);
  });

  it('renders Stripe Elements checkout HTML and rejects malformed client secrets', () => {
    const controller = new PaymentsController({ handleWebhook: vi.fn() } as never);

    const res = { setHeader: vi.fn() } as never;
    const html = controller.renderStripeCheckout(
      {
        clientSecret: 'pi_12345_secret_67890',
        publishableKey: 'pk_test_1234567890abcdef',
        title: 'Ride Fare',
      },
      res,
    );

    expect(html).toContain('https://js.stripe.com/v3/');
    expect(html).toContain('pi_12345_secret_67890');
    expect(html).toContain('pk_test_1234567890abcdef');

    expect(() =>
      controller.renderStripeCheckout(
        {
          clientSecret: 'not_a_valid_secret',
          publishableKey: 'pk_test_1234567890abcdef',
        },
        res,
      ),
    ).toThrow(BadRequestException);
  });

  it('builds hosted Razorpay & Stripe checkout URLs cleanly without double /api prefixes', () => {
    const razorpayUrl = buildHostedCheckoutUrl({
      apiBaseUrl: 'https://api.allgo.in/api/',
      provider: 'razorpay',
      orderId: 'order_999',
      keyId: 'rzp_test_abc123',
      amountPaise: 19900,
      currency: 'INR',
      title: 'Order Payment',
    });
    expect(razorpayUrl).toBe(
      'https://api.allgo.in/api/payments/checkout/razorpay?orderId=order_999&keyId=rzp_test_abc123&currency=INR&amountPaise=19900&title=Order+Payment',
    );

    const stripeUrl = buildHostedCheckoutUrl({
      apiBaseUrl: 'https://api.allgo.in',
      provider: 'stripe',
      clientSecret: 'pi_123_secret_456',
      stripePublishableKey: 'pk_test_1234567890',
    });
    expect(stripeUrl).toBe(
      'https://api.allgo.in/api/payments/checkout/stripe?clientSecret=pi_123_secret_456&publishableKey=pk_test_1234567890',
    );

    expect(
      buildHostedCheckoutUrl({
        apiBaseUrl: 'https://api.allgo.in',
        provider: 'mock',
      }),
    ).toBeNull();
  });
});
