import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response as ExpressResponse } from 'express';
import { SkipThrottle, Throttle } from '../common/rate-limit.guard.js';
import { SkipResponseEnvelope } from '../common/response.interceptor.js';
import { normalizeProviderWebhookPayload } from '@org/payments';
import { paymentWebhookSchema } from '@org/validation';
import { z } from 'zod';
import { PaymentWebhookService } from './payments/payment-webhook.service.js';

const extendedPaymentWebhookSchema = paymentWebhookSchema.extend({
  rideTripId: z.string().uuid().optional(),
  laundryBookingId: z.string().uuid().optional(),
  currency: z.string().trim().min(3).max(10).optional(),
});

const razorpayCheckoutQuerySchema = z.object({
  orderId: z.string().regex(/^[A-Za-z0-9_-]{4,80}$/),
  keyId: z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]{6,60}$/),
  amountPaise: z.coerce.number().int().positive().max(100_000_000).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('INR'),
  title: z.string().trim().max(80).default('AllGo Payment'),
});

const stripeCheckoutQuerySchema = z.object({
  clientSecret: z.string().regex(/^[A-Za-z0-9_]+_secret_[A-Za-z0-9]+$/),
  publishableKey: z.string().regex(/^pk_(test|live)_[A-Za-z0-9]{10,120}$/),
  title: z.string().trim().max(80).default('AllGo Payment'),
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly service: PaymentWebhookService) {}

  @Get('checkout/razorpay')
  @Throttle({ limit: 30, ttlMs: 60_000 })
  @SkipResponseEnvelope()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('X-Frame-Options', 'DENY')
  renderRazorpayCheckout(
    @Query() rawQuery: Record<string, unknown>,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): string {
    const parsed = razorpayCheckoutQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid Razorpay checkout parameters',
        issues: parsed.error.issues,
      });
    }
    const nonce = randomBytes(16).toString('base64');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'nonce-${nonce}' https://checkout.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; connect-src https://api.razorpay.com https://lumberjack.razorpay.com; img-src 'self' https://*.razorpay.com data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`,
    );
    const { orderId, keyId, amountPaise, currency, title } = parsed.data;
    const safeTitle = escapeHtml(title);
    const configJson = serializeForScript({
      key: keyId,
      order_id: orderId,
      ...(amountPaise ? { amount: amountPaise } : {}),
      currency,
      name: 'AllGo',
      description: title,
    });

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — Razorpay Checkout</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;display:flex;min-height:100vh;align-items:center;justify-content:center}
    .card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;max-width:420px;width:100%;box-shadow:0 10px 25px rgba(15,23,42,.08);text-align:center}
    h1{font-size:18px;margin:0 0 8px}
    p{font-size:14px;color:#475569;margin:0 0 18px;line-height:1.5}
    button{background:#2563eb;color:#fff;border:0;border-radius:999px;padding:12px 20px;font-weight:600;font-size:14px;cursor:pointer;width:100%}
    .ok{color:#15803d;font-weight:600}
    .err{color:#b91c1c;font-weight:600}
  </style>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p id="status">Opening secure Razorpay checkout...</p>
    <button id="pay-btn" type="button">Open Razorpay Checkout</button>
  </div>
  <script nonce="${nonce}">
    (function () {
      var opts = ${configJson};
      var statusEl = document.getElementById('status');
      var payBtn = document.getElementById('pay-btn');
      function openCheckout() {
        if (!window.Razorpay) {
          statusEl.className = 'err';
          statusEl.textContent = 'Razorpay SDK failed to load. Check your network and try again.';
          return;
        }
        var rzp = new window.Razorpay(Object.assign({}, opts, {
          handler: function () {
            statusEl.className = 'ok';
            statusEl.textContent = 'Payment submitted! Return to the AllGo app to see your confirmed order.';
            payBtn.style.display = 'none';
          },
          modal: {
            ondismiss: function () {
              statusEl.textContent = 'Checkout closed. Tap below to reopen or return to AllGo.';
            }
          }
        }));
        rzp.open();
      }
      payBtn.addEventListener('click', openCheckout);
      window.addEventListener('load', openCheckout);
    })();
  </script>
</body>
</html>`;
  }

  @Get('checkout/stripe')
  @Throttle({ limit: 30, ttlMs: 60_000 })
  @SkipResponseEnvelope()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('X-Frame-Options', 'DENY')
  renderStripeCheckout(
    @Query() rawQuery: Record<string, unknown>,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): string {
    return this.buildStripeCheckoutHtml(rawQuery, res);
  }

  @Post('checkout/stripe')
  @Throttle({ limit: 30, ttlMs: 60_000 })
  @SkipResponseEnvelope()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('X-Frame-Options', 'DENY')
  renderStripeCheckoutPost(
    @Body() rawBody: Record<string, unknown>,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): string {
    return this.buildStripeCheckoutHtml(rawBody, res);
  }

  private buildStripeCheckoutHtml(
    rawInput: Record<string, unknown>,
    res: ExpressResponse,
  ): string {
    const parsed = stripeCheckoutQuerySchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid Stripe checkout parameters',
        issues: parsed.error.issues,
      });
    }
    const nonce = randomBytes(16).toString('base64');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'nonce-${nonce}' https://js.stripe.com; frame-src https://js.stripe.com https://hooks.stripe.com; connect-src https://api.stripe.com https://js.stripe.com; img-src 'self' https://*.stripe.com data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`,
    );
    const { clientSecret, publishableKey, title } = parsed.data;
    const safeTitle = escapeHtml(title);
    const configJson = serializeForScript({ clientSecret, publishableKey });

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — Stripe Checkout</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;display:flex;min-height:100vh;align-items:center;justify-content:center}
    .card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;max-width:420px;width:100%;box-shadow:0 10px 25px rgba(15,23,42,.08)}
    h1{font-size:18px;margin:0 0 8px}
    p{font-size:14px;color:#475569;margin:0 0 16px;line-height:1.5}
    #card-element{border:1px solid #cbd5e1;border-radius:12px;padding:12px;margin-bottom:16px;background:#fff}
    button{background:#2563eb;color:#fff;border:0;border-radius:999px;padding:12px 20px;font-weight:600;font-size:14px;cursor:pointer;width:100%}
    button:disabled{opacity:.6}
    .ok{color:#15803d;font-weight:600;margin-top:12px}
    .err{color:#b91c1c;font-weight:600;margin-top:12px}
  </style>
  <script src="https://js.stripe.com/v3/"></script>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>Enter your card details to complete your payment safely with Stripe.</p>
    <form id="stripe-form">
      <div id="card-element"></div>
      <button id="submit-btn" type="submit">Pay Now</button>
      <p id="status"></p>
    </form>
  </div>
  <script nonce="${nonce}">
    (function () {
      var cfg = ${configJson};
      var statusEl = document.getElementById('status');
      var submitBtn = document.getElementById('submit-btn');
      var form = document.getElementById('stripe-form');
      if (!window.Stripe) {
        statusEl.className = 'err';
        statusEl.textContent = 'Stripe SDK failed to load. Check your network and try again.';
        return;
      }
      var stripe = window.Stripe(cfg.publishableKey);
      var elements = stripe.elements();
      var card = elements.create('card');
      card.mount('#card-element');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        submitBtn.disabled = true;
        statusEl.className = '';
        statusEl.textContent = 'Processing payment...';
        stripe.confirmCardPayment(cfg.clientSecret, { payment_method: { card: card } }).then(function (result) {
          if (result.error) {
            submitBtn.disabled = false;
            statusEl.className = 'err';
            statusEl.textContent = result.error.message || 'Card payment failed.';
          } else {
            statusEl.className = 'ok';
            statusEl.textContent = 'Payment submitted! Return to the AllGo app to confirm.';
          }
        });
      });
    })();
  </script>
</body>
</html>`;
  }

  @Post('webhook/:provider')
  @SkipThrottle()
  async handleWebhook(
    @Param('provider') provider: string,
    @Headers('x-webhook-signature') xWebhookSignature: string | undefined,
    @Headers('x-razorpay-signature') razorpaySignature: string | undefined,
    @Headers('stripe-signature') stripeSignature: string | undefined,
    @Req() req: { rawBody?: Buffer },
    @Body() rawPayload: Record<string, unknown>,
  ) {
    const signature =
      xWebhookSignature ??
      (provider === 'razorpay'
        ? razorpaySignature
        : provider === 'stripe'
          ? stripeSignature
          : undefined);

    const normalized = normalizeProviderWebhookPayload(provider, rawPayload ?? {});
    const parsed = extendedPaymentWebhookSchema.safeParse(normalized ?? rawPayload);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: parsed.error.issues,
      });
    }

    return this.service.handleWebhook(provider, signature, req, parsed.data);
  }
}
