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
import { formatCurrency, resolveMediaUrl } from '@org/utils';
import { CustomerShell } from '../../../../components/customer-shell';
import { API_BASE, customerApi } from '../../../../lib/auth';

interface StoreSummary {
  id: string;
  name: string;
  isOpen: boolean;
  coverImageUrl: string | null;
  businessType: string | null;
  ratingAverage: string | number | null;
  ratingCount: number | null;
  estimatedDeliveryMinutes: number | null;
  cuisines?: string[];
  costForTwo?: number | null;
  isPureVeg?: boolean;
  fssaiLicenseNumber?: string | null;
}

interface ModifierOption {
  id: string;
  groupId: string;
  name: string;
  priceDelta: string;
  isVegetarian: boolean;
  isAvailable: boolean;
  isDefault: boolean;
}

interface ModifierGroup {
  id: string;
  name: string;
  selectionType: 'single' | 'multiple' | string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  options: ModifierOption[];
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
  ratingAverage?: number;
  ratingCount?: number;
  modifierGroups?: ModifierGroup[];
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
  const [isFavorite, setIsFavorite] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [selectedModIdsByGroup, setSelectedModIdsByGroup] = useState<Record<string, string[]>>({});

  const loadStoreAndCart = useCallback(async () => {
    setError(null);
    try {
      const [menuRes, storeCartRes, myCartsRes, favoritesRes] = await Promise.all([
        customerApi.get<{
          store: StoreSummary;
          categories: MenuCategory[];
          offers: StoreOffer[];
          items: MenuItem[];
        }>(`/catalog/stores/${storeId}/customer-menu`),
        customerApi
          .get<{ items: StoreCartItem[] }>(`/cart/${storeId}`)
          .catch(() => ({ items: [] })),
        customerApi.get<StoreCartGroup[]>('/cart/mine').catch(() => []),
        customerApi
          .get<Array<{ storeId: string; catalogItemId?: string | null }>>('/customers/favorites')
          .catch(() => []),
      ]);
      setStore(menuRes.store);
      setCategories(Array.isArray(menuRes.categories) ? menuRes.categories : []);
      setOffers(Array.isArray(menuRes.offers) ? menuRes.offers : []);
      setItems(Array.isArray(menuRes.items) ? menuRes.items : []);
      setStoreCartItems(Array.isArray(storeCartRes.items) ? storeCartRes.items : []);
      setAllCarts(Array.isArray(myCartsRes) ? myCartsRes : []);
      setIsFavorite(
        Array.isArray(favoritesRes) &&
          favoritesRes.some((f) => f.storeId === storeId && !f.catalogItemId),
      );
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

  const openCustomizationModal = (item: MenuItem) => {
    const firstVar = item.variants.find((v) => v.isAvailable);
    setSelectedVariantId(firstVar?.id ?? '');
    const initMods: Record<string, string[]> = {};
    for (const grp of item.modifierGroups ?? []) {
      const defaults = grp.options.filter((o) => o.isAvailable && o.isDefault).map((o) => o.id);
      if (defaults.length > 0) {
        initMods[grp.id] = grp.selectionType === 'single' ? [defaults[0]!] : defaults;
      } else if (grp.selectionType === 'single' && grp.isRequired) {
        const firstOpt = grp.options.find((o) => o.isAvailable);
        initMods[grp.id] = firstOpt ? [firstOpt.id] : [];
      } else {
        initMods[grp.id] = [];
      }
    }
    setSelectedModIdsByGroup(initMods);
    setCustomizingItem(item);
  };

  const handleToggleModifierOption = (group: ModifierGroup, optionId: string) => {
    setSelectedModIdsByGroup((prev) => {
      const current = prev[group.id] ?? [];
      if (group.selectionType === 'single') {
        return { ...prev, [group.id]: [optionId] };
      }
      if (current.includes(optionId)) {
        return { ...prev, [group.id]: current.filter((id) => id !== optionId) };
      }
      if (current.length >= group.maxSelect) {
        appToast.danger('Selection limit', `Select at most ${group.maxSelect} option(s).`);
        return prev;
      }
      return { ...prev, [group.id]: [...current, optionId] };
    });
  };

  const handleAdd = async (
    catalogItemId: string,
    variantId?: string,
    selectedModifierOptionIds?: string[],
  ) => {
    setBusyItemId(catalogItemId);
    try {
      await customerApi.post('/cart/items', {
        storeId,
        catalogItemId,
        ...(variantId ? { variantId } : {}),
        ...(selectedModifierOptionIds?.length ? { selectedModifierOptionIds } : {}),
        quantity: 1,
      });
      setCustomizingItem(null);
      appToast.success('Added to cart');
      await loadStoreAndCart();
    } catch (err) {
      appToast.danger('Add failed', err instanceof Error ? err.message : 'Unable to add item');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleToggleFavorite = async () => {
    if (!store) return;
    setFavoriteBusy(true);
    try {
      const res = await customerApi.post<{ favorited: boolean }>('/customers/favorites/toggle', {
        storeId: store.id,
      });
      setIsFavorite(res.favorited);
      appToast.success(res.favorited ? 'Saved to favorites' : 'Removed from favorites');
    } catch (err) {
      appToast.danger('Favorite failed', err instanceof Error ? err.message : 'Unable to update');
    } finally {
      setFavoriteBusy(false);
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
      appToast.danger(
        'Cart update failed',
        err instanceof Error ? err.message : 'Unable to update item',
      );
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
      appToast.danger(
        'Subscribe failed',
        err instanceof Error ? err.message : 'Unable to follow store',
      );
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
              Proceed to Checkout (
              {storeCartUnits > 0 ? `${storeCartUnits} items` : `${allCarts.length} store(s)`})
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
                          <span className="capitalize">
                            {store.businessType.replace(/_/g, ' ')}
                          </span>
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
                      {store.costForTwo ? ` · ₹${store.costForTwo} for two` : ''}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {store.isPureVeg ? (
                        <Chip size="sm" color="success" variant="soft">
                          Pure Veg
                        </Chip>
                      ) : null}
                      {store.cuisines?.map((cuisine) => (
                        <Chip key={cuisine} size="sm" variant="soft" color="default">
                          {cuisine}
                        </Chip>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <AppButton
                      size="sm"
                      variant={isFavorite ? 'primary' : 'outline'}
                      isLoading={favoriteBusy}
                      onPress={() => void handleToggleFavorite()}
                    >
                      {isFavorite ? '♥ Saved' : '♡ Save'}
                    </AppButton>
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
                  const hasCustomizations =
                    item.variants.length > 0 || (item.modifierGroups?.length ?? 0) > 0;
                  return (
                    <div key={item.id} className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 px-1">
                        {(item.ratingCount ?? 0) > 0 && typeof item.ratingAverage === 'number' ? (
                          <Chip size="sm" color="warning" variant="soft">
                            ★ {item.ratingAverage.toFixed(1)} ({item.ratingCount})
                          </Chip>
                        ) : null}
                        {hasCustomizations ? (
                          <span className="text-[11px] font-medium text-muted">Customizable</span>
                        ) : null}
                      </div>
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
                          imageUrl: resolveMediaUrl(item.images[0]?.url, API_BASE),
                        }}
                        quantityInCart={cartEntry?.quantity ?? 0}
                        onAdd={(id) => {
                          if (hasCustomizations) {
                            openCustomizationModal(item);
                          } else {
                            void handleAdd(id);
                          }
                        }}
                        onUpdateQuantity={(id, qty) => void handleUpdateQty(id, qty)}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {store.fssaiLicenseNumber ? (
              <p className="rounded-xl border border-border bg-surface px-4 py-2.5 text-xs text-muted">
                FSSAI Lic. No. {store.fssaiLicenseNumber}
              </p>
            ) : null}

            {customizingItem ? (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
                role="dialog"
                aria-modal="true"
                onClick={() => setCustomizingItem(null)}
              >
                <div
                  className="max-h-[85vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-bold text-foreground">{customizingItem.name}</h3>
                      <p className="text-xs text-muted">Customize your selection</p>
                    </div>
                    <Button size="sm" variant="ghost" onPress={() => setCustomizingItem(null)}>
                      ✕
                    </Button>
                  </div>

                  {customizingItem.variants.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-muted uppercase">Choose Variant</p>
                      <div className="flex flex-wrap gap-2">
                        {customizingItem.variants.map((v) => (
                          <Button
                            key={v.id}
                            size="sm"
                            isDisabled={!v.isAvailable}
                            variant={selectedVariantId === v.id ? 'primary' : 'outline'}
                            onPress={() => setSelectedVariantId(v.id)}
                          >
                            {v.name} ({formatCurrency(Number(v.price), customizingItem.currency)})
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {(customizingItem.modifierGroups ?? []).map((group) => (
                    <div key={group.id} className="space-y-2 border-t border-separator pt-3">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-foreground uppercase">
                          {group.name}
                        </p>
                        <span className="text-[11px] text-muted">
                          {group.isRequired ? 'Required' : `Up to ${group.maxSelect}`}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {group.options.map((opt) => {
                          const picked = (selectedModIdsByGroup[group.id] ?? []).includes(opt.id);
                          const delta = Number.parseFloat(opt.priceDelta || '0') || 0;
                          return (
                            <Button
                              key={opt.id}
                              size="sm"
                              isDisabled={!opt.isAvailable}
                              variant={picked ? 'primary' : 'outline'}
                              className="w-full justify-between"
                              onPress={() => handleToggleModifierOption(group, opt.id)}
                            >
                              <span>{opt.name}</span>
                              <span>
                                {delta > 0
                                  ? `+${formatCurrency(delta, customizingItem.currency)}`
                                  : 'Free'}
                              </span>
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  <AppButton
                    variant="primary"
                    className="w-full"
                    isLoading={busyItemId === customizingItem.id}
                    onPress={() => {
                      for (const grp of customizingItem.modifierGroups ?? []) {
                        const chosenCount = (selectedModIdsByGroup[grp.id] ?? []).length;
                        const minReq = grp.isRequired ? Math.max(1, grp.minSelect) : grp.minSelect;
                        if (chosenCount < minReq) {
                          appToast.danger(
                            'Selection required',
                            `Select at least ${minReq} option(s) for ${grp.name}`,
                          );
                          return;
                        }
                      }
                      const allModIds = Object.values(selectedModIdsByGroup).flat();
                      void handleAdd(customizingItem.id, selectedVariantId || undefined, allModIds);
                    }}
                  >
                    Add Customized Item to Cart
                  </AppButton>
                </div>
              </div>
            ) : null}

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
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={() => router.push('/dashboard?tab=bundle')}
                  >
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
