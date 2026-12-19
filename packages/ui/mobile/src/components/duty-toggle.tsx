import { Button, Card, Typography } from 'heroui-native';
import { View } from 'react-native';
import type { DutyToggleProps } from '@org/app-core';

/**
 * Partner online/offline duty toggle card.
 * Styled in AllGo elevated rounded-3xl layout with live emerald/muted status pill.
 */
export function DutyToggle({
  isOnline,
  activeCapability,
  onToggle,
  isLoading = false,
}: DutyToggleProps) {
  return (
    <Card
      variant="secondary"
      className={
        isOnline
          ? 'flex-row items-center justify-between gap-3 rounded-3xl border border-success/30 p-4 shadow-none'
          : 'flex-row items-center justify-between gap-3 rounded-3xl border border-border p-4 shadow-none'
      }
    >
      <View className="flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <View
            className={
              isOnline ? 'h-2.5 w-2.5 rounded-full bg-success' : 'h-2.5 w-2.5 rounded-full bg-muted'
            }
          />
          <Typography className="text-base font-extrabold text-foreground">
            {isOnline ? 'Online & Active' : 'Currently Offline'}
          </Typography>
        </View>
        <Typography className="text-xs text-muted">
          {activeCapability
            ? `Active mode: ${activeCapability}`
            : isOnline
              ? 'Receiving live deliveries & ride offers'
              : 'Go online to start earning'}
        </Typography>
      </View>

      <Button
        size="sm"
        variant={isOnline ? 'secondary' : 'primary'}
        className="rounded-full px-4"
        isDisabled={isLoading}
        onPress={() => onToggle(!isOnline)}
      >
        <Button.Label>
          {isLoading ? 'Updating...' : isOnline ? 'Go Offline' : 'Go Online'}
        </Button.Label>
      </Button>
    </Card>
  );
}
