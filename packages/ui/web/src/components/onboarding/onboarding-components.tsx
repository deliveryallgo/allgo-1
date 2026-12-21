'use client';

import { useRef, useState } from 'react';
import type { FileUploadProps, StepperProps, VerificationStatusBannerProps } from '@org/app-core';
import { Chip, Surface } from '@heroui/react';
import { cn } from '../../utils';
import { AppButton } from '../buttons/app-button';

export function Stepper({ steps, currentStep }: StepperProps) {
  return (
    <ol className="flex w-full items-start py-2" aria-label="Progress steps">
      {steps.map((step, index) => {
        const isCompleted = index < currentStep;
        const isCurrent = index === currentStep;
        const isFirst = index === 0;
        const isLast = index === steps.length - 1;

        return (
          <li
            key={step.id}
            className="flex flex-1 flex-col items-center"
            aria-current={isCurrent ? 'step' : undefined}
          >
            <div className="flex w-full items-center">
              <span
                aria-hidden="true"
                className={cn(
                  'h-px flex-1',
                  isFirst ? 'bg-transparent' : index <= currentStep ? 'bg-success' : 'bg-border',
                )}
              />
              <span
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold',
                  isCompleted
                    ? 'border-success bg-success text-white'
                    : isCurrent
                      ? 'border-accent bg-accent text-accent-foreground'
                      : 'border-border bg-surface text-muted',
                )}
              >
                {isCompleted ? '✓' : index + 1}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'h-px flex-1',
                  isLast ? 'bg-transparent' : index < currentStep ? 'bg-success' : 'bg-border',
                )}
              />
            </div>
            <p
              className={cn(
                'mt-1.5 truncate px-1 text-center text-xs',
                isCurrent
                  ? 'font-semibold text-foreground'
                  : isCompleted
                    ? 'font-medium text-foreground'
                    : 'font-medium text-muted',
              )}
            >
              {step.label}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

export function FileUpload({
  label,
  accept,
  maxSizeMb = 10,
  value,
  onUpload,
  isUploading = false,
}: FileUploadProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (file.size > maxSizeMb * 1024 * 1024) {
      setError(`File must be smaller than ${maxSizeMb} MB.`);
      return;
    }

    setError(null);
    await onUpload(file);
    event.target.value = '';
  };

  return (
    <Surface
      variant="default"
      className="space-y-2 rounded-2xl border border-dashed border-border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-sm font-medium text-foreground">{label}</p>
          <p className="text-xs text-muted">{value ? 'Uploaded' : `Max size ${maxSizeMb} MB`}</p>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept={accept}
          onChange={handleFileChange}
          className="hidden"
          aria-label={label}
        />

        <AppButton
          size="sm"
          variant={value ? 'secondary' : 'primary'}
          isLoading={isUploading}
          loadingText="Uploading..."
          onPress={() => inputRef.current?.click()}
        >
          {value ? 'Replace File' : 'Upload File'}
        </AppButton>
      </div>

      {value ? <p className="truncate text-xs text-success">Current file: {value}</p> : null}
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Surface>
  );
}

const VERIFICATION_COPY = {
  not_started: {
    title: 'Not Started',
    description: 'Submit your mandatory documents to begin verification.',
    color: 'default' as const,
  },
  pending: {
    title: 'Verification Pending',
    description: 'Your documents are queued for review.',
    color: 'warning' as const,
  },
  under_review: {
    title: 'Under Review',
    description: 'Our team is currently reviewing your submission.',
    color: 'accent' as const,
  },
  approved: {
    title: 'Verified',
    description: 'Your account is verified and active.',
    color: 'success' as const,
  },
  rejected: {
    title: 'Verification Rejected',
    description: 'Please update your submission and try again.',
    color: 'danger' as const,
  },
  re_verify_required: {
    title: 'Re-verification Required',
    description: 'One or more documents need renewal to stay live.',
    color: 'warning' as const,
  },
  expired: {
    title: 'Verification Expired',
    description: 'Your verification has expired. Upload renewed documents to resume.',
    color: 'danger' as const,
  },
  suspended: {
    title: 'Account Suspended',
    description: 'Access is temporarily restricted.',
    color: 'danger' as const,
  },
};

export function VerificationStatusBanner({
  status,
  reason,
  onAction,
  actionLabel = 'Update Documents',
}: VerificationStatusBannerProps) {
  const copy = VERIFICATION_COPY[status] ?? VERIFICATION_COPY.pending;

  return (
    <Surface
      variant="default"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border p-4"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Chip size="sm" color={copy.color} variant="soft">
            {copy.title}
          </Chip>
        </div>
        <p className="text-sm text-foreground">{reason || copy.description}</p>
      </div>

      {onAction ? (
        <AppButton size="sm" variant="primary" onPress={onAction}>
          {actionLabel}
        </AppButton>
      ) : null}
    </Surface>
  );
}
