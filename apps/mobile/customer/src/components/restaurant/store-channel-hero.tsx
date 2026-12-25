import { Image, ScrollView, Text, View } from 'react-native';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  CheckmarkBadge01Icon,
  CheckmarkCircle02Icon,
  Restaurant01Icon,
  ShoppingBasket01Icon,
  StarIcon,
  Tag01Icon,
  UserMultipleIcon,
} from '@hugeicons/core-free-icons';
import { Button, PressableFeedback, Spinner } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';

export type StoreChannelTab = 'home' | 'menu' | 'offers' | 'about';

export interface StoreChannelHeroProps {
  name: string;
  coverImageUrl?: string | null;
  logoUrl?: string | null;
  isOpen: boolean;
  isGroceryMode?: boolean;
  isPureVeg?: boolean;
  ratingAverage?: number | null;
  ratingCount?: number | null;
  estimatedDeliveryMinutes?: number | null;
  distanceKm?: number | null;
  costForTwo?: number | null;
  cuisines?: string[];
  itemCount: number;
  subscriberCount: number;
  isFollowing: boolean;
  followBusy: boolean;
  offersCount: number;
  primaryOfferTitle?: string | null;
  activeTab: StoreChannelTab;
  onTabChange: (tab: StoreChannelTab) => void;
  onToggleFollow: () => void;
  onPressOffers?: () => void;
}

function formatCompactCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(count);
}

function toHandle(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 20);
  return `@${slug || 'store'}`;
}

/**
 * Channel-inspired store hero header (rounded banner, circular avatar, verified name,
 * compact follower/item/rating stats, offer link line, full-width Follow pill, and
 * underline channel tabs). Built strictly with HeroUI Native semantic theme tokens.
 */
export function StoreChannelHero({
  name,
  coverImageUrl,
  logoUrl,
  isOpen,
  isGroceryMode = false,
  isPureVeg = false,
  ratingAverage,
  ratingCount,
  estimatedDeliveryMinutes,
  distanceKm,
  costForTwo,
  cuisines = [],
  itemCount,
  subscriberCount,
  isFollowing,
  followBusy,
  offersCount,
  primaryOfferTitle,
  activeTab,
  onTabChange,
  onToggleFollow,
  onPressOffers,
}: StoreChannelHeroProps) {
  const [accent, background, foreground, muted, warning] = useThemeColor([
    'accent',
    'background',
    'foreground',
    'muted',
    'warning',
  ]);

  const initial = (name || 'S').trim().charAt(0).toUpperCase();
  const hasRating = typeof ratingAverage === 'number' && typeof ratingCount === 'number' && ratingCount > 0;
  const metaParts: string[] = [isOpen ? 'Open now' : 'Closed now'];
  if (typeof estimatedDeliveryMinutes === 'number') metaParts.push(`${estimatedDeliveryMinutes} min`);
  if (typeof distanceKm === 'number') metaParts.push(`${distanceKm.toFixed(1)} km`);
  if (typeof costForTwo === 'number') metaParts.push(`₹${costForTwo} for two`);
  if (cuisines.length > 0) metaParts.push(cuisines.join(', '));
  if (isPureVeg) metaParts.push('Pure Veg');

  const tabs: Array<{ id: StoreChannelTab; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'menu', label: isGroceryMode ? 'Products' : 'Menu' },
    ...(offersCount > 0 ? [{ id: 'offers' as const, label: `Offers (${offersCount})` }] : []),
    { id: 'about', label: 'About' },
  ];

  return (
    <View className="bg-background pt-2">
      {/* 1. Rounded channel banner */}
      <View className="mx-4 h-28 overflow-hidden rounded-2xl border border-border/50 bg-accent/10">
        {coverImageUrl ? (
          <Image
            source={{ uri: coverImageUrl }}
            className="h-full w-full"
            resizeMode="cover"
            accessible={false}
          />
        ) : (
          <View className="h-full w-full items-center justify-center bg-accent/10">
            <HugeiconsIcon
              icon={isGroceryMode ? ShoppingBasket01Icon : Restaurant01Icon}
              size={34}
              color={accent}
            />
          </View>
        )}
      </View>

      {/* 2. Avatar + identity + stats */}
      <View className="mt-3.5 flex-row items-center gap-3.5 px-4">
        <View className="h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-secondary">
          {logoUrl ? (
            <Image
              source={{ uri: logoUrl }}
              className="h-full w-full"
              resizeMode="cover"
              accessible={false}
            />
          ) : (
            <Text className="text-2xl font-extrabold text-foreground">{initial}</Text>
          )}
        </View>

        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-1.5">
            <Text
              className="shrink text-[20px] leading-tight font-extrabold text-foreground"
              numberOfLines={1}
            >
              {name}
            </Text>
            <HugeiconsIcon icon={CheckmarkBadge01Icon} size={18} color={accent} />
          </View>

          <View className="flex-row flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <Text className="text-xs font-medium text-muted" numberOfLines={1}>
              {toHandle(name)}
            </Text>
            <View className="flex-row items-center gap-1">
              <HugeiconsIcon icon={UserMultipleIcon} size={12} color={muted} />
              <Text className="text-xs font-semibold text-muted">
                {formatCompactCount(subscriberCount)}
              </Text>
            </View>
            <View className="flex-row items-center gap-1">
              <HugeiconsIcon
                icon={isGroceryMode ? ShoppingBasket01Icon : Restaurant01Icon}
                size={12}
                color={muted}
              />
              <Text className="text-xs font-semibold text-muted">
                {formatCompactCount(itemCount)}
              </Text>
            </View>
            {hasRating ? (
              <View className="flex-row items-center gap-0.5">
                <HugeiconsIcon icon={StarIcon} size={12} color={warning} />
                <Text className="text-xs font-semibold text-foreground">
                  {ratingAverage.toFixed(1)}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      {/* 3. Single-line channel description */}
      <PressableFeedback
        onPress={() => onTabChange('about')}
        accessibilityRole="button"
        accessibilityLabel="View store details"
        className="mt-2.5 flex-row items-center gap-1 px-4"
      >
        <Text className="flex-1 text-xs text-muted" numberOfLines={1}>
          {metaParts.join(' · ')}
        </Text>
        <Text className="text-xs font-semibold text-foreground">…more</Text>
      </PressableFeedback>

      {/* 4. Offers link line */}
      {offersCount > 0 && primaryOfferTitle ? (
        <PressableFeedback
          onPress={onPressOffers ?? (() => onTabChange('offers'))}
          accessibilityRole="button"
          accessibilityLabel={`View ${offersCount} offers`}
          className="mt-2 flex-row items-center gap-1.5 px-4"
        >
          <HugeiconsIcon icon={Tag01Icon} size={13} color={accent} />
          <Text className="text-xs font-semibold text-accent" numberOfLines={1}>
            {primaryOfferTitle}
          </Text>
          {offersCount > 1 ? (
            <Text className="text-xs font-medium text-muted">
              and {offersCount - 1} more {offersCount - 1 === 1 ? 'offer' : 'offers'}
            </Text>
          ) : null}
        </PressableFeedback>
      ) : null}

      {/* 5. Full-width bold Follow / Following pill CTA */}
      <View className="mt-3.5 px-4">
        <Button
          size="md"
          variant={isFollowing ? 'secondary' : 'primary'}
          isDisabled={followBusy}
          onPress={onToggleFollow}
          accessibilityLabel={isFollowing ? `Unfollow ${name}` : `Follow ${name}`}
          className={`h-10 w-full flex-row items-center justify-center gap-1.5 rounded-full ${
            isFollowing
              ? 'border border-border bg-surface-secondary'
              : 'bg-foreground'
          }`}
        >
          {followBusy ? (
            <Spinner size="sm" color={isFollowing ? foreground : background} />
          ) : isFollowing ? (
            <>
              <HugeiconsIcon icon={CheckmarkCircle02Icon} size={16} color={foreground} />
              <Button.Label className="text-sm font-bold text-foreground">Following</Button.Label>
            </>
          ) : (
            <Button.Label className="text-sm font-bold text-background">Follow</Button.Label>
          )}
        </Button>
      </View>

      {/* 6. Channel underline tab bar */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="mt-3 border-b border-border"
        contentContainerClassName="gap-6 px-4"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <PressableFeedback
              key={tab.id}
              onPress={() => onTabChange(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              className={`border-b-2 pb-2.5 ${
                active ? 'border-foreground' : 'border-transparent'
              }`}
            >
              <Text
                className={`text-sm font-bold ${
                  active ? 'text-foreground' : 'text-muted'
                }`}
              >
                {tab.label}
              </Text>
            </PressableFeedback>
          );
        })}
      </ScrollView>
    </View>
  );
}
