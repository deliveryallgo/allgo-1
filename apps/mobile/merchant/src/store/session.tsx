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
  mobileMerchantApi,
  mobileMerchantAuthClient,
  subscribeMerchantUnauthorized,
} from '../lib/auth';

interface SessionContextValue {
  identity: AuthenticatedIdentity | null;
  identityJwt: string | null;
  refreshIdentityJwt: () => Promise<string | null>;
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
        if (!result.identity) setIdentityJwt(null);
        if (result.identity) void refreshIdentityJwt();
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
    return subscribeMerchantUnauthorized(() => {
      setIdentity(null);
      setIdentityJwt(null);
      setSessionExpired(true);
    });
  }, []);

  const refreshIdentity = useCallback(async (): Promise<AuthenticatedIdentity | null> => {
    try {
      const me = await mobileMerchantApi.getMe();
      setIdentity(me);
      setSessionExpired(false);
      setBootError(null);
      return me;
    } catch (err) {
      if (isUnauthorizedAuthError(err)) {
        await mobileMerchantAuthClient.clearToken();
        setIdentity(null);
        setIdentityJwt(null);
        return null;
      }
      return identityRef.current;
    }
  }, []);

  const signOut = useCallback(async () => {
    await performSafeSignOut({
      authClient: mobileMerchantAuthClient,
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
