'use client';

import { useEffect, useState, type ChangeEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Card } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import {
  AuthCard,
  AuthHeader,
  AuthLoadingState,
  ProfileCompletionForm,
  appToast,
  resolveCoordinatesFromAddress,
} from '@org/ui-web';
import { API_BASE, customerApi } from '../../../lib/auth';

export default function CustomerCompleteProfilePage() {
  const router = useRouter();
  const [identity, setIdentity] = useState<AuthenticatedIdentity | null>(null);
  const [loading, setLoading] = useState(true);
  const [avatarUrl, setAvatarUrl] = useState<string>('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const me = await customerApi.get<AuthenticatedIdentity>('/me');
        if (!active) return;
        if (me.customerProfile) {
          router.replace('/dashboard');
          return;
        }
        setIdentity(me);
      } catch {
        if (active) router.replace('/login');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [router]);

  const handleAvatarChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const base = API_BASE.replace(/\/+$/, '');
      const res = await fetch(`${base}/api/uploads/avatar`, {
        method: 'POST',
        body: formData,
        headers: { 'x-app-id': APP_IDS.CUSTOMER },
        credentials: 'include',
      });
      const json = (await res.json()) as {
        success?: boolean;
        data?: { url?: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.success || !json.data?.url) {
        throw new Error(json.error?.message || 'Unable to upload profile photo');
      }
      setAvatarUrl(json.data.url);
      appToast.success('Photo uploaded', 'Profile photo ready.');
    } catch (err) {
      appToast.danger(
        'Upload failed',
        err instanceof Error ? err.message : 'Unable to upload profile photo',
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  if (loading || !identity) {
    return <AuthLoadingState />;
  }

  return (
    <AuthCard>
      <AuthHeader
        badge="Step 2 of 2"
        title="Complete your profile"
        subtitle="Add your name and default delivery address to start ordering."
      />
      <Card.Content>
        <div className="mb-4 flex flex-col gap-1.5">
          <label htmlFor="customer-avatar-upload" className="text-sm font-medium text-foreground">
            Profile Photo <span className="text-danger">*</span>
          </label>
          <input
            id="customer-avatar-upload"
            type="file"
            accept="image/*"
            disabled={uploadingAvatar}
            onChange={handleAvatarChange}
            className="block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-accent file:px-3 file:py-1 file:text-xs file:font-medium file:text-accent-foreground"
          />
          {uploadingAvatar ? (
            <p className="text-xs text-muted">Uploading photo...</p>
          ) : avatarUrl ? (
            <p className="text-xs text-success">Profile photo uploaded.</p>
          ) : (
            <p className="text-xs text-muted">Required to complete your profile.</p>
          )}
        </div>
        <ProfileCompletionForm
          phoneNumber={identity.phoneNumber}
          initialName={identity.name !== identity.phoneNumber ? identity.name : ''}
          requireAddress
          submitLabel="Save & Start Exploring"
          onSubmit={async (values) => {
            if (!avatarUrl) {
              throw new Error('Please upload a profile photo to complete your profile.');
            }
            let latitude = values.latitude;
            let longitude = values.longitude;
            if (latitude === undefined || longitude === undefined) {
              const resolved = await resolveCoordinatesFromAddress({
                addressLine1: values.addressLine1,
                city: values.city,
                state: values.state,
                postalCode: values.postalCode,
              });
              if (!resolved) {
                throw new Error(
                  'Could not resolve coordinates for your address. Use Current GPS or enter a valid city.',
                );
              }
              latitude = resolved.latitude;
              longitude = resolved.longitude;
            }
            await customerApi.post('/customers/onboard', {
              displayName: values.displayName,
              avatarUrl,
              contactEmail: values.contactEmail || undefined,
              defaultAddress: {
                label: 'Home',
                addressLine1: values.addressLine1,
                city: values.city,
                state: values.state,
                postalCode: values.postalCode,
                latitude,
                longitude,
              },
            });
            appToast.success('Profile saved', 'Welcome to AllGo!');
            router.replace('/dashboard');
          }}
        />
      </Card.Content>
    </AuthCard>
  );
}
