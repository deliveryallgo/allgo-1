import type { ReactNode } from 'react';
import { Button, Card, Chip, Input, Label, TextField } from 'heroui-native';
import { Image, Text, View } from 'react-native';
import type { FileUploadProps, MobileFileAsset } from '@org/app-core';
import type {
  KycDocumentRequirement,
  MerchantDocumentType,
  VerificationStatus,
} from '@org/constants';
import { FileUpload } from '../file-upload';
import { StatusBadge } from '../primitives/status-badge';

export interface DocumentUploadCardProps extends FileUploadProps {
  status?: VerificationStatus;
}

export function DocumentUploadCard({ status, ...uploadProps }: DocumentUploadCardProps) {
  return (
    <View className="gap-2">
      {status ? <StatusBadge kind="verification" status={status} /> : null}
      <FileUpload {...uploadProps} />
    </View>
  );
}

export interface PhotoUploadCardProps {
  title: string;
  description?: string;
  previewUri?: string | null;
  uploaded?: boolean;
  isUploading?: boolean;
  uploadLabel?: string;
  replaceLabel?: string;
  cameraLabel?: string;
  onPress?: () => void;
  onTakePhoto?: () => void;
  onUploadPhoto?: () => void;
}

/**
 * Shared HeroUI Card for image/document photo uploads (Owner photo, Shop photos, Vehicle photo, KYC docs).
 * Supports both single-button mode (`onPress`) and dual Camera + Gallery mode (`onTakePhoto` + `onUploadPhoto`).
 */
export function PhotoUploadCard({
  title,
  description,
  previewUri,
  uploaded = false,
  isUploading = false,
  uploadLabel = 'Upload Photo',
  replaceLabel = 'Replace Photo',
  cameraLabel = 'Take Photo',
  onPress,
  onTakePhoto,
  onUploadPhoto,
}: PhotoUploadCardProps) {
  const hasDualActions = Boolean(onTakePhoto && onUploadPhoto);

  return (
    <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
      <Card.Header className="gap-1 p-0">
        <View className="flex-row items-center justify-between gap-2">
          <Card.Title className="flex-1 text-sm font-semibold text-foreground">{title}</Card.Title>
          <StatusBadge kind="verification" status={uploaded ? 'pending' : 'not_started'} />
        </View>
        {description ? (
          <Card.Description className="text-xs text-muted">{description}</Card.Description>
        ) : null}
      </Card.Header>
      <Card.Body className="gap-2.5 p-0">
        {previewUri ? (
          <Image
            source={{ uri: previewUri }}
            className="h-40 w-full rounded-2xl bg-background"
            resizeMode="cover"
          />
        ) : null}
        {hasDualActions ? (
          <View className="flex-row gap-2">
            <Button
              size="sm"
              variant="primary"
              className="flex-1"
              isDisabled={isUploading}
              onPress={onTakePhoto}
            >
              <Button.Label>{isUploading ? 'Uploading...' : cameraLabel}</Button.Label>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              isDisabled={isUploading}
              onPress={onUploadPhoto}
            >
              <Button.Label>
                {isUploading ? 'Uploading...' : uploaded ? replaceLabel : uploadLabel}
              </Button.Label>
            </Button>
          </View>
        ) : onPress ? (
          <Button size="sm" variant="secondary" isDisabled={isUploading} onPress={onPress}>
            <Button.Label>
              {isUploading ? 'Uploading...' : uploaded ? replaceLabel : uploadLabel}
            </Button.Label>
          </Button>
        ) : null}
      </Card.Body>
    </Card>
  );
}

export interface KycChecklistCardProps {
  title: string;
  description?: string;
  headerContent?: ReactNode;
  documents: readonly KycDocumentRequirement[];
  documentNumbers: Partial<Record<MerchantDocumentType, string>>;
  onChangeDocumentNumber: (docType: MerchantDocumentType, value: string) => void;
  uploadedDocUrls: Partial<Record<MerchantDocumentType, string>>;
  uploadingDocTypes?: Partial<Record<MerchantDocumentType, boolean>>;
  onUploadFile: (docType: MerchantDocumentType, asset: MobileFileAsset) => Promise<void>;
  submitLabel?: string;
  isSubmitting?: boolean;
  isSubmitDisabled?: boolean;
  onSubmit?: () => void;
  footerContent?: ReactNode;
}

/**
 * Shared single-page HeroUI KYC document form reused across Merchant Onboarding (Step 4)
 * and the Compliance Center. Renders every required document inline on one page with
 * document-specific number fields (only when applicable, e.g. PAN / FSSAI — not Bank Proof)
 * and direct Camera / Gallery photo upload (no raw URL fields, no chip-switching).
 */
export function KycChecklistCard({
  title,
  description,
  headerContent,
  documents,
  documentNumbers,
  onChangeDocumentNumber,
  uploadedDocUrls,
  uploadingDocTypes = {},
  onUploadFile,
  submitLabel,
  isSubmitting = false,
  isSubmitDisabled = false,
  onSubmit,
  footerContent,
}: KycChecklistCardProps) {
  return (
    <View className="gap-4">
      <View className="gap-1">
        <Text className="text-base font-bold text-foreground">{title}</Text>
        {description ? <Text className="text-xs text-muted">{description}</Text> : null}
      </View>

      {headerContent}

      {documents.map((doc) => {
        const uploadedUrl = uploadedDocUrls[doc.documentType] ?? null;
        const isDocUploading = Boolean(uploadingDocTypes[doc.documentType]);
        const numberValue = documentNumbers[doc.documentType] ?? '';

        return (
          <Card
            key={doc.documentType}
            className="gap-3 rounded-3xl border border-border bg-surface p-4"
          >
            <Card.Header className="gap-1 p-0">
              <View className="flex-row items-center justify-between gap-2">
                <Card.Title className="flex-1 text-sm font-bold text-foreground">
                  {doc.label}
                </Card.Title>
                <Chip
                  size="sm"
                  variant={uploadedUrl ? 'primary' : 'secondary'}
                  color={uploadedUrl ? 'success' : 'default'}
                >
                  <Chip.Label>
                    {uploadedUrl ? 'Uploaded ✓' : doc.required ? 'Required' : 'Optional'}
                  </Chip.Label>
                </Chip>
              </View>
              <Card.Description className="text-xs text-muted">{doc.hint}</Card.Description>
            </Card.Header>

            <Card.Body className="gap-3 p-0">
              {doc.numberLabel ? (
                <TextField
                  isRequired={Boolean(doc.requiresNumber)}
                  isDisabled={isSubmitting || isDocUploading}
                >
                  <Label>{doc.numberLabel}</Label>
                  <Input
                    value={numberValue}
                    onChangeText={(value) => onChangeDocumentNumber(doc.documentType, value)}
                    placeholder={doc.numberPlaceholder ?? `Enter ${doc.numberLabel.toLowerCase()}`}
                    autoCapitalize="characters"
                    accessibilityLabel={doc.numberLabel}
                  />
                </TextField>
              ) : null}

              <FileUpload
                label={`${doc.label} Photo${doc.required ? ' *' : ''}`}
                maxSizeMb={10}
                value={uploadedUrl}
                isUploading={isDocUploading}
                onUpload={async (file) => {
                  await onUploadFile(doc.documentType, file as MobileFileAsset);
                }}
              />
            </Card.Body>
          </Card>
        );
      })}

      {onSubmit && submitLabel ? (
        <Button isDisabled={isSubmitting || isSubmitDisabled} onPress={onSubmit}>
          <Button.Label>{isSubmitting ? 'Saving...' : submitLabel}</Button.Label>
        </Button>
      ) : null}

      {footerContent}
    </View>
  );
}
