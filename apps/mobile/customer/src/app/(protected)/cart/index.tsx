import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  Alert,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { ArrowLeft01Icon, Location01Icon } from '@hugeicons/core-free-icons';
import { Button, Input, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import {
  AppEmptyState,
  BundlePromoBanner,
  CartLineItem,
  PriceSummary,
  SkeletonCard,
  paiseToRupees,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface CartQuote {
  subtotal: number;
  deliveryFee: number;
  platformFee: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  lines: Array<{ label: string; amount: number }>;
  appliedOfferCode: string | null;
}

interface AddressSummary {
  id: string;
  label: string;
  addressLine1: string;
  city: string;
  isDefault: boolean;
}

export default function CustomerCartScreen() {
  const { showToast } = useToast();
  const [accent, foreground] = useThemeColor(['accent', 'foreground']);
  const {
    cartsByStore,
    activeCart,
    appliedOfferByStore,
    cartLoading,
    cartError,
    loadAllCarts,
    setActiveCartStore,
    setAppliedOfferCode,
    clearAppliedOfferCode,
    updateLineQuantity,
    removeLineItem,
    clearStoreCart,
  } = useSession();
  const [refreshing, setRefreshing] = useState(false);
  const [selectedAddress, setSelectedAddress] = useState<AddressSummary | null>(null);
  const [addressLoading, setAddressLoading] = useState(true);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [offerCode, setOfferCode] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [clearingCart, setClearingCart] = useState(false);
  const [quoteVersion, setQuoteVersion] = useState(0);

  const storeCarts = Object.values(cartsByStore);
  const activeStoreId = activeCart?.storeId ?? null;
  const cartItems = activeCart?.items ?? [];
  const addressId = selectedAddress?.id ?? null;
  const appliedCoupon = activeStoreId ? (appliedOfferByStore[activeStoreId] ?? null) : null;

  const quoteSignature = useMemo(
    () =>
      JSON.stringify({
        storeId: activeStoreId,
        addressId,
        items: cartItems.map((item) => [item.catalogItemId, item.variantId ?? null, item.quantity]),
      }),
    [activeStoreId, addressId, cartItems],
  );

  useEffect(() => {
    setOfferCode(appliedCoupon ?? '');
  }, [activeStoreId, appliedCoupon]);

  useEffect(() => {
    void loadAllCarts().catch(() => undefined);
  }, [loadAllCarts]);

  const loadDefaultAddress = useCallback(async (): Promise<string | null> => {
    setAddressLoading(true);
    setAddressError(null);
    try {
      const addresses = await mobileCustomerApi.request<AddressSummary[]>('/customers/addresses');
      const preferred = addresses.find((address) => address.isDefault) ?? addresses[0] ?? null;
      setSelectedAddress(preferred);
      return preferred?.id ?? null;
    } catch (error: unknown) {
      setAddressError(error instanceof Error ? error.message : 'Unable to load address');
      return null;
    } finally {
      setAddressLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDefaultAddress();
  }, [loadDefaultAddress]);

  useEffect(() => {
    if (!activeStoreId || !addressId || cartItems.length === 0) {
      setQuote(null);
      return;
    }
    let active = true;
    const runQuote = async () => {
      setQuoting(true);
      setQuoteError(null);
      try {
        const result = await mobileCustomerApi.request<CartQuote>('/orders/quote', {
          method: 'POST',
          body: JSON.stringify({
            storeId: activeStoreId,
            addressId,
            ...(appliedCoupon ? { offerCode: appliedCoupon } : {}),
          }),
        });
        if (active) setQuote(result);
      } catch (error: unknown) {
        if (active) {
          setQuote(null);
          setQuoteError(error instanceof Error ? error.message : 'Unable to calculate cart quote');
        }
      } finally {
        if (active) setQuoting(false);
      }
    };
    void runQuote();
    return () => {
      active = false;
    };
  }, [quoteSignature, quoteVersion, activeStoreId, addressId, cartItems.length, appliedCoupon]);

  if (cartLoading && storeCarts.length === 0) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={3} />
        <SkeletonCard lines={2} />
      </ScrollView>
    );
  }

  if (cartError && storeCarts.length === 0) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unable to load cart"
          description={cartError}
          action={
            <Button onPress={() => void loadAllCarts().catch(() => undefined)}>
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
          title="Your cart is empty"
          description="Browse nearby stores to add items to your cart."
          action={
            <Button className="rounded-full" onPress={() => router.push('/')}>
              <Button.Label>Explore Stores</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  const effectiveQuoteError = addressError ?? quoteError;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await Promise.all([
              loadAllCarts().catch(() => undefined),
              loadDefaultAddress(),
            ]);
            setQuoteVersion((value) => value + 1);
            setRefreshing(false);
          }}
        />
      }
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-1 flex-row items-center gap-2.5">
          <PressableFeedback
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Back"
            className="h-9 w-9 items-center justify-center rounded-full border border-border bg-surface"
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} size={18} color={foreground} />
          </PressableFeedback>
          <View className="flex-1">
            <Text className="text-lg font-extrabold text-foreground" numberOfLines={1}>
              My Cart
            </Text>
            {activeCart?.storeName ? (
              <Text className="text-xs font-medium text-muted" numberOfLines={1}>
                {activeCart.storeName}
              </Text>
            ) : null}
          </View>
        </View>
        {activeStoreId ? (
          <PressableFeedback
            isDisabled={clearingCart}
            accessibilityRole="button"
            onPress={() => {
              Alert.alert('Clear Cart', 'Remove all items from this store cart?', [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Clear',
                  style: 'destructive',
                  onPress: () => {
                    void (async () => {
                      setClearingCart(true);
                      try {
                        await clearStoreCart(activeStoreId);
                        clearAppliedOfferCode(activeStoreId);
                        setOfferCode('');
                        setQuote(null);
                        setQuoteError(null);
                        showToast({ title: 'Cart cleared', tone: 'info' });
                      } catch (err) {
                        showToast({
                          title: 'Clear failed',
                          description:
                            err instanceof Error ? err.message : 'Unable to clear cart',
                          tone: 'danger',
                        });
                      } finally {
                        setClearingCart(false);
                      }
                    })();
                  },
                },
              ]);
            }}
          >
            <Text className="text-xs font-semibold text-danger">
              {clearingCart ? 'Clearing…' : 'Clear Cart'}
            </Text>
          </PressableFeedback>
        ) : null}
      </View>

      {storeCarts.length > 1 ? (
        <View className="gap-2">
          <Text className="text-xs font-medium text-muted">
            Switch Store Cart ({storeCarts.length} saved)
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row gap-2">
            {storeCarts.map((sc) => {
              const selected = sc.storeId === activeStoreId;
              return (
                <Button
                  key={sc.storeId}
                  size="sm"
                  variant={selected ? 'primary' : 'secondary'}
                  className="mr-2 rounded-full"
                  onPress={() => setActiveCartStore(sc.storeId)}
                >
                  <Button.Label>
                    {sc.storeName} ({sc.itemCount})
                  </Button.Label>
                </Button>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <View className="gap-3">
        {cartItems.map((item) => {
          const confirmRemoveItem = () => {
            const isLastItem = cartItems.length === 1;
            Alert.alert(
              isLastItem ? 'Remove Last Item?' : 'Remove Item',
              isLastItem
                ? `Removing ${item.name} will empty your cart from ${activeCart?.storeName ?? 'this store'}.`
                : `Remove ${item.name} from your cart?`,
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Remove',
                  style: 'destructive',
                  onPress: () => {
                    void removeLineItem({
                      storeId: item.storeId,
                      lineItemId: item.lineItemId,
                    }).catch((err) => {
                      showToast({
                        title: 'Remove failed',
                        description: err instanceof Error ? err.message : 'Unable to remove item',
                        tone: 'danger',
                      });
                    });
                  },
                },
              ],
            );
          };

          return (
            <CartLineItem
              key={item.lineItemId}
              item={{
                id: item.lineItemId,
                catalogItemId: item.catalogItemId,
                name: item.name,
                unitPrice: paiseToRupees(item.unitPricePaise),
                quantity: item.quantity,
                notes: item.notes ?? undefined,
              }}
              onUpdateQuantity={(qty) => {
                if (qty <= 0) {
                  confirmRemoveItem();
                  return;
                }
                void updateLineQuantity({
                  storeId: item.storeId,
                  lineItemId: item.lineItemId,
                  quantity: qty,
                }).catch((err) => {
                  showToast({
                    title: 'Update failed',
                    description: err instanceof Error ? err.message : 'Unable to update quantity',
                    tone: 'danger',
                  });
                });
              }}
              onRemove={confirmRemoveItem}
            />
          );
        })}
      </View>

      <View className="gap-2 rounded-3xl border border-border bg-surface p-4 shadow-none">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2">
            <HugeiconsIcon icon={Location01Icon} size={16} color={accent} />
            <Text className="text-sm font-bold text-foreground">Delivery address</Text>
          </View>
          <PressableFeedback onPress={() => router.push('/addresses')} accessibilityRole="button">
            <Text className="text-sm font-semibold text-accent">
              {addressId ? 'Change' : 'Add'}
            </Text>
          </PressableFeedback>
        </View>
        {addressLoading && !addressId ? (
          <Text className="text-xs text-muted">Loading delivery address…</Text>
        ) : selectedAddress ? (
          <View className="gap-0.5">
            <Text className="text-xs font-semibold text-foreground">{selectedAddress.label}</Text>
            <Text className="text-xs text-muted" numberOfLines={2}>
              {selectedAddress.addressLine1}, {selectedAddress.city}
            </Text>
          </View>
        ) : !addressError ? (
          <Text className="text-xs text-muted">
            Add a delivery address to calculate your server quote.
          </Text>
        ) : null}
      </View>

      <View className="gap-2">
        <View className="flex-row items-center gap-2">
          <Input
            className="flex-1"
            value={offerCode}
            onChangeText={setOfferCode}
            placeholder="Apply coupon code"
            autoCapitalize="characters"
          />
          <Button
            size="sm"
            variant="secondary"
            className="rounded-full"
            isDisabled={!offerCode.trim() || !addressId || quoting}
            onPress={async () => {
              if (!activeStoreId || !addressId) return;
              const trimmed = offerCode.trim();
              setQuoting(true);
              setQuoteError(null);
              try {
                const result = await mobileCustomerApi.request<CartQuote>('/orders/quote', {
                  method: 'POST',
                  body: JSON.stringify({
                    storeId: activeStoreId,
                    addressId,
                    offerCode: trimmed,
                  }),
                });
                setQuote(result);
                if (result.appliedOfferCode) {
                  setAppliedOfferCode(activeStoreId, result.appliedOfferCode);
                  showToast({
                    title: 'Coupon applied',
                    description: `${result.appliedOfferCode} applied to your cart`,
                    tone: 'success',
                  });
                } else {
                  clearAppliedOfferCode(activeStoreId);
                  showToast({
                    title: 'Coupon not applied',
                    description: 'This coupon does not apply to your current cart.',
                    tone: 'warning',
                  });
                }
              } catch (error) {
                setQuote(null);
                clearAppliedOfferCode(activeStoreId);
                setQuoteError(error instanceof Error ? error.message : 'Unable to apply coupon');
              } finally {
                setQuoting(false);
              }
            }}
          >
            <Button.Label>Apply</Button.Label>
          </Button>
        </View>

        {appliedCoupon && activeStoreId ? (
          <View className="flex-row items-center justify-between rounded-2xl border border-accent/30 bg-accent/10 px-3.5 py-2.5">
            <Text className="text-xs font-semibold text-accent">
              Coupon applied: {appliedCoupon}
            </Text>
            <PressableFeedback
              accessibilityRole="button"
              onPress={() => {
                clearAppliedOfferCode(activeStoreId);
                setOfferCode('');
                setQuoteError(null);
              }}
            >
              <Text className="text-xs font-bold text-danger">Remove</Text>
            </PressableFeedback>
          </View>
        ) : null}
      </View>

      {quoting ? (
        <View className="items-center rounded-3xl border border-border bg-surface p-4">
          <AppLoader />
          <Text className="mt-2 text-sm text-muted">Calculating server bill summary…</Text>
        </View>
      ) : effectiveQuoteError ? (
        <AppEmptyState
          title="Unable to calculate total"
          description={effectiveQuoteError}
          action={
            <View className="flex-row flex-wrap justify-center gap-2">
              <Button
                className="rounded-full"
                onPress={() => {
                  void (async () => {
                    if (!addressId || addressError) {
                      await loadDefaultAddress();
                    }
                    setQuoteError(null);
                    setQuoteVersion((value) => value + 1);
                  })();
                }}
              >
                <Button.Label>Retry</Button.Label>
              </Button>
              {appliedCoupon && activeStoreId ? (
                <Button
                  variant="secondary"
                  className="rounded-full"
                  onPress={() => {
                    clearAppliedOfferCode(activeStoreId);
                    setOfferCode('');
                    setQuoteError(null);
                    setQuoteVersion((value) => value + 1);
                  }}
                >
                  <Button.Label>Remove Coupon</Button.Label>
                </Button>
              ) : null}
            </View>
          }
        />
      ) : quote ? (
        <PriceSummary summary={quote} lines={quote.lines} currency={quote.currency} />
      ) : (
        <Text className="text-sm text-muted">
          Your final bill details will be calculated by the server once a delivery address is
          selected.
        </Text>
      )}

      <Button
        className="rounded-full"
        isDisabled={!addressId || !quote || quoting || !!effectiveQuoteError}
        onPress={() =>
          router.push({
            pathname: '/checkout',
            params: { offerCode: appliedCoupon ?? quote?.appliedOfferCode ?? '' },
          })
        }
      >
        <Button.Label>Proceed to Checkout →</Button.Label>
      </Button>

      {storeCarts.length > 1 ? (
        <Button
          variant="secondary"
          className="rounded-full"
          onPress={() => router.push('/bundle')}
        >
          <Button.Label>Bundle Checkout ({storeCarts.length} Stores · 1 Fee)</Button.Label>
        </Button>
      ) : (
        <BundlePromoBanner
          badgeLabel="ONEGO BUNDLE • 1 SHARED FEE"
          title="Add Another Food or Grocery Store"
          description="Combine 2–3 Food or Grocery stores in one delivery with 1 shared fee. Parcel & Rides are booked separately."
          ctaLabel="Open OneGo Bundle →"
          onPress={() => router.push('/bundle')}
        />
      )}
    </ScrollView>
  );
}
