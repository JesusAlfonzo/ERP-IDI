import {
  describe,
  it,
  expect,
  afterEach,
  afterAll,
  vi,
} from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { prisma } from '../src/config/prisma.js';

const hoisted = vi.hoisted(() => ({
  realPingRedis: null as unknown as typeof import('../src/config/redis.js').pingRedis,
  realGetSocketStats: null as unknown as typeof import('../src/config/socket.js').getSocketStats,
}));

vi.mock('../src/config/redis.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/config/redis.js')>();
  hoisted.realPingRedis = actual.pingRedis;
  return {
    ...actual,
    pingRedis: vi.fn((...args: Parameters<typeof actual.pingRedis>) =>
      actual.pingRedis(...args)
    ),
  };
});

vi.mock('../src/config/socket.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/config/socket.js')>();
  hoisted.realGetSocketStats = actual.getSocketStats;
  return {
    ...actual,
    getSocketStats: vi.fn(
      (...args: Parameters<typeof actual.getSocketStats>) =>
        actual.getSocketStats(...args)
    ),
  };
});

import app from '../src/app.js';
import {
  pingRedis,
  closeRedis,
  getRedisClient,
} from '../src/config/redis.js';
import {
  getSocketStats,
  initSocketServer,
  closeSocketServer,
} from '../src/config/socket.js';

const ORIGINAL_REDIS_ENABLED = process.env.REDIS_ENABLED;

function assertNoSensitiveLeak(body: unknown, headers: Record<string, unknown>): void {
  const serialized = JSON.stringify(body);
  const forbiddenPatterns = [
    /postgresql:\/\//i,
    /postgres:\/\//i,
    /redis:\/\//i,
    /rediss:\/\//i,
    /DATABASE_URL/i,
    /REDIS_URL/i,
    /JWT_SECRET/i,
    /SuperSecretPass/i,
    /RedisPass/i,
    /password/i,
    /node_modules/i,
    /C:\\Users/i,
    /\/usr\/|\/var\/|\/home\//i,
    /\bat\s+\S+\s+\(.*:\d+:\d+\)/, // stack trace frame
    /stack/i,
    /PrismaClient/i,
    /PostgreSQL \d+/i,
  ];

  for (const pattern of forbiddenPatterns) {
    expect(
      pattern.test(serialized),
      `Payload filtró patrón sensible ${pattern}: ${serialized}`
    ).toBe(false);
  }

  expect(headers['x-powered-by']).toBeUndefined();
  expect(headers['x-content-type-options']).toBe('nosniff');
}

describe('Pruebas Adversariales: /api/health', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.mocked(pingRedis).mockReset().mockImplementation((...args) =>
      hoisted.realPingRedis(...args)
    );
    vi.mocked(getSocketStats).mockReset().mockImplementation((...args) =>
      hoisted.realGetSocketStats(...args)
    );
    if (ORIGINAL_REDIS_ENABLED === undefined) {
      delete process.env.REDIS_ENABLED;
    } else {
      process.env.REDIS_ENABLED = ORIGINAL_REDIS_ENABLED;
    }
    await closeSocketServer();
  });

  afterAll(async () => {
    await closeSocketServer();
    await closeRedis();
  });

  // =========================================================================
  // 1. Fallo y degradación de dependencias (PostgreSQL, Redis, Socket.IO)
  // =========================================================================
  describe('1. Fallo y degradación de dependencias', () => {
    it('T1.1 — Caída de PostgreSQL (SELECT 1 rechaza): responde 503 DEGRADED sin 500 ni fuga', async () => {
      vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(
        new Error(
          'Can\'t reach database server at postgresql://admin:SuperSecretPass@10.0.0.5:5432/sgci'
        )
      );

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(503);
      expect(res.headers['content-type']).toMatch(/application\/json/i);
      expect(res.body.status).toBe('DEGRADED');
      expect(res.body.database).toBe('ERROR');
      expect(['CONNECTED', 'DISCONNECTED', 'DISABLED']).toContain(res.body.redis);
      expect(res.body.websocket).toBeDefined();
      expect(typeof res.body.timestamp).toBe('string');
      assertNoSensitiveLeak(res.body, res.headers);
    });

    it('T1.2a — Redis deshabilitado (REDIS_ENABLED=false) con BD sana: responde 200 OK y redis DISABLED', async () => {
      process.env.REDIS_ENABLED = 'false';

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('OK');
      expect(res.body.database).toBe('CONNECTED');
      expect(res.body.redis).toBe('DISABLED');
    });

    it('T1.2b — Excepción inesperada en pingRedis() con BD sana: no lanza 500/400 y reporta redis DISCONNECTED', async () => {
      vi.mocked(pingRedis).mockRejectedValueOnce(
        new Error('ECONNREFUSED redis://:RedisPass@10.0.0.6:6379')
      );

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('OK');
      expect(res.body.database).toBe('CONNECTED');
      expect(res.body.redis).toBe('DISCONNECTED');
      assertNoSensitiveLeak(res.body, res.headers);
    });

    it('T1.3a — Ausencia de Socket.IO (ioInstance null): reporta websocket INACTIVE con 0 conexiones', async () => {
      await closeSocketServer();

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body.websocket).toEqual({
        status: 'INACTIVE',
        connections: 0,
        adapter: 'memory',
      });
    });

    it('T1.3b — Excepción inesperada en getSocketStats(): no lanza 500/400 y degrada websocket a INACTIVE', async () => {
      vi.mocked(getSocketStats).mockImplementationOnce(() => {
        throw new TypeError("Cannot read properties of undefined (reading 'clientsCount')");
      });

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('OK');
      expect(res.body.websocket).toEqual({
        status: 'INACTIVE',
        connections: 0,
        adapter: 'memory',
      });
      assertNoSensitiveLeak(res.body, res.headers);
    });

    it('T1.3c — Socket.IO inicializado con engine nulo/en cierre: getSocketStats() no lanza TypeError', async () => {
      const server = http.createServer(app);
      const io = initSocketServer(server);
      const originalEngine = io.engine;
      // Simular estado intermedio de teardown donde engine ya no existe
      (io as unknown as { engine: undefined }).engine = undefined;

      try {
        const res = await request(app).get('/api/health');
        expect(res.status).toBe(200);
        expect(res.body.websocket.connections).toBe(0);
        expect(['ACTIVE', 'INACTIVE']).toContain(res.body.websocket.status);
      } finally {
        (io as unknown as { engine: typeof originalEngine }).engine = originalEngine;
        await closeSocketServer();
        server.close();
      }
    });

    it('T1.4 — Fallo simultáneo de PostgreSQL + Redis + Socket.IO: responde 503 DEGRADED controlado', async () => {
      vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(
        new Error('FATAL: database connection lost')
      );
      vi.mocked(pingRedis).mockRejectedValueOnce(new Error('Redis crashed'));
      vi.mocked(getSocketStats).mockImplementationOnce(() => {
        throw new Error('Socket engine broken');
      });

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('DEGRADED');
      expect(res.body.database).toBe('ERROR');
      expect(res.body.redis).toBe('DISCONNECTED');
      expect(res.body.websocket).toEqual({
        status: 'INACTIVE',
        connections: 0,
        adapter: 'memory',
      });
      assertNoSensitiveLeak(res.body, res.headers);
    });
  });

  // =========================================================================
  // 2. Timeouts y bloqueos
  // =========================================================================
  describe('2. Timeouts y bloqueos', () => {
    it('T2.1 — PostgreSQL colgado (never-resolving query): responde 503 en tiempo acotado (< 3000 ms)', async () => {
      vi.spyOn(prisma, '$queryRaw').mockImplementationOnce(
        () => new Promise(() => {}) as any
      );
      vi.mocked(pingRedis).mockResolvedValueOnce('DISABLED');

      const startedAt = Date.now();
      const res = await request(app).get('/api/health');
      const elapsedMs = Date.now() - startedAt;

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('DEGRADED');
      expect(res.body.database).toBe('ERROR');
      expect(elapsedMs).toBeLessThan(3000);
    }, 6000);

    it('T2.2 — Redis colgado (pingRedis tarda > 5s): responde en tiempo acotado (< 2500 ms) con redis DISCONNECTED', async () => {
      vi.mocked(pingRedis).mockImplementationOnce(
        () => new Promise(() => {})
      );

      const startedAt = Date.now();
      const res = await request(app).get('/api/health');
      const elapsedMs = Date.now() - startedAt;

      expect(res.status).toBe(200);
      expect(res.body.database).toBe('CONNECTED');
      expect(res.body.redis).toBe('DISCONNECTED');
      expect(elapsedMs).toBeLessThan(2500);
    }, 6000);

    it('T2.2b — client.connect() de Redis colgado en pingRedis real: retorna DISCONNECTED en < 2500 ms', async () => {
      process.env.REDIS_ENABLED = 'true';
      await closeRedis();
      const client = getRedisClient();
      expect(client).not.toBeNull();

      if (client) {
        Object.defineProperty(client, 'status', {
          value: 'wait',
          configurable: true,
        });
        vi.spyOn(client, 'connect').mockImplementationOnce(
          () => new Promise(() => {})
        );
      }

      const startedAt = Date.now();
      const status = await pingRedis();
      const elapsedMs = Date.now() - startedAt;

      expect(status).toBe('DISCONNECTED');
      expect(elapsedMs).toBeLessThan(2500);
    }, 6000);

    it('T2.3 — Checks de BD y Redis corren en paralelo (no acumulan latencia secuencial)', async () => {
      vi.spyOn(prisma, '$queryRaw').mockImplementationOnce(
        () =>
          new Promise((resolve) => setTimeout(() => resolve([{ '?column?': 1 }]), 400)) as any
      );
      vi.mocked(pingRedis).mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve('CONNECTED'), 400))
      );

      const startedAt = Date.now();
      const res = await request(app).get('/api/health');
      const elapsedMs = Date.now() - startedAt;

      expect(res.status).toBe(200);
      expect(res.body.database).toBe('CONNECTED');
      expect(res.body.redis).toBe('CONNECTED');
      // En serie sería >= 800 ms; en paralelo debe completarse en < 700 ms
      expect(elapsedMs).toBeLessThan(700);
    });
  });

  // =========================================================================
  // 3. Prevención de fuga de información sensible (Information Disclosure)
  // =========================================================================
  describe('3. Prevención de fuga de información sensible', () => {
    it('T3.1 — Respuesta saludable (200): sin credenciales, rutas, versiones ni cacheo en proxies', async () => {
      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      assertNoSensitiveLeak(res.body, res.headers);
      expect(res.headers['cache-control']).toMatch(/no-store/i);

      // Solo claves esperadas en el contrato
      const allowedKeys = new Set([
        'status',
        'database',
        'redis',
        'websocket',
        'timestamp',
        'message',
      ]);
      for (const key of Object.keys(res.body)) {
        expect(allowedKeys.has(key), `Clave inesperada en /api/health: ${key}`).toBe(
          true
        );
      }
    });

    it('T3.2 — Respuesta degradada (503) con secretos y stack traces en errores internos: cero filtración', async () => {
      const errWithSecrets = new Error(
        'Connection failed for DATABASE_URL=postgresql://admin:SuperSecretPass@10.0.0.5:5432/sgci (PostgreSQL 16.2)'
      );
      errWithSecrets.stack =
        'Error: boom\n    at PrismaClient.query (C:\\Users\\dev\\backend\\node_modules\\@prisma\\client\\index.js:123:45)';
      vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(errWithSecrets);
      vi.mocked(pingRedis).mockRejectedValueOnce(
        new Error('REDIS_URL=redis://:RedisPass@10.0.0.6:6379 failed')
      );

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(503);
      expect(res.headers['cache-control']).toMatch(/no-store/i);
      assertNoSensitiveLeak(res.body, res.headers);
    });
  });

  // =========================================================================
  // 4. Concurrencia, pool de conexiones y validación de entrada
  // =========================================================================
  describe('4. Concurrencia, pool de conexiones y validación de entrada', () => {
    it('T4.1 — Ráfaga concurrente de 40 peticiones GET /api/health simultáneas: todas 200 y estables', async () => {
      const concurrency = 40;
      const startedAt = Date.now();

      const responses = await Promise.all(
        Array.from({ length: concurrency }, () =>
          request(app).get('/api/health')
        )
      );

      const elapsedMs = Date.now() - startedAt;

      for (const res of responses) {
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('OK');
        expect(res.body.database).toBe('CONNECTED');
        expect(['CONNECTED', 'DISCONNECTED', 'DISABLED']).toContain(
          res.body.redis
        );
      }
      expect(elapsedMs).toBeLessThan(10000);
    }, 15000);

    it('T4.2 — Métodos HTTP no permitidos (POST, PUT, PATCH, DELETE): 405 METHOD_NOT_ALLOWED JSON con Allow', async () => {
      const methods = ['post', 'put', 'patch', 'delete'] as const;

      for (const method of methods) {
        const res = await request(app)[method]('/api/health').send({
          inject: true,
        });

        expect(res.status, `Método ${method.toUpperCase()} debería retornar 405`).toBe(405);
        expect(res.headers['content-type']).toMatch(/application\/json/i);
        expect(res.headers['allow']).toMatch(/\bGET\b/);
        expect(res.body.status).toBe('METHOD_NOT_ALLOWED');
        expect(typeof res.body.message).toBe('string');
      }
    });

    it('T4.3 — Query params inesperados/maliciosos no activan debug ni rompen el contrato', async () => {
      const res = await request(app).get(
        "/api/health?debug=true&verbose=1&__proto__[polluted]=1&sql=';DROP TABLE users--"
      );

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('OK');
      expect(res.body.database).toBe('CONNECTED');
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      assertNoSensitiveLeak(res.body, res.headers);
    });

    it('T4.4 — Subruta inexistente bajo /api/health/unknown devuelve 404 JSON limpio (no HTML)', async () => {
      const res = await request(app).get('/api/health/unknown');

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(/application\/json/i);
      expect(res.body.status).toBe('NOT_FOUND');
    });
  });
});
