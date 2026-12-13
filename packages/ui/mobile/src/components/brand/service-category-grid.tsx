import { Image, Pressable, Text, View } from 'react-native';
import { Card } from 'heroui-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from 'heroui-native/hooks';

export interface ServiceCategoryItem {
  id: string;
  slug: string;
  name: string;
  iconUrl?: string | null;
  serviceType: string;
  status: 'active' | 'coming_soon' | 'disabled';
  onPress: () => void;
}

export interface ServiceCategoryGridProps {
  items: ServiceCategoryItem[];
  columns?: 4;
}

export function ServiceCategoryGrid({ items }: ServiceCategoryGridProps) {
  const [accent] = useThemeColor(['accent']);

  if (items.length === 0) {
    return null;
  }

  return (
    <Card className="rounded-3xl border border-border bg-surface p-3.5">
      <View className="flex-row flex-wrap">
        {items.map((item) => {
          const isComingSoon = item.status === 'coming_soon';
          return (
            <Pressable
              key={item.id}
              onPress={item.onPress}
              disabled={item.status === 'disabled'}
              className="w-1/4 items-center gap-2 py-2 active:opacity-75"
              accessibilityRole="button"
              accessibilityLabel={item.name}
            >
              <View className="h-12 w-12 items-center justify-center rounded-2xl bg-surface-secondary">
                {item.iconUrl ? (
                  <Image
                    source={{ uri: item.iconUrl }}
                    className="h-8 w-8 rounded-lg"
                    resizeMode="contain"
                  />
                ) : (
                  <Ionicons name="apps-outline" size={22} color={accent} />
                )}
              </View>
              <Text
                className="text-center text-[11px] leading-tight font-semibold text-foreground"
                numberOfLines={2}
              >
                {item.name}
              </Text>
              {isComingSoon ? (
                <Text className="text-[9px] font-semibold text-muted uppercase">Soon</Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}
