import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { APP_IDS } from '@org/constants';
import { resetServerEnvCache } from '@org/env';
import type { AuthenticatedIdentity } from '@org/types';
import type { NextFunction, Request, Response } from 'express';
import { firstValueFrom, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppController } from '../../apps/api/src/app/app.controller.js';
import { AppService } from '../../apps/api/src/app/app.service.js';
import { MetricsController } from '../../apps/api/src/common/metrics.controller.js';
import {
  getHttpMetricsSnapshot,
  redactSensitiveFields,
  requestCorrelationMiddleware,
} from '../../apps/api/src/common/request-context.middleware.js';
import {
  ResponseEnvelopeInterceptor,
  SKIP_RESPONSE_ENVELOPE_KEY,
} from '../../apps/api/src/common/response.interceptor.js';
import {
  captureExceptionIfConfigured,
  initSentryIfConfigured,
} from '../../apps/api/src/common/sentry.js';
import { ZodValidationPipe } from '../../apps/api/src/common/zod-validation.pipe.js';
import { LocationsController } from '../../apps/api/src/locations/locations.controller.js';
import { PlatformController } from '../../apps/api/src/platform/platform.controller.js';
import { SupportController } from '../../apps/api/src/support/support.controller.js';

const mockGetDb = vi.hoisted(() => vi.fn());

vi.mock('@org/database', async () => {
  const actual = (await importOriginalCompat()) as Record<string, unknown>;
  return {
    ...actual,
    getDb: () => mockGetDb(),
    getDbPool: () => ({ totalCount: 5, idleCount: 4, waitingCount: 0 }),
  };
});

async function importOriginalCompat() {
  return vi.importActual('@org/database');
}

function makeIdentity(userId = 'user-1', customerId = 'cust-1'): AuthenticatedIdentity {
  return {
    userId,
    sessionId: 'sess-1',
    sessionAppId: APP_IDS.CUSTOMER,
    email: 'cust@allgo.test',
    isPlaceholderEmail: false,
    name: 'Customer One',
    phoneNumber: '9876543210',
    phoneNumberVerified: true,
    role: 'customer',
    avatarUrl: null,
    banned: false,
    appAccess: [{ appId: APP_IDS.CUSTOMER, status: 'active', onboardingCompleted: true }],
    platformStaff: null,
    customerProfile: customerId
      ? {
          id: customerId,
          displayName: 'Customer One',
          contactEmail: null,
          avatarUrl: null,
          defaultLatitude: null,
          defaultLongitude: null,
          status: 'active',
        }
      : null,
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

const sampleEnvelopeTarget = {
  plain() {},
  skipped() {},
};
Reflect.defineMetadata(SKIP_RESPONSE_ENVELOPE_KEY, true, sampleEnvelopeTarget.skipped);

describe('Core Platform, Health, Middleware, Support & Locations Features', () => {
  const baseEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(process.env)) {
      if (!(key in baseEnv)) delete process.env[key];
    }
    Object.assign(process.env, baseEnv);
    process.env['NODE_ENV'] = 'test';
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/allgo_test';
    process.env['BETTER_AUTH_SECRET'] = 'test-only-secret-with-at-least-32-characters';
    process.env['BETTER_AUTH_URL'] = 'http://localhost:3000/api/auth';
    resetServerEnvCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('AppController & AppService: returns welcome, liveness, and health (connected vs 503)', async () => {
    const appService = new AppService();
    const controller = new AppController(appService);

    expect(controller.getData()).toEqual({ message: 'Hello API' });
    expect(controller.getLiveness()).toMatchObject({ status: 'ok' });

    mockGetDb.mockReturnValueOnce({ execute: vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }) });
    await expect(controller.getHealth()).resolves.toMatchObject({
      status: 'ok',
      database: 'connected',
    });

    mockGetDb.mockReturnValueOnce({
      execute: vi.fn().mockRejectedValue(new Error('connection refused')),
    });
    await expect(controller.getHealth()).rejects.toThrow(ServiceUnavailableException);
  });

  it('MetricsController: enforces METRICS_TOKEN and returns pool + memory snapshot', () => {
    process.env['METRICS_TOKEN'] = 'valid-metrics-secret';
    const controller = new MetricsController();
    const result = controller.getMetrics('Bearer valid-metrics-secret');

    expect(result.dbPool).toEqual({ totalCount: 5, idleCount: 4, waitingCount: 0 });
    expect(result.memory.rssMb).toBeGreaterThanOrEqual(0);
    expect(result.http.requestsTotal).toBeGreaterThanOrEqual(0);
  });

  it('Middleware & Observability: redacts secrets, propagates X-Request-Id, wraps responses, and validates Zod', async () => {
    const redacted = redactSensitiveFields({
      authorization: 'Bearer abc',
      nested: { otp: '123456', safe: 'ok' },
      list: [{ token: 'secret-tok', id: 1 }],
    }) as Record<string, unknown>;
    expect(redacted['authorization']).toBe('[REDACTED]');
    expect((redacted['nested'] as Record<string, unknown>)['otp']).toBe('[REDACTED]');
    expect((redacted['nested'] as Record<string, unknown>)['safe']).toBe('ok');
    expect(((redacted['list'] as unknown[])[0] as Record<string, unknown>)['token']).toBe(
      '[REDACTED]',
    );

    const before = getHttpMetricsSnapshot().requestsTotal;
    let finishCb: (() => void) | undefined;
    const headersOut: Record<string, string> = {};
    const req = {
      headers: { 'x-request-id': 'req_trace_12345678' },
      method: 'GET',
      url: '/api/health',
    } as unknown as Request;
    const res = {
      statusCode: 200,
      setHeader: (k: string, v: string) => {
        headersOut[k] = v;
      },
      on: (evt: string, cb: () => void) => {
        if (evt === 'finish') finishCb = cb;
      },
    } as unknown as Response;
    const next = vi.fn() as unknown as NextFunction;

    requestCorrelationMiddleware(req, res, next);
    expect(headersOut['X-Request-Id']).toBe('req_trace_12345678');
    expect(next).toHaveBeenCalled();
    finishCb?.();
    expect(getHttpMetricsSnapshot().requestsTotal).toBe(before + 1);

    const interceptor = new ResponseEnvelopeInterceptor();
    const wrapped = await firstValueFrom(
      interceptor.intercept(
        {
          getHandler: () => sampleEnvelopeTarget.plain,
          getClass: () => Object,
        } as never,
        { handle: () => of({ ok: 1 }) },
      ),
    );
    expect(wrapped).toEqual({ success: true, data: { ok: 1 } });

    const unwrapped = await firstValueFrom(
      interceptor.intercept(
        {
          getHandler: () => sampleEnvelopeTarget.skipped,
          getClass: () => Object,
        } as never,
        { handle: () => of('<html>ok</html>') },
      ),
    );
    expect(unwrapped).toBe('<html>ok</html>');

    const pipe = new ZodValidationPipe(z.object({ count: z.number().int().positive() }));
    expect(pipe.transform({ count: 3 })).toEqual({ count: 3 });
    expect(() => pipe.transform({ count: -1 })).toThrow(BadRequestException);

    await expect(initSentryIfConfigured('')).resolves.toBe(false);
    expect(() => captureExceptionIfConfigured(new Error('noop'))).not.toThrow();
  });

  it('PlatformController: serves services, sanitized app config, time-windowed banners, content, and support config', async () => {
    const controller = new PlatformController();
    const past = new Date(Date.now() - 86_400_000);
    const future = new Date(Date.now() + 86_400_000);

    // getServices
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: async () => [{ slug: 'food', status: 'active' }],
          }),
        }),
      }),
    });
    await expect(controller.getServices('true')).resolves.toEqual({
      items: [{ slug: 'food', status: 'active' }],
    });

    // getAppConfig
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                value: [
                  { title: 'Fast Delivery', subtitle: 'In 20 mins', imageUrl: '/slide1.png' },
                  { invalid: true },
                ],
              },
            ],
          }),
        }),
      }),
    });
    await expect(controller.getAppConfig()).resolves.toEqual({
      onboardingSlides: [
        { title: 'Fast Delivery', subtitle: 'In 20 mins', imageUrl: '/slide1.png' },
      ],
      walletTopupEnabled: false,
    });

    // getBanners filters out future/expired banners
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: async () => [
              { id: 'b1', isActive: true, startsAt: past, endsAt: future },
              { id: 'b2', isActive: true, startsAt: future, endsAt: null },
              { id: 'b3', isActive: true, startsAt: null, endsAt: past },
            ],
          }),
        }),
      }),
    });
    const banners = await controller.getBanners('home_carousel');
    expect(banners.items.map((b: { id: string }) => b.id)).toEqual(['b1']);

    // getContentPage 404
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    });
    await expect(controller.getContentPage('missing-slug')).rejects.toThrow(NotFoundException);

    // getSupportConfig
    let selectCall = 0;
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => {
            if (selectCall++ === 0) {
              return { orderBy: async () => [{ id: 'faq-1', question: 'Q?', answer: 'A' }] };
            }
            return {
              limit: async () => [
                {
                  value: {
                    supportHours: '09:00-21:00',
                    openTime: '00:00',
                    closeTime: '23:59',
                    daysOpen: [0, 1, 2, 3, 4, 5, 6],
                    timeZone: 'UTC',
                    phone: '+919999999999',
                    email: 'help@allgo.app',
                  },
                },
              ],
            };
          },
        }),
      }),
    });
    const supportCfg = await controller.getSupportConfig();
    expect(supportCfg.faqs).toHaveLength(1);
    expect(supportCfg.config.isOnline).toBe(true);
    expect(supportCfg.config.email).toBe('help@allgo.app');
  });

  it('SupportController: lists, creates, retrieves, and blocks messages on closed tickets', async () => {
    const controller = new SupportController();
    const identity = makeIdentity();

    // listMine
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: async () => [{ id: 't1', subject: 'Late order' }],
          }),
        }),
      }),
    });
    await expect(controller.listMine(identity)).resolves.toHaveLength(1);

    // create with unowned orderId -> NotFoundException
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    });
    await expect(
      controller.create(identity, {
        subject: 'Missing item',
        category: 'order',
        orderId: '11111111-1111-4111-8111-111111111111',
        message: 'One item missing',
      }),
    ).rejects.toThrow(NotFoundException);

    // create without orderId
    mockGetDb.mockReturnValueOnce({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        let insertCall = 0;
        return fn({
          insert: () => ({
            values: () => ({
              returning: async () =>
                insertCall++ === 0
                  ? [{ id: 't-new', subject: 'Help', status: 'open' }]
                  : [{ id: 'm-1', body: 'Hello' }],
            }),
          }),
        });
      },
    });
    const created = await controller.create(identity, {
      subject: 'Help',
      category: 'general',
      message: 'Hello',
    });
    expect(created).toMatchObject({ id: 't-new', messages: [{ id: 'm-1' }] });

    // addMessage on closed ticket -> BadRequestException
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 't-closed', userId: 'user-1', status: 'closed' }],
          }),
        }),
      }),
    });
    await expect(
      controller.addMessage(identity, 't-closed', { body: 'Reopen please' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('LocationsController: geocodes via Nominatim (with cache) and Google Maps (with error handling)', async () => {
    const controller = new LocationsController();
    process.env['MAPS_PROVIDER'] = 'osm';
    resetServerEnvCache();

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            place_id: 901,
            lat: '13.0827',
            lon: '80.2707',
            display_name: 'Chennai, Tamil Nadu, India',
            address: { city: 'Chennai', state: 'Tamil Nadu', postcode: '600001' },
          },
        ]),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await controller.search({ query: 'Chennai Central Unique Query' });
    expect(first.items[0]).toMatchObject({
      id: '901',
      city: 'Chennai',
      state: 'Tamil Nadu',
      postalCode: '600001',
    });

    // Second identical search hits in-memory cache without calling fetch again
    const cached = await controller.search({ query: 'Chennai Central Unique Query' });
    expect(cached).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Google provider without API key -> ServiceUnavailableException
    process.env['MAPS_PROVIDER'] = 'google';
    process.env['GOOGLE_MAPS_API_KEY'] = '';
    resetServerEnvCache();
    await expect(controller.reverse({ latitude: 13.08, longitude: 80.27 })).rejects.toThrow(
      ServiceUnavailableException,
    );

    // Google provider with API key
    process.env['GOOGLE_MAPS_API_KEY'] = 'test-gmaps-key';
    resetServerEnvCache();
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'OK',
          results: [
            {
              place_id: 'ChIJ123',
              formatted_address: 'Anna Salai, Chennai',
              geometry: { location: { lat: 13.06, lng: 80.25 } },
              address_components: [
                { long_name: 'Chennai', types: ['locality'] },
                { long_name: 'Tamil Nadu', types: ['administrative_area_level_1'] },
                { long_name: '600002', types: ['postal_code'] },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const rev = await controller.reverse({ latitude: 13.06, longitude: 80.25 });
    expect(rev.item).toMatchObject({
      id: 'ChIJ123',
      city: 'Chennai',
      postalCode: '600002',
    });
  });
});
