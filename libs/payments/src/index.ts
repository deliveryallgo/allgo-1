import { createHmac, timingSafeEqual } from 'node:crypto';
import { DEFAULT_CURRENCY } from '@org/constants';
import { roundMoney } from '@org/utils';

export interface PaymentIntentInput {
  amount: number;
  currency?: string;
  referenceId: string;
  idempotencyKey: string;
  customerUserId: string;
  metadata?: Record<string, string>;
}

export interface PaymentIntentResult {
  provider: string;
  providerTransactionId: string;
  status: 'authorized' | 'captured' | 'pending' | 'failed';
  amount: number;
  currency: string;
  clientSecret?: string;
  checkoutPayload?: Record<string, unknown>;
}

export interface CommissionBreakdown {
  grossAmount: number;
  platformCommissionRate: number;
  platformCommission: number;
  netPayableAmount: number;
}

export function calculateCommissionBreakdown(
  grossAmount: number,
  commissionRatePercent: number,
): CommissionBreakdown {
  const safeGross = Math.max(0, grossAmount);
  const safeRate = Math.min(100, Math.max(0, commissionRatePercent));
  const platformCommission = roundMoney((safeGross * safeRate) / 100);
  const netPayableAmount = roundMoney(safeGross - platformCommission);
  return {
    grossAmount: roundMoney(safeGross),
    platformCommissionRate: safeRate,
    platformCommission,
    netPayableAmount,
  };
}

export function verifyWebhookSignature(
  payload: string,
  signature: string,
  secret: string,
): boolean {
  if (!payload || !signature || !secret) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, actualBuf);
}

export function verifyProviderWebhookSignature(
  provider: string,
  payload: string,
  signature: string,
  secret: string,
): boolean {
  if (!payload || !signature || !secret) {
    return false;
  }
  if (provider === 'stripe') {
    const parts = Object.fromEntries(
      signature.split(',').map((part) => {
        const [k, v] = part.split('=');
        return [k?.trim(), v?.trim()];
      }),
    );
    const timestamp = parts['t'];
    const v1 = parts['v1'];
    if (!timestamp || !v1) {
      return false;
    }
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
      return false;
    }
    const signedPayload = `${timestamp}.${payload}`;
    return verifyWebhookSignature(signedPayload, v1, secret);
  }
  return verifyWebhookSignature(payload, signature, secret);
}

export function resolveWebhookSecret(provider: string, fallbackSecret?: string): string {
  if (provider === 'razorpay') {
    return (
      process.env['RAZORPAY_WEBHOOK_SECRET']?.trim() ||
      fallbackSecret?.trim() ||
      process.env['PAYMENT_WEBHOOK_SECRET']?.trim() ||
      ''
    );
  }
  if (provider === 'stripe') {
    return (
      process.env['STRIPE_WEBHOOK_SECRET']?.trim() ||
      fallbackSecret?.trim() ||
      process.env['PAYMENT_WEBHOOK_SECRET']?.trim() ||
      ''
    );
  }
  return fallbackSecret?.trim() || process.env['PAYMENT_WEBHOOK_SECRET']?.trim() || '';
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret?: string;
}): boolean {
  const secret = params.secret?.trim() || process.env['RAZORPAY_KEY_SECRET']?.trim() || '';
  if (!params.orderId || !params.paymentId || !params.signature || !secret) {
    return false;
  }
  return verifyWebhookSignature(`${params.orderId}|${params.paymentId}`, params.signature, secret);
}

export interface NormalizedWebhookPayload {
  event: string;
  providerTransactionId: string;
  status: 'pending' | 'authorized' | 'captured' | 'failed' | 'refunded';
  orderId?: string;
  rideTripId?: string;
  laundryBookingId?: string;
  currency?: string;
  amount?: number;
  rawPayload?: Record<string, unknown>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeProviderWebhookPayload(
  provider: string,
  body: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  if (
    typeof body['providerTransactionId'] === 'string' &&
    typeof body['status'] === 'string' &&
    typeof body['event'] === 'string'
  ) {
    return {
      event: body['event'],
      providerTransactionId: body['providerTransactionId'],
      status: body['status'] as NormalizedWebhookPayload['status'],
      orderId: typeof body['orderId'] === 'string' ? body['orderId'] : undefined,
      rideTripId: typeof body['rideTripId'] === 'string' ? body['rideTripId'] : undefined,
      laundryBookingId:
        typeof body['laundryBookingId'] === 'string' ? body['laundryBookingId'] : undefined,
      currency: typeof body['currency'] === 'string' ? body['currency'].toUpperCase() : undefined,
      amount: typeof body['amount'] === 'number' ? body['amount'] : undefined,
      rawPayload:
        body['rawPayload'] && typeof body['rawPayload'] === 'object'
          ? (body['rawPayload'] as Record<string, unknown>)
          : undefined,
    };
  }

  if (provider === 'razorpay' && typeof body['event'] === 'string') {
    const event = body['event'];
    const payloadObj = body['payload'] as Record<string, unknown> | undefined;
    const paymentEntity = (payloadObj?.['payment'] as Record<string, unknown> | undefined)?.[
      'entity'
    ] as Record<string, unknown> | undefined;
    const refundEntity = (payloadObj?.['refund'] as Record<string, unknown> | undefined)?.[
      'entity'
    ] as Record<string, unknown> | undefined;
    const entity = refundEntity ?? paymentEntity;
    if (!entity) return null;

    const txId =
      (typeof entity['id'] === 'string' && entity['id']) ||
      (typeof entity['order_id'] === 'string' && entity['order_id']) ||
      '';
    if (!txId) return null;

    const notes = entity['notes'] as Record<string, unknown> | undefined;
    const rawOrderId = typeof notes?.['orderId'] === 'string' ? notes['orderId'] : undefined;
    const orderId = rawOrderId && UUID_REGEX.test(rawOrderId) ? rawOrderId : undefined;
    const rawRideTripId =
      typeof notes?.['rideTripId'] === 'string' ? notes['rideTripId'] : undefined;
    const rideTripId = rawRideTripId && UUID_REGEX.test(rawRideTripId) ? rawRideTripId : undefined;
    const rawLaundryBookingId =
      typeof notes?.['laundryBookingId'] === 'string' ? notes['laundryBookingId'] : undefined;
    const laundryBookingId =
      rawLaundryBookingId && UUID_REGEX.test(rawLaundryBookingId) ? rawLaundryBookingId : undefined;
    const amountPaise = typeof entity['amount'] === 'number' ? entity['amount'] : undefined;
    const amount = amountPaise !== undefined ? roundMoney(amountPaise / 100) : undefined;
    const currency =
      typeof entity['currency'] === 'string' ? entity['currency'].toUpperCase() : undefined;

    let status: NormalizedWebhookPayload['status'] = 'pending';
    if (event === 'payment.captured' || event === 'order.paid') status = 'captured';
    else if (event === 'payment.authorized') status = 'authorized';
    else if (event === 'payment.failed') status = 'failed';
    else if (event.startsWith('refund.')) status = 'refunded';

    return {
      event,
      providerTransactionId: txId,
      status,
      orderId,
      rideTripId,
      laundryBookingId,
      currency,
      amount,
      rawPayload: body,
    };
  }

  if (provider === 'stripe' && typeof body['type'] === 'string') {
    const event = body['type'];
    const dataObj = (body['data'] as Record<string, unknown> | undefined)?.['object'] as
      Record<string, unknown> | undefined;
    if (!dataObj || typeof dataObj['id'] !== 'string') return null;

    const metadata = dataObj['metadata'] as Record<string, unknown> | undefined;
    const rawOrderId = typeof metadata?.['orderId'] === 'string' ? metadata['orderId'] : undefined;
    const orderId = rawOrderId && UUID_REGEX.test(rawOrderId) ? rawOrderId : undefined;
    const rawRideTripId =
      typeof metadata?.['rideTripId'] === 'string' ? metadata['rideTripId'] : undefined;
    const rideTripId = rawRideTripId && UUID_REGEX.test(rawRideTripId) ? rawRideTripId : undefined;
    const rawLaundryBookingId =
      typeof metadata?.['laundryBookingId'] === 'string' ? metadata['laundryBookingId'] : undefined;
    const laundryBookingId =
      rawLaundryBookingId && UUID_REGEX.test(rawLaundryBookingId) ? rawLaundryBookingId : undefined;
    const rawAmount =
      typeof dataObj['amount_refunded'] === 'number' && event === 'charge.refunded'
        ? dataObj['amount_refunded']
        : typeof dataObj['amount_received'] === 'number' && dataObj['amount_received'] > 0
          ? dataObj['amount_received']
          : typeof dataObj['amount'] === 'number'
            ? dataObj['amount']
            : undefined;
    const amount = rawAmount !== undefined ? roundMoney(rawAmount / 100) : undefined;
    const currency =
      typeof dataObj['currency'] === 'string' ? dataObj['currency'].toUpperCase() : undefined;

    let status: NormalizedWebhookPayload['status'] = 'pending';
    if (event === 'payment_intent.succeeded') status = 'captured';
    else if (event === 'payment_intent.amount_capturable_updated') status = 'authorized';
    else if (event === 'payment_intent.payment_failed' || event === 'payment_intent.canceled')
      status = 'failed';
    else if (event === 'charge.refunded') status = 'refunded';

    return {
      event,
      providerTransactionId: dataObj['id'],
      status,
      orderId,
      rideTripId,
      laundryBookingId,
      currency,
      amount,
      rawPayload: body,
    };
  }

  return null;
}

export class UnsupportedPaymentProviderError extends Error {
  readonly provider: string;

  constructor(provider: string) {
    super(
      `Payment provider "${provider}" is not supported: no live gateway integration is configured`,
    );
    this.name = 'UnsupportedPaymentProviderError';
    this.provider = provider;
  }
}

async function createRazorpayOrderIntent(input: PaymentIntentInput): Promise<PaymentIntentResult> {
  const keyId = process.env['RAZORPAY_KEY_ID']?.trim();
  const keySecret = process.env['RAZORPAY_KEY_SECRET']?.trim();
  if (!keyId || !keySecret) {
    throw new UnsupportedPaymentProviderError('razorpay');
  }

  const currency = (input.currency ?? DEFAULT_CURRENCY).toUpperCase();
  const amount = roundMoney(input.amount);
  const amountPaise = Math.round(amount * 100);
  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency,
      receipt: input.referenceId.slice(0, 40),
      notes: {
        idempotencyKey: input.idempotencyKey,
        customerUserId: input.customerUserId,
        ...input.metadata,
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      return {
        provider: 'razorpay',
        providerTransactionId: `rzp_failed_${input.idempotencyKey.slice(0, 16)}`,
        status: 'failed',
        amount,
        currency,
      };
    }
    throw new Error(`Razorpay order creation failed with HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    id: string;
    status?: string;
    currency?: string;
  };
  const resolvedCurrency = (data.currency ?? currency).toUpperCase();
  const mappedStatus: PaymentIntentResult['status'] =
    data.status === 'paid' ? 'captured' : 'pending';

  return {
    provider: 'razorpay',
    providerTransactionId: data.id,
    status: mappedStatus,
    amount,
    currency: resolvedCurrency,
    checkoutPayload: {
      orderId: data.id,
      keyId,
      amountPaise,
      currency: resolvedCurrency,
    },
  };
}

async function createStripePaymentIntent(input: PaymentIntentInput): Promise<PaymentIntentResult> {
  const secretKey = process.env['STRIPE_SECRET_KEY']?.trim();
  if (!secretKey) {
    throw new UnsupportedPaymentProviderError('stripe');
  }

  const currency = (input.currency ?? DEFAULT_CURRENCY).toUpperCase();
  const amount = roundMoney(input.amount);
  const amountSmallestUnit = Math.round(amount * 100);

  const form = new URLSearchParams({
    amount: String(amountSmallestUnit),
    currency: currency.toLowerCase(),
    'automatic_payment_methods[enabled]': 'true',
    'metadata[referenceId]': input.referenceId,
    'metadata[customerUserId]': input.customerUserId,
  });
  if (input.metadata) {
    for (const [k, v] of Object.entries(input.metadata)) {
      form.set(`metadata[${k}]`, v);
    }
  }

  const response = await fetch('https://api.stripe.com/v1/payment_intents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': input.idempotencyKey,
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      return {
        provider: 'stripe',
        providerTransactionId: `stripe_failed_${input.idempotencyKey.slice(0, 16)}`,
        status: 'failed',
        amount,
        currency,
      };
    }
    throw new Error(`Stripe PaymentIntent creation failed with HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    id: string;
    status?: string;
    currency?: string;
    client_secret?: string;
  };

  let mappedStatus: PaymentIntentResult['status'] = 'pending';
  if (data.status === 'succeeded') mappedStatus = 'captured';
  else if (data.status === 'requires_capture') mappedStatus = 'authorized';
  else if (data.status === 'canceled') mappedStatus = 'failed';

  return {
    provider: 'stripe',
    providerTransactionId: data.id,
    status: mappedStatus,
    amount,
    currency: (data.currency ?? currency).toUpperCase(),
    clientSecret: data.client_secret,
  };
}

export async function createMockOrProviderPaymentIntent(
  provider: 'mock' | 'stripe' | 'razorpay',
  input: PaymentIntentInput,
): Promise<PaymentIntentResult> {
  if (input.amount < 0) {
    throw new Error('Payment amount cannot be negative');
  }
  if (provider === 'razorpay') {
    return createRazorpayOrderIntent(input);
  }
  if (provider === 'stripe') {
    return createStripePaymentIntent(input);
  }
  if (provider !== 'mock') {
    throw new UnsupportedPaymentProviderError(provider);
  }
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('Mock payment provider cannot be used in production');
  }
  return {
    provider,
    providerTransactionId: `${provider}_${input.referenceId}_${input.idempotencyKey.slice(0, 12)}`,
    status: 'captured',
    amount: roundMoney(input.amount),
    currency: input.currency ?? DEFAULT_CURRENCY,
  };
}

export interface GatewayRefundInput {
  providerTransactionId: string;
  amount: number;
  currency?: string;
  reason?: string;
  idempotencyKey: string;
}

export interface GatewayRefundResult {
  provider: string;
  refundTransactionId: string;
  status: 'processed' | 'pending' | 'failed';
  rawPayload?: Record<string, unknown>;
}

async function refundStripePayment(input: GatewayRefundInput): Promise<GatewayRefundResult> {
  const secretKey = process.env['STRIPE_SECRET_KEY']?.trim();
  if (!secretKey) {
    throw new UnsupportedPaymentProviderError('stripe');
  }

  const amountSmallestUnit = Math.round(roundMoney(input.amount) * 100);
  const form = new URLSearchParams({
    amount: String(amountSmallestUnit),
  });
  if (input.providerTransactionId.startsWith('ch_')) {
    form.set('charge', input.providerTransactionId);
  } else {
    form.set('payment_intent', input.providerTransactionId);
  }
  if (input.reason) {
    form.set('metadata[reason]', input.reason.slice(0, 500));
  }

  const response = await fetch('https://api.stripe.com/v1/refunds', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': input.idempotencyKey,
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`Stripe refund failed with HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    id: string;
    status?: string;
    [key: string]: unknown;
  };
  let status: GatewayRefundResult['status'] = 'processed';
  if (data.status === 'failed' || data.status === 'canceled') {
    status = 'failed';
  } else if (data.status === 'pending' || data.status === 'requires_action') {
    status = 'pending';
  }

  return {
    provider: 'stripe',
    refundTransactionId: data.id,
    status,
    rawPayload: data,
  };
}

async function refundRazorpayPayment(input: GatewayRefundInput): Promise<GatewayRefundResult> {
  const keyId = process.env['RAZORPAY_KEY_ID']?.trim();
  const keySecret = process.env['RAZORPAY_KEY_SECRET']?.trim();
  if (!keyId || !keySecret) {
    throw new UnsupportedPaymentProviderError('razorpay');
  }

  const amountPaise = Math.round(roundMoney(input.amount) * 100);
  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
  const headers: Record<string, string> = {
    Authorization: authHeader,
    'Content-Type': 'application/json',
  };
  const accountId = process.env['RAZORPAY_ACCOUNT_ID']?.trim();
  if (accountId) {
    headers['X-Razorpay-Account'] = accountId;
  }

  const response = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(input.providerTransactionId)}/refund`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        amount: amountPaise,
        receipt: input.idempotencyKey.slice(0, 40),
        notes: {
          reason: input.reason ?? '',
          idempotencyKey: input.idempotencyKey,
        },
      }),
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!response.ok) {
    throw new Error(`Razorpay refund failed with HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    id: string;
    status?: string;
    [key: string]: unknown;
  };
  let status: GatewayRefundResult['status'] = 'processed';
  if (data.status === 'failed') {
    status = 'failed';
  } else if (data.status === 'pending') {
    status = 'pending';
  }

  return {
    provider: 'razorpay',
    refundTransactionId: data.id,
    status,
    rawPayload: data,
  };
}

export async function refundGatewayPayment(
  provider: string,
  input: GatewayRefundInput,
): Promise<GatewayRefundResult> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('Refund amount must be positive');
  }
  if (provider === 'stripe') {
    return refundStripePayment(input);
  }
  if (provider === 'razorpay') {
    return refundRazorpayPayment(input);
  }
  if (provider !== 'mock') {
    throw new UnsupportedPaymentProviderError(provider);
  }
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('Mock payment provider cannot be used in production');
  }
  return {
    provider: 'mock',
    refundTransactionId: `mock_ref_${input.idempotencyKey}`,
    status: 'processed',
    rawPayload: { mock: true },
  };
}
