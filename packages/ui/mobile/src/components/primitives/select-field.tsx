import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { BottomSheet } from './bottom-sheet';

export interface SelectOption<T extends string = string> {
  label: string;
  value: T;
}

export interface SelectFieldProps<T extends string = string> {
  label: string;
  value?: T;
  placeholder?: string;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
}

export function SelectField<T extends string = string>({
  label,
  value,
  placeholder = 'Select an option',
  options,
  onChange,
}: SelectFieldProps<T>) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);

  return (
    <View className="gap-1.5">
      <Text className="text-xs font-medium text-muted">{label}</Text>
      <PressableFeedback
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={label}
        className="border-border min-h-11 justify-center rounded-xl border bg-surface px-3 py-2.5"
      >
        <Text className={`text-sm ${selected ? 'text-foreground' : 'text-muted'}`}>
          {selected ? selected.label : placeholder}
        </Text>
      </PressableFeedback>

      <BottomSheet visible={open} title={label} onClose={() => setOpen(false)}>
        <View className="max-h-96">
          <ScrollView>
            <View className="gap-2">
              {options.map((option) => (
                <PressableFeedback
                  key={option.value}
                  onPress={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  className={`min-h-11 justify-center rounded-xl border px-3 py-2.5 ${
                    option.value === value
                      ? 'border-accent bg-accent/10'
                      : 'border-border bg-surface'
                  }`}
                >
                  <Text className="text-sm font-medium text-foreground">{option.label}</Text>
                </PressableFeedback>
              ))}
            </View>
          </ScrollView>
        </View>
      </BottomSheet>
    </View>
  );
}
