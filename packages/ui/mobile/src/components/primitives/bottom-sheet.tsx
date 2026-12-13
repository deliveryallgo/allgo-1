import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloseButton, Typography } from 'heroui-native';

export interface BottomSheetProps {
  visible: boolean;
  title?: string;
  onClose: () => void;
  children: ReactNode;
}

export function BottomSheet({ visible, title, onClose, children }: BottomSheetProps) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        className="flex-1 justify-end"
      >
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close sheet"
          className="absolute inset-0 bg-black/50"
        />
        <View
          className="w-full rounded-t-3xl border-t border-border bg-background px-5 pt-3 shadow-lg"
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
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
