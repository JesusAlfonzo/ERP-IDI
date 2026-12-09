import { ENV } from '../config/env.js';
import { getRedisClient, isRedisReady } from '../config/redis.js';

function withPrefix(key: string): string {
  const prefix = process.env.REDIS_KEY_PREFIX || ENV.REDIS_KEY_PREFIX;
  return key.startsWith(prefix) ? key : `${prefix}${key}`;
}

function safeStringify(value: unknown): string {
  return JSON.stringify(value, (_key, val) =>
    typeof val === 'bigint' ? val.toString() : val
  );
}

export class CacheService {
  static async get<T>(key: string): Promise<T | null> {
    if (!isRedisReady()) return null;
    const client = getRedisClient();
    if (!client) return null;

    try {
      const raw = await client.get(withPrefix(key));
      if (raw === null) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  static async set(
    key: string,
    value: unknown,
    ttlSeconds: number
  ): Promise<boolean> {
    if (!isRedisReady()) return false;
    const client = getRedisClient();
    if (!client) return false;

    try {
      const serialized = safeStringify(value);
      if (ttlSeconds > 0) {
        await client.set(withPrefix(key), serialized, 'EX', Math.ceil(ttlSeconds));
      } else {
        await client.set(withPrefix(key), serialized);
      }
      return true;
    } catch {
      return false;
    }
  }

  static async del(...keys: string[]): Promise<number> {
    if (!isRedisReady() || keys.length === 0) return 0;
    const client = getRedisClient();
    if (!client) return 0;

    try {
      const prefixed = keys.map(withPrefix);
      return await client.del(...prefixed);
    } catch {
      return 0;
    }
  }

  static async delByPattern(pattern: string): Promise<number> {
    if (!isRedisReady()) return 0;
    const client = getRedisClient();
    if (!client) return 0;

    try {
      const match = withPrefix(pattern);
      let cursor = '0';
      let deleted = 0;

      do {
        const [nextCursor, keys] = await client.scan(
          cursor,
          'MATCH',
          match,
          'COUNT',
          100
        );
        cursor = nextCursor;
        if (keys.length > 0) {
          deleted += await client.del(...keys);
        }
      } while (cursor !== '0');

      return deleted;
    } catch {
      return 0;
    }
  }

  static async getOrSet<T>(
    key: string,
    ttlSeconds: number,
    fetcher: () => Promise<T>
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== null) {
      return cached;
    }

    const fresh = await fetcher();
    await this.set(key, fresh, ttlSeconds);
    return fresh;
  }
}
