import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useThemeColor, Typography } from 'heroui-native';
import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { Card } from 'heroui-native';
import { Button } from 'heroui-native/button';

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export interface ServiceCategoryItem {
  id: string;
  label: string;
  iconName: IconName;
  onPress: () => void;
}

export interface ServiceCategoryGridProps {
  items?: ServiceCategoryItem[];
  onSelectFood?: () => void;
  onSelectGrocery?: () => void;
  onSelectRides?: () => void;
  onSelectParcel?: () => void;
  onSelectBundle?: () => void;
}

/**
 * Shared 4-pillar AllGo service category strip matching the AllGo brand UI.
 * Food Delivery (orange), Grocery & Instamart (emerald), Bike & Car Rides (blue), Bundle/Parcel (pink).
 */
export function ServiceCategoryGrid({
  items,
  onSelectFood,
  onSelectGrocery,
  onSelectRides,
  onSelectParcel,
  onSelectBundle,
}: ServiceCategoryGridProps) {
  const [accent] = useThemeColor(['accent']);
  const resolvedItems: ServiceCategoryItem[] = items ?? [
    {
      id: 'food',
      label: 'Food',
      iconName: 'silverware-fork-knife',
      onPress: onSelectFood ?? (() => {}),
    },
    {
      id: 'grocery',
      label: 'Groceries',
      iconName: 'basket-outline',
      onPress: onSelectGrocery ?? (() => {}),
    },
    {
      id: 'rides',
      label: 'Rides',
      iconName: 'car-outline',
      onPress: onSelectRides ?? (() => {}),
    },
    {
      id: onSelectParcel ? 'parcel' : 'bundle',
      label: onSelectParcel ? 'Parcel' : 'Bundle',
      iconName: onSelectParcel ? 'package-variant' : 'package-variant-closed',
      onPress: onSelectParcel ?? onSelectBundle ?? (() => {}),
    },
  ];

  return (
    <Card variant="secondary" className="rounded-2xl border border-border p-3">
      <View className="flex-row items-start justify-between gap-2">
        {resolvedItems.map((item) => (
          <Button
            key={item.id}
            variant="ghost"
            onPress={item.onPress}
            accessibilityLabel={item.label}
            className="min-h-20 flex-1 flex-col items-center justify-center gap-2 rounded-xl px-1 py-2"
          >
            <MaterialCommunityIcons name={item.iconName} size={22} color={accent} />
            <Button.Label className="text-center text-xs font-semibold">{item.label}</Button.Label>
          </Button>
        ))}
      </View>
    </Card>
  );
}
