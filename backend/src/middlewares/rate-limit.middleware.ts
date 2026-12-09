import type { Request, Response, NextFunction } from 'express';
import { ENV } from '../config/env.js';
import { getRedisClient, isRedisReady } from '../config/redis.js';

export interface RateLimitOptions {
  keyPrefix: string;
  maxRequests: number;
  windowSeconds: number;
  message?: string;
  skip?: (req: Request) => boolean;
}

interface MemoryBucket {
  count: number;
  expiresAt: number;
}

const memoryBuckets = new Map<string, MemoryBucket>();

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]!.trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function incrementMemoryBucket(
  key: string,
  windowSeconds: number
): { count: number; ttlSeconds: number } {
  const now = Date.now();
  const existing = memoryBuckets.get(key);

  if (!existing || existing.expiresAt <= now) {
    const expiresAt = now + windowSeconds * 1000;
    memoryBuckets.set(key, { count: 1, expiresAt });
    return { count: 1, ttlSeconds: windowSeconds };
  }

  existing.count += 1;
  const ttlSeconds = Math.max(1, Math.ceil((existing.expiresAt - now) / 1000));
  return { count: existing.count, ttlSeconds };
}

export function clearMemoryRateLimits(): void {
  memoryBuckets.clear();
}

export function createRateLimiter(options: RateLimitOptions) {
  const {
    keyPrefix,
    maxRequests,
    windowSeconds,
    message = 'Demasiados intentos. Por favor intente nuevamente más tarde.',
    skip,
  } = options;

  return async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    if (skip && skip(req)) {
      next();
      return;
    }

    const ip = getClientIp(req);
    const prefix = process.env.REDIS_KEY_PREFIX || ENV.REDIS_KEY_PREFIX;
    const key = `${prefix}ratelimit:${keyPrefix}:${ip}`;

    let count = 0;
    let ttlSeconds = windowSeconds;

    if (isRedisReady()) {
      const client = getRedisClient();
      if (client) {
        try {
          count = await client.incr(key);
          if (count === 1) {
            await client.expire(key, windowSeconds);
            ttlSeconds = windowSeconds;
          } else {
            const remaining = await client.ttl(key);
            ttlSeconds = remaining > 0 ? remaining : windowSeconds;
          }
        } catch {
          const fallback = incrementMemoryBucket(key, windowSeconds);
          count = fallback.count;
          ttlSeconds = fallback.ttlSeconds;
        }
      }
    } else {
      const fallback = incrementMemoryBucket(key, windowSeconds);
      count = fallback.count;
      ttlSeconds = fallback.ttlSeconds;
    }

    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, maxRequests - count))
    );

    if (count > maxRequests) {
      res.setHeader('Retry-After', String(ttlSeconds));
      res.status(429).json({
        status: 'TOO_MANY_REQUESTS',
        message,
        retryAfterSeconds: ttlSeconds,
      });
      return;
    }

    next();
  };
}

export const loginRateLimiter = createRateLimiter({
  keyPrefix: 'login',
  maxRequests: ENV.RATE_LIMIT_LOGIN_MAX,
  windowSeconds: ENV.RATE_LIMIT_LOGIN_WINDOW_SEC,
  message:
    'Demasiados intentos de inicio de sesión. Espere unos minutos antes de reintentar.',
  skip: () =>
    (process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST)) &&
    process.env.ENABLE_RATE_LIMIT_IN_TEST !== 'true',
});
