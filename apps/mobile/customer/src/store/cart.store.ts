import { create } from 'zustand';
import { mobileCustomerApi } from '../lib/auth';
import {
  createCanonicalCartController,
  createInitialCanonicalCartState,
  type CanonicalCartLineItem,
  type CanonicalCartState,
  type CanonicalStoreCart,
  type CartOrderType,
} from './canonical-cart';

export type { CanonicalCartLineItem, CanonicalStoreCart, CartOrderType };

export interface CartStoreState extends CanonicalCartState {
  appliedOfferByStore: Record<string, string | null>;
  loadAllCarts: () => Promise<Record<string, CanonicalStoreCart>>;
  loadStoreCart: (storeId: string, storeNameHint?: string) => Promise<CanonicalStoreCart | null>;
  setActiveCartStore: (storeId: string | null) => void;
  setAppliedOfferCode: (storeId: string, code: string | null) => void;
  clearAppliedOfferCode: (storeId: string) => void;
  addItemToCart: (input: {
    storeId: string;
    storeName?: string;
    catalogItemId: string;
    variantId?: string | null;
    selectedModifierOptionIds?: string[];
    name: string;
    itemType?: CartOrderType;
    delta?: number;
    notes?: string;
  }) => Promise<CanonicalCartLineItem>;
  updateLineQuantity: (input: {
    storeId: string;
    lineItemId: string;
    quantity: number;
    notes?: string;
  }) => Promise<CanonicalCartLineItem | null>;
  removeLineItem: (input: { storeId: string; lineItemId: string }) => Promise<void>;
  clearStoreCart: (storeId: string) => Promise<void>;
  clearCachedStoreCart: (storeId: string) => void;
  resetCart: () => void;
  runWithStoreOrderLock: <T>(storeIds: string[], task: () => Promise<T>) => Promise<T>;
}

export const useCartStore = create<CartStoreState>()((set, get) => {
  const controller = createCanonicalCartController(
    mobileCustomerApi,
    () => ({
      cartsByStore: get().cartsByStore,
      activeCartStoreId: get().activeCartStoreId,
      cartLoading: get().cartLoading,
      cartMutatingByKey: get().cartMutatingByKey,
      cartError: get().cartError,
    }),
    (updater) => {
      set((prev) => {
        const nextCartState = updater({
          cartsByStore: prev.cartsByStore,
          activeCartStoreId: prev.activeCartStoreId,
          cartLoading: prev.cartLoading,
          cartMutatingByKey: prev.cartMutatingByKey,
          cartError: prev.cartError,
        });
        return nextCartState;
      });
    },
  );

  const clearAppliedOfferCode = (storeId: string) => {
    if (!storeId) return;
    set((prev) => {
      if (!(storeId in prev.appliedOfferByStore)) return prev;
      const next = { ...prev.appliedOfferByStore };
      delete next[storeId];
      return { appliedOfferByStore: next };
    });
  };

  return {
    ...createInitialCanonicalCartState(),
    appliedOfferByStore: {},
    loadAllCarts: controller.loadAllCarts,
    loadStoreCart: controller.loadStoreCart,
    setActiveCartStore: controller.setActiveCartStore,
    setAppliedOfferCode: (storeId, code) => {
      if (!storeId) return;
      const normalized = code?.trim() ? code.trim() : null;
      set((prev) => {
        if ((prev.appliedOfferByStore[storeId] ?? null) === normalized) return prev;
        if (normalized === null) {
          const next = { ...prev.appliedOfferByStore };
          delete next[storeId];
          return { appliedOfferByStore: next };
        }
        return { appliedOfferByStore: { ...prev.appliedOfferByStore, [storeId]: normalized } };
      });
    },
    clearAppliedOfferCode,
    addItemToCart: controller.addItemToCart,
    updateLineQuantity: async (input) => {
      const updated = await controller.updateLineQuantity(input);
      if (!get().cartsByStore[input.storeId]) {
        clearAppliedOfferCode(input.storeId);
      }
      return updated;
    },
    removeLineItem: async (input) => {
      await controller.removeLineItem(input);
      if (!get().cartsByStore[input.storeId]) {
        clearAppliedOfferCode(input.storeId);
      }
    },
    clearStoreCart: async (storeId) => {
      await controller.clearStoreCart(storeId);
      clearAppliedOfferCode(storeId);
    },
    clearCachedStoreCart: (storeId) => {
      controller.clearCachedStoreCart(storeId);
      clearAppliedOfferCode(storeId);
    },
    resetCart: () => {
      controller.clearAllCachedCarts();
      set({ appliedOfferByStore: {} });
    },
    runWithStoreOrderLock: controller.runWithStoreOrderLock,
  };
});

/** Selector: currently active store cart, or null. */
export const useActiveCart = () =>
  useCartStore((s) => (s.activeCartStoreId ? (s.cartsByStore[s.activeCartStoreId] ?? null) : null));

/** Selector: cart for a specific store ID. */
export const useStoreCart = (storeId: string | null | undefined) =>
  useCartStore((s) => (storeId ? (s.cartsByStore[storeId] ?? null) : null));

/** Selector: total item count across all store carts. */
export const useCartItemCount = () =>
  useCartStore((s) =>
    Object.values(s.cartsByStore).reduce((total, cart) => total + cart.itemCount, 0),
  );

/** Selector: applied offer code for a specific store ID. */
export const useAppliedOffer = (storeId: string | null | undefined) =>
  useCartStore((s) => (storeId ? (s.appliedOfferByStore[storeId] ?? null) : null));
