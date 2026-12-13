export const mobileTheme = {
  light: {
    accent: '#0B5CFF',
    accentSecondary: '#F59E0B',
    accentForeground: '#FFFFFF',
    background: '#F8FAFC',
    foreground: '#0B1B4D',
    surface: '#FFFFFF',
    surfaceForeground: '#0B1B4D',
    muted: '#64748B',
    border: '#E2E8F0',
    success: '#10B981',
    warning: '#F97316',
    danger: '#EF4444',
  },
  dark: {
    accent: '#4C8DFF',
    accentSecondary: '#FBBF24',
    accentForeground: '#FFFFFF',
    background: '#0B1220',
    foreground: '#F8FAFC',
    surface: '#111C2E',
    surfaceForeground: '#F8FAFC',
    muted: '#94A3B8',
    border: '#263449',
    success: '#34D399',
    warning: '#FB923C',
    danger: '#F87171',
  },
} as const;

export type MobileColorScheme = keyof typeof mobileTheme;
export type MobileThemeTokens = (typeof mobileTheme)[MobileColorScheme];
