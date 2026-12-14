import { prisma } from '../config/prisma.js';
import { pingRedis, type RedisHealthStatus } from '../config/redis.js';
import { getSocketStats, type SocketStats } from '../config/socket.js';
import { logger } from '../config/logger.js';

const DB_HEALTH_TIMEOUT_MS = 2000;
const REDIS_HEALTH_TIMEOUT_MS = 1800;

const FALLBACK_SOCKET_STATS: SocketStats = {
  status: 'INACTIVE',
  connections: 0,
  adapter: 'memory',
};

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function checkDatabase(): Promise<'CONNECTED' | 'ERROR'> {
  try {
    await withTimeout(
      prisma.$queryRaw`SELECT 1`,
      DB_HEALTH_TIMEOUT_MS,
      'Database healthcheck'
    );
    return 'CONNECTED';
  } catch (error) {
    logger.error(
      {
        component: 'health.database',
        errorName: error instanceof Error ? error.name : 'UnknownError',
      },
      'Healthcheck de PostgreSQL falló'
    );
    return 'ERROR';
  }
}

async function checkRedis(): Promise<RedisHealthStatus> {
  try {
    return await withTimeout(
      pingRedis(),
      REDIS_HEALTH_TIMEOUT_MS,
      'Redis healthcheck'
    );
  } catch (error) {
    logger.warn(
      {
        component: 'health.redis',
        errorName: error instanceof Error ? error.name : 'UnknownError',
      },
      'Healthcheck de Redis falló'
    );
    return 'DISCONNECTED';
  }
}

function checkWebsocket(): SocketStats {
  try {
    return getSocketStats();
  } catch (error) {
    logger.warn(
      {
        component: 'health.websocket',
        errorName: error instanceof Error ? error.name : 'UnknownError',
      },
      'Healthcheck de Socket.IO falló'
    );
    return { ...FALLBACK_SOCKET_STATS };
  }
}

export const checkSystemStatus = async () => {
  const [dbStatus, redisStatus] = await Promise.all([
    checkDatabase(),
    checkRedis(),
  ]);
  const websocket = checkWebsocket();

  return {
    status: dbStatus === 'CONNECTED' ? 'OK' : 'DEGRADED',
    database: dbStatus,
    redis: redisStatus,
    websocket,
    timestamp: new Date().toISOString(),
    message:
      dbStatus === 'CONNECTED'
        ? 'El sistema SGCI está en línea y conectado a PostgreSQL'
        : 'El sistema SGCI está en línea pero no tiene conexión con la base de datos',
  };
};
