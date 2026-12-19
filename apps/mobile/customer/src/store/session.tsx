import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { APP_IDS } from '@org/constants';
import {
  isUnauthorizedAuthError,
  performSafeSignOut,
  resolveBootRoute,
  type BootRouteResult,
} from '@org/auth/mobile-gate';
import type { AuthenticatedIdentity } from '@org/types';
import {
  mobileCustomerApi,
  mobileCustomerAuthClient,
  subscribeCustomerUnauthorized,
} from '../lib/auth';
import { registerCustomerGeocoder } from '../lib/geocoder';
import { registerCustomerPushNotifications } from '../lib/notifications';
import { ordersApi } from '../services/api/orders.api';
import {
  useCartStore,
  type CanonicalCartLineItem,
  type CanonicalStoreCart,
  type CartOrderType,
} from './cart.store';
import { useCatalogStore } from './catalog.store';
import { useNotificationsStore } from './notifications.store';

registerCustomerGeocoder();

export type { CanonicalCartLineItem, CanonicalStoreCart, CartOrderType };

interface SessionContextValue {
  identity: AuthenticatedIdentity | null;
  identityJwt: string | null;
  refreshIdentityJwt: () => Promise<string | null>;
  isLoading: boolean;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  bootError: string | null;
  crashRecoveryRoute: string | null;
  clearCrashRecoveryRoute: () => void;
  bootstrap: () => Promise<BootRouteResult>;
  refreshIdentity: () => Promise<AuthenticatedIdentity | null>;
  signOut: () => Promise<void>;
  cartsByStore: Record<string, CanonicalStoreCart>;
  activeCartStoreId: string | null;
  activeCart: CanonicalStoreCart | null;
  appliedOfferByStore: Record<string, string | null>;
  cartLoading: boolean;
  cartMutatingByKey: Record<string, boolean>;
  cartError: string | null;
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
  runWithStoreOrderLock: <T>(storeIds: string[], task: () => Promise<T>) => Promise<T>;
}

const ACTIVE_ORDER_STATUSES = new Set([
  'confirmed',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
  'partner_assigned',
  'picked_up',
  'in_transit',
]);

const SessionContext = createContext<SessionContextValue | null>(null);

function resetAllCustomerStores() {
  useCartStore.getState().resetCart();
  useNotificationsStore.getState().resetNotifications();
  useCatalogStore.getState().resetCatalog();
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<AuthenticatedIdentity | null>(null);
  const [identityJwt, setIdentityJwt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [crashRecoveryRoute, setCrashRecoveryRoute] = useState<string | null>(null);

  const cartsByStore = useCartStore((s) => s.cartsByStore);
  const activeCartStoreId = useCartStore((s) => s.activeCartStoreId);
  const appliedOfferByStore = useCartStore((s) => s.appliedOfferByStore);
  const cartLoading = useCartStore((s) => s.cartLoading);
  const cartMutatingByKey = useCartStore((s) => s.cartMutatingByKey);
  const cartError = useCartStore((s) => s.cartError);
  const loadAllCarts = useCartStore((s) => s.loadAllCarts);
  const loadStoreCart = useCartStore((s) => s.loadStoreCart);
  const setActiveCartStore = useCartStore((s) => s.setActiveCartStore);
  const setAppliedOfferCode = useCartStore((s) => s.setAppliedOfferCode);
  const clearAppliedOfferCode = useCartStore((s) => s.clearAppliedOfferCode);
  const addItemToCart = useCartStore((s) => s.addItemToCart);
  const updateLineQuantity = useCartStore((s) => s.updateLineQuantity);
  const removeLineItem = useCartStore((s) => s.removeLineItem);
  const clearStoreCart = useCartStore((s) => s.clearStoreCart);
  const clearCachedStoreCart = useCartStore((s) => s.clearCachedStoreCart);
  const runWithStoreOrderLock = useCartStore((s) => s.runWithStoreOrderLock);

  const refreshIdentityJwt = useCallback(async (): Promise<string | null> => {
    try {
      const token = await mobileCustomerAuthClient.getIdentityToken();
      setIdentityJwt(token);
      return token;
    } catch {
      setIdentityJwt(null);
      return null;
    }
  }, []);

  const identityRef = useRef<AuthenticatedIdentity | null>(null);
  identityRef.current = identity;

  const clearCrashRecoveryRoute = useCallback(() => {
    setCrashRecoveryRoute(null);
  }, []);

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  const bootstrap = useCallback(async (): Promise<BootRouteResult> => {
    setIsLoading(true);
    setBootError(null);
    try {
      const result = await resolveBootRoute({
        appId: APP_IDS.CUSTOMER,
        authClient: mobileCustomerAuthClient,
        apiClient: mobileCustomerApi,
        getCrashRecoveryRoute: async () => {
          try {
            const orders = await ordersApi.listMine(20, 0);
            const active = orders.find((o) => ACTIVE_ORDER_STATUSES.has(o.status));
            return active ? `/orders/${active.id}` : null;
          } catch {
            return null;
          }
        },
      });
      if (result.target === 'retry') {
        setBootError('Your session could not be checked. Try again when you are online.');
      } else {
        setIdentity(result.identity);
        if (!result.identity) setIdentityJwt(null);
        if (result.identity) {
          setSessionExpired(false);
          void refreshIdentityJwt();
        }
        setCrashRecoveryRoute(result.crashRecoveryRoute);
        if (result.identity?.customerProfile) {
          void registerCustomerPushNotifications();
          void useCartStore.getState().loadAllCarts().catch(() => undefined);
          void useNotificationsStore.getState().fetchNotifications().catch(() => undefined);
        }
      }
      return result;
    } catch (error) {
      setBootError(error instanceof Error ? error.message : 'Your session could not be checked.');
      return { target: 'retry', identity: null, crashRecoveryRoute: null };
    } finally {
      setIsLoading(false);
    }
  }, [refreshIdentityJwt]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return subscribeCustomerUnauthorized(() => {
      setIdentity(null);
      setIdentityJwt(null);
      setSessionExpired(true);
      resetAllCustomerStores();
    });
  }, []);

  const refreshIdentity = useCallback(async (): Promise<AuthenticatedIdentity | null> => {
    try {
      const me = await mobileCustomerApi.getMe();
      setIdentity(me);
      setSessionExpired(false);
      setBootError(null);
      return me;
    } catch (err) {
      if (isUnauthorizedAuthError(err)) {
        await mobileCustomerAuthClient.clearToken();
        setIdentity(null);
        setIdentityJwt(null);
        return null;
      }
      return identityRef.current;
    }
  }, []);

  const signOut = useCallback(async () => {
    await performSafeSignOut({
      authClient: mobileCustomerAuthClient,
      userId: identity?.userId ?? null,
    });
    setIdentity(null);
    setIdentityJwt(null);
    setSessionExpired(false);
    resetAllCustomerStores();
  }, [identity?.userId]);

  const activeCart = activeCartStoreId ? (cartsByStore[activeCartStoreId] ?? null) : null;

  return (
    <SessionContext.Provider
      value={{
        identity,
        identityJwt,
        refreshIdentityJwt,
        isLoading,
        sessionExpired,
        clearSessionExpired,
        bootError,
        crashRecoveryRoute,
        clearCrashRecoveryRoute,
        bootstrap,
        refreshIdentity,
        signOut,
        cartsByStore,
        activeCartStoreId,
        activeCart,
        appliedOfferByStore,
        cartLoading,
        cartMutatingByKey,
        cartError,
        loadAllCarts,
        loadStoreCart,
        setActiveCartStore,
        setAppliedOfferCode,
        clearAppliedOfferCode,
        addItemToCart,
        updateLineQuantity,
        removeLineItem,
        clearStoreCart,
        clearCachedStoreCart,
        runWithStoreOrderLock,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used within SessionProvider');
  }
  return ctx;
}
