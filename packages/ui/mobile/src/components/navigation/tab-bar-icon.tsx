import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useThemeColor } from 'heroui-native';
import type { ComponentProps } from 'react';

export interface TabBarIconProps {
  label: string;
  focused: boolean;
}

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

const TAB_ICONS: Record<string, { active: IconName; inactive: IconName }> = {
  home: { active: 'home', inactive: 'home-outline' },
  explore: { active: 'compass', inactive: 'compass-outline' },
  cart: { active: 'cart', inactive: 'cart-outline' },
  account: { active: 'account-circle', inactive: 'account-circle-outline' },
  dashboard: { active: 'view-dashboard', inactive: 'view-dashboard-outline' },
  orders: { active: 'receipt-text', inactive: 'receipt-text-outline' },
  products: { active: 'package-variant', inactive: 'package-variant-closed' },
  store: { active: 'store', inactive: 'store-outline' },
  deliveries: { active: 'truck-fast', inactive: 'truck-fast-outline' },
  map: { active: 'map-marker-path', inactive: 'map-marker-path' },
  earnings: { active: 'wallet', inactive: 'wallet-outline' },
  profile: { active: 'account', inactive: 'account-outline' },
};

export function TabBarIcon({ label, focused }: TabBarIconProps) {
  const [accent, muted] = useThemeColor(['accent', 'muted']);
  const icon = TAB_ICONS[label.toLowerCase()] ?? TAB_ICONS.home;

  return (
    <MaterialCommunityIcons
      name={focused ? icon.active : icon.inactive}
      size={22}
      color={focused ? accent : muted}
      accessible={false}
    />
  );
}
