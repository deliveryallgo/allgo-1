import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { ORDER_TYPES } from '@org/constants';
import { Button, Input, PressableFeedback } from 'heroui-native';
import {
  AddressPicker,
  AppEmptyState,
  BottomSheet,
  BundlePromoBanner,
  PriceSummary,
  SegmentedControl,
  formatPaiseAsInr,
  mobileAppName,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface CustomerAddressSummary {
  id: string;
  label: string;
  addressLine1: string;
  city: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
}

interface OrderQuoteResponse {
  storeId: string;
  distanceKm: number;
  subtotal: number;
  deliveryFee: number;
  platformFee: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  lines: Array<{ label: string; amount: number }>;
  appliedOfferCode: string | null;
  currency: string;
}

interface WalletMineResponse {
  balancePaise: number;
  currency: string;
}

type CheckoutPaymentMethod = 'online' | 'wallet' | 'cod';
type OnlinePaymentChannel = 'upi' | 'card' | 'netbanking';
type DeliveryTimeOption = 'asap' | 'scheduled';

interface StoreOfferSummary {
  id: string;
  title: string;
  code: string | null;
  discountType: string;
  discountValue: string;
  minOrderAmount: string | null;
}

interface OnlinePaymentSheetState {
  visible: boolean;
  orderId: string | null;
  status: 'initiating' | 'pending' | 'success' | 'failed';
  message: string;
  providerTransactionId?: string | null;
}

const ONLINE_CHANNELS: Array<{
  value: OnlinePaymentChannel;
  label: string;
  description: string;
}> = [
  { value: 'upi', label: 'UPI', description: 'GPay, PhonePe, Paytm or any UPI ID' },
  { value: 'card', label: 'Card', description: 'Credit or Debit card (Visa, Mastercard, RuPay)' },
  { value: 'netbanking', label: 'Netbanking', description: 'All major Indian banks' },
];

export default function CustomerCheckoutScreen() {
  const { offerCode: initialOfferCode } = useLocalSearchParams<{ offerCode?: string }>();
  const { showToast } = useToast();
  const {
    activeCart,
    appliedOfferByStore,
    setAppliedOfferCode,
    clearAppliedOfferCode,
    clearCachedStoreCart,
    runWithStoreOrderLock,
  } = useSession();
  const cartItems = activeCart?.items ?? [];
  const cartMerchantId = activeCart?.storeId ?? null;
  const appliedOffer = cartMerchantId ? (appliedOfferByStore[cartMerchantId] ?? null) : null;

  const [addresses, setAddresses] = useState<CustomerAddressSummary[]>([]);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<CheckoutPaymentMethod>('online');
  const [onlineChannel, setOnlineChannel] = useState<OnlinePaymentChannel>('upi');
  const [onlineChannelSheetOpen, setOnlineChannelSheetOpen] = useState(false);
  const [deliveryTimeOption, setDeliveryTimeOption] = useState<DeliveryTimeOption>('asap');
  const [scheduledTimeNote, setScheduledTimeNote] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [offersSheetOpen, setOffersSheetOpen] = useState(false);
  const [storeOffers, setStoreOffers] = useState<StoreOfferSummary[]>([]);
  const [offersLoading, setOffersLoading] = useState(false);
  const [offersError, setOffersError] = useState<string | null>(null);
  const [confirmSheetOpen, setConfirmSheetOpen] = useState(false);
  const [paymentSheet, setPaymentSheet] = useState<OnlinePaymentSheetState>({
    visible: false,
    orderId: null,
    status: 'initiating',
    message: '',
  });
  const [walletBalancePaise, setWalletBalancePaise] = useState<number | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [offerCode, setOfferCode] = useState(appliedOffer ?? initialOfferCode ?? '');
  const [quote, setQuote] = useState<OrderQuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const seededParamForStoreRef = useRef<string | null>(null);
  const quoteSeqRef = useRef(0);
  const lastQuoteSigRef = useRef<string | null>(null);
  const idempotencyKeyRef = useRef<string>(
    `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );

  const derivedOrderType = cartItems[0]?.itemType ?? ORDER_TYPES.FOOD;

  useEffect(() => {
    if (!cartMerchantId) return;
    if (seededParamForStoreRef.current === cartMerchantId) return;
    seededParamForStoreRef.current = cartMerchantId;
    if (initialOfferCode?.trim() && !(cartMerchantId in appliedOfferByStore)) {
      setAppliedOfferCode(cartMerchantId, initialOfferCode.trim());
    }
  }, [cartMerchantId, initialOfferCode, appliedOfferByStore, setAppliedOfferCode]);

  useEffect(() => {
    setOfferCode(appliedOffer ?? '');
  }, [cartMerchantId, appliedOffer]);

  const loadAddressesAndWallet = useCallback(async () => {
    setAddressError(null);
    setWalletError(null);
    const [addressResult, walletResult] = await Promise.allSettled([
      mobileCustomerApi.request<CustomerAddressSummary[]>('/customers/addresses'),
      mobileCustomerApi.request<WalletMineResponse>('/wallet/mine'),
    ]);

    if (addressResult.status === 'fulfilled') {
      const list = addressResult.value;
      setAddresses(list);
      const preferred = list.find((a) => a.isDefault) ?? list[0];
      if (preferred) {
        setSelectedAddressId((prev) =>
          prev && list.some((a) => a.id === prev) ? prev : preferred.id,
        );
      } else {
        setSelectedAddressId(null);
      }
    } else {
      const reason = addressResult.reason;
      setAddressError(
        reason instanceof Error ? reason.message : 'Unable to load delivery addresses',
      );
    }

    if (walletResult.status === 'fulfilled') {
      setWalletBalancePaise(walletResult.value.balancePaise);
    } else {
      const reason = walletResult.reason;
      setWalletError(
        reason instanceof Error ? reason.message : 'Unable to check wallet balance',
      );
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void loadAddressesAndWallet().finally(() => setLoading(false));
  }, [loadAddressesAndWallet]);

  const quoteSignature =
    selectedAddressId && cartMerchantId && cartItems.length > 0
      ? JSON.stringify({
          storeId: cartMerchantId,
          addressId: selectedAddressId,
          offerCode: appliedOffer ?? null,
          items: cartItems.map((i) => ({
            id: i.catalogItemId,
            variantId: i.variantId ?? null,
            quantity: i.quantity,
          })),
        })
      : null;

  const fetchQuote = useCallback(
    async (addressId: string, promo?: string, force = false) => {
      if (!cartMerchantId || cartItems.length === 0) {
        lastQuoteSigRef.current = null;
        setQuote(null);
        setQuoteError(null);
        return;
      }
      const sig = JSON.stringify({
        storeId: cartMerchantId,
        addressId,
        offerCode: promo?.trim() || null,
        items: cartItems.map((i) => ({
          id: i.catalogItemId,
          variantId: i.variantId ?? null,
          quantity: i.quantity,
        })),
      });
      if (!force && lastQuoteSigRef.current === sig) return;
      lastQuoteSigRef.current = sig;
      const reqId = ++quoteSeqRef.current;
      setQuoting(true);
      setQuoteError(null);
      try {
        const res = await mobileCustomerApi.request<OrderQuoteResponse>('/orders/quote', {
          method: 'POST',
          body: JSON.stringify({
            storeId: cartMerchantId,
            addressId,
            ...(promo?.trim() ? { offerCode: promo.trim() } : {}),
          }),
        });
        if (reqId !== quoteSeqRef.current) return;
        setQuote(res);
        setQuoteError(null);
        if (res.appliedOfferCode) {
          setAppliedOfferCode(cartMerchantId, res.appliedOfferCode);
        } else if (promo?.trim()) {
          clearAppliedOfferCode(cartMerchantId);
        }
        if (promo?.trim() && res.appliedOfferCode) {
          showToast({
            title: 'Promo applied',
            description: `Saved ₹${res.discountAmount.toFixed(2)} with ${res.appliedOfferCode}`,
            tone: 'success',
          });
        }
      } catch (err) {
        if (reqId !== quoteSeqRef.current) return;
        lastQuoteSigRef.current = null;
        if (promo?.trim()) {
          clearAppliedOfferCode(cartMerchantId);
          showToast({
            title: 'Invalid offer code',
            description: err instanceof Error ? err.message : 'Unable to apply promo code',
            tone: 'warning',
          });
        } else {
          setQuote(null);
          setQuoteError(err instanceof Error ? err.message : 'Unable to calculate order quote');
        }
      } finally {
        if (reqId === quoteSeqRef.current) {
          setQuoting(false);
        }
      }
    },
    [cartItems, cartMerchantId, clearAppliedOfferCode, setAppliedOfferCode, showToast],
  );

  useEffect(() => {
    if (selectedAddressId && cartMerchantId && cartItems.length > 0 && quoteSignature) {
      void fetchQuote(selectedAddressId, appliedOffer ?? undefined, false);
    }
  }, [
    selectedAddressId,
    cartMerchantId,
    cartItems.length,
    quoteSignature,
    fetchQuote,
    appliedOffer,
  ]);

  const loadStoreOffers = useCallback(async () => {
    if (!cartMerchantId) return;
    setOffersLoading(true);
    setOffersError(null);
    try {
      const list = await mobileCustomerApi.request<StoreOfferSummary[]>(
        `/stores/${cartMerchantId}/offers`,
      );
      setStoreOffers(list);
    } catch (err) {
      setOffersError(err instanceof Error ? err.message : 'Unable to load store offers');
    } finally {
      setOffersLoading(false);
    }
  }, [cartMerchantId]);

  const initiateOnlinePayment = useCallback(
    async (orderId: string) => {
      const channelLabel =
        ONLINE_CHANNELS.find((c) => c.value === onlineChannel)?.label ?? 'Online';
      setPaymentSheet({
        visible: true,
        orderId,
        status: 'initiating',
        message: `Initiating ${channelLabel} payment with gateway...`,
      });
      try {
        const payRes = await mobileCustomerApi.request<{
          status?: string;
          providerTransactionId?: string;
        }>(`/orders/${encodeURIComponent(orderId)}/payment/initiate`, { method: 'POST' });

        if (payRes.status === 'captured') {
          if (cartMerchantId) {
            clearCachedStoreCart(cartMerchantId);
            clearAppliedOfferCode(cartMerchantId);
          }
          setPaymentSheet({
            visible: true,
            orderId,
            status: 'success',
            message: `${channelLabel} payment confirmed! Your order is now confirmed.`,
            providerTransactionId: payRes.providerTransactionId ?? null,
          });
        } else {
          setPaymentSheet({
            visible: true,
            orderId,
            status: 'pending',
            message: `Payment status is "${payRes.status ?? 'pending'}". You can retry or complete it from the order screen.`,
            providerTransactionId: payRes.providerTransactionId ?? null,
          });
        }
      } catch (payErr) {
        setPaymentSheet({
          visible: true,
          orderId,
          status: 'failed',
          message:
            payErr instanceof Error
              ? payErr.message
              : 'Payment initiation failed. Please retry or complete payment from your order screen.',
        });
      }
    },
    [cartMerchantId, clearAppliedOfferCode, clearCachedStoreCart, onlineChannel],
  );

  const selectedAddress = addresses.find((a) => a.id === selectedAddressId) ?? null;
  const selectedOnlineChannelMeta =
    ONLINE_CHANNELS.find((c) => c.value === onlineChannel) ?? ONLINE_CHANNELS[0];

  const buildOrderNotes = (): string | undefined => {
    const parts: string[] = [];
    if (deliveryTimeOption === 'scheduled') {
      const windowNote = scheduledTimeNote.trim();
      parts.push(windowNote ? `Scheduled delivery: ${windowNote}` : 'Scheduled delivery');
    } else {
      parts.push('Delivery: ASAP');
    }
    if (deliveryInstructions.trim()) {
      parts.push(`Instructions: ${deliveryInstructions.trim()}`);
    }
    const combined = parts.join(' | ').trim();
    return combined ? combined.slice(0, 500) : undefined;
  };

  const handleConfirmPlaceOrder = async () => {
    if (!selectedAddressId || !cartMerchantId || !quote) return;
    setConfirmSheetOpen(false);
    setSubmitting(true);
    try {
      const promoToUse = appliedOffer ?? undefined;
      const orderNotes = buildOrderNotes();
      const outcome = await runWithStoreOrderLock([cartMerchantId], async () => {
        const created = await mobileCustomerApi.request<
          | { order: { id: string; status?: string; totalAmount?: string } }
          | { id: string; status?: string; totalAmount?: string }
        >('/orders', {
          method: 'POST',
          body: JSON.stringify({
            storeId: cartMerchantId,
            addressId: selectedAddressId,
            orderType: derivedOrderType,
            paymentMethod,
            expectedTotalAmount: quote.totalAmount,
            ...(promoToUse ? { offerCode: promoToUse } : {}),
            ...(orderNotes ? { notes: orderNotes } : {}),
            idempotencyKey: idempotencyKeyRef.current,
          }),
        });
        const createdOrderId = 'order' in created ? created.order.id : created.id;
        const finalStatus = 'order' in created ? created.order.status : created.status;
        const serverTotal =
          'order' in created ? created.order.totalAmount : created.totalAmount;

        if (finalStatus === 'confirmed') {
          clearCachedStoreCart(cartMerchantId);
          clearAppliedOfferCode(cartMerchantId);
        }
        return { createdOrderId, finalStatus, serverTotal };
      });

      if (
        outcome.serverTotal &&
        Number.parseFloat(outcome.serverTotal) !== quote.totalAmount
      ) {
        showToast({
          title: 'Price updated at checkout',
          description: `Authoritative total: ₹${outcome.serverTotal}`,
          tone: 'warning',
        });
      }

      if (paymentMethod === 'online' && outcome.finalStatus === 'payment_pending') {
        await initiateOnlinePayment(outcome.createdOrderId);
        return;
      }

      if (outcome.finalStatus === 'confirmed') {
        showToast({ title: 'Order confirmed', tone: 'success' });
      } else {
        showToast({
          title: 'Order awaiting payment',
          description: 'Complete payment on the order screen to confirm.',
          tone: 'warning',
        });
      }
      router.replace(`/orders/${outcome.createdOrderId}`);
    } catch (err) {
      const apiErr = err as {
        code?: string;
        statusCode?: number;
        details?: { code?: string; quote?: OrderQuoteResponse };
      };
      if (
        apiErr?.statusCode === 409 ||
        apiErr?.code === 'PRICE_CHANGED' ||
        apiErr?.details?.code === 'PRICE_CHANGED'
      ) {
        if (apiErr.details?.quote) {
          setQuote(apiErr.details.quote);
        } else if (selectedAddressId) {
          void fetchQuote(selectedAddressId, appliedOffer ?? undefined, true);
        }
        idempotencyKeyRef.current = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        showToast({
          title: 'Price updated',
          description: 'Review the updated total and tap Place Order again to confirm.',
          tone: 'warning',
        });
        return;
      }
      showToast({
        title: 'Order failed',
        description: err instanceof Error ? err.message : 'Unable to place order',
        tone: 'danger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (addressError && addresses.length === 0) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unable to load delivery addresses"
          description={addressError}
          action={
            <Button
              className="rounded-full"
              onPress={() => {
                setLoading(true);
                void loadAddressesAndWallet().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  if (cartItems.length === 0) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Nothing to checkout"
          description="Add items to your cart before placing an order."
          action={
            <Button className="rounded-full" onPress={() => router.replace('/')}>
              <Button.Label>Back to Home</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  const requiredPaise = quote ? Math.round(quote.totalAmount * 100) : 0;
  const walletInsufficient =
    paymentMethod === 'wallet' &&
    walletBalancePaise !== null &&
    quote !== null &&
    walletBalancePaise < requiredPaise;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadAddressesAndWallet();
            if (selectedAddressId) {
              await fetchQuote(selectedAddressId, appliedOffer ?? undefined, true);
            }
            setRefreshing(false);
          }}
        />
      }
    >
      <Text className="text-lg font-semibold text-foreground">Delivery Address</Text>
      {addressError ? (
        <View className="gap-2 rounded-2xl border border-danger/40 bg-surface p-3.5">
          <Text className="text-xs text-danger">{addressError}</Text>
          <Button
            size="sm"
            variant="secondary"
            className="self-start rounded-full"
            onPress={() => void loadAddressesAndWallet()}
          >
            <Button.Label>Retry Addresses</Button.Label>
          </Button>
        </View>
      ) : null}
      <AddressPicker
        addresses={addresses}
        selectedId={selectedAddressId ?? undefined}
        onSelect={setSelectedAddressId}
        onAddNew={() => router.push('/addresses')}
      />

      <View className="gap-2">
        <Text className="text-lg font-semibold text-foreground">Payment Method</Text>
        <SegmentedControl
          value={paymentMethod}
          onChange={(v) => setPaymentMethod(v as CheckoutPaymentMethod)}
          options={[
            { value: 'online', label: 'Online' },
            { value: 'wallet', label: 'Wallet' },
            { value: 'cod', label: 'Cash (COD)' },
          ]}
        />
        {paymentMethod === 'online' ? (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Select online payment method"
            onPress={() => setOnlineChannelSheetOpen(true)}
            className="flex-row items-center justify-between rounded-2xl border border-border bg-surface p-3.5"
          >
            <View className="flex-1 gap-0.5 pr-3">
              <Text className="text-xs font-medium text-muted">Online Payment Option</Text>
              <Text className="text-sm font-bold text-foreground">
                {selectedOnlineChannelMeta.label}
              </Text>
              <Text className="text-xs text-muted">{selectedOnlineChannelMeta.description}</Text>
            </View>
            <Text className="text-xs font-bold text-accent">Change</Text>
          </PressableFeedback>
        ) : null}
        {paymentMethod === 'wallet' ? (
          <View className="rounded-2xl border border-border bg-surface p-3">
            {walletBalancePaise !== null ? (
              <View className="gap-1">
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs font-medium text-muted">
                    {mobileAppName} Wallet Balance
                  </Text>
                  <Text className="text-sm font-extrabold text-accent">
                    {formatPaiseAsInr(walletBalancePaise)}
                  </Text>
                </View>
                {walletInsufficient ? (
                  <Text className="text-xs font-semibold text-danger">
                    Insufficient wallet balance for this order. Choose Online or Cash (COD).
                  </Text>
                ) : null}
              </View>
            ) : (
              <View className="flex-row items-center justify-between gap-2">
                <Text className="flex-1 text-xs text-danger">
                  {walletError ?? 'Wallet balance unavailable'}
                </Text>
                <Button
                  size="sm"
                  variant="secondary"
                  className="rounded-full"
                  onPress={() => void loadAddressesAndWallet()}
                >
                  <Button.Label>Retry</Button.Label>
                </Button>
              </View>
            )}
          </View>
        ) : null}
      </View>

      <View className="gap-2">
        <Text className="text-lg font-semibold text-foreground">Delivery Timing & Notes</Text>
        <SegmentedControl
          value={deliveryTimeOption}
          onChange={(v) => setDeliveryTimeOption(v as DeliveryTimeOption)}
          options={[
            { value: 'asap', label: 'ASAP Delivery' },
            { value: 'scheduled', label: 'Scheduled Note' },
          ]}
        />
        {deliveryTimeOption === 'scheduled' ? (
          <Input
            value={scheduledTimeNote}
            onChangeText={setScheduledTimeNote}
            placeholder="Preferred window (e.g. Today 7:00 PM - 7:30 PM)"
            maxLength={120}
          />
        ) : null}
        <Input
          value={deliveryInstructions}
          onChangeText={setDeliveryInstructions}
          placeholder="Delivery instructions (e.g. Leave at door, call on arrival)"
          maxLength={300}
        />
      </View>

      <View className="gap-2">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-lg font-semibold text-foreground">Offer Code</Text>
          <Button
            size="sm"
            variant="ghost"
            onPress={() => {
              setOffersSheetOpen(true);
              void loadStoreOffers();
            }}
          >
            <Button.Label>View Store Offers</Button.Label>
          </Button>
        </View>
        <View className="flex-row items-center gap-2">
          <Input
            className="flex-1"
            value={offerCode}
            onChangeText={setOfferCode}
            placeholder="Enter promo code (optional)"
            autoCapitalize="characters"
          />
          <Button
            size="sm"
            variant="secondary"
            className="rounded-full"
            isDisabled={quoting || !selectedAddressId || !offerCode.trim()}
            onPress={() => {
              if (selectedAddressId) {
                void fetchQuote(selectedAddressId, offerCode.trim(), true);
              }
            }}
          >
            <Button.Label>{quoting ? '...' : 'Apply'}</Button.Label>
          </Button>
        </View>
        {appliedOffer && cartMerchantId ? (
          <View className="flex-row items-center justify-between rounded-2xl border border-accent/30 bg-accent/10 px-3.5 py-2">
            <Text className="text-xs font-semibold text-accent">Applied: {appliedOffer}</Text>
            <Button
              size="sm"
              variant="ghost"
              isDisabled={quoting}
              onPress={() => {
                clearAppliedOfferCode(cartMerchantId);
                setOfferCode('');
                lastQuoteSigRef.current = null;
                if (selectedAddressId) {
                  void fetchQuote(selectedAddressId, undefined, true);
                }
              }}
            >
              <Button.Label>Remove</Button.Label>
            </Button>
          </View>
        ) : null}
      </View>

      <BundlePromoBanner
        badgeLabel="GROCERY + FOOD MULTI-CHECKOUT • 1 FEE"
        title={
          derivedOrderType === ORDER_TYPES.GROCERY
            ? 'Add Restaurant Food in the Same Delivery'
            : 'Add Instamart Groceries in the Same Delivery'
        }
        description="Combine 2–3 nearby Food or Grocery stores in one delivery with 1 shared fee (offer codes & Parcel/Ride excluded)."
        ctaLabel={submitting ? 'Opening Multi-Checkout...' : '+ Add Store & Multi-Checkout →'}
        onPress={() => {
          if (submitting || !cartMerchantId) return;
          showToast({
            title: 'Cart ready for Multi-Checkout',
            description: 'Add a 2nd store to unlock 1 shared delivery fee.',
            tone: 'success',
          });
          router.push('/bundle');
        }}
      />

      {quoting ? (
        <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-surface p-4">
          <ActivityIndicator size="small" />
          <Text className="text-xs text-muted">Calculating authoritative quote...</Text>
        </View>
      ) : quoteError ? (
        <View className="gap-2 rounded-2xl border border-danger/40 bg-surface p-4">
          <Text className="text-xs text-danger">{quoteError}</Text>
          {selectedAddressId ? (
            <Button
              size="sm"
              variant="secondary"
              className="self-start rounded-full"
              onPress={() => void fetchQuote(selectedAddressId, appliedOffer ?? undefined, true)}
            >
              <Button.Label>Retry Quote</Button.Label>
            </Button>
          ) : null}
        </View>
      ) : quote ? (
        <PriceSummary
          summary={{
            subtotal: quote.subtotal,
            deliveryFee: quote.deliveryFee,
            taxAmount: quote.taxAmount,
            discountAmount: quote.discountAmount,
            totalAmount: quote.totalAmount,
          }}
          lines={quote.lines}
          currency={quote.currency}
        />
      ) : null}

      <Button
        className="rounded-full"
        isDisabled={
          submitting ||
          quoting ||
          !quote ||
          !!quoteError ||
          !selectedAddressId ||
          walletInsufficient
        }
        onPress={() => {
          if (!selectedAddressId || !cartMerchantId || !quote) return;
          setConfirmSheetOpen(true);
        }}
      >
        <Button.Label>{submitting ? 'Placing Order...' : 'Place Order'}</Button.Label>
      </Button>

      <BottomSheet
        visible={onlineChannelSheetOpen}
        title="Select Online Payment Method"
        onClose={() => setOnlineChannelSheetOpen(false)}
      >
        <View className="gap-2.5">
          {ONLINE_CHANNELS.map((channel) => {
            const selected = channel.value === onlineChannel;
            return (
              <PressableFeedback
                key={channel.value}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setOnlineChannel(channel.value);
                  setOnlineChannelSheetOpen(false);
                }}
                className={`rounded-2xl border p-3.5 ${
                  selected ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                }`}
              >
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-bold text-foreground">{channel.label}</Text>
                  {selected ? (
                    <Text className="text-xs font-bold text-accent">Selected</Text>
                  ) : null}
                </View>
                <Text className="mt-0.5 text-xs text-muted">{channel.description}</Text>
              </PressableFeedback>
            );
          })}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={offersSheetOpen}
        title="Store Offers"
        onClose={() => setOffersSheetOpen(false)}
      >
        <View className="gap-3">
          {offersLoading ? (
            <View className="items-center py-6">
              <ActivityIndicator />
              <Text className="mt-2 text-xs text-muted">Loading available offers...</Text>
            </View>
          ) : offersError ? (
            <View className="gap-2 rounded-2xl border border-danger/30 bg-surface p-3.5">
              <Text className="text-xs text-danger">{offersError}</Text>
              <Button
                size="sm"
                variant="secondary"
                className="self-start rounded-full"
                onPress={() => void loadStoreOffers()}
              >
                <Button.Label>Retry</Button.Label>
              </Button>
            </View>
          ) : storeOffers.length === 0 ? (
            <Text className="py-4 text-center text-sm text-muted">
              No active store offers right now.
            </Text>
          ) : (
            <View className="gap-2.5">
              {storeOffers.map((offer) => (
                <View
                  key={offer.id}
                  className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3.5"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="text-sm font-bold text-foreground">{offer.title}</Text>
                    <Text className="text-xs text-muted">
                      {offer.discountType === 'percentage'
                        ? `${offer.discountValue}% off`
                        : `₹${offer.discountValue} off`}
                      {offer.minOrderAmount ? ` · Min ₹${offer.minOrderAmount}` : ''}
                    </Text>
                    {offer.code ? (
                      <Text className="mt-0.5 text-xs font-bold text-accent">{offer.code}</Text>
                    ) : null}
                  </View>
                  {offer.code ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="rounded-full"
                      isDisabled={!selectedAddressId || quoting}
                      onPress={() => {
                        const code = offer.code!;
                        setOfferCode(code);
                        setOffersSheetOpen(false);
                        if (selectedAddressId) {
                          void fetchQuote(selectedAddressId, code, true);
                        }
                      }}
                    >
                      <Button.Label>Apply</Button.Label>
                    </Button>
                  ) : null}
                </View>
              ))}
            </View>
          )}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={confirmSheetOpen}
        title="Confirm Your Order"
        onClose={() => {
          if (!submitting) setConfirmSheetOpen(false);
        }}
      >
        <View className="gap-3">
          <View className="gap-2 rounded-2xl border border-border bg-surface p-3.5">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-medium text-muted">Deliver to</Text>
              <Text className="text-xs font-bold text-foreground">
                {selectedAddress?.label ?? 'Selected Address'}
              </Text>
            </View>
            {selectedAddress ? (
              <Text className="text-xs text-muted" numberOfLines={2}>
                {selectedAddress.addressLine1}, {selectedAddress.city}
              </Text>
            ) : null}
            <View className="flex-row items-center justify-between pt-1">
              <Text className="text-xs font-medium text-muted">Payment</Text>
              <Text className="text-xs font-bold text-foreground">
                {paymentMethod === 'online'
                  ? `Online (${selectedOnlineChannelMeta.label})`
                  : paymentMethod === 'wallet'
                    ? `${mobileAppName} Wallet`
                    : 'Cash on Delivery'}
              </Text>
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-medium text-muted">Timing</Text>
              <Text className="text-xs font-semibold text-foreground">
                {deliveryTimeOption === 'scheduled'
                  ? scheduledTimeNote.trim() || 'Scheduled'
                  : 'ASAP'}
              </Text>
            </View>
            {deliveryInstructions.trim() ? (
              <Text className="text-xs text-muted" numberOfLines={2}>
                Note: {deliveryInstructions.trim()}
              </Text>
            ) : null}
            {quote ? (
              <View className="mt-1 flex-row items-center justify-between border-t border-separator pt-2">
                <Text className="text-sm font-bold text-foreground">Total Payable</Text>
                <Text className="text-base font-extrabold text-accent tabular-nums">
                  ₹{quote.totalAmount.toFixed(2)}
                </Text>
              </View>
            ) : null}
          </View>

          <View className="flex-row gap-2.5">
            <Button
              variant="secondary"
              className="flex-1 rounded-full"
              isDisabled={submitting}
              onPress={() => setConfirmSheetOpen(false)}
            >
              <Button.Label>Cancel</Button.Label>
            </Button>
            <Button
              className="flex-1 rounded-full"
              isDisabled={submitting}
              onPress={() => void handleConfirmPlaceOrder()}
            >
              <Button.Label>{submitting ? 'Submitting...' : 'Confirm & Pay'}</Button.Label>
            </Button>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={paymentSheet.visible}
        title="Online Payment"
        onClose={() => {
          if (paymentSheet.status === 'initiating') return;
          const targetId = paymentSheet.orderId;
          setPaymentSheet((prev) => ({ ...prev, visible: false }));
          if (targetId) router.replace(`/orders/${targetId}`);
        }}
      >
        <View className="gap-3.5">
          <View className="gap-2 rounded-2xl border border-border bg-surface p-4">
            {paymentSheet.status === 'initiating' ? (
              <View className="items-center gap-2 py-2">
                <ActivityIndicator size="large" />
                <Text className="text-center text-sm font-semibold text-foreground">
                  {paymentSheet.message}
                </Text>
              </View>
            ) : (
              <View className="gap-1.5">
                <Text
                  className={`text-sm font-bold ${
                    paymentSheet.status === 'success'
                      ? 'text-success'
                      : paymentSheet.status === 'failed'
                        ? 'text-danger'
                        : 'text-warning'
                  }`}
                >
                  {paymentSheet.status === 'success'
                    ? 'Payment Confirmed'
                    : paymentSheet.status === 'failed'
                      ? 'Payment Failed'
                      : 'Payment Pending'}
                </Text>
                <Text className="text-xs leading-5 text-muted">{paymentSheet.message}</Text>
                {paymentSheet.providerTransactionId ? (
                  <Text className="text-[11px] text-muted">
                    Ref: {paymentSheet.providerTransactionId}
                  </Text>
                ) : null}
              </View>
            )}
          </View>

          {paymentSheet.status !== 'initiating' && paymentSheet.orderId ? (
            <View className="gap-2">
              {paymentSheet.status !== 'success' ? (
                <Button
                  className="rounded-full"
                  onPress={() => {
                    if (paymentSheet.orderId) {
                      void initiateOnlinePayment(paymentSheet.orderId);
                    }
                  }}
                >
                  <Button.Label>Retry Payment</Button.Label>
                </Button>
              ) : null}
              <Button
                variant={paymentSheet.status === 'success' ? 'primary' : 'secondary'}
                className="rounded-full"
                onPress={() => {
                  const targetId = paymentSheet.orderId;
                  setPaymentSheet((prev) => ({ ...prev, visible: false }));
                  if (targetId) router.replace(`/orders/${targetId}`);
                }}
              >
                <Button.Label>
                  {paymentSheet.status === 'success'
                    ? 'Track Order'
                    : 'Continue to Order Screen'}
                </Button.Label>
              </Button>
            </View>
          ) : null}
        </View>
      </BottomSheet>
    </ScrollView>
  );
}
