import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import {
  Alert02Icon,
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  InformationCircleIcon,
} from '@hugeicons/core-free-icons';
import { Toast, useThemeColor, useToast as useHeroUIToast } from 'heroui-native';
import { useCallback, useMemo, type ReactNode } from 'react';

export { Toast };

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';
export type ToastVariant = 'default' | 'accent' | 'success' | 'warning' | 'danger';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone?: ToastTone;
  icon?: ReactNode | null;
  duration?: number | 'persistent';
  placement?: 'top' | 'bottom';
  actionLabel?: string;
  onActionPress?: Parameters<ReturnType<typeof useHeroUIToast>['toast']['show']>[0] extends infer T
    ? T extends { onActionPress?: infer F }
      ? F
      : never
    : never;
}

const TONE_TO_VARIANT: Record<ToastTone, ToastVariant> = {
  info: 'default',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

const TONE_ICON: Record<ToastTone, IconSvgElement> = {
  info: InformationCircleIcon,
  success: CheckmarkCircle02Icon,
  warning: Alert02Icon,
  danger: AlertCircleIcon,
};

function ToastToneIcon({ tone }: { tone: ToastTone }) {
  const [accent, success, warning, danger] = useThemeColor([
    'accent',
    'success',
    'warning',
    'danger',
  ]);

  const colorMap: Record<ToastTone, string> = {
    info: accent,
    success,
    warning,
    danger,
  };

  return <HugeiconsIcon icon={TONE_ICON[tone]} size={20} color={colorMap[tone]} />;
}

/**
 * @deprecated HeroUINativeProvider inside MobileProviders already provides ToastProvider.
 * Kept as a pass-through for backwards compatibility.
 */
export function ToastHost({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/**
 * Wrapper around HeroUI Native `useToast` that preserves `showToast` for existing
 * mobile callers while exposing `toast` and `isToastVisible` directly.
 */
export function useToast() {
  const { toast, isToastVisible } = useHeroUIToast();

  const showToast = useCallback(
    (message: Omit<ToastMessage, 'id'>) => {
      const tone: ToastTone = message.tone ?? 'info';
      const icon =
        message.icon === null
          ? undefined
          : (message.icon ?? <ToastToneIcon tone={tone} />);

      return toast.show({
        variant: TONE_TO_VARIANT[tone],
        label: message.title,
        description: message.description,
        icon,
        duration: message.duration,
        placement: message.placement,
        actionLabel: message.actionLabel,
        onActionPress: message.onActionPress,
      });
    },
    [toast],
  );

  return useMemo(
    () => ({
      toast,
      isToastVisible,
      showToast,
    }),
    [toast, isToastVisible, showToast],
  );
}
