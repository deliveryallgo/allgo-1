import { Ionicons } from '@expo/vector-icons';
import { View } from 'react-native';
import { useThemeColor } from 'heroui-native/hooks';

export interface TabBarIconProps {
  label: string;
  focused: boolean;
  color?: string;
}

const ICON_MAP: Record<
  string,
  { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap }
> = {
  home: { active: 'home', inactive: 'home-outline' },
  explore: { active: 'compass', inactive: 'compass-outline' },
  cart: { active: 'cart', inactive: 'cart-outline' },
  account: { active: 'person', inactive: 'person-outline' },
  dashboard: { active: 'grid', inactive: 'grid-outline' },
  orders: { active: 'receipt', inactive: 'receipt-outline' },
  track: { active: 'navigate', inactive: 'navigate-outline' },
  wallet: { active: 'wallet', inactive: 'wallet-outline' },
  products: { active: 'cube', inactive: 'cube-outline' },
  store: { active: 'storefront', inactive: 'storefront-outline' },
  deliveries: { active: 'bicycle', inactive: 'bicycle-outline' },
  map: { active: 'map', inactive: 'map-outline' },
  earnings: { active: 'cash', inactive: 'cash-outline' },
  profile: { active: 'person', inactive: 'person-outline' },
};

export function TabBarIcon({ label, focused, color }: TabBarIconProps) {
  const [accent, muted] = useThemeColor(['accent', 'muted']);
  const entry = ICON_MAP[label.toLowerCase()] ?? { active: 'ellipse', inactive: 'ellipse-outline' };
  const iconName = focused ? entry.active : entry.inactive;

  return (
    <View className="items-center justify-center">
      <Ionicons name={iconName} size={22} color={color ?? (focused ? accent : muted)} />
    </View>
  );
}
