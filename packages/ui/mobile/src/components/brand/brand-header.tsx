import type { ReactNode } from 'react';
import { Typography } from 'heroui-native';
import { View } from 'react-native';
import { mobileAppName } from '../../lib/app-name';

export interface BrandHeaderProps {
  title?: string;
  subtitle?: string;
  roleLabel?: string;
  rightSlot?: ReactNode;
}

/**
 * @deprecated Use `AuthScreenLayout` for auth screens.
 * Shared AllGo brand header used across Customer, Driver, and Merchant apps.
 * Updating this component updates branding simultaneously across all mobile apps.
 */
export function BrandHeader({
  title = mobileAppName,
  subtitle = 'YOUR EVERYDAY, DELIVERED',
  roleLabel,
  rightSlot,
}: BrandHeaderProps) {
  return (
    <View className="flex-row items-center justify-between gap-3 py-1">
      <View className="flex-row items-center gap-3">
        <View className="relative h-11 w-11 items-center justify-center rounded-2xl bg-accent">
          <Typography className="text-xl font-extrabold text-accent-foreground">A</Typography>
          <View
            className="absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-background"
            style={{ backgroundColor: '#FF7A2F' }}
          />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Typography className="text-xl font-extrabold tracking-tight text-foreground">
              {title}
            </Typography>
            {roleLabel ? (
              <View className="rounded-full bg-surface-secondary px-2.5 py-0.5">
                <Typography className="text-[11px] font-semibold tracking-wide text-accent uppercase">
                  {roleLabel}
                </Typography>
              </View>
            ) : null}
          </View>
          <Typography
            numberOfLines={1}
            className="text-[10px] font-semibold tracking-widest text-muted"
          >
            {subtitle}
          </Typography>
        </View>
      </View>
      {rightSlot ? <View>{rightSlot}</View> : null}
    </View>
  );
}
