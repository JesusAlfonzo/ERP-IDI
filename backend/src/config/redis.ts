import { Redis } from 'ioredis';
import { ENV } from './env.js';

export type RedisHealthStatus = 'CONNECTED' | 'DISCONNECTED' | 'DISABLED';

let redisClient: Redis | null = null;
let hasLoggedError = false;

function isRedisEnabled(): boolean {
  if (process.env.REDIS_ENABLED === 'false') return false;
  if (process.env.REDIS_ENABLED === 'true') return true;
  return ENV.REDIS_ENABLED;
}

function getRedisUrl(): string {
  return process.env.REDIS_URL || ENV.REDIS_URL;
}

export function getRedisClient(): Redis | null {
  if (!isRedisEnabled()) {
    return null;
  }

  if (!redisClient) {
    const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

    redisClient = new Redis(getRedisUrl(), {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      enableReadyCheck: true,
      retryStrategy(times) {
        if (isTest && times > 1) {
          return null;
        }
        return Math.min(times * 500, 5000);
      },
    });

    redisClient.on('ready', () => {
      hasLoggedError = false;
      if (!isTest) {
        console.log('⚡ Redis conectado y listo');
      }
    });

    redisClient.on('error', (err) => {
      if (!hasLoggedError && !isTest) {
        hasLoggedError = true;
        console.warn(
          `⚠️ Redis no disponible (operando en modo fallback con PostgreSQL): ${err.message}`
        );
      }
    });
  }

  return redisClient;
}

export function isRedisReady(): boolean {
  if (!isRedisEnabled()) return false;
  return Boolean(redisClient && redisClient.status === 'ready');
}

export async function initRedis(): Promise<boolean> {
  const client = getRedisClient();
  if (!client) return false;

  if (client.status === 'ready') return true;
  if (client.status === 'connecting' || client.status === 'connect') {
    return false;
  }

  try {
    await client.connect();
    return isRedisReady();
  } catch {
    return false;
  }
}

export async function pingRedis(): Promise<RedisHealthStatus> {
  if (!isRedisEnabled()) {
    return 'DISABLED';
  }

  const client = getRedisClient();
  if (!client) {
    return 'DISCONNECTED';
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis ping timeout')), 1500);
    timer.unref?.();
  });

  try {
    const pong = await Promise.race([
      (async () => {
        if (client.status === 'wait') {
          await client.connect();
        }
        if (client.status !== 'ready') {
          return null;
        }
        return client.ping();
      })(),
      timeoutPromise,
    ]);

    return pong === 'PONG' ? 'CONNECTED' : 'DISCONNECTED';
  } catch {
    return 'DISCONNECTED';
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function getBullMQConnectionOptions(): {
  host: string;
  port: number;
  password?: string;
  username?: string;
  db?: number;
  maxRetriesPerRequest: null;
  enableReadyCheck: boolean;
} {
  const parsed = new URL(getRedisUrl());
  const dbPath = parsed.pathname?.replace('/', '');
  const db = dbPath ? Number(dbPath) : undefined;

  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(db !== undefined && !Number.isNaN(db) ? { db } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

export async function closeRedis(): Promise<void> {
  if (!redisClient) return;
  const client = redisClient;
  redisClient = null;
  try {
    if (client.status === 'ready' || client.status === 'connect') {
      await client.quit();
    } else {
      client.disconnect();
    }
  } catch {
    client.disconnect();
  }
}
