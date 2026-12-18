export interface HostedCheckoutUrlParams {
  apiBaseUrl?: string | null;
  provider?: string | null;
  orderId?: string | null;
  keyId?: string | null;
  amountPaise?: number | null;
  currency?: string | null;
  clientSecret?: string | null;
  stripePublishableKey?: string | null;
  title?: string | null;
}

function normalizeApiOrigin(rawBase?: string | null): string | null {
  const trimmed = rawBase?.trim();
  if (!trimmed) return null;
  const noTrailing = trimmed.replace(/\/+$/, '');
  return noTrailing.endsWith('/api') ? noTrailing.slice(0, -4) : noTrailing;
}

export function buildHostedCheckoutUrl(params: HostedCheckoutUrlParams): string | null {
  const origin = normalizeApiOrigin(params.apiBaseUrl);
  if (!origin) return null;

  if (params.provider === 'razorpay' && params.orderId && params.keyId) {
    const query = new URLSearchParams({
      orderId: params.orderId,
      keyId: params.keyId,
      currency: params.currency || 'INR',
      ...(typeof params.amountPaise === 'number' && params.amountPaise > 0
        ? { amountPaise: String(Math.round(params.amountPaise)) }
        : {}),
      ...(params.title ? { title: params.title.slice(0, 80) } : {}),
    });
    return `${origin}/api/payments/checkout/razorpay?${query.toString()}`;
  }

  if (params.provider === 'stripe' && params.clientSecret && params.stripePublishableKey) {
    const query = new URLSearchParams({
      clientSecret: params.clientSecret,
      publishableKey: params.stripePublishableKey,
      ...(params.title ? { title: params.title.slice(0, 80) } : {}),
    });
    return `${origin}/api/payments/checkout/stripe?${query.toString()}`;
  }

  return null;
}
