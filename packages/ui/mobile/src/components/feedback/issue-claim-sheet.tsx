import { Input } from 'heroui-native';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button } from 'heroui-native/button';
import type { SharedIssueClaimValues, SharedLineItem } from '@org/app-core';
import { BottomSheet } from '../primitives/bottom-sheet';

export interface IssueClaimSheetProps {
  visible: boolean;
  title?: string;
  reasons: string[];
  /** Optional selectable line items the issue applies to. */
  items?: SharedLineItem[];
  allowPhoto?: boolean;
  /** Returns a photo URL/URI, or null if cancelled. */
  onPickPhoto?: () => Promise<string | null>;
  isSubmitting?: boolean;
  onSubmit: (values: SharedIssueClaimValues) => void;
  onClose: () => void;
}

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** Report-an-issue / claim sheet shared by all verticals (missing item, damage, quality...). */
export function IssueClaimSheet({
  visible,
  title = 'Report an issue',
  reasons,
  items,
  allowPhoto = false,
  onPickPhoto,
  isSubmitting = false,
  onSubmit,
  onClose,
}: IssueClaimSheetProps) {
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [itemIds, setItemIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);

  const canSubmit = selectedReasons.length > 0 && !isSubmitting;

  return (
    <BottomSheet visible={visible} title={title} onClose={onClose}>
      <View className="gap-3">
        <View className="flex-row flex-wrap gap-2">
          {reasons.map((reason) => {
            const selected = selectedReasons.includes(reason);
            return (
              <Pressable
                key={reason}
                onPress={() => setSelectedReasons((c) => toggle(c, reason))}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                className={`rounded-full border px-3 py-1.5 ${
                  selected ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                }`}
              >
                <Text className={`text-xs font-medium ${selected ? 'text-accent' : 'text-muted'}`}>
                  {reason}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {items?.length ? (
          <View className="gap-2">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              Affected items
            </Text>
            {items.map((item) => {
              const selected = itemIds.includes(item.id);
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setItemIds((c) => toggle(c, item.id))}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  className={`flex-row items-center gap-2 rounded-xl border px-3 py-2 ${
                    selected ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                  }`}
                >
                  <Text className="text-sm text-accent">{selected ? '☑' : '☐'}</Text>
                  <Text className="flex-1 text-sm text-foreground">
                    {item.quantity}× {item.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        <Input
          value={note}
          onChangeText={setNote}
          placeholder="Add details (optional)"
          multiline
          numberOfLines={3}
          accessibilityLabel="Issue details"
          className="min-h-20 rounded-xl border border-border bg-background p-3 text-sm text-foreground"
        />
        {allowPhoto && onPickPhoto ? (
          <Button
            size="sm"
            variant="secondary"
            onPress={async () => {
              const uri = await onPickPhoto();
              if (uri) setPhotoUrls((c) => [...c, uri]);
            }}
          >
            {photoUrls.length ? `Add another photo (${photoUrls.length})` : 'Attach photo'}
          </Button>
        ) : null}
        <Button
          isDisabled={!canSubmit}
          onPress={() =>
            onSubmit({
              reasons: selectedReasons,
              itemIds,
              note: note.trim(),
              ...(photoUrls.length ? { photoUrls } : {}),
            })
          }
        >
          Submit
        </Button>
      </View>
    </BottomSheet>
  );
}
