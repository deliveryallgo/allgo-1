import { Text, View } from 'react-native';
import { Button } from 'heroui-native/button';
import { calculateDiscountPercent } from '@org/app-core';
import { formatCurrency } from '@org/utils';

export interface OrderItemRow {
  id: string;
  name: string;
  quantity: number;
  unitPrice: string | number;
  lineTotal?: string | number;
  mrp?: string | number;
  unitLabel?: string;
  modifiersSummary?: string;
  itemNote?: string;
  statusBadge?: string;
}

export interface OrderItemsListProps {
  items: OrderItemRow[];
  currency?: string;
  /** Optional per-row action (e.g. Reorder, Report issue, Track). */
  actionLabel?: string;
  onAction?: (itemId: string) => void;
}

/** Shared line-item list for Food, Grocery, Laundry and Parcel orders. */
export function OrderItemsList({ items, currency, actionLabel, onAction }: OrderItemsListProps) {
  return (
    <View className="gap-3 rounded-3xl border border-border bg-surface p-4 shadow-none">
      {items.map((item) => {
        const percent = calculateDiscountPercent(item.unitPrice, item.mrp);
        return (
          <View key={item.id} className="gap-1">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-sm text-foreground">
                {item.quantity}× {item.name}
                {item.unitLabel ? ` (${item.unitLabel})` : ''}
              </Text>
              <View className="items-end">
                <Text className="text-sm font-medium text-foreground">
                  {formatCurrency(item.lineTotal ?? item.unitPrice, currency)}
                </Text>
                {percent > 0 ? (
                  <Text className="text-xs text-muted">
                    <Text className="line-through">{formatCurrency(item.mrp ?? 0, currency)}</Text>
                    <Text className="font-semibold text-success"> {percent}% OFF</Text>
                  </Text>
                ) : null}
              </View>
            </View>
            {item.modifiersSummary ? (
              <Text className="text-xs text-muted">{item.modifiersSummary}</Text>
            ) : null}
            {item.itemNote ? (
              <Text className="text-xs text-muted italic">{item.itemNote}</Text>
            ) : null}
            {item.statusBadge ? (
              <Text className="self-start rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent">
                {item.statusBadge}
              </Text>
            ) : null}
            {onAction && actionLabel ? (
              <Button size="sm" variant="secondary" onPress={() => onAction(item.id)}>
                {actionLabel}
              </Button>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
