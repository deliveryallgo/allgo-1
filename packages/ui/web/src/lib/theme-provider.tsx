'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

const DEFAULT_THEMES = ['light', 'dark'];
const COLOR_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export interface UseThemeResult {
  theme: string | undefined;
  resolvedTheme: string | undefined;
  setTheme: (value: string | ((prev: string) => string)) => void;
  themes: string[];
  forcedTheme?: string;
  systemTheme?: 'light' | 'dark';
}

export interface ThemeProviderProps {
  children: ReactNode;
  attribute?: string | string[];
  defaultTheme?: string;
  enableSystem?: boolean;
  enableColorScheme?: boolean;
  disableTransitionOnChange?: boolean;
  storageKey?: string;
  themes?: string[];
  forcedTheme?: string;
  nonce?: string;
}

const ThemeContext = createContext<UseThemeResult | undefined>(undefined);

const FALLBACK_THEME_CONTEXT: UseThemeResult = {
  theme: undefined,
  resolvedTheme: undefined,
  setTheme: () => undefined,
  themes: [],
};

function disableTransitionsTemporarily(nonce?: string): () => void {
  const style = document.createElement('style');
  if (nonce) {
    style.setAttribute('nonce', nonce);
  }
  style.appendChild(
    document.createTextNode(
      '*,*::before,*::after{-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important}',
    ),
  );
  document.head.appendChild(style);
  return () => {
    window.getComputedStyle(document.body);
    window.setTimeout(() => {
      style.remove();
    }, 1);
  };
}

function getSystemColorScheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia(COLOR_SCHEME_QUERY).matches ? 'dark' : 'light';
}

/**
 * React 19-safe theme provider drop-in replacement for `next-themes`.
 * Relies on `buildThemeInitScript` rendered in the Server Component `<head>` for FOUC-free SSR.
 */
export function ThemeProvider({
  children,
  attribute = ['class', 'data-theme'],
  defaultTheme = 'light',
  enableSystem = false,
  enableColorScheme = true,
  disableTransitionOnChange = false,
  storageKey = 'theme',
  themes = DEFAULT_THEMES,
  forcedTheme,
  nonce,
}: ThemeProviderProps) {
  const parent = useContext(ThemeContext);
  const [theme, setThemeState] = useState<string>(defaultTheme);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>('light');

  const applyTheme = useCallback(
    (nextTheme: string) => {
      if (typeof document === 'undefined') return;
      const resolved = nextTheme === 'system' && enableSystem ? getSystemColorScheme() : nextTheme;
      const restore = disableTransitionOnChange ? disableTransitionsTemporarily(nonce) : null;
      const root = document.documentElement;
      const attrs = Array.isArray(attribute) ? attribute : [attribute];

      for (const attr of attrs) {
        if (attr === 'class') {
          for (const candidate of themes) {
            root.classList.remove(candidate);
          }
          if (resolved) {
            root.classList.add(resolved);
          }
        } else if (attr.startsWith('data-')) {
          if (resolved) {
            root.setAttribute(attr, resolved);
          } else {
            root.removeAttribute(attr);
          }
        }
      }

      if (enableColorScheme && (resolved === 'light' || resolved === 'dark')) {
        root.style.colorScheme = resolved;
      }

      restore?.();
    },
    [attribute, disableTransitionOnChange, enableColorScheme, enableSystem, nonce, themes],
  );

  // Sync persisted preference from localStorage after hydration without mismatching SSR.
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(storageKey);
    } catch {
      stored = null;
    }
    const initial = stored || defaultTheme;
    setThemeState(initial);
    if (enableSystem) {
      setSystemTheme(getSystemColorScheme());
    }
  }, [defaultTheme, enableSystem, storageKey]);

  useEffect(() => {
    applyTheme(forcedTheme ?? theme);
  }, [applyTheme, forcedTheme, theme]);

  useEffect(() => {
    if (!enableSystem || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const media = window.matchMedia(COLOR_SCHEME_QUERY);
    const handleChange = () => {
      const next = media.matches ? 'dark' : 'light';
      setSystemTheme(next);
      if (theme === 'system' && !forcedTheme) {
        applyTheme('system');
      }
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, [applyTheme, enableSystem, forcedTheme, theme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      setThemeState(event.newValue || defaultTheme);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [defaultTheme, storageKey]);

  const setTheme = useCallback(
    (value: string | ((prev: string) => string)) => {
      setThemeState((prev) => {
        const next = typeof value === 'function' ? value(prev) : value;
        try {
          window.localStorage.setItem(storageKey, next);
        } catch {
          // Ignore storage quota/access errors.
        }
        return next;
      });
    },
    [storageKey],
  );

  const resolvedTheme =
    (forcedTheme ?? theme) === 'system' ? systemTheme : (forcedTheme ?? theme);

  const contextValue = useMemo<UseThemeResult>(
    () => ({
      theme,
      resolvedTheme,
      setTheme,
      themes: enableSystem ? [...themes, 'system'] : themes,
      forcedTheme,
      systemTheme: enableSystem ? systemTheme : undefined,
    }),
    [enableSystem, forcedTheme, resolvedTheme, setTheme, systemTheme, theme, themes],
  );

  if (parent) {
    return <>{children}</>;
  }

  return <ThemeContext.Provider value={contextValue}>{children}</ThemeContext.Provider>;
}

export function useTheme(): UseThemeResult {
  return useContext(ThemeContext) ?? FALLBACK_THEME_CONTEXT;
}
