import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const REDACTED_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'password',
  'token',
  'otp',
  'kyc',
  'secret',
  'x-webhook-signature',
  'x-razorpay-signature',
  'stripe-signature',
]);

export function redactSensitiveFields(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(redactSensitiveFields);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'object' && v !== null) {
      out[k] = redactSensitiveFields(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

interface HttpMetricsState {
  requestsTotal: number;
  errorsTotal: number;
  durationMsSum: number;
  durationMsCount: number;
  byStatusClass: Record<'2xx' | '3xx' | '4xx' | '5xx', number>;
}

const httpMetrics: HttpMetricsState = {
  requestsTotal: 0,
  errorsTotal: 0,
  durationMsSum: 0,
  durationMsCount: 0,
  byStatusClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
};

export function getHttpMetricsSnapshot() {
  const avgLatencyMs =
    httpMetrics.durationMsCount > 0
      ? Math.round((httpMetrics.durationMsSum / httpMetrics.durationMsCount) * 100) / 100
      : 0;
  const errorRate =
    httpMetrics.requestsTotal > 0
      ? Math.round((httpMetrics.errorsTotal / httpMetrics.requestsTotal) * 10000) / 10000
      : 0;

  return {
    requestsTotal: httpMetrics.requestsTotal,
    errorsTotal: httpMetrics.errorsTotal,
    errorRate,
    avgLatencyMs,
    byStatusClass: { ...httpMetrics.byStatusClass },
  };
}

export function requestCorrelationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(incoming)
      ? incoming
      : randomUUID();

  (req as Request & { requestId?: string }).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const status = res.statusCode;

    httpMetrics.requestsTotal += 1;
    httpMetrics.durationMsSum += durationMs;
    httpMetrics.durationMsCount += 1;
    if (status >= 500) {
      httpMetrics.errorsTotal += 1;
      httpMetrics.byStatusClass['5xx'] += 1;
    } else if (status >= 400) {
      httpMetrics.byStatusClass['4xx'] += 1;
    } else if (status >= 300) {
      httpMetrics.byStatusClass['3xx'] += 1;
    } else if (status >= 200) {
      httpMetrics.byStatusClass['2xx'] += 1;
    }

    if (process.env['NODE_ENV'] !== 'test') {
      const appId = req.headers['x-app-id'];
      const entry = {
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        requestId,
        method: req.method,
        path: (req.originalUrl || req.url).split('?')[0],
        status,
        latencyMs: Math.round(durationMs * 100) / 100,
        appId: typeof appId === 'string' ? appId : undefined,
        timestamp: new Date().toISOString(),
      };
      process.stdout.write(`${JSON.stringify(entry)}\n`);
    }
  });

  next();
}
