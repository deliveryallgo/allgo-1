import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { ORDER_TYPES } from '@org/constants';
import { Button, Input } from 'heroui-native';
import {
  AddressPicker,
  AppEmptyState,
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
            <Button className="rounded-full" onPress={() => router.replace('/(protected)/(tabs)/home')}>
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
        <Text className="text-lg font-semibold text-foreground">Offer Code</Text>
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
        description="Save your current cart and add 1–2 more nearby stores to check out together with one shared delivery fee."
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
        onPress={async () => {
          if (!selectedAddressId || !cartMerchantId || !quote) return;
          setSubmitting(true);
          try {
            const promoToUse = appliedOffer ?? undefined;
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
                  idempotencyKey: idempotencyKeyRef.current,
                }),
              });
              const createdOrderId = 'order' in created ? created.order.id : created.id;
              let finalStatus = 'order' in created ? created.order.status : created.status;
              const serverTotal =
                'order' in created ? created.order.totalAmount : created.totalAmount;

              if (finalStatus === 'payment_pending' && paymentMethod === 'online') {
                try {
                  const payRes = await mobileCustomerApi.request<{ status?: string }>(
                    `/orders/${createdOrderId}/payment/initiate`,
                    { method: 'POST' },
                  );
                  if (payRes.status === 'captured') {
                    finalStatus = 'confirmed';
                  }
                } catch (payErr) {
                  showToast({
                    title: 'Payment pending',
                    description:
                      payErr instanceof Error
                        ? payErr.message
                        : 'Complete payment from your order screen.',
                    tone: 'warning',
                  });
                }
              }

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
            } else if (outcome.finalStatus === 'confirmed') {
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
        }}
      >
        <Button.Label>{submitting ? 'Placing Order...' : 'Place Order'}</Button.Label>
      </Button>
    </ScrollView>
  );
}
