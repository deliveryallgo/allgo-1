import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Button,
  Description,
  FieldError,
  Input,
  Label,
  Surface,
  TextField,
} from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Camera01Icon, CheckmarkBadge01Icon } from '@hugeicons/core-free-icons';
import type { MobileFileAsset } from '@org/app-core';
import { Avatar } from '../components/primitives/avatar';
import { AppKeyboardScrollView } from '../components/primitives/keyboard-scroll-view';
import { useToast } from '../components/primitives/toast';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EditProfilePageProps {
  initialName: string;
  initialEmail?: string | null;
  phone?: string | null;
  isPhoneVerified?: boolean;
  avatarUri?: string | null;
  onUploadAvatar?: (asset: MobileFileAsset) => Promise<string | void>;
  onPickAndUploadAvatar?: () => Promise<string | null>;
  onSave: (values: { displayName: string; contactEmail: string }) => Promise<void>;
  onSuccess?: () => void;
  onCancel: () => void;
}

export function EditProfilePage({
  initialName,
  initialEmail,
  phone,
  isPhoneVerified = false,
  avatarUri = null,
  onUploadAvatar,
  onPickAndUploadAvatar,
  onSave,
  onSuccess,
  onCancel,
}: EditProfilePageProps) {
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const [successColor, mutedColor] = useThemeColor(['success', 'muted']);

  const safeInitialEmail = initialEmail ?? '';
  const [editName, setEditName] = useState(initialName);
  const [editEmail, setEditEmail] = useState(safeInitialEmail);
  const [hasEdited, setHasEdited] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [previewAvatarUri, setPreviewAvatarUri] = useState<string | null>(avatarUri);
  const [avatarChanged, setAvatarChanged] = useState(false);

  useEffect(() => {
    if (!hasEdited) {
      setEditName(initialName);
      setEditEmail(safeInitialEmail);
    }
  }, [hasEdited, initialName, safeInitialEmail]);

  const trimmedName = editName.trim();
  const trimmedEmail = editEmail.trim();

  const nameError = useMemo(() => {
    if (trimmedName.length === 0) return 'Full name is required';
    if (trimmedName.length < 2) return 'Enter at least 2 characters';
    return null;
  }, [trimmedName]);

  const emailError = useMemo(() => {
    if (trimmedEmail.length === 0) return null;
    if (!EMAIL_REGEX.test(trimmedEmail)) return 'Enter a valid email address';
    return null;
  }, [trimmedEmail]);

  const isDirty =
    trimmedName !== initialName.trim() ||
    trimmedEmail !== safeInitialEmail.trim() ||
    avatarChanged;
  const isValid = !nameError && !emailError;
  const displayName = trimmedName || initialName || 'User';

  const handleUploadAvatar = async (asset?: MobileFileAsset) => {
    if (!onPickAndUploadAvatar && (!onUploadAvatar || !asset)) return;
    setUploadingAvatar(true);
    try {
      if (onPickAndUploadAvatar) {
        const nextUri = await onPickAndUploadAvatar();
        if (nextUri) {
          setPreviewAvatarUri(nextUri);
          setAvatarChanged(true);
          showToast({ title: 'Profile photo updated', tone: 'success' });
        }
        return;
      }
      if (onUploadAvatar && asset) {
        const nextUri = await onUploadAvatar(asset);
        setPreviewAvatarUri(nextUri || asset.uri);
        setAvatarChanged(true);
        showToast({ title: 'Profile photo updated', tone: 'success' });
      }
    } catch (err) {
      showToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload profile photo',
        tone: 'danger',
      });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSave = async () => {
    if (!isValid || !isDirty || savingProfile) return;
    setSavingProfile(true);
    try {
      await onSave({ displayName: trimmedName, contactEmail: trimmedEmail });
      setHasEdited(false);
      setAvatarChanged(false);
      showToast({ title: 'Profile updated', tone: 'success' });
      onSuccess?.();
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to update profile',
        tone: 'danger',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <AppKeyboardScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-6 px-4 pt-5"
      contentContainerStyle={{ paddingBottom: Math.max(32, insets.bottom + 24) }}
      bottomOffset={96}
    >
        <Surface className="flex-row items-center gap-3.5 rounded-3xl border border-border bg-surface p-4">
          <View className="rounded-full border border-border p-0.5">
            <Avatar name={displayName} uri={previewAvatarUri} size="lg" />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-sm font-semibold text-foreground">Profile Photo</Text>
            <Text className="text-xs text-muted">JPG • Max 5 MB</Text>
          </View>
          {onPickAndUploadAvatar || onUploadAvatar ? (
            <Button
              size="sm"
              variant="secondary"
              isDisabled={uploadingAvatar}
              onPress={() => void handleUploadAvatar()}
              accessibilityLabel={uploadingAvatar ? 'Uploading photo' : 'Change profile photo'}
            >
              <HugeiconsIcon icon={Camera01Icon} size={15} color={mutedColor} />
              <Button.Label>{uploadingAvatar ? 'Uploading...' : 'Change'}</Button.Label>
            </Button>
          ) : null}
        </Surface>

        <Surface className="gap-5 rounded-3xl border border-border bg-surface p-5">
          <TextField isRequired isInvalid={hasEdited && Boolean(nameError)}>
            <Label>Full Name</Label>
            <Input
              value={editName}
              onChangeText={(value) => {
                setHasEdited(true);
                setEditName(value);
              }}
              placeholder="Enter your full name"
              autoCapitalize="words"
              returnKeyType="next"
              accessibilityLabel="Full Name"
            />
            {hasEdited && nameError ? <FieldError>{nameError}</FieldError> : null}
          </TextField>

          <TextField isInvalid={hasEdited && Boolean(emailError)}>
            <Label>Contact Email</Label>
            <Input
              value={editEmail}
              onChangeText={(value) => {
                setHasEdited(true);
                setEditEmail(value);
              }}
              placeholder="name@example.com (optional)"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              accessibilityLabel="Contact Email"
            />
            {hasEdited && emailError ? (
              <FieldError>{emailError}</FieldError>
            ) : (
              <Description>Used for receipts and account updates.</Description>
            )}
          </TextField>

          {phone ? (
            <View className="gap-1.5 border-t border-border pt-4">
              <View className="flex-row items-center justify-between">
                <Text className="text-sm font-medium text-foreground">Phone Number</Text>
                {isPhoneVerified ? (
                  <View className="flex-row items-center gap-1">
                    <HugeiconsIcon
                      icon={CheckmarkBadge01Icon}
                      size={14}
                      color={successColor}
                      strokeWidth={2}
                      accessibilityLabel="Verified"
                    />
                  </View>
                ) : null}
              </View>
              <Text className="text-sm text-muted">{phone}</Text>
              <Text className="text-xs text-muted">
                Your phone number is tied to sign-in and cannot be changed here.
              </Text>
            </View>
          ) : null}
        </Surface>

        <View className="gap-2.5">
          <Button
            isDisabled={!isDirty || !isValid || savingProfile}
            onPress={() => void handleSave()}
          >
            <Button.Label>{savingProfile ? 'Saving...' : 'Save Changes'}</Button.Label>
          </Button>
          <Button variant="tertiary" isDisabled={savingProfile} onPress={onCancel}>
            <Button.Label>Cancel</Button.Label>
          </Button>
        </View>
    </AppKeyboardScrollView>
  );
}
