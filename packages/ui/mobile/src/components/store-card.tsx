import { Image, View } from 'react-native';
import type { StoreCardProps } from '@org/app-core';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { StarIcon, Tag01Icon } from '@hugeicons/core-free-icons';
import { useThemeColor } from 'heroui-native/hooks';
import { Button, Card, Typography } from 'heroui-native';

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
    <Card variant="secondary" className="rounded-3xl border border-border p-3 shadow-none">
      <View className="flex-row items-center gap-2">
        <Button
          variant="ghost"
          onPress={() => onSelect(store.storeId)}
          accessibilityLabel={`Open ${store.storeName}`}
          className="min-h-20 flex-1 flex-row justify-start gap-3 rounded-2xl p-0"
        >
          <View className="h-20 w-20 items-center justify-center overflow-hidden rounded-2xl bg-accent/10">
            {store.coverImageUrl ? (
              <Image
                source={{ uri: store.coverImageUrl }}
                className="h-full w-full"
                resizeMode="cover"
                accessible={false}
              />
            ) : (
              <Typography className="text-xl font-extrabold text-accent">{initial}</Typography>
            )}
          </View>

          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center gap-2">
              <Button.Label
                className="flex-1 text-left text-base font-bold text-foreground"
                numberOfLines={1}
              >
                {store.storeName}
              </Button.Label>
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
                <Typography
                  className={
                    store.isOpen
                      ? 'text-[10px] font-semibold text-success'
                      : 'text-[10px] font-semibold text-danger'
                  }
                >
                  {store.isOpen ? 'Open' : 'Closed'}
                </Typography>
              </View>
            </View>

            {store.brandName ? (
              <Typography
                className="text-[11px] font-semibold tracking-wider text-muted uppercase"
                numberOfLines={1}
              >
                {store.brandName}
              </Typography>
            ) : null}

            <View className="flex-row flex-wrap items-center gap-1.5">
              {store.ratingCount > 0 ? (
                <View className="flex-row items-center gap-1">
                  <HugeiconsIcon icon={StarIcon} size={12} color={warning} />
                  <Typography className="text-xs font-semibold text-foreground">
                    {store.ratingAverage.toFixed(1)}
                  </Typography>
                  <Typography className="text-[11px] text-muted">({store.ratingCount})</Typography>
                </View>
              ) : null}

              {store.ratingCount > 0 ? (
                <Typography className="text-xs text-muted">•</Typography>
              ) : null}

              {store.estimatedDeliveryMinutes ? (
                <Typography className="text-xs font-medium text-muted">
                  {store.estimatedDeliveryMinutes} min ·
                </Typography>
              ) : null}
              <Typography className="text-xs font-medium text-muted">
                {store.distanceKm.toFixed(1)} km
              </Typography>
            </View>

            {offerTitle ? (
              <View className="mt-0.5 flex-row items-center gap-1.5 self-start rounded-full border border-accent/20 bg-accent/10 px-2.5 py-0.5">
                <HugeiconsIcon icon={Tag01Icon} size={11} color={accent} />
                <Typography className="text-[11px] font-bold text-accent" numberOfLines={1}>
                  {offerTitle}
                </Typography>
              </View>
            ) : null}
          </View>
        </Button>

        {onFollow ? (
          <Button
            size="sm"
            variant={isFollowing ? 'secondary' : 'primary'}
            className="min-h-11 rounded-full px-3"
            onPress={() => onFollow(store.storeId)}
            accessibilityLabel={`${isFollowing ? 'Unfollow' : 'Follow'} ${store.storeName}`}
          >
            <Button.Label>{isFollowing ? 'Following' : 'Follow'}</Button.Label>
          </Button>
        ) : null}
      </View>
    </Card>
  );
}
