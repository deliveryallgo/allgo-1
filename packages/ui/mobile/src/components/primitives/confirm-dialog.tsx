import { Text, View } from 'react-native';
import { Button, Dialog } from 'heroui-native';

export interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  visible,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      isOpen={visible}
      onOpenChange={(isOpen) => {
        if (!isOpen) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="bg-black/50" />
        <Dialog.Content className="w-full max-w-sm gap-4 rounded-2xl border border-border bg-background p-5">
          <View className="gap-1">
            <Dialog.Title className="text-base font-semibold text-foreground">
              {title}
            </Dialog.Title>
            {description ? <Text className="text-sm text-muted">{description}</Text> : null}
          </View>
          <View className="flex-row justify-end gap-2">
            <Button size="sm" variant="tertiary" onPress={onCancel}>
              {cancelLabel}
            </Button>
            <Button
              size="sm"
              variant={destructive ? 'danger' : 'primary'}
              onPress={onConfirm}
            >
              {confirmLabel}
            </Button>
          </View>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  );
}
