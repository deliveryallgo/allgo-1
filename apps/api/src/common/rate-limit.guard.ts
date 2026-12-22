import net from 'node:net';
import tls from 'node:tls';
import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnModuleDestroy,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

const SKIP_RATE_LIMIT_KEY = 'allgo:skip_rate_limit';
const THROTTLE_OPTIONS_KEY = 'allgo:throttle_options';
const DEFAULT_TTL_MS = 60_000;
const DEFAULT_LIMIT = 120;

export interface ThrottleOptions {
  limit: number;
  ttlMs: number;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export const SkipThrottle = () => SetMetadata(SKIP_RATE_LIMIT_KEY, true);

export const Throttle = (options: ThrottleOptions) => SetMetadata(THROTTLE_OPTIONS_KEY, options);

function encodeResp(args: string[]): string {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const len = Buffer.byteLength(arg, 'utf8');
    parts.push(`$${len}\r\n${arg}\r\n`);
  }
  return parts.join('');
}

async function incrementRedisWindow(
  redisUrl: string,
  key: string,
  ttlMs: number,
): Promise<{ count: number; ttlMs: number } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { count: number; ttlMs: number } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };

    const parsed = new URL(redisUrl);
    const port = Number(parsed.port || (parsed.protocol === 'rediss:' ? 6380 : 6379));
    const host = parsed.hostname || '127.0.0.1';
    const socket =
      parsed.protocol === 'rediss:'
        ? tls.connect({ host, port, servername: host })
        : net.createConnection({ host, port });

    const timer = setTimeout(() => finish(null), 500);
    timer.unref?.();

    let buffer = '';
    socket.on('error', () => finish(null));
    socket.on('connect', () => {
      if (parsed.password) {
        const password = decodeURIComponent(parsed.password);
        if (parsed.username) {
          socket.write(encodeResp(['AUTH', decodeURIComponent(parsed.username), password]));
        } else {
          socket.write(encodeResp(['AUTH', password]));
        }
      }
      const db = parsed.pathname.replace(/^\//, '');
      if (db && /^\d+$/.test(db) && db !== '0') {
        socket.write(encodeResp(['SELECT', db]));
      }
      socket.write(encodeResp(['INCR', key]));
      socket.write(encodeResp(['PTTL', key]));
    });

    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n').filter(Boolean);
      const intReplies = lines.filter((line) => line.startsWith(':')).map((l) => Number(l.slice(1)));
      if (intReplies.length >= 2) {
        const count = intReplies[0];
        let pttl = intReplies[1];
        if (count === 1 || pttl < 0) {
          socket.write(encodeResp(['PEXPIRE', key, String(ttlMs)]));
          pttl = ttlMs;
        }
        finish({ count, ttlMs: pttl > 0 ? pttl : ttlMs });
      }
    });
  });
}

@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly logger = new Logger(RateLimitGuard.name);
  private readonly buckets = new Map<string, RateLimitBucket>();

  constructor(private readonly reflector: Reflector) {}

  onModuleDestroy(): void {
    this.buckets.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) {
      return true;
    }

    const custom = this.reflector.getAllAndOverride<ThrottleOptions>(THROTTLE_OPTIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const limit = custom?.limit ?? DEFAULT_LIMIT;
    const ttlMs = custom?.ttlMs ?? DEFAULT_TTL_MS;

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const scope = custom ? `${context.getClass().name}:${context.getHandler().name}` : 'global';
    const key = `${scope}:${clientIp}`;

    const redisUrl = process.env['REDIS_URL'];
    if (redisUrl && process.env['NODE_ENV'] !== 'test') {
      try {
        const result = await incrementRedisWindow(redisUrl, `allgo:rl:${key}`, ttlMs);
        if (result) {
          if (result.count > limit) {
            const retryAfterSec = Math.max(1, Math.ceil(result.ttlMs / 1000));
            res.setHeader('Retry-After', String(retryAfterSec));
            throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
          }
          return true;
        }
      } catch (err) {
        if (err instanceof HttpException) throw err;
        this.logger.warn(
          `Redis rate limit check failed, falling back to in-memory: ${err instanceof Error ? err.message : 'unknown error'}`,
        );
      }
    }

    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + ttlMs };
      this.buckets.set(key, bucket);
    }

    bucket.count += 1;

    if (this.buckets.size > 10_000) {
      for (const [k, v] of this.buckets) {
        if (now >= v.resetAt) {
          this.buckets.delete(k);
        }
      }
    }

    if (bucket.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    }

    return true;
  }
}
