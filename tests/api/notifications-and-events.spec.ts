import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_CHANNELS } from '@org/constants';
import { resetServerEnvCache } from '@org/env';
import type { AuthenticatedIdentity } from '@org/types';
import { dispatchNotification } from '@org/notifications';
import { firstValueFrom, take, toArray } from 'rxjs';
import { EventsService } from '../../apps/api/src/events/events.service';
import { InMemoryEventBusService } from '../../apps/api/src/events/in-memory-event-bus.service';
import { RedisEventBusService } from '../../apps/api/src/events/redis-event-bus.service';

const BASE_ENV = { ...process.env };

function restoreEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in BASE_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, BASE_ENV);
  process.env['DATABASE_URL'] ??= 'postgres://test:test@localhost:5432/allgo_test';
  process.env['BETTER_AUTH_SECRET'] ??= 'test-only-secret-with-at-least-32-characters';
  process.env['BETTER_AUTH_URL'] ??= 'http://localhost:3000';
  resetServerEnvCache();
}

describe('dispatchNotification', () => {
  beforeEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    restoreEnv();
    vi.unstubAllGlobals();
  });

  it('rejects console providers in production with unsupported status', async () => {
    process.env['NODE_ENV'] = 'production';
    process.env['DATABASE_URL'] = 'postgres://user:pass@localhost:5432/allgo';
    process.env['BETTER_AUTH_SECRET'] = 'a-very-long-production-secret-key-32-chars';
    process.env['SMS_PROVIDER'] = 'console';
    process.env['EMAIL_PROVIDER'] = 'console';
    process.env['PUSH_PROVIDER'] = 'console';
    resetServerEnvCache();

    const sms = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.SMS,
      recipient: '+919876543210',
      templateKey: 'order.created',
      body: 'Order created',
    });
    const email = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.EMAIL,
      recipient: 'user@example.com',
      templateKey: 'order.created',
      title: 'Order created',
      body: 'Order created',
    });
    const push = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.PUSH,
      recipient: 'ExponentPushToken[xxx]',
      templateKey: 'order.created',
      title: 'Order created',
      body: 'Order created',
    });

    expect(sms).toMatchObject({ channel: 'sms', delivered: false, status: 'unsupported' });
    expect(email).toMatchObject({ channel: 'email', delivered: false, status: 'unsupported' });
    expect(push).toMatchObject({ channel: 'push', delivered: false, status: 'unsupported' });
  });

  it('dispatches SMS via Twilio and returns honest queued/failed statuses', async () => {
    process.env['NODE_ENV'] = 'test';
    process.env['SMS_PROVIDER'] = 'twilio';
    process.env['TWILIO_ACCOUNT_SID'] = 'AC123';
    process.env['TWILIO_AUTH_TOKEN'] = 'token123';
    process.env['TWILIO_FROM_NUMBER'] = '+15550001111';
    resetServerEnvCache();

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'SM123', status: 'queued' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const ok = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.SMS,
      recipient: '9876543210',
      templateKey: 'order.ready',
      body: 'Your order is ready',
    });

    expect(ok).toEqual({
      channel: 'sms',
      delivered: false,
      status: 'queued',
      provider: 'twilio',
      messageId: 'SM123',
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 21211 }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const failed = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.SMS,
      recipient: 'invalid',
      templateKey: 'order.ready',
      body: 'Your order is ready',
    });

    expect(failed.delivered).toBe(false);
    expect(failed.status).toBe('failed');
    expect(failed.provider).toBe('twilio');
  });

  it('returns failed for SMTP email when unconfigured or unreachable', async () => {
    process.env['NODE_ENV'] = 'test';
    process.env['EMAIL_PROVIDER'] = 'smtp';
    delete process.env['SMTP_HOST'];
    resetServerEnvCache();

    const missingHost = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.EMAIL,
      recipient: 'user@example.com',
      templateKey: 'welcome',
      title: 'Welcome',
      body: 'Hello',
    });
    expect(missingHost).toMatchObject({
      channel: 'email',
      delivered: false,
      status: 'failed',
      provider: 'smtp',
    });

    process.env['SMTP_HOST'] = '127.0.0.1';
    process.env['SMTP_PORT'] = '1';
    const unreachableSmtp = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.EMAIL,
      recipient: 'user@example.com',
      templateKey: 'welcome',
      title: 'Welcome',
      body: 'Hello',
    });
    expect(unreachableSmtp).toMatchObject({
      channel: 'email',
      delivered: false,
      status: 'failed',
      provider: 'smtp',
    });
  });

  it('dispatches Push via Expo Push API and parses ticket/error responses', async () => {
    process.env['NODE_ENV'] = 'test';
    process.env['PUSH_PROVIDER'] = 'expo';
    resetServerEnvCache();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { status: 'ok', id: 'expo-ticket-1' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { status: 'error', details: { error: 'DeviceNotRegistered' } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const ok = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.PUSH,
      recipient: 'ExponentPushToken[abc]',
      templateKey: 'ride.arrived',
      title: 'Driver arrived',
      body: 'Your driver is outside',
    });
    expect(ok).toEqual({
      channel: 'push',
      delivered: true,
      status: 'accepted',
      provider: 'expo',
      messageId: 'expo-ticket-1',
    });

    const err = await dispatchNotification({
      channel: NOTIFICATION_CHANNELS.PUSH,
      recipient: 'ExponentPushToken[dead]',
      templateKey: 'ride.arrived',
      title: 'Driver arrived',
      body: 'Your driver is outside',
    });
    expect(err).toMatchObject({
      channel: 'push',
      delivered: false,
      status: 'failed',
      provider: 'expo',
      error: 'DeviceNotRegistered',
    });
  });
});

describe('EventsService & RedisEventBusService', () => {
  it('includes unique event IDs on SSE connected and domain status frames', async () => {
    const bus = new InMemoryEventBusService();
    const eventsService = new EventsService(bus);
    const identity = {
      userId: 'user-1',
      role: 'customer',
      sessionAppId: 'customer',
      customerProfile: { id: 'cust-1' },
      merchantMemberships: [],
    } as unknown as AuthenticatedIdentity;

    const collectedPromise = firstValueFrom(
      eventsService.streamForIdentity(identity).pipe(take(2), toArray()),
    );

    bus.publish({
      id: 'evt-100',
      entityType: 'order',
      entityId: 'ord-1',
      eventType: 'order.updated',
      status: 'confirmed',
      audience: { customerIds: ['cust-1'] },
    });

    const frames = await collectedPromise;
    expect(frames[0]?.id).toMatch(/^connected-/);
    expect(frames[0]?.type).toBe('events.connected');
    expect(frames[1]?.id).toBe('evt-100');
    expect(frames[1]?.type).toBe('order.updated');

    bus.onModuleDestroy();
  });

  it('publishes and receives events through RedisEventBusService over RESP2', async () => {
    let subSocket: net.Socket | null = null;
    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => {
        sockets.delete(socket);
      });
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.includes('SUBSCRIBE')) {
          subSocket = socket;
          socket.write('*3\r\n$9\r\nsubscribe\r\n$12\r\nallgo:events\r\n:1\r\n');
          buf = '';
        } else if (buf.includes('PUBLISH')) {
          const lines = buf.split('\r\n');
          const payload = lines[6] ?? '';
          if (subSocket && payload) {
            const byteLen = Buffer.byteLength(payload, 'utf8');
            subSocket.write(
              `*3\r\n$7\r\nmessage\r\n$12\r\nallgo:events\r\n$${byteLen}\r\n${payload}\r\n`,
            );
          }
          socket.write(':1\r\n');
          buf = '';
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as net.AddressInfo;
    const redisBus = new RedisEventBusService(`redis://127.0.0.1:${address.port}`);
    redisBus.onModuleInit();

    try {
      const received = firstValueFrom(redisBus.stream().pipe(take(1)));

      // Give sockets a moment to connect and subscribe
      await new Promise((r) => setTimeout(r, 50));
      redisBus.publish({
        id: 'redis-evt-1',
        entityType: 'parcel',
        entityId: 'pcl-1',
        eventType: 'parcel.dispatched',
        status: 'in_transit',
        audience: { userIds: ['user-1'] },
      });

      const event = await received;
      expect(event.id).toBe('redis-evt-1');
      expect(event.entityType).toBe('parcel');
      expect(event.status).toBe('in_transit');
    } finally {
      redisBus.onModuleDestroy();
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
