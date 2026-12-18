'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Chip } from '@heroui/react';
import {
  AddressPicker,
  AppButton,
  AppEmptyState,
  AppErrorState,
  AppInput,
  AppSelect,
  AppSpinner,
  CartLineItem,
  MultiCheckoutBanner,
  PaymentGatewayModal,
  type PaymentCheckoutPayload,
  type PaymentGatewayProvider,
  type PaymentGatewayStatus,
  PriceSummary,
  appToast,
  inferBundleOrderType,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../components/customer-shell';
import { customerApi } from '../../../lib/auth';

interface CartGroup {
  cartId: string;
  storeId: string;
  storeName: string;
  itemCount: number;
  subtotal: string;
  items: Array<{
    id: string;
    catalogItemId: string;
    variantId: string | null;
    quantity: number;
    unitPrice: string;
    notes: string | null;
    itemName: string;
    itemType: string;
  }>;
}

interface CustomerAddress {
  id: string;
  label: string;
  addressLine1: string;
  city: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
}

interface QuoteResponse {
  subtotal: number;
  packagingFee?: number;
  deliveryFee: number;
  platformFee?: number;
  deliveryTip?: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  currency?: string;
}

const WEB_TIP_PRESETS = [0, 20, 30, 50, 100] as const;
const WEB_DELIVERY_PRESETS = [
  'Leave at door',
  "Don't ring bell",
  'Call on arrival',
  'Leave with guard',
] as const;

interface OrderPaymentModalState {
  open: boolean;
  orderId: string | null;
  orderNumber?: string;
  provider?: PaymentGatewayProvider | null;
  status: PaymentGatewayStatus;
  amountLabel?: string;
  providerTransactionId?: string | null;
  checkoutPayload?: PaymentCheckoutPayload | null;
  clientSecret?: string | null;
  message?: string;
}

interface PaymentInitiateResponse {
  status?: string;
  provider?: PaymentGatewayProvider | null;
  providerTransactionId?: string | null;
  checkoutPayload?: PaymentCheckoutPayload | null;
  clientSecret?: string | null;
}

export default function CheckoutClient() {
  const router = useRouter();
  const [carts, setCarts] = useState<CartGroup[]>([]);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'online' | 'cod' | 'wallet'>('online');
  const [offerCode, setOfferCode] = useState('');
  const [notes, setNotes] = useState('');
  const [deliveryTip, setDeliveryTip] = useState(0);
  const [avoidCutlery, setAvoidCutlery] = useState(false);
  const [selectedDeliveryPresets, setSelectedDeliveryPresets] = useState<string[]>([]);
  const [orderForSomeoneElse, setOrderForSomeoneElse] = useState(false);
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [paymentModal, setPaymentModal] = useState<OrderPaymentModalState>({
    open: false,
    orderId: null,
    status: 'initiating',
  });
  const idempotencyRef = useRef<string | null>(null);

  const loadCheckoutState = useCallback(async () => {
    setError(null);
    try {
      const [cartRes, addrRes] = await Promise.all([
        customerApi.get<CartGroup[]>('/cart/mine'),
        customerApi.get<CustomerAddress[]>('/customers/addresses'),
      ]);
      const nextCarts = Array.isArray(cartRes) ? cartRes : [];
      const nextAddrs = Array.isArray(addrRes) ? addrRes : [];
      setCarts(nextCarts);
      setAddresses(nextAddrs);
      if (nextAddrs.length > 0) {
        const defaultAddr = nextAddrs.find((a) => a.isDefault) ?? nextAddrs[0];
        setSelectedAddressId((prev) => prev || defaultAddr.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load checkout');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCheckoutState();
  }, [loadCheckoutState]);

  const isBundle = carts.length >= 2 && carts.length <= 3;

  const refreshQuote = useCallback(async () => {
    if (carts.length === 0 || !selectedAddressId) {
      setQuote(null);
      setQuoteError(null);
      return;
    }
    setQuoteError(null);
    try {
      if (isBundle) {
        const q = await customerApi.post<QuoteResponse>('/orders/bundle/quote', {
          stores: carts.slice(0, 3).map((cart) => ({
            storeId: cart.storeId,
            orderType: inferBundleOrderType(undefined, cart.items[0]?.itemType),
          })),
          addressId: selectedAddressId,
        });
        setQuote(q);
      } else if (carts.length === 1) {
        const single = carts[0];
        const q = await customerApi.post<QuoteResponse>('/orders/quote', {
          storeId: single.storeId,
          addressId: selectedAddressId,
          ...(offerCode.trim() ? { offerCode: offerCode.trim() } : {}),
          ...(deliveryTip > 0 ? { deliveryTip } : {}),
        });
        setQuote(q);
      }
    } catch (err) {
      setQuote(null);
      setQuoteError(err instanceof Error ? err.message : 'Unable to quote order');
    }
  }, [carts, deliveryTip, isBundle, offerCode, selectedAddressId]);

  useEffect(() => {
    void refreshQuote();
  }, [refreshQuote]);

  const handleUpdateQty = async (cartItemId: string, nextQty: number) => {
    try {
      if (nextQty <= 0) {
        await customerApi.delete(`/cart/items/${cartItemId}`);
      } else {
        await customerApi.patch(`/cart/items/${cartItemId}`, { quantity: nextQty });
      }
      await loadCheckoutState();
    } catch (err) {
      appToast.danger(
        'Update failed',
        err instanceof Error ? err.message : 'Unable to update item',
      );
    }
  };

  const initiateOrderPayment = useCallback(
    async (orderId: string, orderNumber?: string, amountLabel?: string) => {
      setPaymentModal({
        open: true,
        orderId,
        orderNumber,
        status: 'initiating',
        amountLabel,
        message: 'Initiating online payment session...',
      });
      try {
        const payRes = await customerApi.post<PaymentInitiateResponse>(
          `/orders/${orderId}/payment/initiate`,
        );
        if (payRes.status === 'captured') {
          setPaymentModal({
            open: true,
            orderId,
            orderNumber,
            provider: payRes.provider ?? 'mock',
            status: 'success',
            amountLabel,
            providerTransactionId: payRes.providerTransactionId ?? null,
            checkoutPayload: payRes.checkoutPayload ?? null,
            clientSecret: payRes.clientSecret ?? null,
            message: orderNumber
              ? `Payment confirmed for order ${orderNumber}.`
              : 'Payment confirmed! Your order is now confirmed.',
          });
          appToast.success(
            'Order Placed',
            orderNumber ? `Order ${orderNumber} confirmed.` : 'Payment confirmed.',
          );
          return;
        }
        setPaymentModal({
          open: true,
          orderId,
          orderNumber,
          provider: payRes.provider ?? 'razorpay',
          status: 'pending',
          amountLabel,
          providerTransactionId: payRes.providerTransactionId ?? null,
          checkoutPayload: payRes.checkoutPayload ?? null,
          clientSecret: payRes.clientSecret ?? null,
          message: 'Complete your payment in the gateway window to confirm this order.',
        });
      } catch (err) {
        setPaymentModal({
          open: true,
          orderId,
          orderNumber,
          status: 'failed',
          amountLabel,
          message:
            err instanceof Error
              ? err.message
              : 'Unable to initiate payment. Please retry or pay from your order screen.',
        });
      }
    },
    [],
  );

  const checkOrderPaymentStatus = useCallback(async (orderId: string): Promise<boolean> => {
    const detail = await customerApi.get<{
      status?: string;
      paymentStatus?: string;
      order?: { status?: string; paymentStatus?: string };
    }>(`/orders/${orderId}`);
    const paymentStatus = detail.paymentStatus ?? detail.order?.paymentStatus;
    const orderStatus = detail.status ?? detail.order?.status;

    if (paymentStatus === 'captured') {
      setPaymentModal((prev) => ({
        ...prev,
        status: 'success',
        message: prev.orderNumber
          ? `Payment confirmed for order ${prev.orderNumber}.`
          : 'Payment captured and order confirmed.',
      }));
      appToast.success('Payment Confirmed', 'Your order is confirmed.');
      return true;
    }

    if (paymentStatus === 'failed' || orderStatus === 'cancelled') {
      setPaymentModal((prev) => ({
        ...prev,
        status: 'failed',
        message: 'Payment failed or was cancelled. Please retry.',
      }));
    }
    return false;
  }, []);

  const handlePlaceOrder = async () => {
    if (carts.length === 0) return;
    if (!selectedAddressId) {
      appToast.warning('Delivery address required', 'Select or add a delivery address first.');
      return;
    }
    if (orderForSomeoneElse && (!recipientName.trim() || recipientPhone.trim().length < 7)) {
      appToast.warning(
        'Recipient details required',
        'Enter both recipient name and a valid 7+ digit phone number.',
      );
      return;
    }

    setPlacing(true);
    try {
      if (!idempotencyRef.current) {
        idempotencyRef.current = `checkout_${crypto.randomUUID()}`;
      }

      if (isBundle) {
        const res = await customerApi.post<{
          bundleId?: string;
          orders?: Array<{ id: string; status?: string; orderNumber?: string }>;
        }>('/orders/bundle', {
          stores: carts.slice(0, 3).map((cart) => ({
            storeId: cart.storeId,
            orderType: inferBundleOrderType(undefined, cart.items[0]?.itemType),
          })),
          addressId: selectedAddressId,
          paymentMethod,
          notes: notes.trim() || undefined,
          idempotencyKey: idempotencyRef.current,
        });
        idempotencyRef.current = null;
        const firstOrder = res.orders?.[0];
        if (
          paymentMethod === 'online' &&
          firstOrder?.id &&
          firstOrder.status === 'payment_pending'
        ) {
          const amountText = quote
            ? formatCurrency(quote.totalAmount, quote.currency ?? 'INR')
            : undefined;
          await initiateOrderPayment(firstOrder.id, firstOrder.orderNumber, amountText);
          return;
        }
        appToast.success('Combo Bundle Placed!', '1 partner assigned across your stops.');
        router.push(firstOrder?.id ? `/orders/${firstOrder.id}` : '/dashboard?tab=orders');
        return;
      }

      if (carts.length > 3) {
        appToast.warning(
          'Max 3 stores',
          'Clear extra store carts so at most 3 stores are bundled.',
        );
        return;
      }

      const primary = carts[0];
      const itemType = primary.items[0]?.itemType ?? 'food';
      const orderType = itemType === 'home_food' ? 'home_food' : itemType;
      const created = await customerApi.post<{ id: string; orderNumber: string; status: string }>(
        '/orders',
        {
          storeId: primary.storeId,
          addressId: selectedAddressId,
          orderType,
          paymentMethod,
          notes: notes.trim() || undefined,
          ...(deliveryTip > 0 ? { deliveryTip } : {}),
          cutleryRequested: !avoidCutlery,
          ...(selectedDeliveryPresets.length > 0
            ? { deliveryInstructions: selectedDeliveryPresets }
            : {}),
          ...(orderForSomeoneElse && recipientName.trim()
            ? { recipientName: recipientName.trim() }
            : {}),
          ...(orderForSomeoneElse && recipientPhone.trim()
            ? { recipientPhone: recipientPhone.trim() }
            : {}),
          ...(offerCode.trim() ? { offerCode: offerCode.trim() } : {}),
          idempotencyKey: idempotencyRef.current,
        },
      );
      idempotencyRef.current = null;

      if (paymentMethod === 'online' && created.status === 'payment_pending') {
        const amountText = quote
          ? formatCurrency(quote.totalAmount, quote.currency ?? 'INR')
          : undefined;
        await initiateOrderPayment(created.id, created.orderNumber, amountText);
        return;
      }

      appToast.success('Order Placed', `Order ${created.orderNumber} confirmed.`);
      router.push(`/orders/${created.id}`);
    } catch (err) {
      appToast.danger(
        'Checkout failed',
        err instanceof Error ? err.message : 'Unable to place order',
      );
    } finally {
      setPlacing(false);
    }
  };

  const fallbackSubtotal = carts.reduce((sum, c) => sum + Number(c.subtotal || 0), 0);

  return (
    <CustomerShell activeNav="checkout">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Checkout</h1>
            <p className="text-xs text-muted">
              Review your cart, confirm delivery address, and place single or multi-store bundle
              orders.
            </p>
          </div>
          <Button size="sm" variant="outline" onPress={() => router.push('/dashboard')}>
            + Continue Shopping
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <AppSpinner label="Loading cart and addresses..." />
          </div>
        ) : error ? (
          <AppErrorState
            title="Could not load checkout"
            message={error}
            onRetry={() => void loadCheckoutState()}
          />
        ) : carts.length === 0 ? (
          <AppEmptyState
            title="Your cart is empty"
            description="Browse nearby restaurants, grocery stores, and home chefs to add items."
            actionLabel="Discover Stores"
            onAction={() => router.push('/dashboard')}
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <MultiCheckoutBanner
                compact
                storeCount={carts.length}
                onAddStore={() => router.push('/dashboard?tab=bundle')}
              />

              {carts.map((cart) => (
                <Card key={cart.cartId} className="rounded-2xl border border-border bg-surface p-2">
                  <Card.Header>
                    <div className="flex w-full items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Card.Title className="text-base font-semibold">
                          {cart.storeName}
                        </Card.Title>
                        <Chip size="sm" variant="soft" color="default">
                          {cart.itemCount} item(s)
                        </Chip>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => router.push(`/stores/${cart.storeId}`)}
                        >
                          Add Items
                        </Button>
                        <Button
                          size="sm"
                          variant="danger-soft"
                          onPress={async () => {
                            await customerApi.delete(`/cart/${cart.storeId}`);
                            await loadCheckoutState();
                          }}
                        >
                          Clear
                        </Button>
                      </div>
                    </div>
                  </Card.Header>
                  <Card.Content>
                    {cart.items.map((item) => (
                      <CartLineItem
                        key={item.id}
                        item={{
                          id: item.id,
                          catalogItemId: item.catalogItemId,
                          name: item.itemName,
                          unitPrice: Number(item.unitPrice),
                          quantity: item.quantity,
                          notes: item.notes,
                        }}
                        onUpdateQuantity={(qty) => void handleUpdateQty(item.id, qty)}
                        onRemove={() => void handleUpdateQty(item.id, 0)}
                      />
                    ))}
                  </Card.Content>
                </Card>
              ))}

              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">Delivery Address</Card.Title>
                </Card.Header>
                <Card.Content>
                  <AddressPicker
                    addresses={addresses.map((a) => ({
                      id: a.id,
                      label: a.label,
                      addressLine1: a.addressLine1,
                      city: a.city,
                      latitude: Number(a.latitude ?? 0),
                      longitude: Number(a.longitude ?? 0),
                      isDefault: Boolean(a.isDefault),
                    }))}
                    selectedId={selectedAddressId}
                    onSelect={setSelectedAddressId}
                    onAddNew={() => router.push('/dashboard?tab=addresses')}
                  />
                </Card.Content>
              </Card>
            </div>

            <div className="space-y-4 lg:col-span-5">
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">Payment &amp; Summary</Card.Title>
                </Card.Header>
                <Card.Content className="space-y-4">
                  <AppSelect
                    label="Payment Method"
                    value={paymentMethod}
                    onChange={(val) => setPaymentMethod(val as 'online' | 'cod' | 'wallet')}
                    options={[
                      { value: 'online', label: 'Online (UPI / Card / NetBanking)' },
                      { value: 'cod', label: 'Cash on Delivery (COD)' },
                      { value: 'wallet', label: 'AllGo Wallet' },
                    ]}
                  />

                  {!isBundle ? (
                    <AppInput
                      name="offerCode"
                      label="Promo / Offer Code"
                      placeholder="Optional store promo code"
                      value={offerCode}
                      onChange={setOfferCode}
                    />
                  ) : null}

                  <div className="space-y-2 rounded-xl border border-border bg-surface-secondary p-3">
                    <p className="text-xs font-semibold text-foreground">
                      Delivery Instruction Presets
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {WEB_DELIVERY_PRESETS.map((preset) => {
                        const selected = selectedDeliveryPresets.includes(preset);
                        return (
                          <Button
                            key={preset}
                            size="sm"
                            variant={selected ? 'primary' : 'outline'}
                            onPress={() =>
                              setSelectedDeliveryPresets((prev) =>
                                prev.includes(preset)
                                  ? prev.filter((item) => item !== preset)
                                  : [...prev, preset],
                              )
                            }
                          >
                            {preset}
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  <AppInput
                    name="notes"
                    label="Delivery Instructions"
                    placeholder="Gate code, ring bell, leave at door..."
                    value={notes}
                    onChange={setNotes}
                  />

                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-border bg-surface-secondary px-3 py-2.5 text-xs">
                    <span className="font-medium text-foreground">
                      Don&apos;t send cutlery, tissues &amp; straws
                    </span>
                    <input
                      type="checkbox"
                      checked={avoidCutlery}
                      onChange={(e) => setAvoidCutlery(e.target.checked)}
                    />
                  </label>

                  {!isBundle ? (
                    <div className="space-y-2 rounded-xl border border-border bg-surface-secondary p-3">
                      <div>
                        <p className="text-xs font-semibold text-foreground">
                          Tip Your Delivery Partner
                        </p>
                        <p className="text-[11px] text-muted">
                          100% of your tip goes directly to your delivery partner
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {WEB_TIP_PRESETS.map((amt) => (
                          <Button
                            key={amt}
                            size="sm"
                            variant={deliveryTip === amt ? 'primary' : 'outline'}
                            onPress={() => setDeliveryTip(amt)}
                          >
                            {amt === 0 ? 'No Tip' : `₹${amt}`}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="space-y-2 rounded-xl border border-border bg-surface-secondary p-3">
                    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground">
                        Ordering for someone else?
                      </span>
                      <input
                        type="checkbox"
                        checked={orderForSomeoneElse}
                        onChange={(e) => setOrderForSomeoneElse(e.target.checked)}
                      />
                    </label>
                    {orderForSomeoneElse ? (
                      <div className="grid gap-2 pt-1 sm:grid-cols-2">
                        <AppInput
                          name="recipientName"
                          label="Receiver Name"
                          placeholder="Full name"
                          value={recipientName}
                          onChange={setRecipientName}
                        />
                        <AppInput
                          name="recipientPhone"
                          label="Receiver Phone"
                          placeholder="+919876543210"
                          value={recipientPhone}
                          onChange={setRecipientPhone}
                        />
                      </div>
                    ) : null}
                  </div>

                  {quoteError ? (
                    <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
                      {quoteError}
                    </p>
                  ) : null}

                  <PriceSummary
                    summary={
                      quote ?? {
                        subtotal: fallbackSubtotal,
                        deliveryFee: 0,
                        taxAmount: 0,
                        discountAmount: 0,
                        totalAmount: fallbackSubtotal,
                      }
                    }
                    rows={[
                      ...((quote?.packagingFee ?? 0) > 0
                        ? [
                            {
                              key: 'packaging',
                              label: 'Restaurant Packaging',
                              amount: Number(quote?.packagingFee ?? 0),
                              tone: 'fee' as const,
                            },
                          ]
                        : []),
                      ...((quote?.platformFee ?? 0) > 0
                        ? [
                            {
                              key: 'platform',
                              label: 'Platform Fee',
                              amount: Number(quote?.platformFee ?? 0),
                              tone: 'fee' as const,
                            },
                          ]
                        : []),
                      ...((quote?.deliveryTip ?? 0) > 0
                        ? [
                            {
                              key: 'tip',
                              label: 'Delivery Partner Tip',
                              amount: Number(quote?.deliveryTip ?? 0),
                              tone: 'fee' as const,
                            },
                          ]
                        : []),
                    ]}
                    currency={quote?.currency ?? 'INR'}
                  />

                  <AppButton
                    variant="primary"
                    className="w-full"
                    isLoading={placing}
                    loadingText="Placing order..."
                    isDisabled={!selectedAddressId || carts.length > 3}
                    onPress={() => void handlePlaceOrder()}
                  >
                    {isBundle ? `Place ${carts.length}-Store Combo Bundle` : 'Place Order'}
                  </AppButton>
                </Card.Content>
              </Card>
            </div>
          </div>
        )}
      </div>

      <PaymentGatewayModal
        open={paymentModal.open}
        title={
          paymentModal.orderNumber
            ? `Pay for Order ${paymentModal.orderNumber}`
            : 'Complete Order Payment'
        }
        provider={paymentModal.provider}
        status={paymentModal.status}
        amountLabel={paymentModal.amountLabel}
        providerTransactionId={paymentModal.providerTransactionId}
        checkoutPayload={paymentModal.checkoutPayload}
        clientSecret={paymentModal.clientSecret}
        message={paymentModal.message}
        onCheckStatus={
          paymentModal.orderId ? () => checkOrderPaymentStatus(paymentModal.orderId!) : undefined
        }
        onRetry={
          paymentModal.orderId
            ? () =>
                void initiateOrderPayment(
                  paymentModal.orderId!,
                  paymentModal.orderNumber,
                  paymentModal.amountLabel,
                )
            : undefined
        }
        primaryActionLabel={paymentModal.status === 'success' ? 'Track Order' : 'View Order'}
        onPrimaryAction={() => {
          const targetId = paymentModal.orderId;
          setPaymentModal((prev) => ({ ...prev, open: false }));
          if (targetId) router.push(`/orders/${targetId}`);
        }}
        onClose={() => {
          const targetId = paymentModal.orderId;
          setPaymentModal((prev) => ({ ...prev, open: false }));
          if (targetId) router.push(`/orders/${targetId}`);
        }}
      />
    </CustomerShell>
  );
}
