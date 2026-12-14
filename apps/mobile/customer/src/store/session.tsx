import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
import {
  createCanonicalCartController,
  createInitialCanonicalCartState,
  type CanonicalCartLineItem,
  type CanonicalCartState,
  type CanonicalStoreCart,
  type CartOrderType,
} from './canonical-cart';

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

export function SessionProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<AuthenticatedIdentity | null>(null);
  const [identityJwt, setIdentityJwt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [crashRecoveryRoute, setCrashRecoveryRoute] = useState<string | null>(null);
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
  const [cartState, setCartState] = useState<CanonicalCartState>(createInitialCanonicalCartState);
  const [appliedOfferByStore, setAppliedOfferByStore] = useState<Record<string, string | null>>({});
  const cartStateRef = useRef(cartState);
  cartStateRef.current = cartState;

  const updateCartState = useCallback(
    (updater: (prev: CanonicalCartState) => CanonicalCartState) => {
      setCartState((prev) => {
        const next = updater(prev);
        cartStateRef.current = next;
        return next;
      });
    },
    [],
  );

  const cartController = useMemo(
    () =>
      createCanonicalCartController(mobileCustomerApi, () => cartStateRef.current, updateCartState),
    [updateCartState],
  );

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
            const orders =
              await mobileCustomerApi.request<Array<{ id: string; status: string }>>(
                '/orders/mine',
              );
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
          // Push token registration is skipped until expo-notifications is installed
          // and a real device push token can be obtained (CUS-004).
          void cartController.loadAllCarts().catch(() => undefined);
        }
      }
      return result;
    } catch (error) {
      setBootError(
        error instanceof Error ? error.message : 'Your session could not be checked.',
      );
      return { target: 'retry', identity: null, crashRecoveryRoute: null };
    } finally {
      setIsLoading(false);
    }
  }, [cartController, refreshIdentityJwt]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return subscribeCustomerUnauthorized(() => {
      setIdentity(null);
      setIdentityJwt(null);
      setSessionExpired(true);
      setAppliedOfferByStore({});
      cartController.clearAllCachedCarts();
    });
  }, [cartController]);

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

  const setAppliedOfferCode = useCallback((storeId: string, code: string | null) => {
    if (!storeId) return;
    const normalized = code?.trim() ? code.trim() : null;
    setAppliedOfferByStore((prev) => {
      if ((prev[storeId] ?? null) === normalized) return prev;
      if (normalized === null) {
        const next = { ...prev };
        delete next[storeId];
        return next;
      }
      return { ...prev, [storeId]: normalized };
    });
  }, []);

  const clearAppliedOfferCode = useCallback((storeId: string) => {
    if (!storeId) return;
    setAppliedOfferByStore((prev) => {
      if (!(storeId in prev)) return prev;
      const next = { ...prev };
      delete next[storeId];
      return next;
    });
  }, []);

  const clearStoreCart = useCallback(
    async (storeId: string) => {
      await cartController.clearStoreCart(storeId);
      clearAppliedOfferCode(storeId);
    },
    [cartController, clearAppliedOfferCode],
  );

  const clearCachedStoreCart = useCallback(
    (storeId: string) => {
      cartController.clearCachedStoreCart(storeId);
      clearAppliedOfferCode(storeId);
    },
    [cartController, clearAppliedOfferCode],
  );

  const removeLineItem = useCallback(
    async (input: { storeId: string; lineItemId: string }) => {
      await cartController.removeLineItem(input);
      if (!cartStateRef.current.cartsByStore[input.storeId]) {
        clearAppliedOfferCode(input.storeId);
      }
    },
    [cartController, clearAppliedOfferCode],
  );

  const updateLineQuantity = useCallback(
    async (input: { storeId: string; lineItemId: string; quantity: number; notes?: string }) => {
      const updated = await cartController.updateLineQuantity(input);
      if (!cartStateRef.current.cartsByStore[input.storeId]) {
        clearAppliedOfferCode(input.storeId);
      }
      return updated;
    },
    [cartController, clearAppliedOfferCode],
  );

  const signOut = useCallback(async () => {
    await performSafeSignOut({
      authClient: mobileCustomerAuthClient,
      userId: identity?.userId ?? null,
    });
    setIdentity(null);
    setIdentityJwt(null);
    setSessionExpired(false);
    setAppliedOfferByStore({});
    cartController.clearAllCachedCarts();
  }, [cartController, identity?.userId]);

  const activeCart = cartState.activeCartStoreId
    ? (cartState.cartsByStore[cartState.activeCartStoreId] ?? null)
    : null;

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
        cartsByStore: cartState.cartsByStore,
        activeCartStoreId: cartState.activeCartStoreId,
        activeCart,
        appliedOfferByStore,
        cartLoading: cartState.cartLoading,
        cartMutatingByKey: cartState.cartMutatingByKey,
        cartError: cartState.cartError,
        loadAllCarts: cartController.loadAllCarts,
        loadStoreCart: cartController.loadStoreCart,
        setActiveCartStore: cartController.setActiveCartStore,
        setAppliedOfferCode,
        clearAppliedOfferCode,
        addItemToCart: cartController.addItemToCart,
        updateLineQuantity,
        removeLineItem,
        clearStoreCart,
        clearCachedStoreCart,
        runWithStoreOrderLock: cartController.runWithStoreOrderLock,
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
