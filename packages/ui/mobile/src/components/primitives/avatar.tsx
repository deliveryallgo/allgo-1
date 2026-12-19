import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const defaultAvatarImage = require('../../assets/default-avatar.png');

export interface AvatarProps {
  name: string;
  uri?: string | null;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'h-9 w-9',
  md: 'h-12 w-12',
  lg: 'h-16 w-16',
};

const TEXT_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'text-sm font-semibold',
  md: 'text-base font-semibold',
  lg: 'text-xl font-bold',
};

function resolveFirstLetter(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  // Treat numeric / phone-number-only names (e.g. "+91 9876543210") as unnamed.
  if (!/[a-zA-Z]/.test(trimmed)) return null;
  const firstLetterMatch = trimmed.match(/[a-zA-Z]/);
  return firstLetterMatch ? firstLetterMatch[0].toUpperCase() : null;
}

export function Avatar({ name, uri, size = 'md' }: AvatarProps) {
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
  }, [uri]);

  const firstLetter = resolveFirstLetter(name);

  if (uri && !loadFailed) {
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={`${name} avatar`}
        className={`${SIZE_CLASSES[size]} rounded-full bg-surface`}
        onError={() => setLoadFailed(true)}
      />
    );
  }

  if (!firstLetter) {
    return (
      <Image
        source={defaultAvatarImage}
        accessibilityLabel={`${name || 'Default'} avatar`}
        className={`${SIZE_CLASSES[size]} rounded-full bg-surface`}
      />
    );
  }

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={`${name} avatar`}
      className={`${SIZE_CLASSES[size]} border-border items-center justify-center rounded-full border bg-accent/10`}
    >
      <Text className={`${TEXT_CLASSES[size]} text-accent`}>{firstLetter}</Text>
    </View>
  );
}
