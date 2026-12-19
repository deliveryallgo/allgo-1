import { View } from 'react-native';
import { FlashList, type FlashListProps } from '@shopify/flash-list';
import { AppLoader } from './app-loader';
import { AppRefreshControl } from './app-refresh-control';

export interface AppFlashListProps<T> extends Omit<FlashListProps<T>, 'refreshControl'> {
  refreshing?: boolean;
  onRefresh?: () => void;
  footerLoading?: boolean;
}

/**
 * Shared virtualized list wrapper backed by @shopify/flash-list v2 (Fabric-ready).
 * Pre-wired with themed AppRefreshControl, keyboard tap handling, and footer AppLoader.
 */
export function AppFlashList<T>({
  refreshing = false,
  onRefresh,
  footerLoading = false,
  ListFooterComponent,
  keyboardShouldPersistTaps = 'handled',
  ...rest
}: AppFlashListProps<T>) {
  const footer =
    footerLoading || ListFooterComponent ? (
      <View className="gap-3">
        {ListFooterComponent ? (
          typeof ListFooterComponent === 'function' ? (
            <ListFooterComponent />
          ) : (
            ListFooterComponent
          )
        ) : null}
        {footerLoading ? (
          <View className="items-center py-4">
            <AppLoader size="sm" color="accent" label="Loading more…" />
          </View>
        ) : null}
      </View>
    ) : null;

  return (
    <FlashList<T>
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      refreshControl={
        onRefresh ? (
          <AppRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        ) : undefined
      }
      ListFooterComponent={footer}
      {...rest}
    />
  );
}
