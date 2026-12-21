import { useState } from 'react';
import { Button, Card } from 'heroui-native';
import { Image, View } from 'react-native';
import type { FileUploadProps, MobileFileAsset } from '@org/app-core';
import { useToast } from './primitives/toast';

type ExpoImagePickerModule = {
  requestCameraPermissionsAsync: () => Promise<{ granted: boolean }>;
  requestMediaLibraryPermissionsAsync: () => Promise<{ granted: boolean }>;
  launchCameraAsync: (options: {
    mediaTypes: string[];
    allowsEditing?: boolean;
    quality?: number;
  }) => Promise<{
    canceled: boolean;
    assets?: Array<{ uri: string; fileName?: string | null; mimeType?: string | null }>;
  }>;
  launchImageLibraryAsync: (options: {
    mediaTypes: string[];
    allowsEditing?: boolean;
    quality?: number;
  }) => Promise<{
    canceled: boolean;
    assets?: Array<{ uri: string; fileName?: string | null; mimeType?: string | null }>;
  }>;
};

function loadImagePicker(): ExpoImagePickerModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-image-picker') as ExpoImagePickerModule;
  } catch {
    return null;
  }
}

/**
 * Shared HeroUI mobile photo/document upload card used across Customer, Merchant, and Driver.
 * Supports both live Camera capture and Gallery upload via expo-image-picker.
 */
export function FileUpload({
  label,
  accept,
  maxSizeMb,
  value,
  onUpload,
  isUploading = false,
}: FileUploadProps) {
  const { showToast } = useToast();
  const [previewUri, setPreviewUri] = useState<string | null>(null);

  const handlePick = async (source: 'camera' | 'gallery') => {
    const picker = loadImagePicker();
    if (!picker) {
      const fallbackAsset: MobileFileAsset = {
        uri: value ?? 'file://document-upload',
        name: `${label.toLowerCase().replace(/\s+/g, '-')}.jpg`,
        type: accept ?? 'image/jpeg',
      };
      await onUpload(fallbackAsset);
      return;
    }

    const permission =
      source === 'camera'
        ? await picker.requestCameraPermissionsAsync()
        : await picker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      showToast({
        title: source === 'camera' ? 'Camera permission required' : 'Gallery permission required',
        description:
          source === 'camera'
            ? 'Allow camera access to take a photo.'
            : 'Allow photo library access to upload a photo.',
        tone: 'warning',
      });
      return;
    }

    const options = {
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.85,
    };

    const result =
      source === 'camera'
        ? await picker.launchCameraAsync(options)
        : await picker.launchImageLibraryAsync(options);

    if (result.canceled || !result.assets?.[0]) {
      return;
    }

    const picked = result.assets[0];
    setPreviewUri(picked.uri);

    const slug = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const rawMime = picked.mimeType?.toLowerCase();
    const normalizedMime =
      rawMime === 'image/jpg' ? 'image/jpeg' : (rawMime ?? accept ?? 'image/jpeg');
    const asset: MobileFileAsset = {
      uri: picked.uri,
      name: picked.fileName ?? `${slug || 'upload'}-${Date.now()}.jpg`,
      type: normalizedMime,
    };
    await onUpload(asset);
  };

  const displayPreview =
    previewUri ?? (value && /^(https?:|file:|content:)/i.test(value) ? value : null);

  return (
    <Card className="gap-2.5 rounded-3xl border border-dashed border-border bg-surface p-4">
      <Card.Header className="gap-0.5 p-0">
        <Card.Title className="text-sm font-semibold text-foreground">{label}</Card.Title>
        <Card.Description className="text-xs text-muted">
          {value ? 'Uploaded' : 'Take a photo or upload from gallery'}
          {maxSizeMb ? ` • Max ${maxSizeMb} MB` : ''}
        </Card.Description>
      </Card.Header>

      <Card.Body className="gap-2.5 p-0">
        {displayPreview ? (
          <Image
            source={{ uri: displayPreview }}
            className="h-36 w-full rounded-2xl bg-background"
            resizeMode="cover"
          />
        ) : null}

        <View className="flex-row gap-2 pt-0.5">
          <Button
            size="sm"
            variant="primary"
            className="flex-1"
            isDisabled={isUploading}
            onPress={() => void handlePick('camera')}
          >
            <Button.Label>{isUploading ? 'Uploading...' : 'Open Camera'}</Button.Label>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="flex-1"
            isDisabled={isUploading}
            onPress={() => void handlePick('gallery')}
          >
            <Button.Label>
              {isUploading ? 'Uploading...' : value ? 'Replace Photo' : 'Upload Photo'}
            </Button.Label>
          </Button>
        </View>
      </Card.Body>
    </Card>
  );
}
