import { View } from 'react-native';
import {
  Card,
  Skeleton as HeroUISkeleton,
  SkeletonGroup,
  type SkeletonProps as HeroUISkeletonProps,
} from 'heroui-native';

export type SkeletonVariant = 'shimmer' | 'pulse' | 'none';

export interface SkeletonProps extends Omit<HeroUISkeletonProps, 'variant'> {
  className?: string;
  variant?: SkeletonVariant;
}

/**
 * Animated loading placeholder backed by HeroUI Native Skeleton (defaults to shimmer).
 */
export function Skeleton({
  className = 'h-4 w-full',
  variant = 'shimmer',
  isLoading = true,
  ...rest
}: SkeletonProps) {
  return (
    <HeroUISkeleton
      isLoading={isLoading}
      variant={variant}
      className={`rounded-lg ${className}`.trim()}
      {...rest}
    />
  );
}

export { SkeletonGroup };

export interface SkeletonCardProps {
  lines?: number;
  variant?: SkeletonVariant;
  className?: string;
}

/**
 * Generic elevated card skeleton using HeroUI Native SkeletonGroup.
 */
export function SkeletonCard({
  lines = 3,
  variant = 'shimmer',
  className = '',
}: SkeletonCardProps) {
  return (
    <Card
      variant="secondary"
      className={`rounded-3xl border border-border p-4 shadow-none ${className}`.trim()}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading content"
    >
      <SkeletonGroup isLoading variant={variant} className="gap-2.5">
        <SkeletonGroup.Item className="h-4 w-2/3 rounded-lg" />
        {lines >= 2 ? <SkeletonGroup.Item className="h-3 w-1/2 rounded-lg" /> : null}
        {lines >= 3 ? <SkeletonGroup.Item className="h-3 w-1/3 rounded-lg" /> : null}
        {lines >= 4 ? <SkeletonGroup.Item className="h-3 w-3/4 rounded-lg" /> : null}
      </SkeletonGroup>
    </Card>
  );
}

/**
 * Matches StoreCard (80x80 thumbnail + title, status chip, rating & ETA rows).
 */
export function StoreCardSkeleton({
  count = 3,
  variant = 'shimmer',
}: {
  count?: number;
  variant?: SkeletonVariant;
}) {
  return (
    <View
      className="gap-3"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading stores"
    >
      {Array.from({ length: count }).map((_, index) => (
        <Card
          key={index}
          variant="secondary"
          className="rounded-3xl border border-border p-3 shadow-none"
        >
          <SkeletonGroup isLoading variant={variant} className="flex-row items-center gap-3">
            <SkeletonGroup.Item className="h-20 w-20 shrink-0 rounded-2xl" />
            <View className="min-w-0 flex-1 gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <SkeletonGroup.Item className="h-4 flex-1 rounded-lg" />
                <SkeletonGroup.Item className="h-5 w-14 rounded-full" />
              </View>
              <SkeletonGroup.Item className="h-3 w-1/3 rounded-lg" />
              <SkeletonGroup.Item className="h-3 w-2/3 rounded-lg" />
            </View>
          </SkeletonGroup>
        </Card>
      ))}
    </View>
  );
}

/**
 * Horizontal discovery dish/product skeleton row matching Home & Stores carousels.
 */
export function DishRowSkeleton({
  count = 3,
  variant = 'shimmer',
}: {
  count?: number;
  variant?: SkeletonVariant;
}) {
  return (
    <View
      className="flex-row gap-3 overflow-hidden"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading dishes"
    >
      {Array.from({ length: count }).map((_, index) => (
        <Card
          key={index}
          variant="secondary"
          className="w-44 overflow-hidden rounded-3xl border border-border p-0"
        >
          <SkeletonGroup isLoading variant={variant}>
            <SkeletonGroup.Item className="h-28 w-full rounded-none" />
            <View className="gap-2 p-3">
              <SkeletonGroup.Item className="h-3.5 w-4/5 rounded-lg" />
              <SkeletonGroup.Item className="h-3 w-1/2 rounded-lg" />
              <View className="mt-1 flex-row items-center justify-between">
                <SkeletonGroup.Item className="h-4 w-12 rounded-lg" />
                <SkeletonGroup.Item className="h-7 w-14 rounded-full" />
              </View>
            </View>
          </SkeletonGroup>
        </Card>
      ))}
    </View>
  );
}

/**
 * Matches OrderCard layout (header row, metadata lines, status chip, total footer).
 */
export function OrderCardSkeleton({
  count = 3,
  variant = 'shimmer',
}: {
  count?: number;
  variant?: SkeletonVariant;
}) {
  return (
    <View
      className="gap-3"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading orders"
    >
      {Array.from({ length: count }).map((_, index) => (
        <Card
          key={index}
          variant="secondary"
          className="rounded-3xl border border-border p-4 shadow-none"
        >
          <SkeletonGroup isLoading variant={variant} className="gap-3">
            <View className="flex-row items-center justify-between gap-2">
              <SkeletonGroup.Item className="h-4 w-2/5 rounded-lg" />
              <SkeletonGroup.Item className="h-6 w-20 rounded-full" />
            </View>
            <SkeletonGroup.Item className="h-3 w-3/4 rounded-lg" />
            <View className="flex-row items-center justify-between pt-1">
              <SkeletonGroup.Item className="h-3.5 w-24 rounded-lg" />
              <SkeletonGroup.Item className="h-4 w-16 rounded-lg" />
            </View>
          </SkeletonGroup>
        </Card>
      ))}
    </View>
  );
}

/**
 * Matches NotificationList rows (unread dot/icon + title + body + timestamp).
 */
export function NotificationListSkeleton({
  count = 5,
  variant = 'shimmer',
}: {
  count?: number;
  variant?: SkeletonVariant;
}) {
  return (
    <View
      className="gap-2.5"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading notifications"
    >
      {Array.from({ length: count }).map((_, index) => (
        <Card
          key={index}
          variant="secondary"
          className="rounded-2xl border border-border p-3.5"
        >
          <SkeletonGroup isLoading variant={variant} className="flex-row items-start gap-3">
            <SkeletonGroup.Item className="h-9 w-9 shrink-0 rounded-full" />
            <View className="min-w-0 flex-1 gap-2">
              <SkeletonGroup.Item className="h-3.5 w-2/3 rounded-lg" />
              <SkeletonGroup.Item className="h-3 w-full rounded-lg" />
              <SkeletonGroup.Item className="h-2.5 w-1/4 rounded-lg" />
            </View>
          </SkeletonGroup>
        </Card>
      ))}
    </View>
  );
}

/**
 * Generic detail screen skeleton (hero media + heading + metadata + list rows).
 */
export function DetailScreenSkeleton({
  variant = 'shimmer',
  rows = 3,
}: {
  variant?: SkeletonVariant;
  rows?: number;
}) {
  return (
    <View
      className="gap-4 p-4"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading details"
    >
      <SkeletonGroup isLoading variant={variant} className="gap-3">
        <SkeletonGroup.Item className="h-48 w-full rounded-3xl" />
        <SkeletonGroup.Item className="h-6 w-2/3 rounded-lg" />
        <SkeletonGroup.Item className="h-4 w-1/2 rounded-lg" />
      </SkeletonGroup>
      <View className="gap-3">
        {Array.from({ length: rows }).map((_, index) => (
          <SkeletonCard key={index} variant={variant} lines={3} />
        ))}
      </View>
    </View>
  );
}

/**
 * Compact 2-column grid skeleton for services / categories / quick tiles.
 */
export function ServiceGridSkeleton({
  count = 6,
  variant = 'shimmer',
  framed = true,
}: {
  count?: number;
  variant?: SkeletonVariant;
  framed?: boolean;
}) {
  return (
    <SkeletonGroup
      isLoading
      variant={variant}
      className="flex-row flex-wrap gap-y-2"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading services"
    >
      {Array.from({ length: count }).map((_, index) => (
        <View
          key={index}
          className={
            framed
              ? 'w-[30%] min-w-[96px] grow items-center gap-2 rounded-2xl border border-border bg-surface p-3'
              : 'min-h-20 w-1/4 items-center justify-center gap-2 px-1 py-2'
          }
        >
          <SkeletonGroup.Item className="h-12 w-12 rounded-2xl" />
          <SkeletonGroup.Item className="h-3 w-14 rounded-lg" />
        </View>
      ))}
    </SkeletonGroup>
  );
}
