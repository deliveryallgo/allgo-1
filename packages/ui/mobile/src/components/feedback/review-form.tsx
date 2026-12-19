import { Input } from 'heroui-native';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button } from 'heroui-native/button';
import type { SharedReviewExtras } from '@org/app-core';
import { RatingStars } from '../primitives/rating-stars';

export interface ReviewFormProps {
  onSubmit: (rating: number, comment: string, extras?: SharedReviewExtras) => void;
  isSubmitting?: boolean;
  /** Selectable feedback chips (e.g. "Fresh", "On time"). Returned in extras.tags. */
  tags?: string[];
  /** Extra star rows (e.g. packaging, driver). Returned in extras.subRatings by key. */
  subRatings?: Array<{ key: string; label: string }>;
}

export function ReviewForm({ onSubmit, isSubmitting = false, tags, subRatings }: ReviewFormProps) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [subValues, setSubValues] = useState<Record<string, number>>({});

  const toggleTag = (tag: string) =>
    setSelectedTags((current) =>
      current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag],
    );

  const hasExtras = Boolean(tags?.length || subRatings?.length);

  return (
    <View className="gap-3 rounded-3xl border border-border bg-surface p-4 shadow-none">
      <Text className="text-sm font-semibold text-foreground">Rate your experience</Text>
      <RatingStars value={rating} onChange={setRating} />
      {subRatings?.map((sub) => (
        <View key={sub.key} className="flex-row items-center justify-between gap-2">
          <Text className="text-sm text-foreground">{sub.label}</Text>
          <RatingStars
            value={subValues[sub.key] ?? 0}
            onChange={(value) => setSubValues((current) => ({ ...current, [sub.key]: value }))}
          />
        </View>
      ))}
      {tags?.length ? (
        <View className="flex-row flex-wrap gap-2">
          {tags.map((tag) => {
            const selected = selectedTags.includes(tag);
            return (
              <Pressable
                key={tag}
                onPress={() => toggleTag(tag)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                className={`rounded-full border px-3 py-1.5 ${
                  selected ? 'border-accent bg-accent/10' : 'border-border bg-background'
                }`}
              >
                <Text className={`text-xs font-medium ${selected ? 'text-accent' : 'text-muted'}`}>
                  {tag}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Input
        value={comment}
        onChangeText={setComment}
        placeholder="Share optional feedback..."
        multiline
        numberOfLines={3}
        accessibilityLabel="Review comment"
        className="min-h-20 rounded-xl border border-border bg-background p-3 text-sm text-foreground"
      />
      <Button
        isDisabled={isSubmitting}
        onPress={() =>
          hasExtras
            ? onSubmit(rating, comment, { tags: selectedTags, subRatings: subValues })
            : onSubmit(rating, comment)
        }
      >
        Submit Review
      </Button>
    </View>
  );
}
