import { View } from 'react-native';
import { ORDER_STATUSES, type OrderStatus, type VerticalOrderActionDef } from '@org/constants';
import { Button } from 'heroui-native/button';

export interface OrderActionBarProps {
  status: OrderStatus;
  onTransition: (nextStatus: OrderStatus) => void;
  isUpdating?: boolean;
  actions?: readonly VerticalOrderActionDef[];
}

export function OrderActionBar({
  status,
  onTransition,
  isUpdating = false,
  actions,
}: OrderActionBarProps) {
  if (actions) {
    if (actions.length === 0) {
      return null;
    }
    return (
      <View className="flex-row gap-2">
        {actions.map((action) => (
          <Button
            key={action.key}
            size="sm"
            variant={action.variant}
            isDisabled={isUpdating}
            className={action.variant === 'primary' ? 'flex-1' : undefined}
            onPress={() => onTransition(action.nextStatus as OrderStatus)}
          >
            {action.label}
          </Button>
        ))}
      </View>
    );
  }

  if (status === ORDER_STATUSES.CONFIRMED) {
    return (
      <View className="flex-row gap-2">
        <Button
          size="sm"
          variant="danger"
          isDisabled={isUpdating}
          onPress={() => onTransition(ORDER_STATUSES.CANCELLED)}
        >
          Reject
        </Button>
        <Button
          size="sm"
          isDisabled={isUpdating}
          onPress={() => onTransition(ORDER_STATUSES.MERCHANT_ACCEPTED)}
          className="flex-1"
        >
          Accept Order
        </Button>
      </View>
    );
  }

  if (status === ORDER_STATUSES.MERCHANT_ACCEPTED) {
    return (
      <Button
        size="sm"
        isDisabled={isUpdating}
        onPress={() => onTransition(ORDER_STATUSES.PREPARING)}
      >
        Start Preparing
      </Button>
    );
  }

  if (status === ORDER_STATUSES.PREPARING) {
    return (
      <Button
        size="sm"
        isDisabled={isUpdating}
        onPress={() => onTransition(ORDER_STATUSES.READY_FOR_PICKUP)}
      >
        Mark Ready for Pickup
      </Button>
    );
  }

  return null;
}
