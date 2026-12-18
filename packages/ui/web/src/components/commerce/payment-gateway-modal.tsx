'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Card, Chip } from '@heroui/react';
import { formatCurrency } from '@org/utils';
import { AppButton } from '../buttons/app-button';
import { AppSpinner } from '../feedback/app-feedback';

export type PaymentGatewayProvider = 'razorpay' | 'stripe' | 'mock' | (string & {});
export type PaymentGatewayStatus = 'initiating' | 'pending' | 'success' | 'failed';

export interface PaymentCheckoutPayload {
  orderId?: string;
  keyId?: string;
  amountPaise?: number;
  currency?: string;
}

export interface PaymentGatewayModalProps {
  open: boolean;
  title?: string;
  provider?: PaymentGatewayProvider | null;
  status: PaymentGatewayStatus;
  amountLabel?: string;
  providerTransactionId?: string | null;
  checkoutPayload?: PaymentCheckoutPayload | null;
  clientSecret?: string | null;
  message?: string;
  onClose: () => void;
  onRetry?: () => void;
  onCheckStatus?: () => Promise<boolean | void>;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
}

interface RazorpayCheckoutOptions {
  key: string;
  order_id: string;
  amount?: number;
  currency?: string;
  name?: string;
  description?: string;
  handler: (response: {
    razorpay_payment_id?: string;
    razorpay_order_id?: string;
    razorpay_signature?: string;
  }) => void;
  modal?: {
    ondismiss?: () => void;
  };
}

interface RazorpayInstance {
  open: () => void;
}

interface StripeCardElement {
  mount: (selectorOrElement: string | HTMLElement) => void;
  unmount: () => void;
}

interface StripeInstance {
  elements: () => {
    create: (type: 'card') => StripeCardElement;
  };
  confirmCardPayment: (
    clientSecret: string,
    data: { payment_method: { card: StripeCardElement } },
  ) => Promise<{ error?: { message?: string }; paymentIntent?: { status?: string } }>;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayInstance;
    Stripe?: (publishableKey: string) => StripeInstance;
  }
}

const RAZORPAY_SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';
const STRIPE_SCRIPT_SRC = 'https://js.stripe.com/v3/';

let razorpayScriptPromise: Promise<void> | null = null;
let stripeScriptPromise: Promise<void> | null = null;

function loadStripeScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Stripe checkout requires a browser environment.'));
  }
  if (window.Stripe) {
    return Promise.resolve();
  }
  if (stripeScriptPromise) {
    return stripeScriptPromise;
  }

  stripeScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${STRIPE_SCRIPT_SRC}"]`,
    );
    if (existing) {
      if (window.Stripe) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          stripeScriptPromise = null;
          reject(new Error('Failed to load Stripe.js script.'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = STRIPE_SCRIPT_SRC;
    script.async = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener(
      'error',
      () => {
        stripeScriptPromise = null;
        reject(new Error('Failed to load Stripe.js script.'));
      },
      { once: true },
    );
    document.body.appendChild(script);
  });

  return stripeScriptPromise;
}

function loadRazorpayScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay checkout requires a browser environment.'));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }

  razorpayScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_SCRIPT_SRC}"]`,
    );
    if (existing) {
      if (window.Razorpay) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          razorpayScriptPromise = null;
          reject(new Error('Failed to load Razorpay checkout script.'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = RAZORPAY_SCRIPT_SRC;
    script.async = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener(
      'error',
      () => {
        razorpayScriptPromise = null;
        reject(new Error('Failed to load Razorpay checkout script.'));
      },
      { once: true },
    );
    document.body.appendChild(script);
  });

  return razorpayScriptPromise;
}

function getProviderMeta(provider?: PaymentGatewayProvider | null): {
  label: string;
  color: 'accent' | 'default' | 'success';
} {
  if (provider === 'razorpay') return { label: 'Razorpay', color: 'accent' };
  if (provider === 'stripe') return { label: 'Stripe', color: 'accent' };
  if (provider === 'mock') return { label: 'Test Gateway', color: 'default' };
  if (provider) return { label: provider, color: 'default' };
  return { label: 'Online Gateway', color: 'default' };
}

function getStripePublishableKey(): string | undefined {
  if (typeof process === 'undefined') return undefined;
  return (process as { env?: Record<string, string | undefined> }).env
    ?.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
}

export function PaymentGatewayModal({
  open,
  title = 'Online Payment',
  provider,
  status,
  amountLabel,
  providerTransactionId,
  checkoutPayload,
  clientSecret,
  message,
  onClose,
  onRetry,
  onCheckStatus,
  primaryActionLabel,
  onPrimaryAction,
}: PaymentGatewayModalProps) {
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [pollingActive, setPollingActive] = useState(false);
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [sdkDismissed, setSdkDismissed] = useState(false);
  const [stripeCardReady, setStripeCardReady] = useState(false);
  const [stripeConfirming, setStripeConfirming] = useState(false);

  const openRef = useRef(open);
  const mountedRef = useRef(true);
  const pollingRunRef = useRef(0);
  const autoOpenedOrderRef = useRef<string | null>(null);
  const onCheckStatusRef = useRef(onCheckStatus);
  const stripeContainerRef = useRef<HTMLDivElement | null>(null);
  const stripeInstanceRef = useRef<StripeInstance | null>(null);
  const stripeCardRef = useRef<StripeCardElement | null>(null);

  openRef.current = open;
  onCheckStatusRef.current = onCheckStatus;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pollingRunRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      pollingRunRef.current += 1;
      autoOpenedOrderRef.current = null;
      setPollingActive(false);
      setCheckingStatus(false);
      setSdkError(null);
      setSdkDismissed(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && status !== 'initiating') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open, status]);

  const pollCheckStatus = useCallback(async (maxAttempts = 12, intervalMs = 2000) => {
    const checkFn = onCheckStatusRef.current;
    if (!checkFn) return;

    const runId = ++pollingRunRef.current;
    setPollingActive(true);

    const step = async (attempt: number): Promise<void> => {
      if (!mountedRef.current || !openRef.current || pollingRunRef.current !== runId) {
        return;
      }
      setCheckingStatus(true);
      try {
        const confirmed = await checkFn();
        if (confirmed) return;
      } catch {
        // Continue polling until timeout or user intervention
      } finally {
        if (mountedRef.current && pollingRunRef.current === runId) {
          setCheckingStatus(false);
        }
      }
      if (attempt < maxAttempts - 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
        await step(attempt + 1);
      }
    };

    try {
      await step(0);
    } finally {
      if (mountedRef.current && pollingRunRef.current === runId) {
        setPollingActive(false);
        setCheckingStatus(false);
      }
    }
  }, []);

  const handleManualCheckStatus = async () => {
    if (!onCheckStatus || checkingStatus) return;
    setCheckingStatus(true);
    try {
      await onCheckStatus();
    } finally {
      if (mountedRef.current) {
        setCheckingStatus(false);
      }
    }
  };

  const launchRazorpayCheckout = useCallback(async () => {
    if (!checkoutPayload?.orderId || !checkoutPayload?.keyId) return;
    setSdkError(null);
    setSdkDismissed(false);
    try {
      await loadRazorpayScript();
      if (!mountedRef.current || !openRef.current || !window.Razorpay) {
        return;
      }
      const rzp = new window.Razorpay({
        key: checkoutPayload.keyId,
        order_id: checkoutPayload.orderId,
        amount: checkoutPayload.amountPaise,
        currency: checkoutPayload.currency ?? 'INR',
        name: 'AllGo',
        description: title,
        handler: () => {
          void pollCheckStatus(15, 1800);
        },
        modal: {
          ondismiss: () => {
            if (mountedRef.current) {
              setSdkDismissed(true);
            }
          },
        },
      });
      rzp.open();
    } catch (err) {
      if (mountedRef.current) {
        setSdkError(
          err instanceof Error ? err.message : 'Unable to launch Razorpay checkout window.',
        );
      }
    }
  }, [checkoutPayload, pollCheckStatus, title]);

  useEffect(() => {
    if (
      open &&
      status === 'pending' &&
      provider === 'razorpay' &&
      checkoutPayload?.orderId &&
      checkoutPayload?.keyId &&
      autoOpenedOrderRef.current !== checkoutPayload.orderId
    ) {
      autoOpenedOrderRef.current = checkoutPayload.orderId;
      void launchRazorpayCheckout();
    }
  }, [checkoutPayload, launchRazorpayCheckout, open, provider, status]);

  useEffect(() => {
    if (open && status === 'pending' && provider === 'stripe' && onCheckStatusRef.current) {
      void pollCheckStatus(10, 3000);
    }
  }, [open, pollCheckStatus, provider, status]);

  const stripePublishableKey = getStripePublishableKey();
  const canUseStripeElements =
    status === 'pending' && provider === 'stripe' && Boolean(clientSecret && stripePublishableKey);

  useEffect(() => {
    if (!open || !canUseStripeElements || !stripePublishableKey) {
      setStripeCardReady(false);
      return;
    }

    let cancelled = false;
    setSdkError(null);
    const mountStripeCard = async () => {
      try {
        await loadStripeScript();
        if (cancelled || !mountedRef.current || !openRef.current || !window.Stripe) return;
        const container = stripeContainerRef.current;
        if (!container) return;
        const stripe = window.Stripe(stripePublishableKey);
        const card = stripe.elements().create('card');
        card.mount(container);
        stripeInstanceRef.current = stripe;
        stripeCardRef.current = card;
        setStripeCardReady(true);
      } catch (err) {
        if (!cancelled && mountedRef.current) {
          setSdkError(err instanceof Error ? err.message : 'Unable to load Stripe Elements.');
        }
      }
    };
    void mountStripeCard();

    return () => {
      cancelled = true;
      if (stripeCardRef.current) {
        try {
          stripeCardRef.current.unmount();
        } catch {
          // Ignore already-unmounted Stripe card element
        }
        stripeCardRef.current = null;
      }
      stripeInstanceRef.current = null;
      setStripeCardReady(false);
    };
  }, [canUseStripeElements, open, stripePublishableKey]);

  const handleConfirmStripePayment = async () => {
    if (!clientSecret || !stripeInstanceRef.current || !stripeCardRef.current || stripeConfirming) {
      return;
    }
    setSdkError(null);
    setStripeConfirming(true);
    try {
      const result = await stripeInstanceRef.current.confirmCardPayment(clientSecret, {
        payment_method: { card: stripeCardRef.current },
      });
      if (result.error) {
        if (mountedRef.current) {
          setSdkError(result.error.message || 'Card payment failed. Please check details.');
        }
        return;
      }
      void pollCheckStatus(15, 1800);
    } catch (err) {
      if (mountedRef.current) {
        setSdkError(err instanceof Error ? err.message : 'Unable to confirm card payment.');
      }
    } finally {
      if (mountedRef.current) {
        setStripeConfirming(false);
      }
    }
  };

  if (!open) return null;

  const providerMeta = getProviderMeta(provider);
  const formattedPayloadAmount =
    typeof checkoutPayload?.amountPaise === 'number'
      ? formatCurrency(checkoutPayload.amountPaise / 100, checkoutPayload.currency || 'INR')
      : null;
  const resolvedAmount = amountLabel || formattedPayloadAmount;
  const canUseRazorpaySdk =
    provider === 'razorpay' && Boolean(checkoutPayload?.orderId && checkoutPayload?.keyId);

  const statusHeading =
    status === 'success'
      ? 'Payment Confirmed'
      : status === 'failed'
        ? 'Payment Failed'
        : status === 'initiating'
          ? 'Connecting to Gateway'
          : 'Complete Your Payment';

  const statusColorClass =
    status === 'success' ? 'text-success' : status === 'failed' ? 'text-danger' : 'text-foreground';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-gateway-modal-title"
      onClick={() => {
        if (status !== 'initiating') onClose();
      }}
    >
      <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <Card className="rounded-2xl border border-border bg-surface p-2 shadow-xl">
          <Card.Header>
            <div className="flex w-full items-start justify-between gap-3">
              <div className="space-y-1">
                <Card.Title id="payment-gateway-modal-title" className="text-base font-semibold">
                  {title}
                </Card.Title>
                <div className="flex flex-wrap items-center gap-2">
                  <Chip size="sm" variant="soft" color={providerMeta.color}>
                    {providerMeta.label}
                  </Chip>
                  {resolvedAmount ? (
                    <span className="text-xs font-semibold text-foreground tabular-nums">
                      {resolvedAmount}
                    </span>
                  ) : null}
                </div>
              </div>
              {status !== 'initiating' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={onClose}
                  aria-label="Close payment modal"
                >
                  ✕
                </Button>
              ) : null}
            </div>
          </Card.Header>

          <Card.Content className="space-y-4">
            <div className="space-y-2 rounded-xl border border-border bg-background p-4">
              {status === 'initiating' ? (
                <div className="flex flex-col items-center gap-3 py-3 text-center">
                  <AppSpinner label={message || 'Initiating payment session...'} />
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className={`text-sm font-semibold ${statusColorClass}`}>{statusHeading}</p>
                    {pollingActive ? (
                      <Chip size="sm" variant="soft" color="accent">
                        Checking status...
                      </Chip>
                    ) : null}
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    {message ||
                      (status === 'success'
                        ? 'Your payment has been captured and verified.'
                        : status === 'failed'
                          ? 'We could not confirm this payment. Please retry.'
                          : 'Waiting for payment confirmation from gateway.')}
                  </p>

                  {checkoutPayload?.orderId || providerTransactionId ? (
                    <div className="space-y-1 border-t border-separator pt-2 text-[11px] text-muted">
                      {checkoutPayload?.orderId ? (
                        <div className="flex justify-between gap-2">
                          <span>Gateway Order</span>
                          <span className="font-mono text-foreground">
                            {checkoutPayload.orderId}
                          </span>
                        </div>
                      ) : null}
                      {providerTransactionId ? (
                        <div className="flex justify-between gap-2">
                          <span>Transaction Ref</span>
                          <span className="font-mono text-foreground">{providerTransactionId}</span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {status === 'pending' && provider === 'stripe' && clientSecret ? (
              <div className="space-y-2 rounded-xl border border-border bg-surface-secondary p-3 text-xs">
                <p className="font-semibold text-foreground">Stripe Card Checkout</p>
                {stripePublishableKey ? (
                  <>
                    <div
                      ref={stripeContainerRef}
                      className="min-h-10 rounded-lg border border-border bg-background px-3 py-2.5"
                    />
                    {!stripeCardReady ? (
                      <p className="text-[11px] text-muted">Loading secure card input...</p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-muted">
                    Set NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY to render card input directly, or confirm
                    your Stripe intent externally and check status below.
                  </p>
                )}
                <p className="font-mono text-[11px] text-muted">
                  Intent Secret: {clientSecret.slice(0, 16)}...
                </p>
              </div>
            ) : null}

            {status === 'pending' && sdkDismissed ? (
              <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
                Razorpay window was closed before confirmation. Re-open checkout or check payment
                status if you already paid.
              </p>
            ) : null}

            {sdkError ? (
              <p className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                {sdkError}
              </p>
            ) : null}

            {status !== 'initiating' ? (
              <div className="flex flex-col gap-2">
                {status === 'pending' && canUseRazorpaySdk ? (
                  <AppButton
                    variant="primary"
                    className="w-full"
                    onPress={() => void launchRazorpayCheckout()}
                  >
                    Open Razorpay Checkout
                  </AppButton>
                ) : null}

                {status === 'pending' && canUseStripeElements && stripeCardReady ? (
                  <AppButton
                    variant="primary"
                    className="w-full"
                    isLoading={stripeConfirming}
                    loadingText="Confirming card..."
                    onPress={() => void handleConfirmStripePayment()}
                  >
                    Pay Now with Stripe
                  </AppButton>
                ) : null}

                {status === 'pending' && onCheckStatus ? (
                  <AppButton
                    variant={
                      canUseRazorpaySdk || (canUseStripeElements && stripeCardReady)
                        ? 'outline'
                        : 'primary'
                    }
                    className="w-full"
                    isLoading={checkingStatus}
                    loadingText="Checking status..."
                    onPress={() => void handleManualCheckStatus()}
                  >
                    Check Payment Status
                  </AppButton>
                ) : null}

                {status !== 'success' && onRetry ? (
                  <Button variant="outline" className="w-full" onPress={onRetry}>
                    Retry Payment
                  </Button>
                ) : null}

                {status === 'success' ? (
                  <AppButton
                    variant="primary"
                    className="w-full"
                    onPress={onPrimaryAction ?? onClose}
                  >
                    {primaryActionLabel || 'Done'}
                  </AppButton>
                ) : (
                  <Button variant="ghost" className="w-full" onPress={onClose}>
                    {primaryActionLabel && onPrimaryAction ? 'Close' : 'Continue Later'}
                  </Button>
                )}
              </div>
            ) : null}
          </Card.Content>
        </Card>
      </div>
    </div>
  );
}
