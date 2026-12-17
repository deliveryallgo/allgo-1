import * as envModule from '@org/env';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendOtpSms } from '../../packages/notifications/src';

const twilioEnv = {
  SMS_PROVIDER: 'twilio',
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'test-token',
  TWILIO_FROM_NUMBER: '+15005550006',
  TWILIO_MESSAGING_SERVICE_SID: '',
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  vi.spyOn(envModule, 'getServerEnv').mockReturnValue(twilioEnv as never);
  vi.stubGlobal('fetch', fetchMock);
});

describe('OTP SMS delivery', () => {
  it('logs OTP to console in console mode without calling Twilio', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue({
      ...twilioEnv,
      SMS_PROVIDER: 'console',
    } as never);

    await expect(sendOtpSms('9000000000', '123456')).resolves.toMatchObject({
      delivered: true,
      provider: 'console',
    });
    expect(infoSpy).toHaveBeenCalledWith('[SMS:console] OTP dispatched to 900******0000');
    expect(fetchMock).not.toHaveBeenCalled();
    infoSpy.mockRestore();
  });

  it('requires an active Twilio sender configuration', async () => {
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue({
      ...twilioEnv,
      TWILIO_FROM_NUMBER: '',
    } as never);

    await expect(sendOtpSms('9000000000', '123456')).rejects.toThrow(
      'Configure a Twilio messaging service or sender number',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs the Twilio receipt status and reports provider rejection details', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'SM-test', status: 'queued' }), { status: 201 }),
    );
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(sendOtpSms('9000000000', '123456')).resolves.toMatchObject({
      provider: 'twilio',
      messageId: 'SM-test',
      delivered: false,
    });

    const [, options] = fetchMock.mock.calls[0]!;
    const body = new URLSearchParams(String(options?.body));
    expect(body.get('To')).toBe('+919000000000');
    expect(body.get('Body')).toContain('123456');
    expect(warnSpy).toHaveBeenCalledWith(
      '[SMS:twilio] OTP request accepted (sid=SM-test, status=queued)',
    );

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'SM-delivered', status: 'delivered' }), {
        status: 201,
      }),
    );
    await expect(sendOtpSms('9000000000', '123456')).resolves.toMatchObject({
      messageId: 'SM-delivered',
      delivered: true,
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 21608, message: 'not logged' }), { status: 400 }),
    );
    await expect(sendOtpSms('9000000000', '123456')).rejects.toThrow(
      'Twilio SMS request failed (400, Twilio code 21608).',
    );
  });

  it('surfaces provider receipts that already failed delivery', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'SM-failed', status: 'undelivered' }), {
        status: 201,
      }),
    );

    await expect(sendOtpSms('9000000000', '123456')).rejects.toThrow(
      'Twilio SMS was not delivered (status: undelivered).',
    );
  });
});
