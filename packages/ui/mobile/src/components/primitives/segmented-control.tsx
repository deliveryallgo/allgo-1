import { Tabs } from 'heroui-native';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** HeroUI Native Tabs visual variant. Defaults to 'primary' (sliding pill). */
  variant?: 'primary' | 'secondary';
  /** Enables horizontal scrolling with automatic centering when tabs overflow. */
  scrollable?: boolean;
  className?: string;
}

/**
 * Shared animated tabbed switcher backed by HeroUI Native Tabs.
 * Automatically upgrades all segmented controls across customer, driver, and merchant apps
 * with spring-animated indicators and proper tab/tablist accessibility roles.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  variant = 'primary',
  scrollable = false,
  className = '',
}: SegmentedControlProps<T>) {
  const triggers = (
    <>
      <Tabs.Indicator />
      {options.map((option) => (
        <Tabs.Trigger
          key={option.value}
          value={option.value}
          className={scrollable ? undefined : 'flex-1'}
          accessibilityLabel={option.label}
        >
          <Tabs.Label className="text-xs font-semibold" numberOfLines={1}>
            {option.label}
          </Tabs.Label>
        </Tabs.Trigger>
      ))}
    </>
  );

  return (
    <Tabs
      value={value}
      onValueChange={(next) => onChange(next as T)}
      variant={variant}
      className={className}
    >
      <Tabs.List className="w-full">
        {scrollable ? (
          <Tabs.ScrollView scrollAlign="center" showsHorizontalScrollIndicator={false}>
            {triggers}
          </Tabs.ScrollView>
        ) : (
          triggers
        )}
      </Tabs.List>
    </Tabs>
  );
}
