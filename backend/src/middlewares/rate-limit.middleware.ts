import type { Request, Response, NextFunction } from 'express';
import { ENV } from '../config/env.js';
import { getRedisClient, isRedisReady } from '../config/redis.js';

export interface RateLimitOptions {
  keyPrefix: string;
  maxRequests: number;
  windowSeconds: number;
  message?: string;
  skip?: (req: Request) => boolean;
  extraKey?: (req: Request) => string | null;
}

interface MemoryBucket {
  count: number;
  expiresAt: number;
}

const memoryBuckets = new Map<string, MemoryBucket>();

function getClientIp(req: Request): string {
  // Usar req.ip de Express (solo confía en X-Forwarded-For si app.set('trust proxy', ...) está activo)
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

async function incrementBucket(
  key: string,
  windowSeconds: number
): Promise<{ count: number; ttlSeconds: number }> {
  if (isRedisReady()) {
    const client = getRedisClient();
    if (client) {
      try {
        const count = await client.incr(key);
        let ttlSeconds = windowSeconds;
        if (count === 1) {
          await client.expire(key, windowSeconds);
        } else {
          const remaining = await client.ttl(key);
          ttlSeconds = remaining > 0 ? remaining : windowSeconds;
        }
        return { count, ttlSeconds };
      } catch {
        return incrementMemoryBucket(key, windowSeconds);
      }
    }
  }
  return incrementMemoryBucket(key, windowSeconds);
}

export function createRateLimiter(options: RateLimitOptions) {
  const {
    keyPrefix,
    maxRequests,
    windowSeconds,
    message = 'Demasiados intentos. Por favor intente nuevamente más tarde.',
    skip,
    extraKey,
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
    const ipKey = `${prefix}ratelimit:${keyPrefix}:${ip}`;

    const ipBucket = await incrementBucket(ipKey, windowSeconds);
    let count = ipBucket.count;
    let ttlSeconds = ipBucket.ttlSeconds;

    const secondaryKeySuffix = extraKey ? extraKey(req) : null;
    if (secondaryKeySuffix) {
      const secondaryKey = `${prefix}ratelimit:${keyPrefix}:id:${secondaryKeySuffix}`;
      const secondaryBucket = await incrementBucket(secondaryKey, windowSeconds);
      if (secondaryBucket.count > count) {
        count = secondaryBucket.count;
        ttlSeconds = secondaryBucket.ttlSeconds;
      }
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
  extraKey: (req) => {
    const raw = (req.body as { identifier?: unknown } | undefined)?.identifier;
    if (typeof raw !== 'string') return null;
    const normalized = raw.trim().toLowerCase();
    return normalized.length > 0 ? normalized : null;
  },
  skip: () =>
    (process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST)) &&
    process.env.ENABLE_RATE_LIMIT_IN_TEST !== 'true',
});
