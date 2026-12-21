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
import { APP_IDS, resolveActiveDashboardMode, type StudioDashboardMode } from '@org/constants';
import {
  isUnauthorizedAuthError,
  performSafeSignOut,
  resolveBootRoute,
  type BootRouteResult,
} from '@org/auth/mobile-gate';
import type {
  AuthenticatedIdentity,
  StudioBootstrapResponse,
  StudioStoreSummary,
} from '@org/types';
import {
  mobileMerchantApi,
  mobileMerchantAuthClient,
  subscribeMerchantUnauthorized,
} from '../lib/auth';

interface SessionContextValue {
  identity: AuthenticatedIdentity | null;
  identityJwt: string | null;
  refreshIdentityJwt: () => Promise<string | null>;
  studioBootstrap: StudioBootstrapResponse | null;
  activeStore: StudioStoreSummary | null;
  activeStoreId: string | null;
  setActiveStoreId: (storeId: string) => void;
  activeMode: StudioDashboardMode | null;
  setActiveMode: (mode: StudioDashboardMode) => void;
  refreshStudioBootstrap: () => Promise<StudioBootstrapResponse | null>;
  isLoading: boolean;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  bootError: string | null;
  bootstrap: () => Promise<BootRouteResult>;
  refreshIdentity: () => Promise<AuthenticatedIdentity | null>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<AuthenticatedIdentity | null>(null);
  const [identityJwt, setIdentityJwt] = useState<string | null>(null);
  const [studioBootstrap, setStudioBootstrap] = useState<StudioBootstrapResponse | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [preferredMode, setPreferredMode] = useState<StudioDashboardMode | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);
  const refreshIdentityJwt = useCallback(async (): Promise<string | null> => {
    try {
      const token = await mobileMerchantAuthClient.getIdentityToken();
      setIdentityJwt(token);
      return token;
    } catch {
      setIdentityJwt(null);
      return null;
    }
  }, []);
  const refreshStudioBootstrap = useCallback(async (): Promise<StudioBootstrapResponse | null> => {
    try {
      const data = await mobileMerchantApi.request<StudioBootstrapResponse>(
        '/merchants/studio/bootstrap',
      );
      setStudioBootstrap(data);
      return data;
    } catch {
      return null;
    }
  }, []);
  const identityRef = useRef<AuthenticatedIdentity | null>(null);
  identityRef.current = identity;

  const bootstrap = useCallback(async (): Promise<BootRouteResult> => {
    setIsLoading(true);
    setSessionExpired(false);
    setBootError(null);
    try {
      const result = await resolveBootRoute({
        appId: APP_IDS.MERCHANT,
        authClient: mobileMerchantAuthClient,
        apiClient: mobileMerchantApi,
      });
      if (result.target === 'retry') {
        setBootError('Your session could not be checked. Check your connection and retry.');
      } else {
        setIdentity(result.identity);
        if (!result.identity) {
          setIdentityJwt(null);
          setStudioBootstrap(null);
          setSelectedStoreId(null);
          setPreferredMode(null);
        } else {
          void refreshIdentityJwt();
          void refreshStudioBootstrap();
        }
      }
      return result;
    } catch (error) {
      setBootError(
        error instanceof Error
          ? error.message
          : 'Session check failed. Check your API connection and retry.',
      );
      return { target: 'retry', identity: null, crashRecoveryRoute: null };
    } finally {
      setIsLoading(false);
    }
  }, [refreshIdentityJwt, refreshStudioBootstrap]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return subscribeMerchantUnauthorized(() => {
      setIdentity(null);
      setIdentityJwt(null);
      setStudioBootstrap(null);
      setSelectedStoreId(null);
      setPreferredMode(null);
      setSessionExpired(true);
    });
  }, []);

  const refreshIdentity = useCallback(async (): Promise<AuthenticatedIdentity | null> => {
    try {
      const me = await mobileMerchantApi.getMe();
      setIdentity(me);
      setSessionExpired(false);
      setBootError(null);
      void refreshStudioBootstrap();
      return me;
    } catch (err) {
      if (isUnauthorizedAuthError(err)) {
        await mobileMerchantAuthClient.clearToken();
        setIdentity(null);
        setIdentityJwt(null);
        setStudioBootstrap(null);
        setSelectedStoreId(null);
        setPreferredMode(null);
        return null;
      }
      return identityRef.current;
    }
  }, [refreshStudioBootstrap]);

  const signOut = useCallback(async () => {
    await performSafeSignOut({
      authClient: mobileMerchantAuthClient,
      userId: identity?.userId ?? null,
    });
    setIdentity(null);
    setIdentityJwt(null);
    setStudioBootstrap(null);
    setSelectedStoreId(null);
    setPreferredMode(null);
    setSessionExpired(false);
  }, [identity?.userId]);

  const activeStore = useMemo<StudioStoreSummary | null>(() => {
    const stores = studioBootstrap?.stores ?? [];
    if (stores.length === 0) return null;
    if (selectedStoreId) {
      const match = stores.find((s) => s.id === selectedStoreId);
      if (match) return match;
    }
    if (studioBootstrap?.activeStoreId) {
      const match = stores.find((s) => s.id === studioBootstrap.activeStoreId);
      if (match) return match;
    }
    return stores[0];
  }, [selectedStoreId, studioBootstrap]);

  const activeMode = useMemo<StudioDashboardMode | null>(
    () => resolveActiveDashboardMode(activeStore?.accessibleApprovedVerticals ?? [], preferredMode),
    [activeStore?.accessibleApprovedVerticals, preferredMode],
  );

  return (
    <SessionContext.Provider
      value={{
        identity,
        identityJwt,
        refreshIdentityJwt,
        studioBootstrap,
        activeStore,
        activeStoreId: activeStore?.id ?? null,
        setActiveStoreId: setSelectedStoreId,
        activeMode,
        setActiveMode: setPreferredMode,
        refreshStudioBootstrap,
        isLoading,
        sessionExpired,
        clearSessionExpired,
        bootError,
        bootstrap,
        refreshIdentity,
        signOut,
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
