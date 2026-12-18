'use client';

import { useState } from 'react';
import { Button } from '@heroui/react';
import type { SharedReviewExtras } from '@org/app-core';
import { AppInput } from '../inputs/app-inputs';

export interface StarRatingFormProps {
  title?: string;
  placeholder?: string;
  submitLabel?: string;
  isSubmitting?: boolean;
  onSubmit: (rating: number, comment: string, extras?: SharedReviewExtras) => void | Promise<void>;
  onCancel?: () => void;
  /** Selectable feedback chips returned in extras.tags. */
  tags?: string[];
  /** Extra star rows returned in extras.subRatings by key. */
  subRatings?: Array<{ key: string; label: string }>;
}

/**
 * Shared Web 1–5 star rating and optional feedback comment form.
 */
export function StarRatingForm({
  title = 'Rate your experience',
  placeholder = 'Share optional feedback...',
  submitLabel = 'Submit Review',
  isSubmitting = false,
  onSubmit,
  onCancel,
  tags,
  subRatings,
}: StarRatingFormProps) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [subValues, setSubValues] = useState<Record<string, number>>({});
  const hasExtras = Boolean(tags?.length || subRatings?.length);

  const toggleTag = (tag: string) =>
    setSelectedTags((current) =>
      current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag],
    );

  return (
    <div className="space-y-3 rounded-xl border border-accent/30 bg-surface-secondary p-4">
      <p className="text-sm font-semibold text-foreground">{title}</p>
      <div className="flex flex-wrap gap-1.5">
        {[1, 2, 3, 4, 5].map((star) => (
          <Button
            key={star}
            size="sm"
            variant={rating >= star ? 'primary' : 'outline'}
            onPress={() => setRating(star)}
          >
            {star} ★
          </Button>
        ))}
      </div>
      {subRatings?.map((sub) => (
        <div key={sub.key} className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-foreground">{sub.label}</span>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((star) => (
              <Button
                key={star}
                size="sm"
                variant={(subValues[sub.key] ?? 0) >= star ? 'primary' : 'outline'}
                aria-label={`${sub.label}: ${star} out of 5`}
                onPress={() => setSubValues((current) => ({ ...current, [sub.key]: star }))}
              >
                {star} ★
              </Button>
            ))}
          </div>
        </div>
      ))}
      {tags?.length ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Feedback tags">
          {tags.map((tag) => (
            <Button
              key={tag}
              size="sm"
              variant={selectedTags.includes(tag) ? 'primary' : 'outline'}
              aria-pressed={selectedTags.includes(tag)}
              onPress={() => toggleTag(tag)}
            >
              {tag}
            </Button>
          ))}
        </div>
      ) : null}
      <AppInput
        name="reviewComment"
        label="Feedback (optional)"
        placeholder={placeholder}
        value={comment}
        onChange={setComment}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          isDisabled={isSubmitting}
          onPress={() =>
            void (hasExtras
              ? onSubmit(rating, comment.trim(), { tags: selectedTags, subRatings: subValues })
              : onSubmit(rating, comment.trim()))
          }
        >
          {isSubmitting ? 'Submitting...' : submitLabel}
        </Button>
        {onCancel ? (
          <Button size="sm" variant="ghost" onPress={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}
