import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { groupSlotsByDate, type SharedScheduleSlot } from '@org/app-core';

export interface ScheduleSlotPickerProps {
  slots: SharedScheduleSlot[];
  /** Selected slot id. */
  value: string | null;
  onChange: (slotId: string, slot: SharedScheduleSlot) => void;
  minDate?: string | Date;
  title?: string;
}

function formatDay(dateKey: string): { weekday: string; day: string } {
  const date = new Date(`${dateKey}T00:00:00`);
  return {
    weekday: date.toLocaleDateString(undefined, { weekday: 'short' }),
    day: date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
  };
}

/** Date strip + time-window chips for pickup/delivery/laundry/parcel scheduling. */
export function ScheduleSlotPicker({
  slots,
  value,
  onChange,
  minDate,
  title = 'Choose a time slot',
}: ScheduleSlotPickerProps) {
  const groups = useMemo(() => groupSlotsByDate(slots, minDate), [slots, minDate]);
  const selectedDate = groups.find((g) => g.slots.some((s) => s.id === value))?.date;
  const [activeDate, setActiveDate] = useState<string | undefined>(undefined);
  const currentDate = activeDate ?? selectedDate ?? groups[0]?.date;
  const currentGroup = groups.find((g) => g.date === currentDate);

  if (groups.length === 0) {
    return (
      <View className="rounded-3xl border border-border bg-surface p-4">
        <Text className="text-sm text-muted">No time slots available.</Text>
      </View>
    );
  }

  return (
    <View className="gap-3 rounded-3xl border border-border bg-surface p-4 shadow-none">
      <Text className="text-sm font-semibold text-foreground">{title}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2"
      >
        {groups.map((group) => {
          const active = group.date === currentDate;
          const label = formatDay(group.date);
          return (
            <Pressable
              key={group.date}
              onPress={() => setActiveDate(group.date)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className={`min-w-16 items-center rounded-2xl border px-3 py-2 ${
                active ? 'border-accent bg-accent/10' : 'border-border bg-background'
              }`}
            >
              <Text className={`text-xs ${active ? 'font-bold text-accent' : 'text-muted'}`}>
                {label.weekday}
              </Text>
              <Text className="text-sm font-semibold text-foreground">{label.day}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <View className="flex-row flex-wrap gap-2">
        {currentGroup?.slots.map((slot) => {
          const selected = slot.id === value;
          return (
            <Pressable
              key={slot.id}
              disabled={!slot.isAvailable}
              onPress={() => onChange(slot.id, slot)}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: !slot.isAvailable }}
              className={`rounded-full border px-3 py-1.5 ${
                selected ? 'border-accent bg-accent' : 'border-border bg-background'
              } ${slot.isAvailable ? '' : 'opacity-40'}`}
            >
              <Text
                className={`text-xs font-medium ${
                  selected ? 'text-accent-foreground' : 'text-foreground'
                } ${slot.isAvailable ? '' : 'line-through'}`}
              >
                {slot.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
