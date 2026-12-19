import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

const SKIP_RATE_LIMIT_KEY = 'allgo:skip_rate_limit';
const DEFAULT_TTL_MS = 60_000;
const DEFAULT_LIMIT = 120;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export const SkipThrottle = () => SetMetadata(SKIP_RATE_LIMIT_KEY, true);

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateLimitBucket>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();

    let bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + DEFAULT_TTL_MS };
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

    if (bucket.count > DEFAULT_LIMIT) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    }

    return true;
  }
}
