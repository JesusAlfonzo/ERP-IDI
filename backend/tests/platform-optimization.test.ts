import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { getAdminAuthToken, getAuthTokenForRoles } from './setup.js';

describe('Integración: Optimización de Plataforma (Helmet, Compression, Pino y Alertas Programadas)', () => {
  it('Debe incluir cabeceras de seguridad Helmet y X-Request-Id en las respuestas', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('Debe comprimir respuestas grandes cuando el cliente acepta gzip', async () => {
    const res = await request(app)
      .get('/api/docs.json')
      .set('Accept-Encoding', 'gzip');

    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBe('gzip');
  });

  it('POST /api/dashboard/alerts/run-check debe rechazar con 403 a SOLICITANTE', async () => {
    const solicitanteToken = getAuthTokenForRoles(['SOLICITANTE']);

    const res = await request(app)
      .post('/api/dashboard/alerts/run-check')
      .set('Authorization', `Bearer ${solicitanteToken}`)
      .send({ daysThreshold: 30 });

    expect(res.status).toBe(403);
  });

  it('POST /api/dashboard/alerts/run-check debe ejecutar revisión de inventario y tasa BCV para ADMINISTRADOR', async () => {
    const adminToken = getAdminAuthToken();

    const res = await request(app)
      .post('/api/dashboard/alerts/run-check')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ daysThreshold: 30 });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('SUCCESS');
    expect(res.body.data).toHaveProperty('inventory');
    expect(res.body.data).toHaveProperty('exchangeRate');
    expect(typeof res.body.data.inventory.expiringCount).toBe('number');
    expect(typeof res.body.data.inventory.expiredCount).toBe('number');
    expect(typeof res.body.data.inventory.lowStockCount).toBe('number');
    expect(typeof res.body.data.exchangeRate.hasTodayRate).toBe('boolean');
  });
});
