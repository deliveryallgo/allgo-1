import { OTP_EXPIRY_SECONDS, OTP_LENGTH, OTP_MAX_ATTEMPTS } from '@org/constants';
import * as envModule from '@org/env';
import { getServerEnv, resetServerEnvCache } from '@org/env';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendOtpSms } from '../../packages/notifications/src';

const baseProdEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/allgo_prod',
  BETTER_AUTH_SECRET: 'prod-secret-at-least-32-characters-long-1234',
  BETTER_AUTH_URL: 'https://api.allgo.example',
  KYC_ENCRYPTION_KEY: 'prod-kyc-encryption-key-at-least-32-chars',
  PAYMENT_PROVIDER: 'stripe',
  STRIPE_SECRET_KEY: 'sk_test_123456',
  PAYMENT_WEBHOOK_SECRET: 'whsec_test_123456',
  SMS_PROVIDER: 'twilio',
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'prod-twilio-auth-token',
  TWILIO_FROM_NUMBER: '+15005550006',
};

describe('Production OTP & SMS Security', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetServerEnvCache();
  });

  it('enforces bounded OTP length, expiry, and max attempts constants', () => {
    expect(OTP_LENGTH).toBeGreaterThanOrEqual(6);
    expect(OTP_EXPIRY_SECONDS).toBeGreaterThan(0);
    expect(OTP_EXPIRY_SECONDS).toBeLessThanOrEqual(600);
    expect(OTP_MAX_ATTEMPTS).toBeGreaterThan(0);
    expect(OTP_MAX_ATTEMPTS).toBeLessThanOrEqual(5);
  });

  it('allows SMS_PROVIDER=console temporarily in production env validation', () => {
    const parsed = getServerEnv({
      ...baseProdEnv,
      SMS_PROVIDER: 'console',
      ALLOW_CONSOLE_SMS_IN_PROD: 'true',
    });
    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.SMS_PROVIDER).toBe('console');
  });

  it('rejects incomplete Twilio config in production env validation', () => {
    expect(() =>
      getServerEnv({
        ...baseProdEnv,
        TWILIO_ACCOUNT_SID: '',
        TWILIO_AUTH_TOKEN: '',
        TWILIO_FROM_NUMBER: '',
        TWILIO_MESSAGING_SERVICE_SID: '',
      }),
    ).toThrow(/TWILIO_ACCOUNT_SID is required/);
  });

  it('accepts valid Twilio config in production env validation', () => {
    const parsed = getServerEnv(baseProdEnv);
    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.SMS_PROVIDER).toBe('twilio');
  });

  it('never logs OTP codes or complete phone numbers in console mode', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue({
      ...baseProdEnv,
      NODE_ENV: 'development',
      SMS_PROVIDER: 'console',
    } as never);

    await sendOtpSms('9876543210', '654321');

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const loggedMessage = String(infoSpy.mock.calls[0]?.[0] ?? '');
    expect(loggedMessage).not.toContain('654321');
    expect(loggedMessage).not.toContain('9876543210');
    expect(loggedMessage).toContain('987******3210');
  });

  it('forbids console SMS in production even if getServerEnv is bypassed', async () => {
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue({
      ...baseProdEnv,
      NODE_ENV: 'production',
      SMS_PROVIDER: 'console',
    } as never);

    await expect(sendOtpSms('9876543210', '654321')).rejects.toThrow(
      'Console SMS provider is forbidden when NODE_ENV=production.',
    );
  });

  it('handles Twilio network/timeout failures without reporting delivered: true', async () => {
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue(baseProdEnv as never);
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('The operation timed out'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendOtpSms('9876543210', '654321')).rejects.toThrow(
      'Twilio SMS request failed: The operation timed out',
    );
  });
});
