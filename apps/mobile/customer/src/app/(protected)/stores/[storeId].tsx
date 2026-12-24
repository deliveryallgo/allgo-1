import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowLeft01Icon,
  Clock01Icon,
  FavouriteIcon,
  Search01Icon,
  Share01Icon,
  ShoppingBasket01Icon,
  StarIcon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { Button, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { calculateDiscountPercent, type SharedScheduleSlot } from '@org/app-core';
import type { ComboItemEntry } from '@org/types';
import {
  AppEmptyState,
  BottomSheet,
  CartFloatingBar,
  CatalogItemCard,
  CategoryChips,
  OrderItemsList,
  ScheduleSlotPicker,
  SearchBar,
  SkeletonCard,
  formatPaiseAsInr,
  mobileAppName,
  paiseToRupees,
  parseDecimalStringToPaise,
  useToast,
  AppRefreshControl,
} from '@org/ui-mobile';
import {
  CategoryMenuItemRow,
  RecommendedGridCard,
  VegNonVegIndicator,
} from '../../../components/restaurant/menu-cards';
import { resolveApiMediaUrl } from '../../../config/api';
import { mobileCustomerApi } from '../../../lib/auth';
import { normalizeCartOrderType } from '../../../store/canonical-cart';
import { useSession } from '../../../store/session';

interface MenuVariant {
  id: string;
  name: string;
  price: string;
  mrp?: string | null;
  unitLabel?: string | null;
  discountPercent?: number;
  isAvailable: boolean;
  attributes: Record<string, string>;
}

interface ModifierOption {
  id: string;
  groupId: string;
  name: string;
  priceDelta: string;
  isVegetarian: boolean;
  isAvailable: boolean;
  isDefault: boolean;
  sortOrder: number;
}

interface ModifierGroup {
  id: string;
  catalogItemId: string;
  name: string;
  selectionType: 'single' | 'multiple' | string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  options: ModifierOption[];
}

interface MenuItem {
  id: string;
  categoryId: string | null;
  categoryName: string | null;
  name: string;
  description: string | null;
  itemType: string;
  basePrice: string;
  compareAtPrice: string | null;
  mrp?: string | null;
  discountPercent?: number;
  brandName?: string | null;
  shelfLifeDays?: number | null;
  countryOfOrigin?: string | null;
  currency: string;
  isAvailable: boolean;
  isFeatured?: boolean;
  isCombo?: boolean;
  comboItems?: ComboItemEntry[];
  sectionName: string;
  stockAvailable: number;
  isVegetarian?: boolean | null;
  isVegan?: boolean | null;
  spiceLevel?: string | null;
  calories?: number | null;
  preparationTimeMinutes?: number | null;
  allergens?: string[];
  ingredients?: string[];
  unitLabel?: string | null;
  variants: MenuVariant[];
  modifierGroups?: ModifierGroup[];
  ratingAverage?: number;
  ratingCount?: number;
  images: Array<{ id: string; url: string; altText?: string | null }>;
}

function buildUpcomingGrocerySlots(): SharedScheduleSlot[] {
  const now = new Date();
  const slots: SharedScheduleSlot[] = [];
  const windows = [
    { startHour: 8, endHour: 10, label: '8:00 AM - 10:00 AM' },
    { startHour: 10, endHour: 12, label: '10:00 AM - 12:00 PM' },
    { startHour: 14, endHour: 16, label: '2:00 PM - 4:00 PM' },
    { startHour: 18, endHour: 20, label: '6:00 PM - 8:00 PM' },
  ];
  for (let dayOffset = 0; dayOffset < 2; dayOffset += 1) {
    for (const win of windows) {
      const start = new Date(now);
      start.setDate(now.getDate() + dayOffset);
      start.setHours(win.startHour, 0, 0, 0);
      const end = new Date(start);
      end.setHours(win.endHour, 0, 0, 0);
      const isAvailable = end.getTime() > now.getTime() + 30 * 60 * 1000;
      slots.push({
        id: `slot-${dayOffset}-${win.startHour}`,
        label: win.label,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        isAvailable,
      });
    }
  }
  return slots;
}

function formatComboSummary(comboItems?: ComboItemEntry[]): string | undefined {
  if (!comboItems || comboItems.length === 0) return undefined;
  const preview = comboItems
    .slice(0, 3)
    .map(
      (entry) =>
        `${entry.name}${entry.unitLabel ? ` (${entry.unitLabel})` : ''} ×${entry.quantity}`,
    )
    .join(' • ');
  return comboItems.length > 3 ? `${preview} +${comboItems.length - 3} more` : preview;
}

interface CustomerMenu {
  store: {
    id: string;
    name: string;
    isOpen: boolean;
    coverImageUrl?: string | null;
    businessType?: string | null;
    ratingAverage?: number | null;
    ratingCount?: number | null;
    distanceKm?: number | null;
    estimatedDeliveryMinutes?: number | null;
    cuisines?: string[];
    costForTwo?: number | null;
    isPureVeg?: boolean;
    fssaiLicenseNumber?: string | null;
  };
  categories: Array<{ id: string; name: string; sortOrder: number }>;
  items: MenuItem[];
  offers: Array<{
    id: string;
    title: string;
    code?: string | null;
    discountType?: string;
    discountValue?: string;
    minOrderAmount?: string | null;
  }>;
}

interface CustomerFavoriteRow {
  id: string;
  storeId: string;
  catalogItemId?: string | null;
}

export default function StoreDetailScreen() {
  const { storeId } = useLocalSearchParams<{ storeId: string }>();
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const [accent, foreground, muted, warning] = useThemeColor([
    'accent',
    'foreground',
    'muted',
    'warning',
  ]);
  const {
    identity,
    cartsByStore,
    activeCartStoreId,
    appliedOfferByStore,
    setActiveCartStore,
    setAppliedOfferCode,
    clearAppliedOfferCode,
    loadStoreCart,
    addItemToCart,
    updateLineQuantity,
    clearStoreCart,
  } = useSession();

  const [data, setData] = useState<CustomerMenu | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedSection, setSelectedSection] = useState<string>('All');
  const [dietaryFilter, setDietaryFilter] = useState<'all' | 'veg' | 'non_veg'>('all');
  const [ratings4PlusOnly, setRatings4PlusOnly] = useState(false);
  const [bestsellersOnly, setBestsellersOnly] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [selectedModifierIdsByGroup, setSelectedModifierIdsByGroup] = useState<
    Record<string, string[]>
  >({});
  const [itemNotes, setItemNotes] = useState('');
  const [isFavoriteStore, setIsFavoriteStore] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [subscriberCount, setSubscriberCount] = useState(0);
  const [isFollowingStore, setIsFollowingStore] = useState(false);
  const [storeSubscriptionId, setStoreSubscriptionId] = useState<string | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const [notifiedItemIds, setNotifiedItemIds] = useState<Record<string, boolean>>({});
  const [notifyingItemId, setNotifyingItemId] = useState<string | null>(null);
  const [substitutionPreference, setSubstitutionPreference] = useState<
    'call_me' | 'best_match' | 'refund_item'
  >('call_me');
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<SharedScheduleSlot | null>(null);
  const [groceryReviewOpen, setGroceryReviewOpen] = useState(false);
  const grocerySlots = useMemo(() => buildUpcomingGrocerySlots(), []);

  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const contentWrapperYRef = useRef(0);
  const menuControlsYRef = useRef(0);

  const scrollToMenu = () => {
    const targetY = Math.max(0, contentWrapperYRef.current + menuControlsYRef.current - 12);
    scrollViewRef.current?.scrollTo({ y: targetY, animated: true });
  };

  const toggleFollowStore = useCallback(async () => {
    if (!storeId || followBusy) return;
    if (!identity?.customerProfile) {
      showToast('Sign in to follow this channel.', 'error');
      return;
    }
    setFollowBusy(true);
    try {
      if (isFollowingStore && storeSubscriptionId) {
        await mobileCustomerApi.request(`/subscriptions/customer/follow/${storeSubscriptionId}`, {
          method: 'DELETE',
        });
        setIsFollowingStore(false);
        setStoreSubscriptionId(null);
        setSubscriberCount((prev) => Math.max(0, prev - 1));
        showToast(`Unfollowed ${data?.store.name ?? 'store'}`);
      } else {
        const created = await mobileCustomerApi.request<{ id: string }>(
          '/subscriptions/customer/follow',
          {
            method: 'POST',
            body: JSON.stringify({
              targetType: 'store',
              targetId: storeId,
              notifyNewProducts: true,
              notifyOffers: true,
              notifyAnnouncements: true,
            }),
          },
        );
        setIsFollowingStore(true);
        setStoreSubscriptionId(created.id);
        setSubscriberCount((prev) => prev + 1);
        showToast(
          `Following ${data?.store.name ?? 'store'} — you'll get updates on new items & offers`,
          'success',
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update follow status', 'error');
    } finally {
      setFollowBusy(false);
    }
  }, [data?.store.name, followBusy, identity?.customerProfile, isFollowingStore, showToast, storeId, storeSubscriptionId]);

  const loadMenu = useCallback(async () => {
    if (!storeId) return;
    setError(null);
    try {
      const [menu, favorites, channelStats] = await Promise.all([
        mobileCustomerApi.request<CustomerMenu>(`/catalog/stores/${storeId}/customer-menu`),
        identity?.customerProfile
          ? mobileCustomerApi.request<CustomerFavoriteRow[]>('/customers/favorites').catch(() => [])
          : Promise.resolve<CustomerFavoriteRow[]>([]),
        mobileCustomerApi
          .request<{
            subscriberCount: number;
            isFollowing: boolean;
            subscriptionId: string | null;
          }>(`/subscriptions/stores/${storeId}/stats`)
          .catch(() => null),
        loadStoreCart(storeId).catch(() => null),
      ]);
      setData(menu);
      const isSaved = favorites.some((fav) => fav.storeId === storeId && !fav.catalogItemId);
      setIsFavoriteStore(isSaved);
      if (channelStats) {
        setSubscriberCount(channelStats.subscriberCount);
        setIsFollowingStore(channelStats.isFollowing);
        setStoreSubscriptionId(channelStats.subscriptionId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load store menu');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [storeId, identity?.customerProfile, loadStoreCart]);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const storeCart = storeId ? cartsByStore[storeId] : undefined;
  const storeItems = storeCart?.items ?? [];
  const appliedOfferCode = storeId ? (appliedOfferByStore[storeId] ?? null) : null;
  const isStoreOpen = Boolean(data?.store.isOpen);

  const isGroceryMode = useMemo(() => {
    const bt = data?.store.businessType;
    if (
      bt === 'independent_store' ||
      bt === 'individual_seller' ||
      bt === 'brand' ||
      bt === 'multi_branch'
    ) {
      return true;
    }
    if (bt === 'restaurant' || bt === 'home_kitchen') {
      return false;
    }
    const items = data?.items ?? [];
    return (
      items.length > 0 && items.every((i) => i.itemType === 'grocery' || i.itemType === 'product')
    );
  }, [data?.items, data?.store.businessType]);

  const sectionTabs = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const item of data?.items ?? []) {
      const name = item.sectionName?.trim() || item.categoryName?.trim() || 'Menu';
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return ['All', ...names];
  }, [data?.items]);

  const comboMenuItems = useMemo(
    () => (data?.items ?? []).filter((item) => Boolean(item.isCombo)),
    [data?.items],
  );

  const recommendedItems = useMemo(() => {
    if (isGroceryMode) return [];
    const available = (data?.items ?? []).filter((item) => {
      if (!item.isAvailable) return false;
      if (dietaryFilter === 'veg' && item.isVegetarian !== true) return false;
      if (dietaryFilter === 'non_veg' && item.isVegetarian !== false) return false;
      if (
        ratings4PlusOnly &&
        !((item.ratingCount ?? 0) > 0 && (item.ratingAverage ?? 0) >= 4)
      ) {
        return false;
      }
      if (bestsellersOnly && !item.isFeatured) return false;
      return true;
    });
    const featuredOrDeal = available.filter((item) => {
      if (item.isFeatured || item.isCombo) return true;
      const base = parseDecimalStringToPaise(item.variants[0]?.price ?? item.basePrice);
      const compare = item.compareAtPrice ? parseDecimalStringToPaise(item.compareAtPrice) : 0;
      return compare > base;
    });
    const pool = featuredOrDeal.length > 0 ? featuredOrDeal : available;
    return pool.slice(0, 8);
  }, [bestsellersOnly, data?.items, dietaryFilter, isGroceryMode, ratings4PlusOnly]);

  const recommendedPairs = useMemo(() => {
    const pairs: Array<[MenuItem, MenuItem | null]> = [];
    for (let i = 0; i < recommendedItems.length; i += 2) {
      pairs.push([recommendedItems[i]!, recommendedItems[i + 1] ?? null]);
    }
    return pairs;
  }, [recommendedItems]);

  const groceryCategoryChips = useMemo(
    () => [
      { id: 'all', label: 'All' },
      ...(comboMenuItems.length > 0 ? [{ id: 'combos', label: 'Combos' }] : []),
      ...(data?.categories ?? []).map((cat) => ({ id: cat.id, label: cat.name })),
    ],
    [comboMenuItems.length, data?.categories],
  );

  const visibleItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => {
      const searchMatches =
        !term ||
        `${item.name} ${item.description ?? ''} ${item.categoryName ?? ''} ${item.sectionName ?? ''}`
          .toLowerCase()
          .includes(term);
      if (!searchMatches) return false;
      if (isGroceryMode) {
        if (selectedCategoryId === 'combos') return Boolean(item.isCombo);
        return selectedCategoryId === 'all' || item.categoryId === selectedCategoryId;
      }
      if (dietaryFilter === 'veg' && item.isVegetarian !== true) return false;
      if (dietaryFilter === 'non_veg' && item.isVegetarian !== false) return false;
      if (
        ratings4PlusOnly &&
        !((item.ratingCount ?? 0) > 0 && (item.ratingAverage ?? 0) >= 4)
      ) {
        return false;
      }
      if (bestsellersOnly && !item.isFeatured) return false;
      if (selectedSection === 'All') return true;
      const itemSection = item.sectionName?.trim() || item.categoryName?.trim() || 'Menu';
      return itemSection === selectedSection;
    });
  }, [
    bestsellersOnly,
    data?.items,
    dietaryFilter,
    isGroceryMode,
    ratings4PlusOnly,
    search,
    selectedCategoryId,
    selectedSection,
  ]);

  const groupedMenuSections = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    for (const item of visibleItems) {
      const section = item.sectionName?.trim() || item.categoryName?.trim() || 'Menu';
      const existing = map.get(section);
      if (existing) {
        existing.push(item);
      } else {
        map.set(section, [item]);
      }
    }
    return Array.from(map.entries()).map(([sectionName, items]) => ({ sectionName, items }));
  }, [visibleItems]);

  const handleToggleFavorite = async () => {
    if (!storeId || favoriteBusy) return;
    if (!identity?.customerProfile) {
      showToast({
        title: 'Sign in required',
        description: 'Sign in to save your favorite stores.',
        tone: 'info',
      });
      return;
    }
    setFavoriteBusy(true);
    try {
      const res = await mobileCustomerApi.request<{ favorited: boolean }>(
        '/customers/favorites/toggle',
        {
          method: 'POST',
          body: JSON.stringify({ storeId }),
        },
      );
      setIsFavoriteStore(res.favorited);
      showToast({
        title: res.favorited ? 'Saved to favorites' : 'Removed from favorites',
        tone: res.favorited ? 'success' : 'info',
      });
    } catch (err) {
      showToast({
        title: 'Unable to update favorite',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    } finally {
      setFavoriteBusy(false);
    }
  };

  const handleShareStore = async () => {
    if (!data?.store) return;
    try {
      await Share.share({
        message: `Check out ${data.store.name} on ${mobileAppName}!`,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const handleNotifyMe = async (item: MenuItem) => {
    if (notifyingItemId) return;
    if (!identity?.customerProfile) {
      showToast({
        title: 'Sign in required',
        description: 'Sign in to get notified when this item is back in stock.',
        tone: 'info',
      });
      return;
    }
    setNotifyingItemId(item.id);
    try {
      await mobileCustomerApi.request(`/catalog/items/${item.id}/notify-me`, {
        method: 'POST',
      });
      setNotifiedItemIds((prev) => ({ ...prev, [item.id]: true }));
      showToast({
        title: 'Restock alert saved',
        description: `We will notify you when ${item.name} is back in stock.`,
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Unable to subscribe',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    } finally {
      setNotifyingItemId(null);
    }
  };

  const openCustomizationSheet = (item: MenuItem) => {
    setItemNotes('');
    const firstVariant = item.variants.find((v) => v.isAvailable) ?? null;
    setSelectedVariantId(firstVariant?.id ?? null);
    const initialMods: Record<string, string[]> = {};
    for (const group of item.modifierGroups ?? []) {
      const defaults = group.options.filter((o) => o.isAvailable && o.isDefault).map((o) => o.id);
      if (defaults.length > 0) {
        initialMods[group.id] = group.selectionType === 'single' ? [defaults[0]!] : defaults;
      } else if (group.selectionType === 'single' && group.isRequired) {
        const firstOpt = group.options.find((o) => o.isAvailable);
        initialMods[group.id] = firstOpt ? [firstOpt.id] : [];
      } else {
        initialMods[group.id] = [];
      }
    }
    setSelectedModifierIdsByGroup(initialMods);
    setSelectedItem(item);
  };

  const addItem = async (
    item: MenuItem,
    variant?: MenuVariant,
    notes?: string,
    selectedModifierOptionIds?: string[],
  ) => {
    if (!storeId || !isStoreOpen) return;
    try {
      await addItemToCart({
        storeId,
        storeName: data?.store.name,
        catalogItemId: item.id,
        variantId: variant?.id ?? null,
        ...(selectedModifierOptionIds?.length ? { selectedModifierOptionIds } : {}),
        name: variant ? `${item.name} · ${variant.name}` : item.name,
        itemType: normalizeCartOrderType(item.itemType) ?? 'product',
        delta: 1,
        ...(notes ? { notes } : {}),
      });
      setSelectedItem(null);
      setSelectedVariantId(null);
      setSelectedModifierIdsByGroup({});
      setItemNotes('');
    } catch (err) {
      showToast({
        title: 'Unable to update cart',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    }
  };

  const requestAdd = (
    item: MenuItem,
    variant?: MenuVariant,
    notes?: string,
    selectedModifierOptionIds?: string[],
  ) => {
    if (!storeId || !isStoreOpen) {
      showToast({ title: 'Store is currently closed', tone: 'warning' });
      return;
    }
    const otherStoreId =
      activeCartStoreId &&
      activeCartStoreId !== storeId &&
      (cartsByStore[activeCartStoreId]?.items.length ?? 0) > 0
        ? activeCartStoreId
        : null;
    if (!otherStoreId || storeCart) {
      void addItem(item, variant, notes, selectedModifierOptionIds);
      return;
    }
    const otherName = cartsByStore[otherStoreId]?.storeName ?? '';
    Alert.alert(
      'Cart from another store',
      `Your cart has items from ${otherName}. Keep both carts or clear the previous cart?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Keep both',
          onPress: () => {
            setActiveCartStore(storeId);
            void addItem(item, variant, notes, selectedModifierOptionIds);
          },
        },
        {
          text: 'Clear previous cart',
          style: 'destructive',
          onPress: () => {
            void clearStoreCart(otherStoreId)
              .then(() => addItem(item, variant, notes, selectedModifierOptionIds))
              .catch((err) =>
                showToast({
                  title: 'Unable to clear previous cart',
                  description: err instanceof Error ? err.message : 'Please try again',
                  tone: 'danger',
                }),
              );
          },
        },
      ],
    );
  };

  const getItemCardHandlers = (item: MenuItem) => {
    const matchingLines = storeItems.filter((line) => line.catalogItemId === item.id);
    const totalQuantity = matchingLines.reduce((sum, line) => sum + line.quantity, 0);
    return {
      totalQuantity,
      onPress: () => router.push(`/products/${item.id}`),
      onAdd: () => requestAdd(item),
      onDecrease: () => {
        if (!isStoreOpen) return;
        const line = matchingLines.at(-1);
        if (line) {
          void updateLineQuantity({
            storeId: line.storeId,
            lineItemId: line.lineItemId,
            quantity: Math.max(0, line.quantity - 1),
          }).catch((err) =>
            showToast({
              title: 'Unable to update quantity',
              description: err instanceof Error ? err.message : 'Please try again',
              tone: 'danger',
            }),
          );
        }
      },
      onOpenOptions: () => openCustomizationSheet(item),
    };
  };

  const renderGroceryItem = (item: MenuItem) => {
    const matchingLines = storeItems.filter((line) => line.catalogItemId === item.id);
    const totalQuantity = matchingLines.reduce((sum, line) => sum + line.quantity, 0);
    const displayPricePaise = parseDecimalStringToPaise(
      item.variants.length ? (item.variants[0]?.price ?? item.basePrice) : item.basePrice,
    );
    const mrpOrCompareRaw = item.variants.length
      ? item.variants[0]?.mrp
      : (item.mrp ?? item.compareAtPrice);
    const compareAtPaise = mrpOrCompareRaw ? parseDecimalStringToPaise(mrpOrCompareRaw) : undefined;
    const discountPercent = compareAtPaise
      ? calculateDiscountPercent(displayPricePaise, compareAtPaise)
      : (item.discountPercent ?? 0);
    const badgeParts = [
      item.brandName?.trim(),
      discountPercent > 0 ? `${discountPercent}% OFF` : null,
    ].filter((v): v is string => Boolean(v));
    const alreadyNotified = Boolean(notifiedItemIds[item.id]);

    return (
      <View key={item.id} className={`gap-2 ${isStoreOpen ? '' : 'opacity-70'}`}>
        <CatalogItemCard
          item={{
            id: item.id,
            storeId: storeId ?? '',
            name: item.name,
            description: item.description,
            itemType: item.itemType,
            basePrice: paiseToRupees(displayPricePaise),
            isAvailable: item.isAvailable,
            imageUrl: resolveApiMediaUrl(item.images[0]?.url) ?? null,
          }}
          compareAtPrice={compareAtPaise ? paiseToRupees(compareAtPaise) : null}
          unitLabel={item.unitLabel ?? item.categoryName}
          dietaryLabel={badgeParts.length > 0 ? badgeParts.join(' · ') : null}
          isVegetarian={item.isVegetarian}
          hasVariants={item.variants.length > 0}
          pricePrefix={item.variants.length > 0 ? 'From' : undefined}
          isCombo={Boolean(item.isCombo)}
          comboItemsCount={item.comboItems?.length}
          comboSummary={formatComboSummary(item.comboItems)}
          quantityInCart={item.variants.length > 0 ? 0 : totalQuantity}
          onPress={() => router.push(`/products/${item.id}`)}
          onAdd={() => {
            if (!isStoreOpen) {
              showToast({ title: 'Store is currently closed', tone: 'warning' });
              return;
            }
            if (item.variants.length) {
              setItemNotes('');
              setSelectedItem(item);
            } else {
              requestAdd(item);
            }
          }}
          onUpdateQuantity={
            isStoreOpen
              ? (_itemId, nextQty) => {
                  const line = matchingLines.at(-1);
                  if (!line) return;
                  void updateLineQuantity({
                    storeId: line.storeId,
                    lineItemId: line.lineItemId,
                    quantity: nextQty,
                  }).catch((err) =>
                    showToast({
                      title: 'Unable to update quantity',
                      description: err instanceof Error ? err.message : 'Please try again',
                      tone: 'danger',
                    }),
                  );
                }
              : undefined
          }
        />
        {!item.isAvailable ? (
          <View className="flex-row items-center justify-end px-1">
            <Button
              size="sm"
              variant={alreadyNotified ? 'secondary' : 'outline'}
              isDisabled={alreadyNotified || notifyingItemId === item.id}
              className="rounded-full"
              onPress={() => void handleNotifyMe(item)}
            >
              <Button.Label>
                {alreadyNotified
                  ? 'Notify Me Enabled ✓'
                  : notifyingItemId === item.id
                    ? 'Saving...'
                    : 'Notify Me When Back'}
              </Button.Label>
            </Button>
          </View>
        ) : null}
      </View>
    );
  };

  const renderHorizontalGroceryComboCard = (item: MenuItem) => {
    const matchingLines = storeItems.filter((line) => line.catalogItemId === item.id);
    const totalQuantity = matchingLines.reduce((sum, line) => sum + line.quantity, 0);
    const firstImage = resolveApiMediaUrl(item.images[0]?.url);
    const displayPricePaise = parseDecimalStringToPaise(
      item.variants.length ? (item.variants[0]?.price ?? item.basePrice) : item.basePrice,
    );
    const compareAtPaise = item.compareAtPrice ? parseDecimalStringToPaise(item.compareAtPrice) : 0;
    const showCompareAt = !item.variants.length && compareAtPaise > displayPricePaise;
    const savingsPaise = showCompareAt ? compareAtPaise - displayPricePaise : 0;
    const itemsCount = item.comboItems?.length ?? 0;
    const summary = formatComboSummary(item.comboItems);

    return (
      <View
        key={item.id}
        className="w-56 justify-between rounded-3xl border border-border bg-surface p-3 shadow-none"
      >
        <PressableFeedback
          onPress={() => router.push(`/products/${item.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`View combo ${item.name}`}
          className="gap-1.5 active:opacity-85"
        >
          <View className="relative">
            {firstImage ? (
              <Image
                source={{ uri: firstImage }}
                className="h-28 w-full rounded-2xl bg-background"
                resizeMode="cover"
              />
            ) : (
              <View className="h-28 w-full items-center justify-center rounded-2xl bg-accent/10">
                <HugeiconsIcon icon={ShoppingBasket01Icon} size={26} color={accent} />
              </View>
            )}
            <View className="absolute top-2 left-2 rounded-full bg-accent px-2 py-0.5">
              <Text className="text-[10px] font-bold text-white">
                {itemsCount > 0 ? `Combo · ${itemsCount} items` : 'Value Combo'}
              </Text>
            </View>
            {savingsPaise > 0 ? (
              <View className="absolute right-2 bottom-2 rounded-full bg-success px-2 py-0.5">
                <Text className="text-[10px] font-bold text-white">
                  Save {formatPaiseAsInr(savingsPaise)}
                </Text>
              </View>
            ) : null}
          </View>

          <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
            {item.name}
          </Text>
          {summary ? (
            <Text className="text-[11px] leading-4 text-muted" numberOfLines={2}>
              {summary}
            </Text>
          ) : null}
        </PressableFeedback>

        <View className="mt-2 flex-row items-center justify-between gap-2">
          <View className="flex-1">
            <Text className="text-sm font-extrabold text-accent">
              {item.variants.length
                ? `From ${formatPaiseAsInr(displayPricePaise)}`
                : formatPaiseAsInr(displayPricePaise)}
            </Text>
            {showCompareAt ? (
              <Text className="text-[10px] font-medium text-muted line-through">
                {formatPaiseAsInr(compareAtPaise)}
              </Text>
            ) : null}
          </View>

          {!item.isAvailable ? (
            <View className="rounded-full bg-danger/10 px-2 py-1">
              <Text className="text-[10px] font-semibold text-danger">Out of stock</Text>
            </View>
          ) : totalQuantity > 0 && !item.variants.length ? (
            <View
              className={`flex-row items-center gap-1 rounded-full border border-accent/25 bg-accent/10 p-0.5 ${
                isStoreOpen ? '' : 'opacity-50'
              }`}
            >
              <PressableFeedback
                isDisabled={!isStoreOpen}
                accessibilityRole="button"
                accessibilityLabel={`Decrease ${item.name} quantity`}
                onPress={() => {
                  if (!isStoreOpen) return;
                  const line = matchingLines.at(-1);
                  if (line) {
                    void updateLineQuantity({
                      storeId: line.storeId,
                      lineItemId: line.lineItemId,
                      quantity: Math.max(0, line.quantity - 1),
                    }).catch((err) =>
                      showToast({
                        title: 'Unable to update quantity',
                        description: err instanceof Error ? err.message : 'Please try again',
                        tone: 'danger',
                      }),
                    );
                  }
                }}
                className="h-6 w-6 items-center justify-center rounded-full bg-surface"
              >
                <Text className="text-xs font-bold text-accent">−</Text>
              </PressableFeedback>
              <Text className="min-w-4 text-center text-xs font-extrabold text-foreground">
                {totalQuantity}
              </Text>
              <PressableFeedback
                isDisabled={!isStoreOpen}
                accessibilityRole="button"
                accessibilityLabel={`Increase ${item.name} quantity`}
                onPress={() => requestAdd(item)}
                className="h-6 w-6 items-center justify-center rounded-full bg-accent"
              >
                <Text className="text-xs font-bold text-white">+</Text>
              </PressableFeedback>
            </View>
          ) : (
            <Button
              size="sm"
              isDisabled={!isStoreOpen}
              className="h-8 min-w-14 rounded-full px-3"
              onPress={() => {
                if (item.variants.length) {
                  setItemNotes('');
                  setSelectedItem(item);
                } else {
                  requestAdd(item);
                }
              }}
            >
              <Button.Label className="text-xs font-bold">
                {item.variants.length ? 'Options' : 'Add'}
              </Button.Label>
            </Button>
          )}
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <ScrollView className="flex-1 bg-background p-4">
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </View>
      </ScrollView>
    );
  }

  if (error) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unable to load menu"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadMenu();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  return (
    <View className={`flex-1 ${isGroceryMode ? 'bg-background' : 'bg-white'}`}>
      {!isGroceryMode ? (
        <View
          style={{ paddingTop: insets.top + 6 }}
          className="border-b border-[#ECEEF2] bg-white px-4 pb-2.5"
        >
          <View className="flex-row items-center justify-between gap-2">
            <PressableFeedback
              onPress={() => router.back()}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Back"
              className="h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F4F6]"
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} size={19} color="#1C1E21" />
            </PressableFeedback>

            <View className="min-w-0 flex-1">
              <Text className="text-[16px] font-extrabold text-[#1C1E21]" numberOfLines={1}>
                {data?.store.name}
              </Text>
              <View className="flex-row items-center gap-1.5">
                {typeof data?.store.estimatedDeliveryMinutes === 'number' ? (
                  <View className="flex-row items-center gap-1">
                    <HugeiconsIcon icon={Clock01Icon} size={12} color="#1BA672" />
                    <Text className="text-[12px] font-semibold text-[#1C1E21]">
                      {data.store.estimatedDeliveryMinutes} mins
                    </Text>
                  </View>
                ) : null}
                {typeof data?.store.distanceKm === 'number' ? (
                  <Text className="text-[12px] text-[#686B78]">
                    • {data.store.distanceKm.toFixed(1)} km
                  </Text>
                ) : null}
                {!data?.store.isOpen ? (
                  <Text className="text-[11px] font-bold text-[#E43B4F]">• Closed</Text>
                ) : null}
              </View>
            </View>

            <View className="flex-row items-center gap-1.5">
              <PressableFeedback
                onPress={() => {
                  setSearchFocused(true);
                  scrollToMenu();
                }}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Search menu items"
                className="h-9 w-9 items-center justify-center rounded-full bg-[#F3F4F6]"
              >
                <HugeiconsIcon icon={Search01Icon} size={18} color="#1C1E21" />
              </PressableFeedback>
              <PressableFeedback
                onPress={() => void handleToggleFavorite()}
                isDisabled={favoriteBusy}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={isFavoriteStore ? 'Remove favorite' : 'Add to favorites'}
                className="h-9 w-9 items-center justify-center rounded-full bg-[#F3F4F6]"
              >
                <HugeiconsIcon
                  icon={FavouriteIcon}
                  size={18}
                  color={isFavoriteStore ? '#EF4444' : '#1C1E21'}
                />
              </PressableFeedback>
              <PressableFeedback
                onPress={() => void handleShareStore()}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Share store"
                className="h-9 w-9 items-center justify-center rounded-full bg-[#F3F4F6]"
              >
                <HugeiconsIcon icon={Share01Icon} size={18} color="#1C1E21" />
              </PressableFeedback>
            </View>
          </View>
        </View>
      ) : null}

      <ScrollView
        ref={scrollViewRef}
        className="flex-1"
        contentContainerClassName="pb-28"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadMenu();
            }}
          />
        }
      >
        {isGroceryMode ? (
          <View className="relative h-44 w-full bg-accent/15">
            {resolveApiMediaUrl(data?.store.coverImageUrl) ? (
              <Image
                source={{ uri: resolveApiMediaUrl(data?.store.coverImageUrl)! }}
                className="h-full w-full"
                resizeMode="cover"
              />
            ) : (
              <View className="h-full w-full items-center justify-center bg-accent/10">
                <HugeiconsIcon icon={ShoppingBasket01Icon} size={42} color={accent} />
              </View>
            )}

            <View
              style={{ top: insets.top + 8 }}
              className="absolute right-4 left-4 flex-row items-center justify-between"
            >
              <PressableFeedback
                onPress={() => router.back()}
                accessibilityRole="button"
                accessibilityLabel="Back"
                className="h-10 w-10 items-center justify-center rounded-full bg-surface/90 shadow-none"
              >
                <HugeiconsIcon icon={ArrowLeft01Icon} size={20} color={foreground} />
              </PressableFeedback>

              <View className="flex-row items-center gap-2">
                <PressableFeedback
                  onPress={() => void handleToggleFavorite()}
                  isDisabled={favoriteBusy}
                  accessibilityRole="button"
                  accessibilityLabel={isFavoriteStore ? 'Remove favorite' : 'Add to favorites'}
                  className="h-10 w-10 items-center justify-center rounded-full bg-surface/90 shadow-none"
                >
                  <HugeiconsIcon
                    icon={FavouriteIcon}
                    size={20}
                    color={isFavoriteStore ? '#EF4444' : foreground}
                  />
                </PressableFeedback>
                <PressableFeedback
                  onPress={() => void handleShareStore()}
                  accessibilityRole="button"
                  accessibilityLabel="Share store"
                  className="h-10 w-10 items-center justify-center rounded-full bg-surface/90 shadow-none"
                >
                  <HugeiconsIcon icon={Share01Icon} size={20} color={foreground} />
                </PressableFeedback>
              </View>
            </View>
          </View>
        ) : null}

        <View
          className={isGroceryMode ? 'gap-4 px-4 pt-4' : 'gap-3 bg-white pt-3'}
          onLayout={(event) => {
            contentWrapperYRef.current = event.nativeEvent.layout.y;
          }}
        >
          {isGroceryMode ? (
            <View className="gap-1.5 rounded-3xl border border-border bg-surface p-4 shadow-none">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="flex-1 text-xl font-extrabold text-foreground" numberOfLines={2}>
                  {data?.store.name}
                </Text>
                <View
                  className={`rounded-full px-2.5 py-1 ${
                    data?.store.isOpen ? 'bg-success/15' : 'bg-danger/10'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      data?.store.isOpen ? 'text-success' : 'text-danger'
                    }`}
                  >
                    {data?.store.isOpen ? 'Open' : 'Closed'}
                  </Text>
                </View>
              </View>

              <View className="flex-row flex-wrap items-center gap-2">
                {typeof data?.store.ratingAverage === 'number' &&
                (data.store.ratingCount ?? 0) > 0 ? (
                  <View className="flex-row items-center gap-1">
                    <HugeiconsIcon icon={StarIcon} size={13} color={warning} />
                    <Text className="text-xs font-semibold text-foreground">
                      {data.store.ratingAverage.toFixed(1)} ({data.store.ratingCount})
                    </Text>
                  </View>
                ) : null}
                {typeof data?.store.estimatedDeliveryMinutes === 'number' ? (
                  <Text className="text-xs font-medium text-muted">
                    • {data.store.estimatedDeliveryMinutes} min
                  </Text>
                ) : null}
                {typeof data?.store.distanceKm === 'number' ? (
                  <Text className="text-xs font-medium text-muted">
                    • {data.store.distanceKm.toFixed(1)} km
                  </Text>
                ) : null}
                <Text className="text-xs font-medium text-muted">• Grocery & Essentials</Text>
              </View>

              <View className="mt-2 flex-row items-center justify-between gap-3 border-t border-border/60 pt-3">
                <View className="flex-1">
                  <Text className="text-xs font-bold text-foreground">
                    {subscriberCount === 1
                      ? '1 Subscriber'
                      : `${subscriberCount} Subscribers`}
                  </Text>
                  <Text className="text-[11px] text-muted" numberOfLines={1}>
                    {isFollowingStore
                      ? 'Following for new items & offers'
                      : 'Follow channel for new items & offers'}
                  </Text>
                </View>
                <Button
                  size="sm"
                  variant={isFollowingStore ? 'secondary' : 'primary'}
                  isDisabled={followBusy}
                  onPress={() => void toggleFollowStore()}
                >
                  <Button.Label>
                    {followBusy
                      ? 'Updating…'
                      : isFollowingStore
                        ? 'Following ✓'
                        : 'Follow'}
                  </Button.Label>
                </Button>
              </View>
            </View>
          ) : (
            <View className="gap-2.5 px-4">
              <View className="rounded-2xl border border-[#ECEEF2] bg-[#FAFAFB] p-3.5">
                <View className="flex-row items-center justify-between gap-2">
                  <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
                    {typeof data?.store.ratingAverage === 'number' &&
                    (data.store.ratingCount ?? 0) > 0 ? (
                      <View className="flex-row items-center gap-1 rounded-full bg-[#1BA672] px-2 py-0.5">
                        <HugeiconsIcon icon={StarIcon} size={11} color="#FFFFFF" />
                        <Text className="text-[11px] font-bold text-white">
                          {data.store.ratingAverage.toFixed(1)} ({data.store.ratingCount})
                        </Text>
                      </View>
                    ) : null}
                    {typeof data?.store.costForTwo === 'number' ? (
                      <Text className="text-xs font-semibold text-[#1C1E21]">
                        ₹{data.store.costForTwo} for two
                      </Text>
                    ) : null}
                    {data?.store.isPureVeg ? (
                      <View className="flex-row items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5">
                        <VegNonVegIndicator isVegetarian size="sm" />
                        <Text className="text-[10px] font-bold text-[#1BA672]">Pure Veg</Text>
                      </View>
                    ) : null}
                  </View>

                  <Button
                    size="sm"
                    variant={isFollowingStore ? 'secondary' : 'outline'}
                    isDisabled={followBusy}
                    className="h-8 rounded-full px-3"
                    onPress={() => void toggleFollowStore()}
                  >
                    <Button.Label className="text-xs font-bold">
                      {followBusy ? '…' : isFollowingStore ? 'Following ✓' : 'Follow'}
                    </Button.Label>
                  </Button>
                </View>

                {data?.store.cuisines?.length ? (
                  <Text className="mt-1.5 text-xs text-[#686B78]" numberOfLines={1}>
                    {data.store.cuisines.join(', ')}
                  </Text>
                ) : null}
              </View>
            </View>
          )}

          {data?.store && !isStoreOpen ? (
            <View
              className="mx-4 rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3"
              accessibilityRole="alert"
            >
              <Text className="text-sm font-bold text-[#DC2626]">Store is currently closed</Text>
              <Text className="mt-0.5 text-xs text-[#B91C1C]">
                Ordering is unavailable right now. You can still browse the menu.
              </Text>
            </View>
          ) : null}

          {data?.offers.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="px-4 gap-2"
            >
              {data.offers.map((offer) => {
                const code = offer.code?.trim();
                const isApplied = Boolean(code && appliedOfferCode === code);
                return (
                  <PressableFeedback
                    key={offer.id}
                    onPress={() => {
                      if (!storeId || !code) {
                        showToast({ title: offer.title, tone: 'info' });
                        return;
                      }
                      if (isApplied) {
                        clearAppliedOfferCode(storeId);
                        showToast({
                          title: 'Coupon removed',
                          description: `${code} removed from this store.`,
                          tone: 'info',
                        });
                      } else {
                        setAppliedOfferCode(storeId, code);
                        showToast({
                          title: `Coupon ${code} selected`,
                          description:
                            'It will be applied automatically in your Cart & Checkout.',
                          tone: 'success',
                        });
                      }
                    }}
                    accessibilityRole="button"
                    className={`flex-row items-center gap-2 rounded-2xl border px-3.5 py-2 ${
                      isApplied
                        ? 'border-[#1BA672] bg-[#ECFDF5]'
                        : 'border-[#E5E7EB] bg-white'
                    }`}
                  >
                    <HugeiconsIcon icon={Tag01Icon} size={14} color="#1BA672" />
                    <View>
                      <Text className="text-xs font-bold text-[#1C1E21]">
                        {offer.title}
                        {isApplied ? ' ✓' : ''}
                      </Text>
                      {code ? (
                        <Text className="text-[10px] font-semibold text-[#686B78] uppercase">
                          {isApplied ? `Applied: ${code}` : `Use code ${code}`}
                        </Text>
                      ) : null}
                    </View>
                  </PressableFeedback>
                );
              })}
            </ScrollView>
          ) : null}

          <View
            className={isGroceryMode ? 'gap-3' : 'gap-3 px-4 pt-1'}
            onLayout={(event) => {
              menuControlsYRef.current = event.nativeEvent.layout.y;
            }}
          >
            <SearchBar
              value={search}
              onChangeText={setSearch}
              autoFocus={searchFocused}
              onBlur={() => setSearchFocused(false)}
              placeholder={isGroceryMode ? 'Search for products...' : 'Search for dishes...'}
              className="bg-[#F3F4F6] rounded-2xl"
              inputClassName="bg-[#F3F4F6] text-[#1C1E21]"
            />

            {isGroceryMode ? (
              <CategoryChips
                categories={groceryCategoryChips}
                selectedId={selectedCategoryId}
                onSelect={(id) => setSelectedCategoryId(id ?? 'all')}
              />
            ) : (
              <View className="gap-2.5">
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View className="flex-row items-center gap-2">
                    <PressableFeedback
                      onPress={() => setDietaryFilter((prev) => (prev === 'veg' ? 'all' : 'veg'))}
                      accessibilityRole="button"
                      accessibilityState={{ selected: dietaryFilter === 'veg' }}
                      className={`flex-row items-center gap-1.5 rounded-full border px-3.5 py-1.5 ${
                        dietaryFilter === 'veg'
                          ? 'border-[#1BA672] bg-[#ECFDF5]'
                          : 'border-[#E5E7EB] bg-white'
                      }`}
                    >
                      <VegNonVegIndicator isVegetarian size="sm" />
                      <Text
                        className={`text-xs font-bold ${
                          dietaryFilter === 'veg' ? 'text-[#1BA672]' : 'text-[#374151]'
                        }`}
                      >
                        Pure Veg
                      </Text>
                    </PressableFeedback>

                    <PressableFeedback
                      onPress={() => setRatings4PlusOnly((prev) => !prev)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: ratings4PlusOnly }}
                      className={`flex-row items-center gap-1.5 rounded-full border px-3.5 py-1.5 ${
                        ratings4PlusOnly
                          ? 'border-[#1BA672] bg-[#ECFDF5]'
                          : 'border-[#E5E7EB] bg-white'
                      }`}
                    >
                      <HugeiconsIcon
                        icon={StarIcon}
                        size={12}
                        color={ratings4PlusOnly ? '#1BA672' : '#686B78'}
                      />
                      <Text
                        className={`text-xs font-bold ${
                          ratings4PlusOnly ? 'text-[#1BA672]' : 'text-[#374151]'
                        }`}
                      >
                        Ratings 4.0+
                      </Text>
                    </PressableFeedback>

                    <PressableFeedback
                      onPress={() => setBestsellersOnly((prev) => !prev)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: bestsellersOnly }}
                      className={`flex-row items-center gap-1.5 rounded-full border px-3.5 py-1.5 ${
                        bestsellersOnly
                          ? 'border-[#E46D47] bg-[#FFF3EC]'
                          : 'border-[#E5E7EB] bg-white'
                      }`}
                    >
                      <Text
                        className={`text-xs font-bold ${
                          bestsellersOnly ? 'text-[#E46D47]' : 'text-[#374151]'
                        }`}
                      >
                        Bestseller
                      </Text>
                    </PressableFeedback>
                  </View>
                </ScrollView>

                {sectionTabs.length > 1 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View className="flex-row gap-5 border-b border-[#ECEEF2] px-1">
                      {sectionTabs.map((tab) => {
                        const active = selectedSection === tab;
                        return (
                          <PressableFeedback
                            key={tab}
                            onPress={() => setSelectedSection(tab)}
                            accessibilityRole="button"
                            className={`border-b-2 pb-2.5 ${
                              active ? 'border-[#1BA672]' : 'border-transparent'
                            }`}
                          >
                            <Text
                              className={`text-[13px] font-bold ${
                                active ? 'text-[#1BA672]' : 'text-[#686B78]'
                              }`}
                            >
                              {tab}
                            </Text>
                          </PressableFeedback>
                        );
                      })}
                    </View>
                  </ScrollView>
                ) : null}
              </View>
            )}
          </View>

          {!isGroceryMode && !search.trim() && recommendedPairs.length > 0 ? (
            <View className="mt-1">
              <View className="h-2 bg-[#F4F5F7]" />
              <View className="gap-3 px-4 py-4">
                <View className="flex-row items-center justify-between">
                  <Text className="text-[17px] font-extrabold text-[#1C1E21]">
                    Recommended ({recommendedItems.length})
                  </Text>
                </View>

                <View className="gap-3">
                  {recommendedPairs.map(([leftItem, rightItem], pairIndex) => {
                    const leftHandlers = getItemCardHandlers(leftItem);
                    const rightHandlers = rightItem ? getItemCardHandlers(rightItem) : null;
                    return (
                      <View
                        key={`rec-row-${leftItem.id}-${pairIndex}`}
                        className="flex-row items-stretch gap-3"
                      >
                        <RecommendedGridCard
                          item={leftItem}
                          totalQuantity={leftHandlers.totalQuantity}
                          isStoreOpen={isStoreOpen}
                          onPress={leftHandlers.onPress}
                          onAdd={leftHandlers.onAdd}
                          onDecrease={leftHandlers.onDecrease}
                          onOpenOptions={leftHandlers.onOpenOptions}
                          onViewCart={() => router.push('/cart')}
                        />
                        {rightItem && rightHandlers ? (
                          <RecommendedGridCard
                            item={rightItem}
                            totalQuantity={rightHandlers.totalQuantity}
                            isStoreOpen={isStoreOpen}
                            onPress={rightHandlers.onPress}
                            onAdd={rightHandlers.onAdd}
                            onDecrease={rightHandlers.onDecrease}
                            onOpenOptions={rightHandlers.onOpenOptions}
                            onViewCart={() => router.push('/cart')}
                          />
                        ) : (
                          <View className="flex-1" />
                        )}
                      </View>
                    );
                  })}
                </View>
              </View>
            </View>
          ) : null}

          {isGroceryMode && !search.trim() && comboMenuItems.length > 0 ? (
            <View className="gap-2.5">
              <View className="flex-row items-center justify-between">
                <View>
                  <Text className="text-base font-extrabold text-foreground">Value Combos</Text>
                  <Text className="text-xs text-muted">Bundle essentials and save more</Text>
                </View>
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() => {
                    setSelectedCategoryId('combos');
                    scrollToMenu();
                  }}
                  className="min-h-10 rounded-xl px-2"
                >
                  <Button.Label className="text-xs font-semibold text-accent">
                    See all →
                  </Button.Label>
                </Button>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
                <View className="flex-row gap-3 px-1">
                  {comboMenuItems.map(renderHorizontalGroceryComboCard)}
                </View>
              </ScrollView>
            </View>
          ) : null}

          {visibleItems.length === 0 ? (
            <View className="px-4 py-6">
              <AppEmptyState
                title="No items found"
                description="Try clearing a filter or searching another dish."
              />
            </View>
          ) : isGroceryMode ? (
            <View className="gap-3">{visibleItems.map(renderGroceryItem)}</View>
          ) : (
            <View>
              {groupedMenuSections.map((group) => (
                <View key={group.sectionName}>
                  <View className="h-2 bg-[#F4F5F7]" />
                  <View className="px-4 pt-4 pb-2">
                    <View className="mb-1 flex-row items-center justify-between">
                      <Text className="text-[17px] font-extrabold text-[#1C1E21]">
                        {group.sectionName} ({group.items.length})
                      </Text>
                    </View>
                    <View>
                      {group.items.map((item, idx) => {
                        const handlers = getItemCardHandlers(item);
                        return (
                          <CategoryMenuItemRow
                            key={item.id}
                            item={item}
                            totalQuantity={handlers.totalQuantity}
                            isStoreOpen={isStoreOpen}
                            isLast={idx === group.items.length - 1}
                            onPress={handlers.onPress}
                            onAdd={handlers.onAdd}
                            onDecrease={handlers.onDecrease}
                            onOpenOptions={handlers.onOpenOptions}
                          />
                        );
                      })}
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}

          {isGroceryMode ? (
            <View className="gap-3">
              <ScheduleSlotPicker
                title="Preferred Grocery Delivery Slot"
                slots={grocerySlots}
                value={selectedSlotId}
                onChange={(slotId, slot) => {
                  setSelectedSlotId(slotId);
                  setSelectedSlot(slot);
                }}
              />
              <View className="gap-2 rounded-3xl border border-border bg-surface p-4 shadow-none">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-semibold text-foreground">
                    If an item is unavailable
                  </Text>
                  {storeItems.length > 0 ? (
                    <PressableFeedback
                      onPress={() => setGroceryReviewOpen(true)}
                      accessibilityRole="button"
                    >
                      <Text className="text-xs font-bold text-accent">
                        Review Basket ({storeItems.length})
                      </Text>
                    </PressableFeedback>
                  ) : null}
                </View>
                <View className="flex-row flex-wrap gap-2">
                  {(
                    [
                      { key: 'call_me', label: 'Call me' },
                      { key: 'best_match', label: 'Best match' },
                      { key: 'refund_item', label: 'Refund item' },
                    ] as const
                  ).map((pref) => {
                    const active = substitutionPreference === pref.key;
                    return (
                      <PressableFeedback
                        key={pref.key}
                        onPress={() => setSubstitutionPreference(pref.key)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        className={`rounded-full border px-3 py-1.5 ${
                          active ? 'border-accent bg-accent/10' : 'border-border bg-background'
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            active ? 'text-accent' : 'text-foreground'
                          }`}
                        >
                          {pref.label}
                        </Text>
                      </PressableFeedback>
                    );
                  })}
                </View>
                {selectedSlot ? (
                  <Text className="text-xs text-muted">Selected slot: {selectedSlot.label}</Text>
                ) : null}
              </View>
            </View>
          ) : null}

          {data?.store.fssaiLicenseNumber ? (
            <View className="mt-2 rounded-2xl border border-border bg-surface px-4 py-3">
              <Text className="text-[11px] font-semibold text-muted">
                FSSAI Lic. No. {data.store.fssaiLicenseNumber}
              </Text>
            </View>
          ) : null}
        </View>
      </ScrollView>

      {storeItems.length > 0 ? (
        <View className="absolute right-4 bottom-3 left-4">
          <CartFloatingBar
            itemCount={storeCart?.itemCount ?? 0}
            totalLabel={formatPaiseAsInr(storeCart?.subtotalPaise ?? 0)}
            onPress={() => router.push('/cart')}
          />
        </View>
      ) : null}

      <BottomSheet
        visible={groceryReviewOpen}
        title="Grocery Basket Preview"
        onClose={() => setGroceryReviewOpen(false)}
      >
        <View className="gap-3 pb-6">
          <OrderItemsList
            items={storeItems.map((line) => {
              const matchedItem = data?.items.find((i) => i.id === line.catalogItemId);
              return {
                id: line.lineItemId,
                name: line.name,
                quantity: line.quantity,
                unitPrice: paiseToRupees(line.unitPricePaise),
                lineTotal: paiseToRupees(line.unitPricePaise * line.quantity),
                mrp: matchedItem?.mrp ?? matchedItem?.compareAtPrice ?? undefined,
                unitLabel: matchedItem?.unitLabel ?? undefined,
              };
            })}
          />
          <Text className="text-xs text-muted">
            Substitution preference: {substitutionPreference.replace('_', ' ')}
            {selectedSlot ? ` · Slot: ${selectedSlot.label}` : ''}
          </Text>
          <Button
            className="rounded-full"
            onPress={() => {
              setGroceryReviewOpen(false);
              router.push('/cart');
            }}
          >
            <Button.Label>Proceed to Cart</Button.Label>
          </Button>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={Boolean(selectedItem)}
        title={selectedItem?.name}
        onClose={() => {
          setSelectedItem(null);
          setSelectedVariantId(null);
          setSelectedModifierIdsByGroup({});
          setItemNotes('');
        }}
      >
        <View className="gap-3 pb-6">
          {selectedItem &&
          (selectedItem.isFeatured ||
            selectedItem.isVegan ||
            selectedItem.spiceLevel ||
            selectedItem.preparationTimeMinutes ||
            selectedItem.calories ||
            (selectedItem.allergens?.length ?? 0) > 0) ? (
            <View className="gap-1.5 rounded-2xl border border-border bg-surface p-3">
              <View className="flex-row flex-wrap gap-1.5">
                {selectedItem.isFeatured ? (
                  <View className="rounded-full bg-warning/15 px-2.5 py-0.5">
                    <Text className="text-[11px] font-bold text-warning">Bestseller</Text>
                  </View>
                ) : null}
                {selectedItem.isVegan ? (
                  <View className="rounded-full bg-success/15 px-2.5 py-0.5">
                    <Text className="text-[11px] font-bold text-success">Vegan</Text>
                  </View>
                ) : null}
                {selectedItem.spiceLevel ? (
                  <View className="rounded-full bg-accent/10 px-2.5 py-0.5">
                    <Text className="text-[11px] font-semibold text-accent">
                      Spice: {selectedItem.spiceLevel}
                    </Text>
                  </View>
                ) : null}
                {selectedItem.preparationTimeMinutes ? (
                  <View className="rounded-full bg-background px-2.5 py-0.5">
                    <Text className="text-[11px] font-medium text-muted">
                      Prep ~{selectedItem.preparationTimeMinutes}m
                    </Text>
                  </View>
                ) : null}
                {selectedItem.calories ? (
                  <View className="rounded-full bg-background px-2.5 py-0.5">
                    <Text className="text-[11px] font-medium text-muted">
                      {selectedItem.calories} kcal
                    </Text>
                  </View>
                ) : null}
              </View>
              {selectedItem.allergens && selectedItem.allergens.length > 0 ? (
                <Text className="text-[11px] text-muted">
                  Allergens: {selectedItem.allergens.join(', ')}
                </Text>
              ) : null}
            </View>
          ) : null}

          {selectedItem?.variants.some((v) => v.isAvailable) ? (
            <View className="gap-2">
              <Text className="text-xs font-bold text-foreground uppercase">
                Choose Size / Base
              </Text>
              {selectedItem.variants
                .filter((variant) => variant.isAvailable)
                .map((variant) => {
                  const active = selectedVariantId === variant.id;
                  return (
                    <PressableFeedback
                      key={variant.id}
                      isDisabled={!isStoreOpen}
                      onPress={() => setSelectedVariantId(variant.id)}
                      className={`flex-row items-center justify-between rounded-2xl border p-3.5 ${
                        active ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                      }`}
                    >
                      <View className="flex-1 pr-3">
                        <Text className="text-sm font-bold text-foreground">{variant.name}</Text>
                        {Object.keys(variant.attributes).length > 0 ? (
                          <Text className="mt-0.5 text-xs text-muted">
                            {Object.entries(variant.attributes)
                              .map(([key, value]) => `${key}: ${value}`)
                              .join(' · ')}
                          </Text>
                        ) : null}
                      </View>
                      <Text className="text-sm font-extrabold text-accent">
                        {formatPaiseAsInr(parseDecimalStringToPaise(variant.price))}
                      </Text>
                    </PressableFeedback>
                  );
                })}
            </View>
          ) : null}

          {(selectedItem?.modifierGroups ?? []).map((group) => {
            const selectedIds = selectedModifierIdsByGroup[group.id] ?? [];
            const isSingle = group.selectionType === 'single';
            return (
              <View key={group.id} className="gap-2">
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs font-bold text-foreground uppercase">{group.name}</Text>
                  <Text className="text-[11px] font-semibold text-muted">
                    {group.isRequired
                      ? `Required${isSingle ? '' : ` (${Math.max(1, group.minSelect)}–${group.maxSelect})`}`
                      : `Optional (up to ${group.maxSelect})`}
                  </Text>
                </View>
                {group.options
                  .filter((opt) => opt.isAvailable)
                  .map((opt) => {
                    const checked = selectedIds.includes(opt.id);
                    const deltaPaise = parseDecimalStringToPaise(opt.priceDelta);
                    return (
                      <PressableFeedback
                        key={opt.id}
                        isDisabled={!isStoreOpen}
                        onPress={() => {
                          setSelectedModifierIdsByGroup((prev) => {
                            const current = prev[group.id] ?? [];
                            if (isSingle) {
                              return Object.assign({}, prev, { [group.id]: [opt.id] });
                            }
                            if (current.includes(opt.id)) {
                              return Object.assign({}, prev, {
                                [group.id]: current.filter((id) => id !== opt.id),
                              });
                            }
                            if (current.length >= group.maxSelect) {
                              showToast({
                                title: `Max ${group.maxSelect} option(s) for ${group.name}`,
                                tone: 'warning',
                              });
                              return prev;
                            }
                            return Object.assign({}, prev, {
                              [group.id]: [...current, opt.id],
                            });
                          });
                        }}
                        className={`flex-row items-center justify-between rounded-2xl border p-3.5 ${
                          checked ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                        }`}
                      >
                        <View className="flex-row items-center gap-2.5">
                          <View
                            className={`h-4 w-4 items-center justify-center rounded border ${
                              opt.isVegetarian ? 'border-success' : 'border-danger'
                            }`}
                          >
                            <View
                              className={`h-2 w-2 rounded-full ${
                                opt.isVegetarian ? 'bg-success' : 'bg-danger'
                              }`}
                            />
                          </View>
                          <Text className="text-sm font-semibold text-foreground">{opt.name}</Text>
                        </View>
                        <Text className="text-xs font-bold text-accent">
                          {deltaPaise > 0 ? `+${formatPaiseAsInr(deltaPaise)}` : 'Free'}
                        </Text>
                      </PressableFeedback>
                    );
                  })}
              </View>
            );
          })}

          <View className="gap-1.5">
            <Text className="text-xs font-semibold text-muted">
              Special Instructions / Cooking Note (optional)
            </Text>
            <TextInput
              value={itemNotes}
              onChangeText={setItemNotes}
              placeholder="e.g. Less spicy, no onions, extra sauce..."
              placeholderTextColor={muted}
              multiline
              maxLength={200}
              className="min-h-16 rounded-2xl border border-border bg-field px-3.5 py-2.5 text-sm text-foreground"
              accessibilityLabel="Special Instructions or Cooking Note"
            />
          </View>

          {selectedItem ? (
            <Button
              isDisabled={!isStoreOpen}
              className="rounded-full"
              onPress={() => {
                const chosenVariant = selectedVariantId
                  ? selectedItem.variants.find((v) => v.id === selectedVariantId)
                  : undefined;
                if (selectedItem.variants.some((v) => v.isAvailable) && !chosenVariant) {
                  showToast({ title: 'Please choose an option', tone: 'warning' });
                  return;
                }
                const allOptionIds: string[] = [];
                for (const group of selectedItem.modifierGroups ?? []) {
                  const chosen = selectedModifierIdsByGroup[group.id] ?? [];
                  const effectiveMin = group.isRequired
                    ? Math.max(1, group.minSelect)
                    : group.minSelect;
                  if (chosen.length < effectiveMin) {
                    showToast({
                      title: `Select at least ${effectiveMin} for ${group.name}`,
                      tone: 'warning',
                    });
                    return;
                  }
                  allOptionIds.push(...chosen);
                }
                requestAdd(
                  selectedItem,
                  chosenVariant,
                  itemNotes.trim() ? itemNotes.trim() : undefined,
                  allOptionIds,
                );
              }}
            >
              <Button.Label>
                {(() => {
                  const chosenVariant = selectedVariantId
                    ? selectedItem.variants.find((v) => v.id === selectedVariantId)
                    : undefined;
                  const basePaise = parseDecimalStringToPaise(
                    chosenVariant?.price ?? selectedItem.basePrice,
                  );
                  let modPaise = 0;
                  for (const group of selectedItem.modifierGroups ?? []) {
                    const chosen = selectedModifierIdsByGroup[group.id] ?? [];
                    for (const opt of group.options) {
                      if (chosen.includes(opt.id)) {
                        modPaise += parseDecimalStringToPaise(opt.priceDelta);
                      }
                    }
                  }
                  return `Add to Cart · ${formatPaiseAsInr(basePaise + modPaise)}`;
                })()}
              </Button.Label>
            </Button>
          ) : null}
        </View>
      </BottomSheet>
    </View>
  );
}
