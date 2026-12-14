export const mobileTheme = {
  light: {
    // Brand
    accent: '#2563EB',
    accentSecondary: '#60A5FA',
    accentForeground: '#FFFFFF',

    // Base
    background: '#F8FAFF',
    foreground: '#0F172A',

    // Surface
    surface: '#FFFFFF',
    surfaceForeground: '#0F172A',

    // Neutral
    muted: '#64748B',
    border: '#E2E8F0',

    // Status
    success: '#16A34A',
    warning: '#F59E0B',
    danger: '#DC2626',
  },

  dark: {
    // Brand
    accent: '#3B82F6',
    accentSecondary: '#60A5FA',
    accentForeground: '#FFFFFF',

    // Base
    background: '#0B1220',
    foreground: '#F8FAFC',

    // Surface
    surface: '#111C30',
    surfaceForeground: '#F8FAFC',

    // Neutral
    muted: '#94A3B8',
    border: '#263449',

    // Status
    success: '#22C55E',
    warning: '#FBBF24',
    danger: '#F87171',
  },
} as const;

export type MobileColorScheme = keyof typeof mobileTheme;

export type MobileThemeTokens =
  (typeof mobileTheme)[MobileColorScheme];