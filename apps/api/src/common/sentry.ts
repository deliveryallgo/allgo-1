import { Logger } from '@nestjs/common';

interface SentryLike {
  init: (options: { dsn: string; environment?: string; tracesSampleRate?: number }) => void;
  captureException: (error: unknown) => void;
}

let sentryClient: SentryLike | null = null;
let initialized = false;

/**
 * Optional Sentry integration: strictly a no-op when SENTRY_DSN is unset
 * or when @sentry/nestjs is not installed in the runtime image.
 */
export async function initSentryIfConfigured(dsn?: string): Promise<boolean> {
  if (initialized) return sentryClient !== null;
  initialized = true;

  const trimmed = dsn?.trim();
  if (!trimmed) {
    return false;
  }

  try {
    const load = new Function('m', 'return import(m)') as (m: string) => Promise<SentryLike>;
    const mod = await load('@sentry/nestjs');
    mod.init({
      dsn: trimmed,
      environment: process.env['NODE_ENV'] ?? 'development',
      tracesSampleRate: Number(process.env['SENTRY_TRACES_SAMPLE_RATE'] ?? '0.1'),
    });
    sentryClient = mod;
    Logger.log('Sentry error tracking initialized');
    return true;
  } catch {
    Logger.warn('SENTRY_DSN is set but @sentry/nestjs is not installed; skipping Sentry init');
    return false;
  }
}

export function captureExceptionIfConfigured(error: unknown): void {
  if (sentryClient) {
    sentryClient.captureException(error);
  }
}
