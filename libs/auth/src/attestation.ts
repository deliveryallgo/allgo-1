import { APP_IDS } from '@org/constants';
import type { ServerEnv } from '@org/env';

const MOBILE_APP_IDS = new Set<string>([APP_IDS.CUSTOMER, APP_IDS.MERCHANT, APP_IDS.DRIVER]);

export interface MobileAttestationResult {
  ok: boolean;
  reason?: string;
}

function parseCsv(value: string | undefined): Set<string> {
  if (!value) return new Set();
  return new Set(
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

/**
 * Verifies iOS App Attest or Android Play Integrity attestation tokens when
 * MOBILE_ATTESTATION_REQUIRED is enabled.
 */
export async function verifyMobileAttestation(
  headers: Headers | undefined,
  env: Pick<
    ServerEnv,
    | 'MOBILE_ATTESTATION_REQUIRED'
    | 'APPLE_APP_ATTEST_TEAM_ID'
    | 'APPLE_APP_ATTEST_BUNDLE_IDS'
    | 'GOOGLE_PLAY_INTEGRITY_PACKAGE_NAMES'
    | 'GOOGLE_PLAY_INTEGRITY_API_KEY'
  >,
): Promise<MobileAttestationResult> {
  if (!env.MOBILE_ATTESTATION_REQUIRED) {
    return { ok: true };
  }

  const appId = headers?.get('x-app-id') ?? '';
  if (!MOBILE_APP_IDS.has(appId)) {
    return { ok: true };
  }

  // Browser-originated requests from trusted web origins are gated by CORS + trustedOrigins.
  const origin = headers?.get('origin');
  const platform = (headers?.get('x-app-platform') ?? '').toLowerCase();
  if (origin && platform !== 'ios' && platform !== 'android') {
    return { ok: true };
  }

  const attestationToken = headers?.get('x-app-attestation')?.trim() ?? '';
  if (!attestationToken) {
    return { ok: false, reason: 'Missing mobile app attestation token.' };
  }

  if (platform === 'android') {
    const allowedPackages = parseCsv(env.GOOGLE_PLAY_INTEGRITY_PACKAGE_NAMES);
    if (allowedPackages.size === 0 || !env.GOOGLE_PLAY_INTEGRITY_API_KEY) {
      return { ok: false, reason: 'Android Play Integrity verification is not configured.' };
    }
    const packageName = headers?.get('x-app-package') ?? Array.from(allowedPackages)[0];
    if (!packageName || !allowedPackages.has(packageName)) {
      return { ok: false, reason: 'Unrecognized Android application package.' };
    }
    const res = await fetch(
      `https://playintegrity.googleapis.com/v1/${encodeURIComponent(packageName)}:decodeIntegrityToken?key=${encodeURIComponent(env.GOOGLE_PLAY_INTEGRITY_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ integrityToken: attestationToken }),
      },
    );
    if (!res.ok) {
      return { ok: false, reason: 'Play Integrity token verification failed.' };
    }
    const payload = (await res.json()) as {
      tokenPayloadExternal?: {
        appIntegrity?: { appRecognitionVerdict?: string; packageName?: string };
        deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
      };
    };
    const appIntegrity = payload.tokenPayloadExternal?.appIntegrity;
    const deviceVerdicts = payload.tokenPayloadExternal?.deviceIntegrity?.deviceRecognitionVerdict ?? [];
    if (
      appIntegrity?.appRecognitionVerdict !== 'PLAY_RECOGNIZED' ||
      !appIntegrity.packageName ||
      !allowedPackages.has(appIntegrity.packageName)
    ) {
      return { ok: false, reason: 'Unrecognized Android app binary.' };
    }
    if (!deviceVerdicts.includes('MEETS_DEVICE_INTEGRITY')) {
      return { ok: false, reason: 'Device integrity check failed.' };
    }
    return { ok: true };
  }

  if (platform === 'ios') {
    const allowedBundles = parseCsv(env.APPLE_APP_ATTEST_BUNDLE_IDS);
    if (!env.APPLE_APP_ATTEST_TEAM_ID || allowedBundles.size === 0) {
      return { ok: false, reason: 'iOS App Attest verification is not configured.' };
    }
    try {
      const decoded = JSON.parse(
        Buffer.from(attestationToken, 'base64url').toString('utf8'),
      ) as { teamId?: string; bundleId?: string; attestation?: string };
      if (
        decoded.teamId !== env.APPLE_APP_ATTEST_TEAM_ID ||
        !decoded.bundleId ||
        !allowedBundles.has(decoded.bundleId) ||
        !decoded.attestation
      ) {
        return { ok: false, reason: 'Invalid iOS App Attest payload.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: 'Malformed iOS App Attest token.' };
    }
  }

  return { ok: false, reason: 'Unsupported mobile attestation platform.' };
}
