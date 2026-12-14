import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import jwt from 'jsonwebtoken';
import type { AuthUserPayload } from '../types/express.js';
import { ENV } from './env.js';
import { isRedisReady } from './redis.js';
import { TokenRevocationService } from '../services/token-revocation.service.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

let ioInstance: SocketIOServer | null = null;
let pubClient: Redis | null = null;
let subClient: Redis | null = null;
let adapterMode: 'redis' | 'memory' = 'memory';

export interface SocketStats {
  status: 'ACTIVE' | 'INACTIVE';
  connections: number;
  adapter: 'redis' | 'memory';
}

function getAllowedOrigins(): string[] {
  const defaults = ['http://localhost:3000', 'http://localhost:3001'];
  const extra = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  return Array.from(new Set([...defaults, ...extra]));
}

function extractToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    return authToken.replace(/^Bearer\s+/i, '').trim();
  }

  const headerAuth = socket.handshake.headers.authorization;
  if (typeof headerAuth === 'string' && headerAuth.startsWith('Bearer ')) {
    return headerAuth.slice(7).trim();
  }

  return null;
}

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  if (ioInstance) {
    return ioInstance;
  }

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: getAllowedOrigins(),
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Middleware de autenticación JWT + verificación de blacklist Redis
  io.use(async (socket, next) => {
    try {
      const token = extractToken(socket);
      if (!token) {
        return next(new Error('UNAUTHORIZED: Token de autorización ausente'));
      }

      const decoded = jwt.verify(
        token,
        JWT_SECRET
      ) as unknown as AuthUserPayload;

      const revoked = await TokenRevocationService.isTokenRevoked(
        token,
        decoded
      );
      if (revoked) {
        return next(new Error('UNAUTHORIZED: Sesión cerrada o token revocado'));
      }

      socket.data.user = decoded;
      socket.data.rawToken = token;
      next();
    } catch {
      next(new Error('UNAUTHORIZED: Token expirado o inválido'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthUserPayload | undefined;
    if (!user) {
      socket.disconnect(true);
      return;
    }

    // Unión automática a salas por usuario, roles y broadcast autenticado
    socket.join(`user:${user.id}`);
    socket.join('broadcast:authenticated');
    for (const role of user.roles || []) {
      socket.join(`role:${role}`);
    }
  });

  ioInstance = io;
  adapterMode = 'memory';
  return io;
}

export async function attachRedisAdapterToSocket(): Promise<boolean> {
  if (!ioInstance || !isRedisReady()) {
    return false;
  }

  try {
    const redisUrl = process.env.REDIS_URL || ENV.REDIS_URL;
    pubClient = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
    });
    subClient = pubClient.duplicate();

    pubClient.on('error', () => {});
    subClient.on('error', () => {});

    await Promise.all([pubClient.connect(), subClient.connect()]);
    ioInstance.adapter(createAdapter(pubClient, subClient));
    adapterMode = 'redis';
    return true;
  } catch {
    await cleanupAdapterClients();
    adapterMode = 'memory';
    return false;
  }
}

async function cleanupAdapterClients(): Promise<void> {
  const pub = pubClient;
  const sub = subClient;
  pubClient = null;
  subClient = null;

  if (pub) {
    try {
      await pub.quit();
    } catch {
      pub.disconnect();
    }
  }
  if (sub) {
    try {
      await sub.quit();
    } catch {
      sub.disconnect();
    }
  }
}

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function getSocketStats(): SocketStats {
  if (!ioInstance) {
    return {
      status: 'INACTIVE',
      connections: 0,
      adapter: adapterMode,
    };
  }

  const connections = ioInstance.engine?.clientsCount ?? 0;

  return {
    status: 'ACTIVE',
    connections,
    adapter: adapterMode,
  };
}

export async function closeSocketServer(): Promise<void> {
  const io = ioInstance;
  ioInstance = null;
  adapterMode = 'memory';

  if (io) {
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
  }
  await cleanupAdapterClients();
}
