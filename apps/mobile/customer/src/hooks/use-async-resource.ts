import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../config/api';

export interface UseAsyncResourceOptions {
  /** Skip running the fetcher automatically on mount. */
  enabled?: boolean;
  /** Fallback error message if an unknown error is thrown. */
  errorFallback?: string;
}

export interface AsyncResourceState<T> {
  data: T | null;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  reload: () => Promise<T | null>;
  refresh: () => Promise<T | null>;
}

/**
 * Lightweight hook for screen-scoped async fetching with cancellation safety,
 * pull-to-refresh state, and normalized error handling.
 */
export function useAsyncResource<T>(
  fetcher: () => Promise<T>,
  deps: readonly unknown[] = [],
  options: UseAsyncResourceOptions = {},
): AsyncResourceState<T> {
  const { enabled = true, errorFallback } = options;
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback(
    async (isRefresh: boolean): Promise<T | null> => {
      const requestId = ++requestIdRef.current;
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const result = await fetcher();
        if (!mountedRef.current || requestId !== requestIdRef.current) return null;
        setData(result);
        return result;
      } catch (err) {
        if (!mountedRef.current || requestId !== requestIdRef.current) return null;
        setError(getApiErrorMessage(err, errorFallback));
        return null;
      } finally {
        if (mountedRef.current && requestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps,
  );

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void run(false);
  }, [enabled, run]);

  const reload = useCallback(() => run(false), [run]);
  const refresh = useCallback(() => run(true), [run]);

  return { data, setData, loading, refreshing, error, reload, refresh };
}
