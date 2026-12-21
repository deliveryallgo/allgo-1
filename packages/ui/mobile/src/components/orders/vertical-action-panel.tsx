import { Button, Card, Chip, Input, Label, TextField } from 'heroui-native';
import { View } from 'react-native';
import type { VerticalFieldDef } from '@org/constants';
import { SelectField } from '../primitives/select-field';
import { SwitchRow } from '../primitives/switch-row';

export interface VerticalActionPanelProps {
  title: string;
  fields: readonly VerticalFieldDef[];
  values: Record<string, string | number | boolean>;
  onChange: (key: string, value: string | number | boolean) => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  disabled?: boolean;
}

/**
 * Single generic schema-driven order action panel rendered from VERTICAL_REGISTRY field defs
 * using HeroUI Native primitives. Replaces per-vertical panel components across Food, Grocery,
 * Laundry, and Parcel.
 */
export function VerticalActionPanel({
  title,
  fields,
  values,
  onChange,
  secondaryActionLabel,
  onSecondaryAction,
  disabled = false,
}: VerticalActionPanelProps) {
  if (fields.length === 0 && !secondaryActionLabel) {
    return null;
  }

  return (
    <Card variant="secondary" className="gap-3 rounded-3xl border border-border p-4">
      <Card.Header className="p-0">
        <Card.Title className="text-xs font-bold tracking-wide text-muted uppercase">
          {title}
        </Card.Title>
      </Card.Header>
      <Card.Body className="gap-3 p-0">
        {fields.map((field) => {
          const rawValue = values[field.key];

          if (field.type === 'boolean') {
            return (
              <SwitchRow
                key={field.key}
                label={field.label}
                value={Boolean(rawValue)}
                disabled={disabled}
                onValueChange={(next) => onChange(field.key, next)}
              />
            );
          }

          if (field.type === 'select' && field.options && field.options.length > 0) {
            const current = rawValue !== undefined ? String(rawValue) : field.options[0].value;
            if (field.options.length <= 4) {
              return (
                <View key={field.key} className="gap-1.5">
                  <Label>{field.label}</Label>
                  <View className="flex-row flex-wrap gap-2">
                    {field.options.map((option) => {
                      const selected = current === option.value;
                      return (
                        <Chip
                          key={option.value}
                          size="sm"
                          variant={selected ? 'primary' : 'secondary'}
                          color={selected ? 'accent' : 'default'}
                          onPress={disabled ? undefined : () => onChange(field.key, option.value)}
                        >
                          <Chip.Label>{option.label}</Chip.Label>
                        </Chip>
                      );
                    })}
                  </View>
                </View>
              );
            }

            return (
              <SelectField
                key={field.key}
                label={field.label}
                value={current}
                options={field.options.map((o) => ({ label: o.label, value: o.value }))}
                onChange={(next) => onChange(field.key, next)}
              />
            );
          }

          return (
            <TextField key={field.key} isDisabled={disabled}>
              <Label>{field.label}</Label>
              <Input
                value={rawValue !== undefined ? String(rawValue) : ''}
                onChangeText={(text) => onChange(field.key, text)}
                placeholder={field.placeholder ?? ''}
                keyboardType={field.type === 'number' ? 'numeric' : 'default'}
                accessibilityLabel={field.label}
              />
            </TextField>
          );
        })}

        {secondaryActionLabel && onSecondaryAction ? (
          <Button
            size="sm"
            variant="secondary"
            className="rounded-full"
            isDisabled={disabled}
            onPress={onSecondaryAction}
          >
            <Button.Label>{secondaryActionLabel}</Button.Label>
          </Button>
        ) : null}
      </Card.Body>
    </Card>
  );
}
