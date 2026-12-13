import { Image, Pressable, Text, View } from 'react-native';
import type { StoreCardProps } from '@org/app-core';
import { Button } from 'heroui-native/button';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from 'heroui-native/hooks';

/**
 * Store summary card for mobile discovery feeds.
 * Styled in AllGo's elevated rounded-3xl card language with rating, ETA, distance,
 * live open/closed status, optional active offer badge, and optional follow CTA.
 */
export function StoreCard({ store, onSelect, onFollow, isFollowing = false }: StoreCardProps) {
  const [accent, warning] = useThemeColor(['accent', 'warning']);
  const initial = (store.storeName || 'S').trim().charAt(0).toUpperCase();
  const offerTitle = store.activeOfferTitle?.trim();

  return (
    <Pressable
      onPress={() => onSelect(store.storeId)}
      accessibilityRole="button"
      accessibilityLabel={`Open ${store.storeName}`}
      className="min-h-11 rounded-3xl border border-border bg-surface p-3.5 shadow-sm active:opacity-90"
    >
      <View className="flex-row items-center justify-between gap-3">
        <View className="h-20 w-20 items-center justify-center overflow-hidden rounded-2xl bg-accent/10">
          {store.coverImageUrl ? (
            <Image
              source={{ uri: store.coverImageUrl }}
              className="h-full w-full"
              resizeMode="cover"
            />
          ) : (
            <Text className="text-xl font-extrabold text-accent">{initial}</Text>
          )}
        </View>

        <View className="flex-1 gap-1">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-base font-bold text-foreground" numberOfLines={1}>
              {store.storeName}
            </Text>
            <View
              className={
                store.isOpen
                  ? 'flex-row items-center gap-1 rounded-full bg-success/15 px-2 py-0.5'
                  : 'flex-row items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5'
              }
            >
              <View
                className={
                  store.isOpen
                    ? 'h-1.5 w-1.5 rounded-full bg-success'
                    : 'h-1.5 w-1.5 rounded-full bg-danger'
                }
              />
              <Text
                className={
                  store.isOpen
                    ? 'text-[10px] font-semibold text-success'
                    : 'text-[10px] font-semibold text-danger'
                }
              >
                {store.isOpen ? 'Open' : 'Closed'}
              </Text>
            </View>
          </View>

          {store.brandName ? (
            <Text
              className="text-[11px] font-semibold tracking-wider text-muted uppercase"
              numberOfLines={1}
            >
              {store.brandName}
            </Text>
          ) : null}

          <View className="flex-row flex-wrap items-center gap-1.5">
            {store.ratingCount > 0 ? (
              <View className="flex-row items-center gap-1">
                <Ionicons name="star" size={12} color={warning} />
                <Text className="text-xs font-semibold text-foreground">
                  {store.ratingAverage.toFixed(1)}
                </Text>
                <Text className="text-[11px] text-muted">({store.ratingCount})</Text>
              </View>
            ) : null}

            {store.ratingCount > 0 ? <Text className="text-xs text-muted">•</Text> : null}

            {store.estimatedDeliveryMinutes ? (
              <>
                <Text className="text-xs font-medium text-muted">
                  {store.estimatedDeliveryMinutes} min
                </Text>
                <Text className="text-xs text-muted">•</Text>
              </>
            ) : null}

            <Text className="text-xs font-medium text-muted">
              {store.distanceKm.toFixed(1)} km
            </Text>
          </View>

          {offerTitle ? (
            <View className="mt-0.5 flex-row items-center gap-1.5 self-start rounded-full border border-accent/20 bg-accent/10 px-2.5 py-0.5">
              <Ionicons name="pricetag" size={11} color={accent} />
              <Text className="text-[11px] font-bold text-accent" numberOfLines={1}>
                {offerTitle}
              </Text>
            </View>
          ) : null}
        </View>

        {onFollow ? (
          <Button
            size="sm"
            variant={isFollowing ? 'secondary' : 'primary'}
            className="rounded-full px-3.5"
            onPress={() => onFollow(store.storeId)}
          >
            {isFollowing ? 'Following' : 'Follow'}
          </Button>
        ) : null}
      </View>
    </Pressable>
  );
}
