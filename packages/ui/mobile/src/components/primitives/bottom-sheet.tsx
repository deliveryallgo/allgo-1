import type { ReactNode } from 'react';
import { View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloseButton, Dialog, Typography } from 'heroui-native';

export interface BottomSheetProps {
  visible: boolean;
  title?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Shared bottom sheet built on HeroUI Native's Dialog portal so it avoids
 * React Native's Modal and works in both Expo Go and native development builds
 * without requiring the optional native TrueSheet dependency.
 */
export function BottomSheet({ visible, title, onClose, children }: BottomSheetProps) {
  const insets = useSafeAreaInsets();

  return (
    <Dialog
      isOpen={visible}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <Dialog.Portal className="justify-end p-0">
        <Dialog.Overlay className="bg-black/50" />
        <KeyboardAvoidingView
          behavior="padding"
          className="w-full justify-end"
          pointerEvents="box-none"
        >
          <Dialog.Content
            className="w-full rounded-t-3xl rounded-b-none border-t border-border bg-background px-5 pt-3 shadow-lg"
            style={{ paddingBottom: Math.max(20, insets.bottom + 12) }}
          >
            <View
              className="mb-3 h-1 w-10 self-center rounded-full bg-border"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
            {title ? (
              <View className="mb-3 flex-row items-center justify-between gap-3">
                <Typography weight="semibold" className="flex-1 text-base text-foreground">
                  {title}
                </Typography>
                <CloseButton onPress={onClose} accessibilityLabel="Close" />
              </View>
            ) : null}
            {children}
          </Dialog.Content>
        </KeyboardAvoidingView>
      </Dialog.Portal>
    </Dialog>
  );
}
