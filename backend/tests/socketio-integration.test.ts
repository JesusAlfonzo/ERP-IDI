import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import app from '../src/app.js';
import {
  closeSocketServer,
  initSocketServer,
} from '../src/config/socket.js';
import { RealtimeService } from '../src/services/realtime.service.js';
import { getAuthTokenForRoles } from './setup.js';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout esperando evento Socket.IO "${event}"`));
    }, timeoutMs);

    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Integración: Socket.IO Tiempo Real (Auth, Salas y Eventos)', () => {
  let httpServer: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    httpServer = http.createServer(app);
    initSocketServer(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await closeSocketServer();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  });

  it('GET /api/health debe reportar websocket ACTIVE', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.websocket).toBeDefined();
    expect(res.body.websocket.status).toBe('ACTIVE');
    expect(['redis', 'memory']).toContain(res.body.websocket.adapter);
  });

  it('Debe rechazar conexiones sin token JWT en el handshake', async () => {
    const client = createClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
    });

    const err = await new Promise<Error>((resolve) => {
      client.once('connect_error', (e) => resolve(e));
    });

    client.disconnect();
    expect(err.message).toContain('UNAUTHORIZED');
  });

  it('Debe conectar con JWT válido y recibir eventos por rol, usuario, tasa BCV y exportación', async () => {
    const token = getAuthTokenForRoles(['ADMINISTRADOR', 'ALMACENISTA']);
    const client = createClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });

    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('connect_error', (e) => reject(e));
    });

    // 1. Broadcast de tasa BCV
    const ratePromise = waitForEvent<{ usdRate: number; eurRate: number }>(
      client,
      'exchange-rate:updated'
    );
    RealtimeService.notifyExchangeRateUpdated({
      usdRate: 92.45,
      eurRate: 101.2,
      effectiveDate: '2026-12-09',
      updatedAt: new Date().toISOString(),
    });
    const rateEvent = await ratePromise;
    expect(rateEvent.usdRate).toBe(92.45);

    // 2. Notificación dirigida por rol
    const roleNotifPromise = waitForEvent<{ title: string }>(
      client,
      'notification:new'
    );
    RealtimeService.notifyRoles(['ALMACENISTA'], {
      type: 'INFO',
      title: 'Nueva Solicitud #SOL-TEST',
      message: 'Solicitud de prueba en tiempo real',
      link: '/requests/1',
    });
    const roleNotif = await roleNotifPromise;
    expect(roleNotif.title).toBe('Nueva Solicitud #SOL-TEST');

    // 3. Exportación completada dirigida al usuario
    const exportPromise = waitForEvent<{ jobId: string; filename: string }>(
      client,
      'export:completed'
    );
    RealtimeService.notifyExportCompleted(99, {
      jobId: 'job-test-1',
      type: 'kardex',
      filename: 'kardex_test.csv',
      downloadUrl: '/api/exports/jobs/job-test-1/download',
      completedAt: new Date().toISOString(),
    });
    const exportEvent = await exportPromise;
    expect(exportEvent.jobId).toBe('job-test-1');
    expect(exportEvent.filename).toBe('kardex_test.csv');

    // 4. Cierre de sesión forzado
    const logoutPromise = waitForEvent<{ reason: string }>(
      client,
      'auth:force-logout'
    );
    const disconnectPromise = new Promise<void>((resolve) => {
      client.once('disconnect', () => resolve());
    });
    RealtimeService.forceLogoutUser(99, 'Cuenta deshabilitada');
    const logoutEvent = await logoutPromise;
    expect(logoutEvent.reason).toBe('Cuenta deshabilitada');
    await disconnectPromise;

    client.disconnect();
  });
});
