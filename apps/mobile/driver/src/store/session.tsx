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
  mobileDriverApi,
  mobileDriverAuthClient,
  subscribeDriverUnauthorized,
} from '../lib/auth';

interface SessionContextValue {
  identity: AuthenticatedIdentity | null;
  identityJwt: string | null;
  refreshIdentityJwt: () => Promise<string | null>;
  isLoading: boolean;
  bootError: string | null;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  crashRecoveryRoute: string | null;
  clearCrashRecoveryRoute: () => void;
  bootstrap: () => Promise<BootRouteResult>;
  refreshIdentity: () => Promise<AuthenticatedIdentity | null>;
  signOut: () => Promise<void>;
}

const ACTIVE_DELIVERY_STATUSES = new Set(['accepted', 'arrived_at_merchant', 'picked_up', 'arrived_at_customer']);

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<AuthenticatedIdentity | null>(null);
  const [identityJwt, setIdentityJwt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [crashRecoveryRoute, setCrashRecoveryRoute] = useState<string | null>(null);
  const refreshIdentityJwt = useCallback(async (): Promise<string | null> => {
    try {
      const token = await mobileDriverAuthClient.getIdentityToken();
      setIdentityJwt(token);
      return token;
    } catch {
      setIdentityJwt(null);
      return null;
    }
  }, []);
  const identityRef = useRef<AuthenticatedIdentity | null>(null);
  identityRef.current = identity;

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  const clearCrashRecoveryRoute = useCallback(() => {
    setCrashRecoveryRoute(null);
  }, []);

  const bootstrap = useCallback(async (): Promise<BootRouteResult> => {
    setIsLoading(true);
    setBootError(null);
    setSessionExpired(false);
    try {
      const result = await resolveBootRoute({
        appId: APP_IDS.DRIVER,
        authClient: mobileDriverAuthClient,
        apiClient: mobileDriverApi,
        getCrashRecoveryRoute: async () => {
          try {
            const [jobs, rideState] = await Promise.all([
              mobileDriverApi
                .request<Array<{ id: string; status: string }>>('/partners/deliveries/active')
                .catch(() => []),
              mobileDriverApi
                .request<{ activeTrip: { id: string } | null }>('/rides/partner/active')
                .catch(() => ({ activeTrip: null })),
            ]);
            const active = jobs.find((j) => ACTIVE_DELIVERY_STATUSES.has(j.status));
            if (active) return `/delivery/${active.id}`;
            if (rideState?.activeTrip?.id) return '/rides';
            return null;
          } catch {
            return null;
          }
        },
      });
      if (result.target === 'retry') {
        setBootError('Your session could not be checked. Check your connection and retry.');
      } else {
        setIdentity(result.identity);
        if (!result.identity) setIdentityJwt(null);
        if (result.identity) void refreshIdentityJwt();
        setCrashRecoveryRoute(result.crashRecoveryRoute);
      }
      return result;
    } catch (error) {
      setBootError(
        error instanceof Error ? error.message : 'Session check failed. Check your API connection and retry.',
      );
      return { target: 'retry', identity: null, crashRecoveryRoute: null };
    } finally {
      setIsLoading(false);
    }
  }, [refreshIdentityJwt]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return subscribeDriverUnauthorized(() => {
      setIdentity(null);
      setIdentityJwt(null);
      setSessionExpired(true);
    });
  }, []);

  const refreshIdentity = useCallback(async (): Promise<AuthenticatedIdentity | null> => {
    try {
      const me = await mobileDriverApi.getMe();
      setIdentity(me);
      setBootError(null);
      setSessionExpired(false);
      return me;
    } catch (err) {
      if (isUnauthorizedAuthError(err)) {
        await mobileDriverAuthClient.clearToken();
        setIdentity(null);
        setIdentityJwt(null);
        setSessionExpired(true);
        return null;
      }
      return identityRef.current;
    }
  }, []);

  const signOut = useCallback(async () => {
    await performSafeSignOut({
      authClient: mobileDriverAuthClient,
      userId: identity?.userId ?? null,
    });
    setIdentity(null);
    setIdentityJwt(null);
    setSessionExpired(false);
  }, [identity?.userId]);

  return (
    <SessionContext.Provider
      value={{
        identity,
        identityJwt,
        refreshIdentityJwt,
        isLoading,
        bootError,
        sessionExpired,
        clearSessionExpired,
        crashRecoveryRoute,
        clearCrashRecoveryRoute,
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
