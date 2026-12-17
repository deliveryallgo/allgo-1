'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Chip } from '@heroui/react';
import {
  AppButton,
  AppEmptyState,
  AppErrorState,
  AppInput,
  AppSpinner,
  CatalogItemCard,
  MultiCheckoutBanner,
  OfferBadge,
  appToast,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../../components/customer-shell';
import { customerApi } from '../../../../lib/auth';

interface StoreSummary {
  id: string;
  name: string;
  isOpen: boolean;
  coverImageUrl: string | null;
  businessType: string | null;
  ratingAverage: string | number | null;
  ratingCount: number | null;
  estimatedDeliveryMinutes: number | null;
}

interface MenuCategory {
  id: string;
  name: string;
}

interface StoreOffer {
  id: string;
  title: string;
  code: string | null;
  discountType: string;
  discountValue: string | number;
}

interface MenuItem {
  id: string;
  storeId: string;
  categoryId: string | null;
  categoryName: string | null;
  sectionName: string;
  name: string;
  description: string | null;
  itemType: string;
  basePrice: string;
  compareAtPrice: string | null;
  currency: string;
  isAvailable: boolean;
  isFeatured: boolean;
  isCombo: boolean;
  comboItems: Array<{ name: string; quantity: number; unitLabel?: string }>;
  isVegetarian: boolean | null;
  stockAvailable: number | null;
  variants: Array<{ id: string; name: string; price: string; isAvailable: boolean }>;
  images: Array<{ id: string; url: string; altText: string | null }>;
}

interface StoreCartItem {
  id: string;
  catalogItemId: string;
  variantId: string | null;
  quantity: number;
  unitPrice: string;
  itemName: string;
}

interface StoreCartGroup {
  cartId: string;
  storeId: string;
  storeName: string;
  itemCount: number;
  subtotal: string;
}

export default function StoreDetailClient({ storeId }: { storeId: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [store, setStore] = useState<StoreSummary | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [offers, setOffers] = useState<StoreOffer[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [storeCartItems, setStoreCartItems] = useState<StoreCartItem[]>([]);
  const [allCarts, setAllCarts] = useState<StoreCartGroup[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);

  const loadStoreAndCart = useCallback(async () => {
    setError(null);
    try {
      const [menuRes, storeCartRes, myCartsRes] = await Promise.all([
        customerApi.get<{
          store: StoreSummary;
          categories: MenuCategory[];
          offers: StoreOffer[];
          items: MenuItem[];
        }>(`/catalog/stores/${storeId}/customer-menu`),
        customerApi.get<{ items: StoreCartItem[] }>(`/cart/${storeId}`).catch(() => ({ items: [] })),
        customerApi.get<StoreCartGroup[]>('/cart/mine').catch(() => []),
      ]);
      setStore(menuRes.store);
      setCategories(Array.isArray(menuRes.categories) ? menuRes.categories : []);
      setOffers(Array.isArray(menuRes.offers) ? menuRes.offers : []);
      setItems(Array.isArray(menuRes.items) ? menuRes.items : []);
      setStoreCartItems(Array.isArray(storeCartRes.items) ? storeCartRes.items : []);
      setAllCarts(Array.isArray(myCartsRes) ? myCartsRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load store catalog');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadStoreAndCart();
  }, [loadStoreAndCart]);

  const cartQuantityByItem = useMemo(() => {
    const map = new Map<string, { cartItemId: string; quantity: number }>();
    for (const ci of storeCartItems) {
      const existing = map.get(ci.catalogItemId);
      if (existing) {
        map.set(ci.catalogItemId, {
          cartItemId: existing.cartItemId,
          quantity: existing.quantity + ci.quantity,
        });
      } else {
        map.set(ci.catalogItemId, { cartItemId: ci.id, quantity: ci.quantity });
      }
    }
    return map;
  }, [storeCartItems]);

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== 'all' && item.categoryId !== selectedCategory) return false;
      if (!term) return true;
      return [item.name, item.description ?? '', item.sectionName]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [items, search, selectedCategory]);

  const storeCartTotal = storeCartItems.reduce(
    (sum, ci) => sum + Number(ci.unitPrice) * ci.quantity,
    0,
  );
  const storeCartUnits = storeCartItems.reduce((sum, ci) => sum + ci.quantity, 0);

  const handleAdd = async (catalogItemId: string) => {
    setBusyItemId(catalogItemId);
    try {
      await customerApi.post('/cart/items', {
        storeId,
        catalogItemId,
        quantity: 1,
      });
      appToast.success('Added to cart');
      await loadStoreAndCart();
    } catch (err) {
      appToast.danger('Add failed', err instanceof Error ? err.message : 'Unable to add item');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleUpdateQty = async (catalogItemId: string, nextQty: number) => {
    const entry = cartQuantityByItem.get(catalogItemId);
    if (!entry) return;
    setBusyItemId(catalogItemId);
    try {
      if (nextQty <= 0) {
        await customerApi.delete(`/cart/items/${entry.cartItemId}`);
      } else {
        await customerApi.patch(`/cart/items/${entry.cartItemId}`, { quantity: nextQty });
      }
      await loadStoreAndCart();
    } catch (err) {
      appToast.danger('Cart update failed', err instanceof Error ? err.message : 'Unable to update item');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleFollow = async () => {
    if (!store) return;
    setFollowing(true);
    try {
      await customerApi.post('/subscriptions/customer/follow', {
        targetType: store.businessType === 'home_kitchen' ? 'home_kitchen' : 'store',
        targetId: store.id,
      });
      appToast.success('Subscribed', `Following ${store.name}`);
    } catch (err) {
      appToast.danger('Subscribe failed', err instanceof Error ? err.message : 'Unable to follow store');
    } finally {
      setFollowing(false);
    }
  };

  return (
    <CustomerShell activeNav="discover">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="outline" onPress={() => router.push('/dashboard')}>
            ← Back to Discover
          </Button>
          {storeCartUnits > 0 || allCarts.length > 0 ? (
            <Button size="sm" variant="primary" onPress={() => router.push('/checkout')}>
              Proceed to Checkout ({storeCartUnits > 0 ? `${storeCartUnits} items` : `${allCarts.length} store(s)`})
            </Button>
          ) : null}
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <AppSpinner label="Loading store menu..." />
          </div>
        ) : error ? (
          <AppErrorState
            title="Could not load store"
            message={error}
            onRetry={() => void loadStoreAndCart()}
          />
        ) : store ? (
          <>
            <Card className="rounded-3xl border border-border bg-surface p-2 shadow-surface sm:p-4">
              <Card.Header>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Card.Title className="text-2xl font-bold">{store.name}</Card.Title>
                      <Chip size="sm" color={store.isOpen ? 'success' : 'default'} variant="soft">
                        {store.isOpen ? 'Open Now' : 'Currently Closed'}
                      </Chip>
                      {store.businessType ? (
                        <Chip size="sm" variant="soft" color="default">
                          <span className="capitalize">{store.businessType.replace(/_/g, ' ')}</span>
                        </Chip>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted">
                      {store.ratingAverage
                        ? `${Number(store.ratingAverage).toFixed(1)} ★ (${store.ratingCount ?? 0} ratings)`
                        : 'New Store'}
                      {store.estimatedDeliveryMinutes
                        ? ` · Est. ${store.estimatedDeliveryMinutes} min delivery`
                        : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <AppButton
                      size="sm"
                      variant="outline"
                      isLoading={following}
                      onPress={() => void handleFollow()}
                    >
                      Follow Store
                    </AppButton>
                    <AppButton
                      size="sm"
                      variant="secondary"
                      onPress={() => router.push('/dashboard?tab=bundle')}
                    >
                      Combo Bundle
                    </AppButton>
                  </div>
                </div>
              </Card.Header>
              {offers.length > 0 ? (
                <Card.Content className="flex flex-wrap gap-2 pt-0">
                  {offers.map((offer) => (
                    <OfferBadge
                      key={offer.id}
                      title={offer.title}
                      discountLabel={
                        offer.discountType === 'percentage'
                          ? `${offer.discountValue}% OFF`
                          : `${formatCurrency(offer.discountValue)} OFF`
                      }
                      code={offer.code ?? undefined}
                    />
                  ))}
                </Card.Content>
              ) : null}
            </Card>

            <MultiCheckoutBanner
              compact
              storeCount={allCarts.length}
              onAddStore={() => router.push('/dashboard?tab=bundle')}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={selectedCategory === 'all' ? 'primary' : 'outline'}
                  onPress={() => setSelectedCategory('all')}
                >
                  All ({items.length})
                </Button>
                {categories.map((cat) => (
                  <Button
                    key={cat.id}
                    size="sm"
                    variant={selectedCategory === cat.id ? 'primary' : 'outline'}
                    onPress={() => setSelectedCategory(cat.id)}
                  >
                    {cat.name}
                  </Button>
                ))}
              </div>
              <div className="w-full sm:w-64">
                <AppInput
                  name="menuSearch"
                  label=""
                  placeholder="Search menu or products..."
                  value={search}
                  onChange={setSearch}
                />
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <AppEmptyState
                title="No matching items"
                description="Try clearing your search or selecting another category."
                actionLabel="Reset Filters"
                onAction={() => {
                  setSelectedCategory('all');
                  setSearch('');
                }}
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {filteredItems.map((item) => {
                  const cartEntry = cartQuantityByItem.get(item.id);
                  return (
                    <div key={item.id} className="space-y-1.5">
                      <CatalogItemCard
                        item={{
                          id: item.id,
                          storeId: item.storeId,
                          name: item.name,
                          description:
                            item.isCombo && item.comboItems.length > 0
                              ? `Combo: ${item.comboItems.map((c) => `${c.quantity}× ${c.name}`).join(', ')}`
                              : item.description,
                          itemType: item.itemType,
                          basePrice: Number(item.basePrice),
                          isAvailable: item.isAvailable && busyItemId !== item.id,
                          imageUrl: item.images[0]?.url ?? null,
                        }}
                        quantityInCart={cartEntry?.quantity ?? 0}
                        onAdd={(id) => void handleAdd(id)}
                        onUpdateQuantity={(id, qty) => void handleUpdateQty(id, qty)}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {storeCartUnits > 0 ? (
              <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-surface/95 p-4 shadow-lg backdrop-blur">
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    {storeCartUnits} item(s) in {store.name} cart
                  </p>
                  <p className="text-xs text-muted">
                    Subtotal: {formatCurrency(storeCartTotal, 'INR')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onPress={() => router.push('/dashboard?tab=bundle')}>
                    Add Another Store (1 Fee)
                  </Button>
                  <Button size="sm" variant="primary" onPress={() => router.push('/checkout')}>
                    Go to Checkout →
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </CustomerShell>
  );
}
