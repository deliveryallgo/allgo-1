'use client';

import { useMemo, useState } from 'react';
import { Button } from '@heroui/react';
import { groupSlotsByDate, type SharedScheduleSlot } from '@org/app-core';
import { cn } from '../../utils';

export interface ScheduleSlotPickerProps {
  slots: SharedScheduleSlot[];
  /** Selected slot id. */
  value: string | null;
  onChange: (slotId: string, slot: SharedScheduleSlot) => void;
  minDate?: string | Date;
  title?: string;
  className?: string;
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
  className,
}: ScheduleSlotPickerProps) {
  const groups = useMemo(() => groupSlotsByDate(slots, minDate), [slots, minDate]);
  const selectedDate = groups.find((g) => g.slots.some((s) => s.id === value))?.date;
  const [activeDate, setActiveDate] = useState<string | undefined>(undefined);
  const currentDate = activeDate ?? selectedDate ?? groups[0]?.date;
  const currentGroup = groups.find((g) => g.date === currentDate);

  if (groups.length === 0) {
    return (
      <div className={cn('rounded-2xl border border-border bg-surface p-4', className)}>
        <p className="text-sm text-muted">No time slots available.</p>
      </div>
    );
  }

  return (
    <div className={cn('space-y-3 rounded-2xl border border-border bg-surface p-4', className)}>
      <p className="text-sm font-semibold text-foreground">{title}</p>
      <div className="flex gap-2 overflow-x-auto" role="group" aria-label="Select date">
        {groups.map((group) => {
          const active = group.date === currentDate;
          const label = formatDay(group.date);
          return (
            <button
              key={group.date}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveDate(group.date)}
              className={cn(
                'flex min-w-16 shrink-0 flex-col items-center rounded-xl border px-3 py-2 text-xs transition-colors',
                active ? 'border-accent bg-accent/10 text-accent' : 'border-border text-muted',
              )}
            >
              <span>{label.weekday}</span>
              <span className="text-sm font-semibold text-foreground">{label.day}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Select time window">
        {currentGroup?.slots.map((slot) => (
          <Button
            key={slot.id}
            size="sm"
            variant={slot.id === value ? 'primary' : 'outline'}
            isDisabled={!slot.isAvailable}
            aria-pressed={slot.id === value}
            onPress={() => onChange(slot.id, slot)}
          >
            {slot.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
