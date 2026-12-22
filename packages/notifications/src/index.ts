import { NOTIFICATION_CHANNELS, type NotificationChannel } from '@org/constants';
import { getServerEnv } from '@org/env';
import type { NotificationDispatchRequest } from '@org/types';

function maskPhone(phone: string): string {
  if (phone.length <= 4) return '****';
  return `${phone.slice(0, 3)}******${phone.slice(-4)}`;
}

export type NotificationDeliveryStatus =
  'queued' | 'accepted' | 'delivered' | 'failed' | 'unsupported';

export interface NotificationDeliveryResult {
  channel: NotificationChannel;
  delivered: boolean;
  status: NotificationDeliveryStatus;
  provider: string;
  messageId?: string;
  error?: string;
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
    // TODO(pre-launch-otp): remove ALLOW_CONSOLE_SMS_IN_PROD opt-in once Twilio is configured
    if (env.NODE_ENV === 'production' && !env.ALLOW_CONSOLE_SMS_IN_PROD) {
      throw new Error('Console SMS provider is forbidden when NODE_ENV=production.');
    }
    console.info(`[SMS:console] OTP for ${maskPhone(phoneNumber)}: ${code}`);
    return {
      channel: NOTIFICATION_CHANNELS.SMS,
      delivered: true,
      status: 'delivered',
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
    status:
      response.status === 'delivered'
        ? 'delivered'
        : response.status === 'queued'
          ? 'queued'
          : 'accepted',
    provider: 'twilio',
    messageId: response.sid,
  };
}

interface ExpoPushTicket {
  status?: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: {
    error?: string;
  };
}

interface ExpoPushResponse {
  data?: ExpoPushTicket | ExpoPushTicket[];
}

async function dispatchSmsNotification(
  req: NotificationDispatchRequest,
  env: ReturnType<typeof getServerEnv>,
): Promise<NotificationDeliveryResult> {
  if (env.SMS_PROVIDER === 'console') {
    // TODO(pre-launch-otp): remove ALLOW_CONSOLE_SMS_IN_PROD opt-in once Twilio is configured
    if (env.NODE_ENV === 'production' && !env.ALLOW_CONSOLE_SMS_IN_PROD) {
      return {
        channel: req.channel,
        delivered: false,
        status: 'unsupported',
        provider: 'console',
        error: 'Console SMS provider is forbidden when NODE_ENV=production.',
      };
    }
    console.info(`[SMS:console] Dispatching "${req.templateKey}" to ${maskPhone(req.recipient)}`);
    return {
      channel: req.channel,
      delivered: true,
      status: 'delivered',
      provider: 'console',
      messageId: `console_sms_${Date.now()}`,
    };
  }

  if (env.SMS_PROVIDER !== 'twilio') {
    return {
      channel: req.channel,
      delivered: false,
      status: 'unsupported',
      provider: env.SMS_PROVIDER,
      error: `Unsupported SMS provider: ${env.SMS_PROVIDER}.`,
    };
  }

  if (
    !env.TWILIO_ACCOUNT_SID ||
    !env.TWILIO_AUTH_TOKEN ||
    (!env.TWILIO_MESSAGING_SERVICE_SID && !env.TWILIO_FROM_NUMBER)
  ) {
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'twilio',
      error: 'Twilio SMS credentials are not configured.',
    };
  }

  const authHeader = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString(
    'base64',
  );
  const toPhone = /^\d{10}$/.test(req.recipient) ? `+91${req.recipient}` : req.recipient;
  const textBody = req.body ?? req.title ?? req.templateKey;
  const body = new URLSearchParams({
    To: toPhone,
    Body: textBody,
  });
  if (env.TWILIO_MESSAGING_SERVICE_SID) {
    body.set('MessagingServiceSid', env.TWILIO_MESSAGING_SERVICE_SID);
  } else if (env.TWILIO_FROM_NUMBER) {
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
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'twilio',
      error: error instanceof Error ? error.message : 'Twilio SMS request failed.',
    };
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
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'twilio',
      error: `Twilio SMS request failed (${res.status}${errorCode}).`,
    };
  }

  if (!response?.sid || !response.status) {
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'twilio',
      error: 'Twilio returned an incomplete SMS receipt.',
    };
  }

  if (response.status === 'failed' || response.status === 'undelivered') {
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'twilio',
      messageId: response.sid,
      error: `Twilio SMS was not delivered (status: ${response.status}).`,
    };
  }

  return {
    channel: req.channel,
    delivered: response.status === 'delivered',
    status:
      response.status === 'delivered'
        ? 'delivered'
        : response.status === 'queued'
          ? 'queued'
          : 'accepted',
    provider: 'twilio',
    messageId: response.sid,
  };
}

async function dispatchEmailNotification(
  req: NotificationDispatchRequest,
  env: ReturnType<typeof getServerEnv>,
): Promise<NotificationDeliveryResult> {
  if (env.EMAIL_PROVIDER === 'console') {
    if (env.NODE_ENV === 'production') {
      return {
        channel: req.channel,
        delivered: false,
        status: 'unsupported',
        provider: 'console',
        error: 'Console email provider is forbidden when NODE_ENV=production.',
      };
    }
    console.info(`[EMAIL:console] Dispatching "${req.templateKey}" to ${req.recipient}`);
    return {
      channel: req.channel,
      delivered: true,
      status: 'delivered',
      provider: 'console',
      messageId: `console_email_${Date.now()}`,
    };
  }

  if (env.EMAIL_PROVIDER !== 'smtp') {
    return {
      channel: req.channel,
      delivered: false,
      status: 'unsupported',
      provider: env.EMAIL_PROVIDER,
      error: `Unsupported email provider: ${env.EMAIL_PROVIDER}.`,
    };
  }

  const smtpHost = process.env['SMTP_HOST'];
  if (!smtpHost) {
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'smtp',
      error: 'SMTP_HOST is not configured.',
    };
  }

  try {
    const moduleName = 'nodemailer';
    const nodemailer = (await import(moduleName)) as {
      createTransport: (opts: Record<string, unknown>) => {
        sendMail: (mail: Record<string, unknown>) => Promise<{ messageId?: string }>;
      };
    };
    const port = Number(process.env['SMTP_PORT'] || 587);
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port,
      secure: port === 465,
      auth:
        process.env['SMTP_USER'] && process.env['SMTP_PASS']
          ? { user: process.env['SMTP_USER'], pass: process.env['SMTP_PASS'] }
          : undefined,
    });
    const info = await transporter.sendMail({
      from: process.env['SMTP_FROM'] || 'no-reply@allgo.local',
      to: req.recipient,
      subject: req.title ?? req.templateKey,
      text: req.body ?? '',
    });
    return {
      channel: req.channel,
      delivered: true,
      status: 'accepted',
      provider: 'smtp',
      messageId: info.messageId,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'SMTP dispatch failed.';
    const isMissingModule =
      message.includes('Cannot find package') ||
      message.includes('Cannot find module') ||
      message.includes('ERR_MODULE_NOT_FOUND');
    return {
      channel: req.channel,
      delivered: false,
      status: isMissingModule ? 'unsupported' : 'failed',
      provider: 'smtp',
      error: isMissingModule ? 'nodemailer is not installed for SMTP email dispatch.' : message,
    };
  }
}

async function dispatchPushNotification(
  req: NotificationDispatchRequest,
  env: ReturnType<typeof getServerEnv>,
): Promise<NotificationDeliveryResult> {
  if (env.PUSH_PROVIDER === 'console') {
    if (env.NODE_ENV === 'production') {
      return {
        channel: req.channel,
        delivered: false,
        status: 'unsupported',
        provider: 'console',
        error: 'Console push provider is forbidden when NODE_ENV=production.',
      };
    }
    console.info(`[PUSH:console] Dispatching "${req.templateKey}"`);
    return {
      channel: req.channel,
      delivered: true,
      status: 'delivered',
      provider: 'console',
      messageId: `console_push_${Date.now()}`,
    };
  }

  if (env.PUSH_PROVIDER !== 'expo') {
    return {
      channel: req.channel,
      delivered: false,
      status: 'unsupported',
      provider: env.PUSH_PROVIDER,
      error: `Unsupported push provider: ${env.PUSH_PROVIDER}.`,
    };
  }

  let res: Response;
  try {
    res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        to: req.recipient,
        title: req.title,
        body: req.body,
        data: 'data' in req ? req.data : undefined,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'expo',
      error: error instanceof Error ? error.message : 'Expo push request failed.',
    };
  }

  const responseText = await res.text();
  let parsed: ExpoPushResponse | null = null;
  try {
    parsed = responseText ? (JSON.parse(responseText) as ExpoPushResponse) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'expo',
      error: `Expo push request failed (${res.status}).`,
    };
  }

  const ticket = Array.isArray(parsed?.data) ? parsed?.data[0] : parsed?.data;
  if (!ticket || ticket.status === 'error') {
    return {
      channel: req.channel,
      delivered: false,
      status: 'failed',
      provider: 'expo',
      error: ticket?.details?.error ?? ticket?.message ?? 'Expo push ticket returned an error.',
    };
  }

  return {
    channel: req.channel,
    delivered: true,
    status: 'accepted',
    provider: 'expo',
    messageId: ticket.id,
  };
}

export async function dispatchNotification(
  req: NotificationDispatchRequest,
): Promise<NotificationDeliveryResult> {
  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch (error) {
    return {
      channel: req.channel,
      delivered: false,
      status: 'unsupported',
      provider: 'configuration',
      error: error instanceof Error ? error.message : 'Notification configuration is invalid.',
    };
  }

  if (req.channel === NOTIFICATION_CHANNELS.SMS) {
    return dispatchSmsNotification(req, env);
  }

  if (req.channel === NOTIFICATION_CHANNELS.EMAIL) {
    return dispatchEmailNotification(req, env);
  }

  if (req.channel === NOTIFICATION_CHANNELS.PUSH) {
    return dispatchPushNotification(req, env);
  }

  return {
    channel: NOTIFICATION_CHANNELS.IN_APP,
    delivered: true,
    status: 'delivered',
    provider: 'database',
    messageId: `in_app_${Date.now()}`,
  };
}
