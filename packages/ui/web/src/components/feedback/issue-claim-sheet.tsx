'use client';

import { useState } from 'react';
import { Button } from '@heroui/react';
import type { SharedIssueClaimValues, SharedLineItem } from '@org/app-core';
import { cn } from '../../utils';
import { AppInput } from '../inputs/app-inputs';
import { AppDrawer } from '../modals/app-overlays';

export interface IssueClaimSheetProps {
  open: boolean;
  title?: string;
  reasons: string[];
  /** Optional selectable line items the issue applies to. */
  items?: SharedLineItem[];
  allowPhoto?: boolean;
  /** Returns a photo URL, or null if cancelled. */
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
  open,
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

  return (
    <AppDrawer
      isOpen={open}
      onOpenChange={(next: boolean) => {
        if (!next) onClose();
      }}
      title={title}
      footer={
        <Button
          variant="primary"
          className="w-full"
          isDisabled={selectedReasons.length === 0 || isSubmitting}
          onPress={() =>
            onSubmit({
              reasons: selectedReasons,
              itemIds,
              note: note.trim(),
              ...(photoUrls.length ? { photoUrls } : {}),
            })
          }
        >
          {isSubmitting ? 'Submitting...' : 'Submit'}
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Issue reasons">
          {reasons.map((reason) => (
            <Button
              key={reason}
              size="sm"
              variant={selectedReasons.includes(reason) ? 'primary' : 'outline'}
              aria-pressed={selectedReasons.includes(reason)}
              onPress={() => setSelectedReasons((c) => toggle(c, reason))}
            >
              {reason}
            </Button>
          ))}
        </div>
        {items?.length ? (
          <fieldset className="space-y-2">
            <legend className="text-xs font-bold tracking-wider text-muted uppercase">
              Affected items
            </legend>
            {items.map((item) => (
              <label
                key={item.id}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm',
                  itemIds.includes(item.id) ? 'border-accent bg-accent/10' : 'border-border',
                )}
              >
                <input
                  type="checkbox"
                  checked={itemIds.includes(item.id)}
                  onChange={() => setItemIds((c) => toggle(c, item.id))}
                />
                <span className="text-foreground">
                  {item.quantity}× {item.name}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <AppInput
          name="issueNote"
          label="Details (optional)"
          placeholder="Tell us what went wrong"
          value={note}
          onChange={setNote}
        />
        {allowPhoto && onPickPhoto ? (
          <Button
            size="sm"
            variant="secondary"
            onPress={async () => {
              const url = await onPickPhoto();
              if (url) setPhotoUrls((c) => [...c, url]);
            }}
          >
            {photoUrls.length ? `Add another photo (${photoUrls.length})` : 'Attach photo'}
          </Button>
        ) : null}
      </div>
    </AppDrawer>
  );
}
