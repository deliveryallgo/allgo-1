import { Chip } from 'heroui-native';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface AppBadgeProps {
  label: string;
  tone?: BadgeTone;
}

const TONE_COLORS: Record<BadgeTone, 'default' | 'accent' | 'success' | 'warning' | 'danger'> = {
  neutral: 'default',
  info: 'accent',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

export function AppBadge({ label, tone = 'neutral' }: AppBadgeProps) {
  return (
    <Chip
      variant="soft"
      color={TONE_COLORS[tone]}
      accessibilityRole="text"
      accessibilityLabel={label}
      className="self-start"
    >
      <Chip.Label>{label}</Chip.Label>
    </Chip>
  );
}
