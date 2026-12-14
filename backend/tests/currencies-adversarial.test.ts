import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import {
  closeSocketServer,
  initSocketServer,
} from '../src/config/socket.js';
import { CacheService } from '../src/services/cache.service.js';
import { CURRENCY_CACHE_KEYS } from '../src/services/currency.service.js';
import type { ExchangeRateUpdatedPayload } from '../src/services/realtime.service.js';
import { getTodayLocalDateStr } from '../src/controllers/exchange-rate.controller.js';
import { getAdminAuthToken, getAuthTokenForRoles } from './setup.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signTokenWithUserId(userId: number, roles: string[]): string {
  return jwt.sign(
    {
      id: userId,
      username: 'currency-tester',
      email: 'currency-tester@idi.ucv.ve',
      department: 'Tesorería',
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function waitForEvent<T>(
  socket: Socket,
  event: string,
  timeoutMs = 3000
): Promise<T> {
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

describe('Adversarial & Blindaje: /api/currencies (Normalización, Límites, Fechas, Concurrencia y RBAC)', () => {
  let httpServer: http.Server;
  let baseUrl = '';
  let socketClient: Socket;
  let adminToken = '';
  let realUserId = 1;
  let vesCurrencyId = 0;
  let eurCurrencyId = 0;
  let initialMaxExchangeId: bigint = 0n;

  beforeAll(async () => {
    adminToken = getAdminAuthToken();

    const realUser = await prisma.user.findFirst({
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (realUser) {
      realUserId = realUser.id;
    }

    const currencies = await prisma.currency.findMany();
    let ves = currencies.find((c) => c.code === 'VES' || c.code === 'VED');
    if (!ves) {
      ves = await prisma.currency.create({
        data: { code: 'VES', name: 'Bolívar Digital', symbol: 'Bs.', isDefault: false },
      });
    }
    let eur = currencies.find((c) => c.code === 'EUR');
    if (!eur) {
      eur = await prisma.currency.create({
        data: { code: 'EUR', name: 'Euro', symbol: '€', isDefault: false },
      });
    }
    vesCurrencyId = ves.id;
    eurCurrencyId = eur.id;

    const lastExchange = await prisma.currencyExchange.findFirst({
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    initialMaxExchangeId = lastExchange?.id ?? 0n;

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    socketClient = createClient(baseUrl, {
      auth: { token: adminToken },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve, reject) => {
      socketClient.once('connect', () => resolve());
      socketClient.once('connect_error', (e) => reject(e));
    });

    await CacheService.del(
      CURRENCY_CACHE_KEYS.list,
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_CACHE_KEYS.currentRates
    );
  });

  afterAll(async () => {
    if (socketClient?.connected) {
      socketClient.disconnect();
    }

    await prisma.currencyExchange.deleteMany({
      where: { id: { gt: initialMaxExchangeId } },
    });
    await CacheService.del(
      CURRENCY_CACHE_KEYS.list,
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_CACHE_KEYS.currentRates
    );

    await closeSocketServer();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    await closeRedis();
  });

  // =========================================================================
  // 1. NORMALIZACIÓN DE CÓDIGOS Y FRESCURA DE CACHÉ
  // =========================================================================
  describe('1. Normalización de códigos y frescura de caché', () => {
    it('Debe normalizar code con espacios y minúsculas (" ves ", "eur") en POST /api/currencies/rate', async () => {
      const today = getTodayLocalDateStr();

      const resVes = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: ' ves ', rate: 78.25, effectiveDate: today });

      expect(resVes.status).toBe(200);
      expect(resVes.body.status).toBe('SUCCESS');
      expect(Number(resVes.body.data.rate)).toBe(78.25);

      const resEur = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'eur', rate: 84.5, effectiveDate: today });

      expect(resEur.status).toBe(200);
      expect(resEur.body.status).toBe('SUCCESS');
      expect(Number(resEur.body.data.rate)).toBe(84.5);
    });

    it('Debe invalidar caché y reflejar inmediatamente la nueva tasa en GET /api/currencies y /api/exchange-rates/current con cabeceras anti-caché', async () => {
      const today = getTodayLocalDateStr();

      // Calentar caché
      const warmRes = await request(app)
        .get('/api/currencies')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(warmRes.status).toBe(200);
      expect(warmRes.headers['cache-control']).toContain('no-store');

      // Registrar tasa nueva
      const postRes = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currencyId: vesCurrencyId, rate: 79.1234, effectiveDate: today });
      expect(postRes.status).toBe(200);

      // Consultar ambos endpoints
      const [currenciesRes, currentRes] = await Promise.all([
        request(app)
          .get('/api/currencies')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/exchange-rates/current')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      expect(currenciesRes.status).toBe(200);
      const vesItem = currenciesRes.body.data.find(
        (c: { id: number }) => c.id === vesCurrencyId
      );
      expect(Number(vesItem.latestRate)).toBe(79.1234);

      expect(currentRes.status).toBe(200);
      expect(Number(currentRes.body.data.usdRate)).toBe(79.1234);
    });
  });

  // =========================================================================
  // 2. REGISTRO DE TASAS, LÍMITES NUMÉRICOS Y FECHAS
  // =========================================================================
  describe('2. Registro de tasas, límites numéricos y fechas', () => {
    it('Debe rechazar tasas en 0, negativas, NaN, cadenas vacías, booleanos o null con 400 VALIDATION_ERROR', async () => {
      const invalidPayloads = [
        { currencyId: vesCurrencyId, rate: 0 },
        { currencyId: vesCurrencyId, rate: -10.5 },
        { currencyId: vesCurrencyId, rate: 'NaN' },
        { currencyId: vesCurrencyId, rate: '' },
        { currencyId: vesCurrencyId, rate: true },
        { currencyId: vesCurrencyId, rate: null },
        { usdRate: 0 },
        { usdRate: -50 },
        { eurRate: -1 },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);

        expect(res.status, `Falló para payload=${JSON.stringify(payload)}`).toBe(400);
        expect(res.body.status, `Status incorrecto para ${JSON.stringify(payload)}`).toBe(
          'VALIDATION_ERROR'
        );
      }
    });

    it('Debe rechazar tasas con precisión > 4 decimales, por debajo del mínimo (< 0.0001) u overflow Decimal(18,4) con 400 VALIDATION_ERROR', async () => {
      const precisionPayloads = [
        { currencyId: vesCurrencyId, rate: 0.00001 },
        { currencyId: vesCurrencyId, rate: 75.12345 },
        { currencyId: vesCurrencyId, rate: 1e15 },
      ];

      for (const payload of precisionPayloads) {
        const res = await request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);

        expect(res.status, `Falló para rate=${payload.rate}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe rechazar effectiveDate malformado o inexistente en calendario con 400 VALIDATION_ERROR (nunca 500)', async () => {
      const badDates = ['not-a-date', '2026-02-30', '2026-13-01', '2026/12/10', ''];

      for (const badDate of badDates) {
        const res = await request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ currencyId: vesCurrencyId, rate: 80.25, effectiveDate: badDate });

        expect(res.status, `Falló para effectiveDate=${badDate}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Una tasa con fecha futura no debe secuestrar GET /api/currencies ni el broadcast Socket.IO vigente', async () => {
      const today = getTodayLocalDateStr();

      // Fijar tasa vigente de hoy
      const todayRes = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currencyId: vesCurrencyId, rate: 81.25, effectiveDate: today });
      expect(todayRes.status).toBe(200);

      // Registrar tasa con fecha futura lejana (2099-12-31)
      const eventPromise = waitForEvent<ExchangeRateUpdatedPayload>(
        socketClient,
        'exchange-rate:updated'
      );

      const futureRes = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currencyId: vesCurrencyId, rate: 999.99, effectiveDate: '2099-12-31' });
      expect(futureRes.status).toBe(200);

      const eventPayload = await eventPromise;
      expect(eventPayload.usdRate).toBe(81.25);

      const listRes = await request(app)
        .get('/api/currencies')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(listRes.status).toBe(200);
      const vesItem = listRes.body.data.find(
        (c: { id: number }) => c.id === vesCurrencyId
      );
      expect(Number(vesItem.latestRate)).toBe(81.25);
    });

    it('Debe responder 404 NOT_FOUND al registrar tasa sobre moneda inexistente por currencyId o code', async () => {
      const resById = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currencyId: 999999, rate: 80.5 });

      expect(resById.status).toBe(404);
      expect(resById.body.status).toBe('NOT_FOUND');

      const resByCode = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ZZZ', rate: 80.5 });

      expect(resByCode.status).toBe(404);
      expect(resByCode.body.status).toBe('NOT_FOUND');
    });

    it('PUT /api/currencies/rate debe aplicar las mismas validaciones estrictas que POST', async () => {
      const res = await request(app)
        .put('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currencyId: vesCurrencyId, rate: -5 });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 3. INTEGRIDAD REFERENCIAL Y COHERENCIA CRUZADA
  // =========================================================================
  describe('3. Integridad referencial y coherencia cruzada', () => {
    it('No debe filtrar P2003 crudo ni suplantar a otro usuario si el JWT referencia un userId inexistente en BD', async () => {
      const ghostAdminToken = signTokenWithUserId(999999, ['ADMINISTRADOR']);
      const today = getTodayLocalDateStr();

      const res = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${ghostAdminToken}`)
        .send({ currencyId: vesCurrencyId, rate: 82.5, effectiveDate: today });

      expect([401, 404]).toContain(res.status);
      expect(res.body.status).not.toBe('FOREIGN_KEY_VIOLATION');
      expect(res.body.status).not.toBe('INTERNAL_SERVER_ERROR');
    });

    it('Debe mantener coherencia cruzada con /api/exchange-rates/current y emitir Socket.IO alineado al usar usdRate y eurRate', async () => {
      const today = getTodayLocalDateStr();

      const resUsd = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 83.1, effectiveDate: today });
      expect(resUsd.status).toBe(200);

      const eventPromise = waitForEvent<ExchangeRateUpdatedPayload>(
        socketClient,
        'exchange-rate:updated'
      );

      const resEur = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ eurRate: 89.2, effectiveDate: today });
      expect(resEur.status).toBe(200);

      const eventPayload = await eventPromise;
      expect(eventPayload.usdRate).toBe(83.1);
      expect(eventPayload.eurRate).toBe(89.2);

      const currentRes = await request(app)
        .get('/api/exchange-rates/current')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(currentRes.status).toBe(200);
      expect(Number(currentRes.body.data.usdRate)).toBe(83.1);
      expect(Number(currentRes.body.data.eurRate)).toBe(89.2);
    });
  });

  // =========================================================================
  // 4. CONCURRENCIA
  // =========================================================================
  describe('4. Concurrencia', () => {
    it('Dos POST /api/currencies/rate simultáneos para la misma moneda/fecha deben completar sin 500 y mantener caché coherente con BD', async () => {
      const today = getTodayLocalDateStr();

      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ currencyId: vesCurrencyId, rate: 84.11, effectiveDate: today }),
        request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ currencyId: vesCurrencyId, rate: 84.22, effectiveDate: today }),
      ]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      const todayUtc = new Date(`${today}T00:00:00.000Z`);
      const latestDb = await prisma.currencyExchange.findFirst({
        where: { currencyId: vesCurrencyId, effectiveDate: { lte: todayUtc } },
        orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
      });
      expect(latestDb).not.toBeNull();

      const listRes = await request(app)
        .get('/api/currencies')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(listRes.status).toBe(200);
      const vesItem = listRes.body.data.find(
        (c: { id: number }) => c.id === vesCurrencyId
      );
      expect(Number(vesItem.latestRate)).toBe(Number(latestDb!.rate));
    });

    it('Escritura concurrente entre POST /api/currencies/rate y PUT /api/exchange-rates no debe generar 500 ni desincronizar caché', async () => {
      const today = getTodayLocalDateStr();

      const [resCurrencies, resExchange] = await Promise.all([
        request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ currencyId: eurCurrencyId, rate: 90.15, effectiveDate: today }),
        request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ eurRate: 90.35, effectiveDate: today }),
      ]);

      expect(resCurrencies.status).toBe(200);
      expect(resExchange.status).toBe(200);

      const [listRes, currentRes] = await Promise.all([
        request(app)
          .get('/api/currencies')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/exchange-rates/current')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      const eurFromList = listRes.body.data.find(
        (c: { id: number }) => c.id === eurCurrencyId
      );
      expect(Number(eurFromList.latestRate)).toBe(
        Number(currentRes.body.data.eurRate)
      );
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA Y RBAC
  // =========================================================================
  describe('5. Validación estricta y RBAC', () => {
    it('Debe rechazar con 401 peticiones sin token JWT', async () => {
      const [r1, r2, r3] = await Promise.all([
        request(app).get('/api/currencies'),
        request(app).post('/api/currencies/rate').send({ usdRate: 80 }),
        request(app).put('/api/currencies/rate').send({ usdRate: 80 }),
      ]);

      expect(r1.status).toBe(401);
      expect(r2.status).toBe(401);
      expect(r3.status).toBe(401);
    });

    it('Debe rechazar con 403 a roles no administrativos en POST y PUT /api/currencies/rate', async () => {
      const forbiddenRoles = [
        'SOLICITANTE',
        'ALMACEN',
        'LABORATORIO',
        'INVESTIGACION',
        'DOCENCIA',
      ];

      for (const role of forbiddenRoles) {
        const token = getAuthTokenForRoles([role]);

        const postRes = await request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${token}`)
          .send({ currencyId: vesCurrencyId, rate: 85.0 });
        expect(postRes.status, `POST debió dar 403 para rol ${role}`).toBe(403);

        const putRes = await request(app)
          .put('/api/currencies/rate')
          .set('Authorization', `Bearer ${token}`)
          .send({ currencyId: vesCurrencyId, rate: 85.0 });
        expect(putRes.status, `PUT debió dar 403 para rol ${role}`).toBe(403);
      }
    });

    it('Debe permitir al rol ADMINISTRACION registrar tasas (alineado con /api/exchange-rates)', async () => {
      const adminFinToken = signTokenWithUserId(realUserId, ['ADMINISTRACION']);
      const today = getTodayLocalDateStr();

      const res = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminFinToken}`)
        .send({ currencyId: vesCurrencyId, rate: 85.4, effectiveDate: today });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('SUCCESS');
    });

    it('Debe rechazar currencyId malformado (string, flotante, negativo) con 400 VALIDATION_ERROR y nunca 500', async () => {
      const malformedIds = ['abc', 1.5, -3, 0];

      for (const badId of malformedIds) {
        const res = await request(app)
          .post('/api/currencies/rate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ currencyId: badId, rate: 80.5 });

        expect(res.status, `Falló para currencyId=${String(badId)}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe rechazar campos extra no permitidos (.strict()) en POST /api/currencies/rate con 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/api/currencies/rate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          currencyId: vesCurrencyId,
          rate: 80.5,
          isAdmin: true,
          extraField: 'hack',
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('Debe rechazar query params extra en GET /api/currencies con 400 VALIDATION_ERROR pero permitir _t', async () => {
      const okRes = await request(app)
        .get('/api/currencies')
        .query({ _t: '1700000000000' })
        .set('Authorization', `Bearer ${adminToken}`);
      expect(okRes.status).toBe(200);

      const badRes = await request(app)
        .get('/api/currencies')
        .query({ foo: 'bar' })
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badRes.status).toBe(400);
      expect(badRes.body.status).toBe('VALIDATION_ERROR');
    });
  });
});
