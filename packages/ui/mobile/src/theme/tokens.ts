export const mobileTheme = {
  light: {
    accent: '#171717',
    accentSecondary: '#F59E0B',
    accentForeground: '#FAFAFA',
    background: '#FFFFFF',
    foreground: '#0A0A0A',
    surface: '#FFFFFF',
    surfaceForeground: '#0A0A0A',
    muted: '#737373',
    border: '#E5E5E5',
    success: '#16A34A',
    warning: '#F59E0B',
    danger: '#DC2626',
  },
  dark: {
    accent: '#E5E5E5',
    accentSecondary: '#FBBF24',
    accentForeground: '#171717',
    background: '#0A0A0A',
    foreground: '#FAFAFA',
    surface: '#171717',
    surfaceForeground: '#FAFAFA',
    muted: '#A3A3A3',
    border: '#1A1A1A',
    success: '#34D399',
    warning: '#FBBF24',
    danger: '#F87171',
  },
} as const;

export type MobileColorScheme = keyof typeof mobileTheme;
export type MobileThemeTokens = (typeof mobileTheme)[MobileColorScheme];
