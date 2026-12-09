import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import app from '../src/app.js';
import { getAdminAuthToken } from './setup.js';
import { CacheService } from '../src/services/cache.service.js';
import {
  closeRedis,
  initRedis,
  isRedisReady,
} from '../src/config/redis.js';
import {
  clearMemoryRateLimits,
  createRateLimiter,
} from '../src/middlewares/rate-limit.middleware.js';
import { stopExportQueue } from '../src/queues/export.queue.js';

describe('Integración: Redis, Caché, Seguridad JWT, Rate Limiting y Exportaciones Asíncronas', () => {
  let adminToken = '';
  let redisConnected = false;

  beforeAll(async () => {
    redisConnected = await initRedis();
    adminToken = await getAdminAuthToken();
  });

  afterAll(async () => {
    clearMemoryRateLimits();
    await stopExportQueue();
    await closeRedis();
  });

  it('GET /api/health debe reportar el estado de Redis junto con PostgreSQL', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('CONNECTED');
    expect(['CONNECTED', 'DISCONNECTED', 'DISABLED']).toContain(res.body.redis);
    expect(res.body.status).toBe('OK');
  });

  it('CacheService.getOrSet debe funcionar con Redis o en modo fallback automático', async () => {
    let calls = 0;
    const key = `test:cache:${Date.now()}`;

    const first = await CacheService.getOrSet(key, 60, async () => {
      calls += 1;
      return { ok: true, count: calls };
    });

    const second = await CacheService.getOrSet(key, 60, async () => {
      calls += 1;
      return { ok: true, count: calls };
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    if (isRedisReady()) {
      expect(calls).toBe(1);
      expect(second.count).toBe(1);
      await CacheService.del(key);
    } else {
      // En modo fallback sin Redis, consulta directamente el fetcher sin fallar
      expect(calls).toBe(2);
    }
  });

  it('Rate limiter debe devolver 429 TOO_MANY_REQUESTS al exceder el límite', async () => {
    clearMemoryRateLimits();
    const miniApp = express();
    miniApp.post(
      '/limited',
      createRateLimiter({
        keyPrefix: `test-rl-${Date.now()}`,
        maxRequests: 2,
        windowSeconds: 60,
      }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      }
    );

    const r1 = await request(miniApp).post('/limited');
    const r2 = await request(miniApp).post('/limited');
    const r3 = await request(miniApp).post('/limited');

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.status).toBe('TOO_MANY_REQUESTS');
    expect(r3.headers['retry-after']).toBeDefined();
  });

  it('POST /api/auth/logout debe cerrar sesión y revocar el token cuando Redis está activo', async () => {
    // Obtener un token dedicado para este test
    const freshToken = await getAdminAuthToken();

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${freshToken}`);

    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.status).toBe('SUCCESS');

    if (redisConnected && isRedisReady()) {
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${freshToken}`);
      expect(meRes.status).toBe(401);
    }
  });

  it('POST /api/exports/jobs debe rechazar tipos inválidos con 400', async () => {
    const res = await request(app)
      .post('/api/exports/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'invalid-type' });

    expect(res.status).toBe(400);
  });

  it('POST /api/exports/jobs -> polling -> download debe generar CSV válido (BullMQ o fallback)', async () => {
    const createRes = await request(app)
      .post('/api/exports/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'inventory-valuation' });

    expect(createRes.status).toBe(202);
    expect(createRes.body.status).toBe('ACCEPTED');
    const jobId = createRes.body.data.jobId as string;
    expect(jobId).toBeTruthy();

    // Esperar a que complete el trabajo (hasta 5s)
    let status = createRes.body.data.status as string;
    for (let i = 0; i < 25 && status !== 'completed' && status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const pollRes = await request(app)
        .get(`/api/exports/jobs/${jobId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(pollRes.status).toBe(200);
      status = pollRes.body.data.status;
    }

    expect(status).toBe('completed');

    const downloadRes = await request(app)
      .get(`/api/exports/jobs/${jobId}/download`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['content-type']).toContain('text/csv');
    expect(downloadRes.text).toContain('SKU;Producto;Categoria;Lote');
  });
});
