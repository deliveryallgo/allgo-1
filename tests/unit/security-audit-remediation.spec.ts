import net from 'node:net';
import { ForbiddenException, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { APP_IDS } from '@org/constants';
import { AuthorizationError } from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { upsertMerchantLegalSchema } from '@org/validation';
import { describe, expect, it, vi } from 'vitest';
import { MetricsController } from '../../apps/api/src/common/metrics.controller.js';
import { RateLimitGuard } from '../../apps/api/src/common/rate-limit.guard.js';
import { ComplianceService } from '../../apps/api/src/compliance/compliance.service.js';
import { EventsService } from '../../apps/api/src/events/events.service.js';
import { InMemoryEventBusService } from '../../apps/api/src/events/in-memory-event-bus.service.js';
import { PaymentsController } from '../../apps/api/src/orders/payments.controller.js';
import { UploadsService } from '../../apps/api/src/uploads/uploads.service.js';

function makeIdentity(overrides: Partial<AuthenticatedIdentity> = {}): AuthenticatedIdentity {
  return {
    userId: 'user-1',
    sessionId: 'sess-1',
    sessionAppId: APP_IDS.CUSTOMER,
    email: 'user@allgo.test',
    isPlaceholderEmail: false,
    name: 'User One',
    phoneNumber: '9876543210',
    phoneNumberVerified: true,
    role: 'customer',
    avatarUrl: null,
    banned: false,
    appAccess: [{ appId: APP_IDS.CUSTOMER, status: 'active', onboardingCompleted: true }],
    platformStaff: null,
    customerProfile: {
      id: 'cust-1',
      displayName: 'User One',
      contactEmail: null,
      avatarUrl: null,
      defaultLatitude: null,
      defaultLongitude: null,
      status: 'active',
    },
    merchantMemberships: [],
    mobilityPartner: null,
    ...overrides,
  };
}

function testHandler() {}
function limitedHandler() {}
const testControllerRef = { name: 'TestController' };
const limitedControllerRef = { name: 'LimitedController' };

describe('Security & Reliability Audit Remediations', () => {
  it('SEC-03: strips commissionBps from merchant legal schema', () => {
    const parsed = upsertMerchantLegalSchema.parse({
      legalName: 'Spice House Pvt Ltd',
      constitution: 'company',
      registeredAddress: {
        line1: '10 Anna Salai',
        city: 'Chennai',
        state: 'TN',
        postalCode: '600002',
      },
      ownerName: 'Owner',
      ownerPhone: '9876543210',
      commissionBps: 0,
    });

    expect('commissionBps' in parsed).toBe(false);
  });

  it('SEC-04: rejects admin KYC queue access for staff without verify permission', async () => {
    const service = new ComplianceService();
    const contentModerator = makeIdentity({
      sessionAppId: APP_IDS.ADMIN,
      role: 'content_moderator',
      platformStaff: {
        id: 'staff-mod',
        role: 'content_moderator',
        department: 'trust',
        status: 'active',
      },
    });

    await expect(service.listAdminKycDocuments(contentModerator, {})).rejects.toThrow(
      AuthorizationError,
    );
  });

  it('SEC-05: blocks customer-only accounts from uploading catalog images or partner documents', async () => {
    const storage = { uploadObject: vi.fn() };
    const service = new UploadsService(storage as never);
    const customer = makeIdentity();
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);

    await expect(
      service.uploadCatalogImage(
        customer,
        { mimetype: 'image/png', buffer: validPng },
        'https://api.allgo.test',
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.uploadPartnerDocument(
        customer,
        { mimetype: 'image/png', buffer: validPng },
        'https://api.allgo.test',
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(storage.uploadObject).not.toHaveBeenCalled();
  });

  it('SEC-06: supports POST /payments/checkout/stripe without secret in URL', () => {
    const controller = new PaymentsController({ handleWebhook: vi.fn() } as never);
    const res = { setHeader: vi.fn() } as never;

    const html = controller.renderStripeCheckoutPost(
      {
        clientSecret: 'pi_999_secret_abc',
        publishableKey: 'pk_test_1234567890abcdef',
        title: 'Post Checkout',
      },
      res,
    );

    expect(html).toContain('pi_999_secret_abc');
    expect(html).toContain('Post Checkout');
  });

  it('SEC-08: MetricsController validates METRICS_TOKEN safely', () => {
    const prevToken = process.env['METRICS_TOKEN'];
    process.env['METRICS_TOKEN'] = 'super-secret-metrics-token';
    try {
      const controller = new MetricsController();
      expect(() => controller.getMetrics('Bearer wrong-token')).toThrow(ForbiddenException);
      expect(() => controller.getMetrics(undefined)).toThrow(ForbiddenException);
    } finally {
      if (prevToken === undefined) {
        delete process.env['METRICS_TOKEN'];
      } else {
        process.env['METRICS_TOKEN'] = prevToken;
      }
    }
  });

  it('SEC-09: EventsService does not broadcast to admins unless broadcastAdmins === true and staff is active', () => {
    const bus = new InMemoryEventBusService();
    const eventsService = new EventsService(bus);
    const activeAdmin = makeIdentity({
      sessionAppId: APP_IDS.ADMIN,
      role: 'admin',
      platformStaff: { id: 's-1', role: 'admin', department: null, status: 'active' },
    });
    const inactiveAdmin = makeIdentity({
      sessionAppId: APP_IDS.ADMIN,
      role: 'admin',
      platformStaff: { id: 's-2', role: 'admin', department: null, status: 'inactive' },
    });

    expect(
      eventsService.isEventRelevantToIdentity(
        {
          id: 'e1',
          entityType: 'order',
          entityId: 'o1',
          eventType: 'order.created',
          status: 'pending',
          occurredAt: new Date().toISOString(),
          payload: {},
          audience: { customerIds: ['cust-1'] },
        },
        activeAdmin,
        APP_IDS.ADMIN,
      ),
    ).toBe(false);

    expect(
      eventsService.isEventRelevantToIdentity(
        {
          id: 'e2',
          entityType: 'order',
          entityId: 'o1',
          eventType: 'order.created',
          status: 'pending',
          occurredAt: new Date().toISOString(),
          payload: {},
          audience: { broadcastAdmins: true },
        },
        inactiveAdmin,
        APP_IDS.ADMIN,
      ),
    ).toBe(false);

    expect(
      eventsService.isEventRelevantToIdentity(
        {
          id: 'e3',
          entityType: 'order',
          entityId: 'o1',
          eventType: 'order.created',
          status: 'pending',
          occurredAt: new Date().toISOString(),
          payload: {},
          audience: { broadcastAdmins: true },
        },
        activeAdmin,
        APP_IDS.ADMIN,
      ),
    ).toBe(true);

    bus.onModuleDestroy();
  });

  it('REL-01: RateLimitGuard reuses pooled RESP2 socket and awaits PEXPIRE', async () => {
    const commands: string[] = [];
    let counter = 0;
    const server = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        commands.push(text);
        if (text.includes('INCR')) {
          counter += 1;
          socket.write(`:${counter}\r\n`);
        } else if (text.includes('PEXPIRE')) {
          socket.write(':1\r\n');
        } else if (text.includes('PTTL')) {
          socket.write(':59000\r\n');
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as net.AddressInfo;

    const prevEnv = process.env['NODE_ENV'];
    const prevRedis = process.env['REDIS_URL'];
    process.env['NODE_ENV'] = 'production';
    process.env['REDIS_URL'] = `redis://127.0.0.1:${addr.port}`;

    const guard = new RateLimitGuard(new Reflector());
    const headers: Record<string, string> = {};
    const ctx = {
      getHandler: () => testHandler,
      getClass: () => testControllerRef,
      switchToHttp: () => ({
        getRequest: () => ({ ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } }),
        getResponse: () => ({ setHeader: (k: string, v: string) => (headers[k] = v) }),
      }),
    } as never;

    try {
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(commands.some((c) => c.includes('PEXPIRE'))).toBe(true);
      expect(commands.some((c) => c.includes('PTTL'))).toBe(true);
    } finally {
      guard.onModuleDestroy();
      if (prevEnv === undefined) delete process.env['NODE_ENV'];
      else process.env['NODE_ENV'] = prevEnv;
      if (prevRedis === undefined) delete process.env['REDIS_URL'];
      else process.env['REDIS_URL'] = prevRedis;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('REL-01b: RateLimitGuard enforces throttle limit and returns 429 in-memory', async () => {
    const prevEnv = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'test';
    const reflector = {
      getAllAndOverride: vi.fn((key: string) => {
        if (key === 'allgo:throttle_options') return { limit: 1, ttlMs: 60_000 };
        return undefined;
      }),
    } as unknown as Reflector;

    const guard = new RateLimitGuard(reflector);
    const headers: Record<string, string> = {};
    const ctx = {
      getHandler: () => limitedHandler,
      getClass: () => limitedControllerRef,
      switchToHttp: () => ({
        getRequest: () => ({ ip: '10.0.0.5', socket: { remoteAddress: '10.0.0.5' } }),
        getResponse: () => ({ setHeader: (k: string, v: string) => (headers[k] = v) }),
      }),
    } as never;

    try {
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
      expect(headers['Retry-After']).toBeTruthy();
    } finally {
      guard.onModuleDestroy();
      if (prevEnv === undefined) delete process.env['NODE_ENV'];
      else process.env['NODE_ENV'] = prevEnv;
    }
  });
});
