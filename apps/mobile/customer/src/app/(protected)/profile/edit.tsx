import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { EditProfilePage, useToast } from '@org/ui-mobile';
import { resolveApiMediaUrl } from '../../../config/api';
import { profileApi } from '../../../services/api/profile.api';
import { useSession } from '../../../store/session';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export default function EditProfileScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();

  useEffect(() => {
    if (!identity) {
      void refreshIdentity();
    }
  }, [identity, refreshIdentity]);

  const handlePickAndUploadAvatar = async (): Promise<string | null> => {
    if (Platform.OS !== 'web') {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showToast({
          title: 'Permission required',
          description: 'Allow photo library access to change your profile photo.',
          tone: 'warning',
        });
        return null;
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });

    if (result.canceled || !result.assets?.[0]) {
      return null;
    }

    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > MAX_AVATAR_BYTES) {
      showToast({
        title: 'File too large',
        description: 'Select an image smaller than 5 MB.',
        tone: 'warning',
      });
      return null;
    }

    const uploaded = await profileApi.uploadAvatar({
      uri: asset.uri,
      fileName: asset.fileName?.trim() || `avatar-${Date.now()}.jpg`,
      mimeType: asset.mimeType?.trim() || 'image/jpeg',
    });
    await refreshIdentity();
    return uploaded.url;
  };

  return (
    <EditProfilePage
      initialName={identity?.customerProfile?.displayName ?? ''}
      initialEmail={identity?.customerProfile?.contactEmail ?? ''}
      phone={identity?.phoneNumber}
      isPhoneVerified={Boolean(identity?.phoneNumberVerified)}
      avatarUri={resolveApiMediaUrl(identity?.avatarUrl)}
      onPickAndUploadAvatar={handlePickAndUploadAvatar}
      onSave={async (values) => {
        await profileApi.updateProfile(values);
        await refreshIdentity();
      }}
      onSuccess={() => router.back()}
      onCancel={() => router.back()}
    />
  );
}
