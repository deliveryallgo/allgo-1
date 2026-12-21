import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, Input, Typography } from 'heroui-native';
import { ApiClientError } from '@org/api-client';
import {
  ORDER_STATUSES,
  getDetailPanelForVertical,
  getOrderActionsForVertical,
  mapOrderTypeToMerchantVertical,
  type OrderStatus,
} from '@org/constants';
import type { OrderSummary } from '@org/types';
import {
  AppEmptyState,
  AppLoader,
  AppRefreshControl,
  BottomSheet,
  OrderActionBar,
  OrderDetailHeader,
  OrderItemsList,
  OrderStatusTimeline,
  VerticalActionPanel,
  useLivePolling,
  useToast,
  type OrderItemRow,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';

interface OrderDetailItem {
  id: string;
  itemName?: string;
  itemNameSnapshot?: string;
  name?: string;
  quantity: number;
  unitPrice: string | number;
  selectedModifiers?: Array<{ groupName?: string; optionName: string }>;
}

interface OrderDetailResponse extends OrderSummary {
  items?: OrderDetailItem[];
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  notes?: string | null;
  cutleryRequested?: boolean;
  estimatedPrepMinutes?: number | null;
  deliveryInstructions?: string[];
  bundleId?: string | null;
  bundleStopIndex?: number | null;
  bundleTotalStops?: number | null;
  bundle?: {
    id: string;
    bundleNumber?: string | null;
    status?: string | null;
  } | null;
}

const REJECTION_REASONS = [
  'Item out of stock',
  'Store is too busy',
  'Closing soon',
  'Unable to fulfill delivery',
] as const;

export default function MerchantOrderDetailScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { showToast } = useToast();
  const [order, setOrder] = useState<OrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rejectSheetVisible, setRejectSheetVisible] = useState(false);
  const [selectedReason, setSelectedReason] = useState<string>(REJECTION_REASONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [panelValues, setPanelValues] = useState<Record<string, string | number | boolean>>({
    estimatedPrepMinutes: '25',
  });
  const [ticketSheetVisible, setTicketSheetVisible] = useState(false);

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoadError(null);
    try {
      const data = await mobileMerchantApi.request<OrderDetailResponse>(
        `/orders/${encodeURIComponent(orderId)}`,
      );
      setOrder(data);
      if (typeof data.estimatedPrepMinutes === 'number') {
        setPanelValues((prev) => ({
          ...prev,
          estimatedPrepMinutes: String(data.estimatedPrepMinutes),
        }));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load order details');
    }
  }, [orderId]);

  useEffect(() => {
    setLoading(true);
    void loadOrder().finally(() => setLoading(false));
  }, [loadOrder]);

  useLivePolling(loadOrder, 8_000, Boolean(orderId));

  const orderVertical = useMemo(
    () => (order ? mapOrderTypeToMerchantVertical(order.orderType) : null),
    [order],
  );
  const detailPanel = useMemo(() => getDetailPanelForVertical(orderVertical), [orderVertical]);
  const verticalActions = useMemo(
    () => (order ? getOrderActionsForVertical(orderVertical, order.status) : []),
    [order, orderVertical],
  );

  const performTransition = useCallback(
    async (nextStatus: OrderStatus, reason?: string) => {
      if (!order) return;
      setUpdating(true);
      try {
        const includePrep =
          nextStatus === ORDER_STATUSES.MERCHANT_ACCEPTED ||
          nextStatus === ORDER_STATUSES.PREPARING;
        const parsedPrep = Number(panelValues['estimatedPrepMinutes']);
        await mobileMerchantApi.request(`/orders/${order.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: nextStatus,
            ...(reason ? { reason } : {}),
            ...(order.version !== undefined ? { expectedVersion: order.version } : {}),
            ...(includePrep && Number.isFinite(parsedPrep) && parsedPrep >= 5
              ? { estimatedPrepMinutes: Math.round(parsedPrep) }
              : {}),
          }),
        });
        showToast({ title: `Order updated to ${nextStatus}`, tone: 'success' });
        await loadOrder();
      } catch (err) {
        if (err instanceof ApiClientError && err.statusCode === 409) {
          showToast({
            title: 'Order updated on another device',
            description: 'Refreshing latest order state.',
            tone: 'warning',
          });
          await loadOrder();
          return;
        }
        showToast({
          title: 'Status update failed',
          description: err instanceof Error ? err.message : 'Unable to update order',
          tone: 'danger',
        });
      } finally {
        setUpdating(false);
      }
    },
    [loadOrder, order, panelValues, showToast],
  );

  const handleTransition = useCallback(
    (nextStatus: OrderStatus) => {
      if (nextStatus === ORDER_STATUSES.CANCELLED) {
        setRejectSheetVisible(true);
        return;
      }

      const matchingAction = verticalActions.find((a) => a.nextStatus === nextStatus);
      const actionLabel = matchingAction?.label ?? `Update to ${nextStatus}`;

      Alert.alert(actionLabel, `Confirm status change to "${nextStatus}"?`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: () => {
            void performTransition(nextStatus);
          },
        },
      ]);
    },
    [performTransition, verticalActions],
  );

  const handleConfirmReject = () => {
    const finalReason = customReason.trim() || selectedReason;
    setRejectSheetVisible(false);
    setCustomReason('');
    void performTransition(ORDER_STATUSES.CANCELLED, finalReason);
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <Stack.Screen options={{ title: 'Order Details' }} />
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadError || !order) {
    return (
      <View className="flex-1 items-center justify-center bg-background p-4">
        <Stack.Screen options={{ title: 'Order Details' }} />
        <AppEmptyState title="Could not load order" description={loadError ?? 'Order not found.'} />
        <Button size="sm" className="mt-3" onPress={() => void loadOrder()}>
          <Button.Label>Try again</Button.Label>
        </Button>
      </View>
    );
  }

  const itemRows: OrderItemRow[] = (order.items ?? []).map((item) => ({
    id: item.id,
    name: item.itemName ?? item.name ?? 'Item',
    quantity: item.quantity,
    unitPrice: item.unitPrice,
  }));

  const showDetailPanel = detailPanel.activeStatuses.includes(order.status);

  return (
    <>
      <Stack.Screen options={{ title: `Order #${order.orderNumber}` }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 p-4 pb-8"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              try {
                await loadOrder();
              } finally {
                setRefreshing(false);
              }
            }}
          />
        }
      >
        <OrderDetailHeader order={order} />

        {order.bundleId ? (
          <Card variant="secondary" className="gap-2 rounded-3xl border border-accent/30 p-4">
            <View className="flex-row items-center justify-between gap-2">
              <Chip size="sm" variant="secondary" color="accent">
                <Chip.Label>OneGo Bundle Child Order</Chip.Label>
              </Chip>
              {typeof order.bundleStopIndex === 'number' ? (
                <Text className="text-xs font-semibold text-foreground">
                  Stop {order.bundleStopIndex + 1}
                  {typeof order.bundleTotalStops === 'number'
                    ? ` of ${order.bundleTotalStops}`
                    : ''}
                </Text>
              ) : null}
            </View>
            <Text className="text-xs text-muted">
              Bundle Ref:{' '}
              {order.bundle?.bundleNumber ? `#${order.bundle.bundleNumber}` : order.bundleId}
              {order.bundle?.status ? ` • ${order.bundle.status.replaceAll('_', ' ')}` : ''}
            </Text>
            <Text className="text-xs text-muted">
              This order is part of a multi-store OneGo Bundle. Fulfill and mark ready for pickup as
              usual.
            </Text>
          </Card>
        ) : null}

        {showDetailPanel ? (
          <VerticalActionPanel
            title={detailPanel.title}
            fields={detailPanel.fields}
            values={panelValues}
            disabled={updating}
            onChange={(key, value) => setPanelValues((prev) => ({ ...prev, [key]: value }))}
          />
        ) : null}

        <OrderActionBar
          status={order.status}
          actions={verticalActions}
          isUpdating={updating}
          onTransition={handleTransition}
        />

        {detailPanel.ticketButtonLabel ? (
          <Button
            size="sm"
            variant="secondary"
            className="rounded-full"
            onPress={() => setTicketSheetVisible(true)}
          >
            <Button.Label>{detailPanel.ticketButtonLabel}</Button.Label>
          </Button>
        ) : null}

        <OrderStatusTimeline status={order.status} />

        <View className="gap-2">
          <Typography className="text-sm font-bold text-foreground">Order Items</Typography>
          {itemRows.length > 0 ? (
            <OrderItemsList items={itemRows} currency={order.currency} />
          ) : (
            <Card variant="secondary" className="rounded-3xl p-4">
              <Text className="text-sm text-muted">No item breakdown available.</Text>
            </Card>
          )}
        </View>

        <Card variant="secondary" className="gap-2 rounded-3xl border border-border p-4">
          <Typography className="text-sm font-bold text-foreground">Customer & Delivery</Typography>
          <View className="flex-row justify-between">
            <Text className="text-xs text-muted">Order Type</Text>
            <Text className="text-xs font-medium text-foreground capitalize">
              {order.orderType.replaceAll('_', ' ')}
            </Text>
          </View>
          <View className="flex-row justify-between">
            <Text className="text-xs text-muted">Payment Status</Text>
            <Text className="text-xs font-medium text-foreground capitalize">
              {order.paymentStatus.replaceAll('_', ' ')}
            </Text>
          </View>
          {order.customerName ? (
            <View className="flex-row justify-between">
              <Text className="text-xs text-muted">Customer</Text>
              <Text className="text-xs font-medium text-foreground">{order.customerName}</Text>
            </View>
          ) : null}
          {order.customerPhone ? (
            <View className="flex-row justify-between">
              <Text className="text-xs text-muted">Phone</Text>
              <Text className="text-xs font-medium text-foreground">{order.customerPhone}</Text>
            </View>
          ) : null}
          {order.deliveryAddress ? (
            <View className="gap-1 pt-1">
              <Text className="text-xs text-muted">Delivery Address</Text>
              <Text className="text-xs font-medium text-foreground">{order.deliveryAddress}</Text>
            </View>
          ) : null}
          {order.notes ? (
            <View className="gap-1 pt-1">
              <Text className="text-xs text-muted">Notes</Text>
              <Text className="text-xs font-medium text-foreground">{order.notes}</Text>
            </View>
          ) : null}
        </Card>
      </ScrollView>

      <BottomSheet
        visible={rejectSheetVisible}
        title="Reject / Cancel Order"
        onClose={() => setRejectSheetVisible(false)}
      >
        <View className="gap-3">
          <Text className="text-xs text-muted">
            Select a reason for cancelling order #{order.orderNumber}:
          </Text>
          <View className="gap-2">
            {REJECTION_REASONS.map((reason) => {
              const isSelected = selectedReason === reason && !customReason.trim();
              return (
                <Button
                  key={reason}
                  size="sm"
                  variant={isSelected ? 'primary' : 'secondary'}
                  onPress={() => {
                    setSelectedReason(reason);
                    setCustomReason('');
                  }}
                >
                  <Button.Label>{reason}</Button.Label>
                </Button>
              );
            })}
          </View>
          <Input
            value={customReason}
            onChangeText={setCustomReason}
            placeholder="Or enter a custom reason..."
            accessibilityLabel="Custom cancellation reason"
          />
          <View className="flex-row gap-2 pt-2">
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              onPress={() => setRejectSheetVisible(false)}
            >
              <Button.Label>Keep Order</Button.Label>
            </Button>
            <Button
              size="sm"
              variant="danger"
              className="flex-1"
              isDisabled={updating}
              onPress={handleConfirmReject}
            >
              <Button.Label>Confirm Reject</Button.Label>
            </Button>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={ticketSheetVisible}
        title={`${detailPanel.ticketSheetTitle} • #${order.orderNumber}`}
        onClose={() => setTicketSheetVisible(false)}
      >
        <View className="gap-3">
          <View className="flex-row items-center justify-between rounded-2xl border border-border bg-surface p-3">
            <View className="gap-0.5">
              <Text className="text-xs font-bold text-foreground">
                Placed: {new Date(order.createdAt).toLocaleTimeString()}
              </Text>
              <Text className="text-xs text-muted">
                Est. Prep:{' '}
                {order.estimatedPrepMinutes ?? Number(panelValues['estimatedPrepMinutes'] || 25)}{' '}
                min
              </Text>
            </View>
            {order.cutleryRequested === false ? (
              <View className="rounded-full bg-success/15 px-3 py-1">
                <Text className="text-xs font-extrabold text-success">NO CUTLERY</Text>
              </View>
            ) : null}
          </View>

          <View className="gap-2 rounded-2xl border border-border bg-surface p-3.5">
            <Text className="text-xs font-bold text-muted uppercase">Items</Text>
            {(order.items ?? []).map((item) => {
              const title = item.itemNameSnapshot ?? item.itemName ?? item.name ?? 'Item';
              const mods = Array.isArray(item.selectedModifiers) ? item.selectedModifiers : [];
              return (
                <View
                  key={item.id}
                  className="gap-0.5 border-b border-border/60 pb-2 last:border-b-0 last:pb-0"
                >
                  <Text className="text-sm font-extrabold text-foreground">
                    {item.quantity} × {title}
                  </Text>
                  {mods.length > 0 ? (
                    <Text className="text-xs text-muted">
                      + {mods.map((m) => m.optionName).join(', ')}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>

          {order.notes ? (
            <View className="gap-1 rounded-2xl border border-warning/30 bg-warning/10 p-3">
              <Text className="text-xs font-bold text-warning">Special Notes</Text>
              <Text className="text-xs text-foreground">{order.notes}</Text>
            </View>
          ) : null}

          <Button className="rounded-full" onPress={() => setTicketSheetVisible(false)}>
            <Button.Label>Done</Button.Label>
          </Button>
        </View>
      </BottomSheet>
    </>
  );
}
