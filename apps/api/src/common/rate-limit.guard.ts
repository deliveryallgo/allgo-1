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
const DEFAULT_LIMIT = process.env['NODE_ENV'] === 'production' ? 120 : 600;

const MAX_IN_MEMORY_BUCKETS = 10_000;
const REDIS_CMD_TIMEOUT_MS = 500;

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

interface RespReply {
  type: '+' | '-' | ':' | '$';
  value: string | number | null;
}

function parseSingleRespReply(buffer: Buffer): { reply: RespReply; rest: Buffer } | null {
  if (buffer.length === 0) return null;
  const lineEnd = buffer.indexOf('\r\n');
  if (lineEnd === -1) return null;
  const prefix = String.fromCharCode(buffer[0]) as '+' | '-' | ':' | '$';
  const payload = buffer.subarray(1, lineEnd).toString('utf8');

  if (prefix === '+' || prefix === '-') {
    return { reply: { type: prefix, value: payload }, rest: buffer.subarray(lineEnd + 2) };
  }
  if (prefix === ':') {
    return { reply: { type: ':', value: Number(payload) }, rest: buffer.subarray(lineEnd + 2) };
  }
  if (prefix === '$') {
    const len = Number.parseInt(payload, 10);
    if (len === -1) {
      return { reply: { type: '$', value: null }, rest: buffer.subarray(lineEnd + 2) };
    }
    const dataStart = lineEnd + 2;
    const dataEnd = dataStart + len;
    if (dataEnd + 2 > buffer.length) return null;
    return {
      reply: { type: '$', value: buffer.subarray(dataStart, dataEnd).toString('utf8') },
      rest: buffer.subarray(dataEnd + 2),
    };
  }
  return { reply: { type: '+', value: payload }, rest: buffer.subarray(lineEnd + 2) };
}

class PooledRedisRateClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private readBuffer: Buffer = Buffer.alloc(0);
  private ready = false;
  private connecting: Promise<boolean> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private waiters: Array<{
    resolve: (reply: RespReply | null) => void;
    timer: NodeJS.Timeout;
  }> = [];

  constructor(private readonly redisUrl: string) {}

  destroy(): void {
    this.ready = false;
    this.flushWaiters(null);
    this.socket?.destroy();
    this.socket = null;
    this.readBuffer = Buffer.alloc(0);
  }

  private flushWaiters(value: RespReply | null): void {
    while (this.waiters.length > 0) {
      const w = this.waiters.shift();
      if (w) {
        clearTimeout(w.timer);
        w.resolve(value);
      }
    }
  }

  private sendRaw(args: string[]): Promise<RespReply | null> {
    const sock = this.socket;
    if (!sock || sock.destroyed || !sock.writable) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve);
        if (idx !== -1) this.waiters.splice(idx, 1);
        resolve(null);
      }, REDIS_CMD_TIMEOUT_MS);
      timer.unref?.();
      this.waiters.push({ resolve, timer });
      sock.write(encodeResp(args));
    });
  }

  private async ensureConnected(): Promise<boolean> {
    if (this.ready && this.socket && !this.socket.destroyed && this.socket.writable) {
      return true;
    }
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      try {
        const parsed = new URL(this.redisUrl);
        const port = Number(parsed.port || (parsed.protocol === 'rediss:' ? 6380 : 6379));
        const host = parsed.hostname || '127.0.0.1';
        const sock =
          parsed.protocol === 'rediss:'
            ? tls.connect({ host, port, servername: host })
            : net.createConnection({ host, port });

        this.socket = sock;
        this.readBuffer = Buffer.alloc(0);

        sock.on('data', (chunk: Buffer) => {
          this.readBuffer = Buffer.concat([this.readBuffer, chunk]);
          while (this.waiters.length > 0) {
            const parsedReply = parseSingleRespReply(this.readBuffer);
            if (!parsedReply) break;
            this.readBuffer = parsedReply.rest;
            const waiter = this.waiters.shift();
            if (waiter) {
              clearTimeout(waiter.timer);
              waiter.resolve(parsedReply.reply);
            }
          }
        });

        sock.on('error', () => {
          this.ready = false;
          this.flushWaiters(null);
        });

        sock.on('close', () => {
          if (this.socket === sock) {
            this.socket = null;
          }
          this.ready = false;
          this.flushWaiters(null);
        });

        const connected = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), REDIS_CMD_TIMEOUT_MS);
          timer.unref?.();
          sock.once('connect', () => {
            clearTimeout(timer);
            resolve(true);
          });
          sock.once('error', () => {
            clearTimeout(timer);
            resolve(false);
          });
        });

        if (!connected) {
          this.destroy();
          return false;
        }

        if (parsed.password) {
          const password = decodeURIComponent(parsed.password);
          const authArgs = parsed.username
            ? ['AUTH', decodeURIComponent(parsed.username), password]
            : ['AUTH', password];
          const authReply = await this.sendRaw(authArgs);
          if (!authReply || authReply.type === '-') {
            this.destroy();
            return false;
          }
        }

        const db = parsed.pathname.replace(/^\//, '');
        if (db && /^\d+$/.test(db) && db !== '0') {
          const selectReply = await this.sendRaw(['SELECT', db]);
          if (!selectReply || selectReply.type === '-') {
            this.destroy();
            return false;
          }
        }

        this.ready = true;
        return true;
      } finally {
        this.connecting = null;
      }
    })();

    return this.connecting;
  }

  incrementWindow(key: string, ttlMs: number): Promise<{ count: number; ttlMs: number } | null> {
    const run = this.queue.then(async () => {
      const ok = await this.ensureConnected();
      if (!ok) return null;

      const incrReply = await this.sendRaw(['INCR', key]);
      if (!incrReply || incrReply.type !== ':' || typeof incrReply.value !== 'number') {
        return null;
      }
      const count = incrReply.value;

      if (count === 1) {
        await this.sendRaw(['PEXPIRE', key, String(ttlMs)]);
        return { count, ttlMs };
      }

      const pttlReply = await this.sendRaw(['PTTL', key]);
      let remaining =
        pttlReply && pttlReply.type === ':' && typeof pttlReply.value === 'number'
          ? pttlReply.value
          : -1;
      if (remaining < 0) {
        await this.sendRaw(['PEXPIRE', key, String(ttlMs)]);
        remaining = ttlMs;
      }
      return { count, ttlMs: remaining > 0 ? remaining : ttlMs };
    });

    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly logger = new Logger(RateLimitGuard.name);
  private readonly buckets = new Map<string, RateLimitBucket>();
  private redisClient: { url: string; client: PooledRedisRateClient } | null = null;

  constructor(private readonly reflector: Reflector) {}

  onModuleDestroy(): void {
    this.buckets.clear();
    this.redisClient?.client.destroy();
    this.redisClient = null;
  }

  private getRedisClient(redisUrl: string): PooledRedisRateClient {
    if (!this.redisClient || this.redisClient.url !== redisUrl) {
      this.redisClient?.client.destroy();
      this.redisClient = { url: redisUrl, client: new PooledRedisRateClient(redisUrl) };
    }
    return this.redisClient.client;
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
        const result = await this.getRedisClient(redisUrl).incrementWindow(
          `allgo:rl:${key}`,
          ttlMs,
        );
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

    if (this.buckets.size > MAX_IN_MEMORY_BUCKETS) {
      for (const [k, v] of this.buckets) {
        if (now >= v.resetAt) {
          this.buckets.delete(k);
        }
      }
      while (this.buckets.size > MAX_IN_MEMORY_BUCKETS) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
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
