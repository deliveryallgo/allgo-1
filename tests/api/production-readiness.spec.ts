import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Reflector } from '@nestjs/core';
import helmet from 'helmet';
import { getServerEnv, resetServerEnvCache } from '@org/env';
import { normalizeProviderWebhookPayload } from '@org/payments';
import { GlobalExceptionFilter } from '../../apps/api/src/common/http-exception.filter.js';
import { RateLimitGuard, Throttle } from '../../apps/api/src/common/rate-limit.guard.js';
import {
  redactSensitiveFields,
  requestCorrelationMiddleware,
} from '../../apps/api/src/common/request-context.middleware.js';
import { ResponseEnvelopeInterceptor } from '../../apps/api/src/common/response.interceptor.js';
import { PaymentsController } from '../../apps/api/src/orders/payments.controller.js';
import { PaymentWebhookService } from '../../apps/api/src/orders/payments/payment-webhook.service.js';
import { StorageService } from '../../apps/api/src/uploads/storage.service.js';

const BASE_PROD_ENV = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/allgo_test',
  BETTER_AUTH_SECRET: 'a-very-long-better-auth-secret-key-at-least-32',
  BETTER_AUTH_URL: 'https://api.example.com/api/auth',
  KYC_ENCRYPTION_KEY: 'b-very-long-kyc-encryption-key-at-least-32',
  PAYMENT_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_test_123456',
  RAZORPAY_KEY_SECRET: 'rzp_secret_123456',
  PAYMENT_WEBHOOK_SECRET: 'webhook-secret-123456',
  STORAGE_PROVIDER: 'local',
  SMS_PROVIDER: 'console',
  ALLOW_CONSOLE_SMS_IN_PROD: 'true',
};

describe('Production env validation', () => {
  it('allows SMS_PROVIDER=console in production while OTP remains on console', () => {
    const env = getServerEnv(BASE_PROD_ENV);
    expect(env.NODE_ENV).toBe('production');
    expect(env.SMS_PROVIDER).toBe('console');
    expect(env.DB_POOL_MAX).toBe(20);
  });

  it('fails fast when KYC_ENCRYPTION_KEY is missing in production', () => {
    expect(() =>
      getServerEnv({ ...BASE_PROD_ENV, KYC_ENCRYPTION_KEY: '' }),
    ).toThrow(/KYC_ENCRYPTION_KEY/);
  });

  it('fails fast when STORAGE_PROVIDER=s3 lacks credentials in production', () => {
    expect(() =>
      getServerEnv({
        ...BASE_PROD_ENV,
        STORAGE_PROVIDER: 's3',
        STORAGE_BUCKET: '',
        S3_ACCESS_KEY_ID: '',
        S3_SECRET_ACCESS_KEY: '',
      }),
    ).toThrow(/STORAGE_BUCKET.*S3_ACCESS_KEY_ID.*S3_SECRET_ACCESS_KEY/);
  });

  it('fails fast when PAYMENT_PROVIDER=razorpay or stripe lacks keys in production', () => {
    expect(() =>
      getServerEnv({
        ...BASE_PROD_ENV,
        PAYMENT_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: '',
        RAZORPAY_KEY_SECRET: '',
        PAYMENT_WEBHOOK_SECRET: '',
      }),
    ).toThrow(/RAZORPAY_KEY_ID.*RAZORPAY_KEY_SECRET.*PAYMENT_WEBHOOK_SECRET/);

    expect(() =>
      getServerEnv({
        ...BASE_PROD_ENV,
        PAYMENT_PROVIDER: 'stripe',
        STRIPE_SECRET_KEY: '',
        PAYMENT_WEBHOOK_SECRET: '',
      }),
    ).toThrow(/STRIPE_SECRET_KEY.*PAYMENT_WEBHOOK_SECRET/);
  });

  it('still requires Twilio credentials when SMS_PROVIDER=twilio in production', () => {
    expect(() =>
      getServerEnv({
        ...BASE_PROD_ENV,
        SMS_PROVIDER: 'twilio',
        TWILIO_ACCOUNT_SID: '',
        TWILIO_AUTH_TOKEN: '',
        TWILIO_FROM_NUMBER: '',
        TWILIO_MESSAGING_SERVICE_SID: '',
      }),
    ).toThrow(/TWILIO_ACCOUNT_SID.*TWILIO_AUTH_TOKEN/);
  });
});

describe('StorageService S3 safety', () => {
  const prevEnv = { ...process.env };

  afterAll(() => {
    process.env = prevEnv;
    resetServerEnvCache();
  });

  it('throws instead of silently falling back to local disk when S3 credentials are missing', async () => {
    process.env = {
      ...prevEnv,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/allgo_test',
      BETTER_AUTH_SECRET: 'a-very-long-better-auth-secret-key-at-least-32',
      BETTER_AUTH_URL: 'http://localhost:3000/api/auth',
      STORAGE_PROVIDER: 's3',
      STORAGE_BUCKET: 'test-bucket',
      S3_ACCESS_KEY_ID: '',
      S3_SECRET_ACCESS_KEY: '',
    };
    resetServerEnvCache();

    const storage = new StorageService();
    await expect(
      storage.uploadObject({
        key: 'avatars/user/test.jpg',
        body: Buffer.from('test'),
        contentType: 'image/jpeg',
        viewPath: '/api/media/avatars/user/test.jpg',
        originUrl: 'http://localhost:3000',
      }),
    ).rejects.toThrow(/Refusing to fall back to local disk/);
  });
});

describe('Payment webhook normalization & hosted checkout HTTP pipeline', () => {
  const laundryBookingId = '11111111-2222-4333-8444-555555555555';
  const handleWebhookMock = vi.fn(async () => ({ received: true, deduplicated: false }));
  let app: NestExpressApplication;
  let baseUrl = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [
        {
          provide: PaymentWebhookService,
          useValue: { handleWebhook: handleWebhookMock },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.use(requestCorrelationMiddleware);
    app.use(helmet());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    handleWebhookMock.mockClear();
  });

  it('preserves laundryBookingId across generic, Razorpay, and Stripe payloads', () => {
    expect(
      normalizeProviderWebhookPayload('mock', {
        event: 'payment.captured',
        providerTransactionId: 'tx_1',
        status: 'captured',
        laundryBookingId,
        amount: 250,
      })?.laundryBookingId,
    ).toBe(laundryBookingId);

    expect(
      normalizeProviderWebhookPayload('razorpay', {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_123',
              amount: 25000,
              currency: 'INR',
              notes: { laundryBookingId },
            },
          },
        },
      })?.laundryBookingId,
    ).toBe(laundryBookingId);

    expect(
      normalizeProviderWebhookPayload('stripe', {
        type: 'payment_intent.succeeded',
        data: {
          object: {
            id: 'pi_123',
            amount_received: 25000,
            currency: 'inr',
            metadata: { laundryBookingId },
          },
        },
      })?.laundryBookingId,
    ).toBe(laundryBookingId);
  });

  it('serves Razorpay hosted checkout as unwrapped HTML with nonce CSP and X-Request-Id', async () => {
    const res = await fetch(
      `${baseUrl}/api/payments/checkout/razorpay?orderId=order_12345&keyId=rzp_test_abcdef12&amountPaise=25000`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('x-request-id')).toBeTruthy();

    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain('https://checkout.razorpay.com');
    const nonceMatch = csp.match(/'nonce-([^']+)'/);
    expect(nonceMatch).not.toBeNull();

    const html = await res.text();
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain(`<script nonce="${nonceMatch![1]}">`);
  });

  it('serves Stripe hosted checkout as unwrapped HTML with nonce CSP', async () => {
    const res = await fetch(
      `${baseUrl}/api/payments/checkout/stripe?clientSecret=pi_12345_secret_abcdef&publishableKey=pk_test_1234567890`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');

    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain('https://js.stripe.com');
    const nonceMatch = csp.match(/'nonce-([^']+)'/);
    expect(nonceMatch).not.toBeNull();

    const html = await res.text();
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain(`<script nonce="${nonceMatch![1]}">`);
  });

  it('forwards laundryBookingId through POST /api/payments/webhook/:provider without Zod stripping it', async () => {
    const res = await fetch(`${baseUrl}/api/payments/webhook/mock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-signature': 'sig_test',
      },
      body: JSON.stringify({
        event: 'payment.captured',
        providerTransactionId: 'tx_laundry_001',
        status: 'captured',
        laundryBookingId,
        amount: 199,
      }),
    });

    expect(res.status).toBe(201);
    const json = (await res.json()) as { success: boolean; data: { received: boolean } };
    expect(json.success).toBe(true);
    expect(handleWebhookMock).toHaveBeenCalledTimes(1);
    expect(handleWebhookMock.mock.calls[0]?.[3]).toMatchObject({ laundryBookingId });
  });
});

describe('Observability redaction & RateLimitGuard @Throttle', () => {
  it('redacts sensitive fields recursively', () => {
    const redacted = redactSensitiveFields({
      user: 'u1',
      authorization: 'Bearer secret',
      nested: { otp: '123456', kyc: 'ABCDE1234F', ok: 'visible' },
    }) as Record<string, unknown>;

    expect(redacted['authorization']).toBe('[REDACTED]');
    expect((redacted['nested'] as Record<string, unknown>)['otp']).toBe('[REDACTED]');
    expect((redacted['nested'] as Record<string, unknown>)['kyc']).toBe('[REDACTED]');
    expect((redacted['nested'] as Record<string, unknown>)['ok']).toBe('visible');
  });

  it('enforces @Throttle limit on decorated handlers', async () => {
    class SampleController {
      sensitive() {
        return true;
      }
    }
    const descriptor = Object.getOwnPropertyDescriptor(SampleController.prototype, 'sensitive')!;
    Throttle({ limit: 2, ttlMs: 60_000 })(SampleController.prototype, 'sensitive', descriptor);

    const guard = new RateLimitGuard(new Reflector());
    const headers: Record<string, string> = {};
    const ctx = {
      getHandler: () => SampleController.prototype.sensitive,
      getClass: () => SampleController,
      switchToHttp: () => ({
        getRequest: () => ({ ip: '127.0.0.99' }),
        getResponse: () => ({
          setHeader: (k: string, v: string) => {
            headers[k] = v;
          },
        }),
      }),
    } as never;

    expect(await guard.canActivate(ctx)).toBe(true);
    expect(await guard.canActivate(ctx)).toBe(true);
    await expect(guard.canActivate(ctx)).rejects.toThrow(/Too many requests/);
    expect(headers['Retry-After']).toBeTruthy();
  });
});
