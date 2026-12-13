import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import {
  BicycleIcon,
  CircleIcon,
  Compass01Icon,
  CubeIcon,
  DashboardSquare01Icon,
  Home01Icon,
  Invoice01Icon,
  MapsIcon,
  Money01Icon,
  Navigation03Icon,
  ShoppingCart01Icon,
  Store01Icon,
  UserIcon,
  Wallet01Icon,
} from '@hugeicons/core-free-icons';
import { useThemeColor } from 'heroui-native';
import { View } from 'react-native';

export interface TabBarIconProps {
  label: string;
  focused: boolean;
  color?: string;
  size?: number;
}

const TAB_ICONS: Record<string, IconSvgElement> = {
  home: Home01Icon,
  explore: Compass01Icon,
  cart: ShoppingCart01Icon,
  account: UserIcon,
  dashboard: DashboardSquare01Icon,
  orders: Invoice01Icon,
  track: Navigation03Icon,
  wallet: Wallet01Icon,
  products: CubeIcon,
  store: Store01Icon,
  deliveries: BicycleIcon,
  map: MapsIcon,
  earnings: Money01Icon,
  profile: UserIcon,
};

export function TabBarIcon({ label, focused, color, size = 20 }: TabBarIconProps) {
  const [accent, muted] = useThemeColor(['accent', 'muted']);
  const icon = TAB_ICONS[label.toLowerCase()] ?? CircleIcon;

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <HugeiconsIcon
        icon={icon}
        size={size}
        color={color ?? (focused ? accent : muted)}
        strokeWidth={focused ? 1.75 : 1.3}
      />
    </View>
  );
}
