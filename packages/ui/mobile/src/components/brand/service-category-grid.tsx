import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import {
  Car01Icon,
  File01Icon,
  GridIcon,
  PackageIcon,
  Restaurant01Icon,
  ShoppingBasket01Icon,
} from '@hugeicons/core-free-icons';
import { Button, Card, useThemeColor } from 'heroui-native';
import { Image, View } from 'react-native';

export interface ServiceCategoryItem {
  id: string;
  slug: string;
  name: string;
  iconUrl?: string | null;
  icon?: IconSvgElement;
  serviceType: string;
  status: 'active' | 'coming_soon' | 'disabled';
  onPress: () => void;
}

export interface ServiceCategoryGridProps {
  items: ServiceCategoryItem[];
  columns?: 4;
  /** Wrap the grid inside a bordered Card container. Set false to render directly on the background. */
  framed?: boolean;
}

const SERVICE_ICONS: Record<string, IconSvgElement> = {
  food: Restaurant01Icon,
  grocery: ShoppingBasket01Icon,
  mobility: Car01Icon,
  parcel: PackageIcon,
  documents: File01Icon,
};

export function ServiceCategoryGrid({ items, framed = true }: ServiceCategoryGridProps) {
  const [accent] = useThemeColor(['accent']);

  if (items.length === 0) return null;

  const grid = (
    <View className="flex-row flex-wrap gap-y-2">
      {items.map((item) => (
        <Button
          key={item.id}
          variant="ghost"
          onPress={item.onPress}
          isDisabled={item.status === 'disabled'}
          accessibilityLabel={`${item.name}${item.status === 'coming_soon' ? ', coming soon' : ''}`}
          className="min-h-20 w-1/4 flex-col items-center justify-center gap-2 rounded-xl px-1 py-2"
        >
          <View
            className="h-12 w-12 items-center justify-center rounded-2xl bg-surface-secondary"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {item.iconUrl ? (
              <Image
                source={{ uri: item.iconUrl }}
                className="h-8 w-8 rounded-lg"
                resizeMode="contain"
                accessible={false}
              />
            ) : (
              <HugeiconsIcon
                icon={item.icon ?? SERVICE_ICONS[item.serviceType] ?? GridIcon}
                size={22}
                color={accent}
              />
            )}
          </View>
          <Button.Label className="text-center text-[11px] leading-tight font-semibold">
            {item.name}
          </Button.Label>
          {item.status === 'coming_soon' ? (
            <Button.Label className="text-[9px] font-semibold text-muted uppercase">
              Soon
            </Button.Label>
          ) : null}
        </Button>
      ))}
    </View>
  );

  if (!framed) return grid;

  return (
    <Card variant="secondary" className="rounded-2xl border border-border p-3 shadow-none">
      {grid}
    </Card>
  );
}
