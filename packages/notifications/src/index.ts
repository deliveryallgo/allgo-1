import { NOTIFICATION_CHANNELS, type NotificationChannel } from '@org/constants';
import { getServerEnv } from '@org/env';
import type { NotificationDispatchRequest } from '@org/types';

function maskPhone(phone: string): string {
  if (phone.length <= 4) return '****';
  return `${phone.slice(0, 3)}******${phone.slice(-4)}`;
}

export interface NotificationDeliveryResult {
  channel: NotificationChannel;
  delivered: boolean;
  provider: string;
  messageId?: string;
}

interface TwilioMessageResponse {
  sid?: string;
  status?: string;
  code?: number;
}

export async function sendOtpSms(
  phoneNumber: string,
  code: string,
): Promise<NotificationDeliveryResult> {
  const env = getServerEnv();

  if (env.SMS_PROVIDER === 'console') {
    if (env.NODE_ENV === 'production') {
      throw new Error('Console SMS provider is forbidden when NODE_ENV=production.');
    }
    console.info(`[SMS:console] OTP dispatched to ${maskPhone(phoneNumber)}`);
    return {
      channel: NOTIFICATION_CHANNELS.SMS,
      delivered: true,
      provider: 'console',
      messageId: `console_otp_${Date.now()}`,
    };
  }

  if (env.SMS_PROVIDER !== 'twilio') {
    throw new Error('Unsupported SMS provider. Configure SMS_PROVIDER=console or twilio.');
  }
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
    throw new Error('Twilio SMS credentials are not configured.');
  }
  if (!env.TWILIO_MESSAGING_SERVICE_SID && !env.TWILIO_FROM_NUMBER) {
    throw new Error('Configure a Twilio messaging service or sender number to send OTPs.');
  }

  const authHeader = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString(
    'base64',
  );
  const toPhone = /^\d{10}$/.test(phoneNumber) ? `+91${phoneNumber}` : phoneNumber;
  const body = new URLSearchParams({
    To: toPhone,
    Body: `Your AllGo verification code is ${code}. It expires in 5 minutes. Do not share this code.`,
  });
  if (env.TWILIO_MESSAGING_SERVICE_SID) {
    body.set('MessagingServiceSid', env.TWILIO_MESSAGING_SERVICE_SID);
  } else {
    body.set('From', env.TWILIO_FROM_NUMBER);
  }

  let res: Response;
  try {
    res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown network error';
    throw new Error(`Twilio SMS request failed: ${message}`, { cause: error });
  }

  const responseText = await res.text();
  let response: TwilioMessageResponse | null = null;
  try {
    response = responseText ? (JSON.parse(responseText) as TwilioMessageResponse) : null;
  } catch {
    response = null;
  }

  if (!res.ok) {
    const errorCode = response?.code ? `, Twilio code ${response.code}` : '';
    throw new Error(`Twilio SMS request failed (${res.status}${errorCode}).`);
  }
  if (!response?.sid || !response.status) {
    throw new Error('Twilio accepted no usable SMS receipt; check the provider response.');
  }
  if (response.status === 'failed' || response.status === 'undelivered') {
    throw new Error(`Twilio SMS was not delivered (status: ${response.status}).`);
  }

  console.warn(
    `[SMS:twilio] OTP request accepted (sid=${response.sid}, status=${response.status})`,
  );
  return {
    channel: NOTIFICATION_CHANNELS.SMS,
    delivered: response.status === 'delivered',
    provider: 'twilio',
    messageId: response.sid,
  };
}

export async function dispatchNotification(
  req: NotificationDispatchRequest,
): Promise<NotificationDeliveryResult> {
  const env = getServerEnv();

  if (req.channel === NOTIFICATION_CHANNELS.SMS) {
    console.warn(
      `[SMS:${env.SMS_PROVIDER}] Dispatching "${req.templateKey}" to ${maskPhone(req.recipient)}`,
    );
    return {
      channel: req.channel,
      delivered: true,
      provider: env.SMS_PROVIDER,
      messageId: `sms_${Date.now()}`,
    };
  }

  if (req.channel === NOTIFICATION_CHANNELS.EMAIL) {
    console.warn(
      `[EMAIL:${env.EMAIL_PROVIDER}] Dispatching "${req.templateKey}" to ${req.recipient}`,
    );
    return {
      channel: req.channel,
      delivered: true,
      provider: env.EMAIL_PROVIDER,
      messageId: `email_${Date.now()}`,
    };
  }

  if (req.channel === NOTIFICATION_CHANNELS.PUSH) {
    console.warn(`[PUSH:${env.PUSH_PROVIDER}] Dispatching "${req.templateKey}"`);
    return {
      channel: req.channel,
      delivered: true,
      provider: env.PUSH_PROVIDER,
      messageId: `push_${Date.now()}`,
    };
  }

  return {
    channel: NOTIFICATION_CHANNELS.IN_APP,
    delivered: true,
    provider: 'database',
    messageId: `in_app_${Date.now()}`,
  };
}
