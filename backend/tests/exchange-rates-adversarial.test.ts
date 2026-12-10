import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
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

function assertNoEvent(
  socket: Socket,
  event: string,
  windowMs = 350
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onEvent = (payload: unknown) => {
      clearTimeout(timer);
      reject(
        new Error(
          `Se emitió evento fantasma "${event}" cuando no debía: ${JSON.stringify(payload)}`
        )
      );
    };

    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      resolve();
    }, windowMs);

    socket.once(event, onEvent);
  });
}

function signTokenWithRealUser(userId: number, roles: string[]): string {
  return jwt.sign(
    {
      id: userId,
      username: 'rbac-tester',
      email: 'rbac-tester@idi.ucv.ve',
      department: 'Tesorería',
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Adversarial & Blindaje: /api/exchange-rates (Fechas, Numéricos, Concurrencia, Socket.IO y RBAC)', () => {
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

    // Resolver usuario real en BD para probar roles autorizados sin violar FK created_by_id
    const realUser = await prisma.user.findFirst({
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (realUser) {
      realUserId = realUser.id;
    }

    // Asegurar monedas base VES y EUR en BD para la suite
    const currencies = await prisma.currency.findMany();
    let ves = currencies.find((c) => c.code === 'VES' || c.code === 'VED');
    if (!ves) {
      ves = await prisma.currency.create({
        data: { code: 'VES', name: 'Bolívar Digital', symbol: 'Bs.', isDefault: true },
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

    // Guardar marca de agua para limpiar todos los registros creados por esta suite
    const lastExchange = await prisma.currencyExchange.findFirst({
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    initialMaxExchangeId = lastExchange?.id ?? 0n;

    // Levantar servidor HTTP + Socket.IO real
    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Conectar cliente Socket.IO autenticado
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
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_CACHE_KEYS.currentRates
    );
  });

  afterAll(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();

    if (socketClient?.connected) {
      socketClient.disconnect();
    }

    await prisma.currencyExchange.deleteMany({
      where: { id: { gt: initialMaxExchangeId } },
    });
    await CacheService.del(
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
  // 1. FECHAS LÍMITE Y ZONAS HORARIAS
  // =========================================================================
  describe('1. Fechas límite y zonas horarias', () => {
    it('Debe rechazar con 400 fechas inexistentes en calendario (sin rollover JS) en GET /by-date', async () => {
      const invalidCalendarDates = [
        '2026-02-30',
        '2026-02-29', // 2026 no es bisiesto
        '2026-13-01',
        '2026-00-10',
        '2026-04-31',
      ];

      for (const badDate of invalidCalendarDates) {
        const res = await request(app)
          .get('/api/exchange-rates/by-date')
          .query({ date: badDate })
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status, `Falló para date=${badDate}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe rechazar con 400 date malformado, vacío o duplicado en GET /by-date', async () => {
      const malformedQueries = [
        '/api/exchange-rates/by-date?date=abc',
        '/api/exchange-rates/by-date?date=',
        '/api/exchange-rates/by-date?date=%20%20',
        '/api/exchange-rates/by-date?date=10-12-2026',
        '/api/exchange-rates/by-date?date=2026-12-10&date=2026-12-11',
      ];

      for (const url of malformedQueries) {
        const res = await request(app)
          .get(url)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status, `Falló para ${url}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe rechazar con 400 effectiveDate inválido en PUT /api/exchange-rates', async () => {
      for (const badDate of ['2026-02-30', 'abc', '', '2026/12/10']) {
        const res = await request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ usdRate: 85.5, effectiveDate: badDate });

        expect(res.status, `Falló para effectiveDate=${badDate}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe respetar el borde de medianoche local Venezuela (-04:00) vs UTC', async () => {
      // 2026-12-11T03:30:00.000Z === 2026-12-10T23:30:00-04:00 (aún es 10 de diciembre en Venezuela)
      expect(getTodayLocalDateStr(new Date('2026-12-11T03:30:00.000Z'))).toBe(
        '2026-12-10'
      );
      // 2026-12-11T04:05:00.000Z === 2026-12-11T00:05:00-04:00 (ya es 11 de diciembre en Venezuela)
      expect(getTodayLocalDateStr(new Date('2026-12-11T04:05:00.000Z'))).toBe(
        '2026-12-11'
      );

      // Verificar en endpoint HTTP real simulando solo Date (sin congelar timers I/O)
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-12-11T03:30:00.000Z'));
        const freshTokenAtMidnight = getAdminAuthToken();

        const res = await request(app)
          .get('/api/exchange-rates/by-date')
          .set('Authorization', `Bearer ${freshTokenAtMidnight}`);

        expect(res.status).toBe(200);
        expect(res.body.data.date).toBe('2026-12-10');
      } finally {
        vi.useRealTimers();
      }
    });

    it('Debe devolver hasUsdRate=false y latestFallback <= fecha consultada en fines de semana/feriados', async () => {
      // Registrar viernes 2020-05-01 y lunes 2020-05-04 (histórico aislado)
      const resFri = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 41.25, eurRate: 45.1, effectiveDate: '2020-05-01' });
      expect(resFri.status).toBe(200);

      const resMon = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 49.99, eurRate: 53.75, effectiveDate: '2020-05-04' });
      expect(resMon.status).toBe(200);

      // Consultar domingo 2020-05-03 (sin tasa registrada)
      const resSun = await request(app)
        .get('/api/exchange-rates/by-date')
        .query({ date: '2020-05-03', _t: String(Date.now()) })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(resSun.status).toBe(200);
      expect(resSun.body.data.date).toBe('2020-05-03');
      expect(resSun.body.data.hasUsdRate).toBe(false);
      expect(resSun.body.data.hasEurRate).toBe(false);
      expect(resSun.body.data.usdRate).toBeNull();
      expect(resSun.body.data.eurRate).toBeNull();
      // El fallback debe ser el viernes 2020-05-01 (<= domingo), NUNCA el lunes 2020-05-04
      expect(resSun.body.data.latestFallback.USD).toBe(41.25);
      expect(resSun.body.data.latestFallback.EUR).toBe(45.1);
      expect(resSun.body.data.latestFallback.effectiveDate).toBe('2020-05-01');
    });

    it('No debe permitir que una tasa con fecha futura secuestre GET /current', async () => {
      const today = getTodayLocalDateStr();

      // Fijar tasa vigente de hoy
      const setToday = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 88.1, eurRate: 95.2, effectiveDate: today });
      expect(setToday.status).toBe(200);

      // Registrar tasa futura (ej. BCV programada / 2099-01-15)
      const setFuture = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 999.99, eurRate: 1099.99, effectiveDate: '2099-01-15' });
      expect(setFuture.status).toBe(200);

      // GET /current debe mantener la tasa vigente de hoy, NO 999.99
      const currentRes = await request(app)
        .get('/api/exchange-rates/current')
        .query({ _t: String(Date.now()) })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(currentRes.status).toBe(200);
      expect(currentRes.body.data.usdRate).toBe(88.1);
      expect(currentRes.body.data.eurRate).toBe(95.2);
      expect(currentRes.body.data.effectiveDate).toBe(today);

      // Pero GET /by-date?date=2099-01-15 sí debe devolver la tasa futura registrada
      const futureByDate = await request(app)
        .get('/api/exchange-rates/by-date')
        .query({ date: '2099-01-15' })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(futureByDate.status).toBe(200);
      expect(futureByDate.body.data.hasUsdRate).toBe(true);
      expect(futureByDate.body.data.usdRate).toBe(999.99);
    });
  });

  // =========================================================================
  // 2. VALORES NUMÉRICOS Y MONEDAS
  // =========================================================================
  describe('2. Valores numéricos y monedas', () => {
    it('Debe rechazar con 400 tasas en 0, negativas o no numéricas', async () => {
      const invalidPayloads = [
        { usdRate: 0 },
        { eurRate: -81.5 },
        { currencyId: vesCurrencyId, rate: 0 },
        { code: 'EUR', rate: -0.01 },
        { usdRate: '' },
        { usdRate: 'abc' },
        { usdRate: null },
        { usdRate: true },
        { rates: { USD: -10 } },
        { rates: [{ currencyId: vesCurrencyId, rate: 0 }] },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);

        expect(
          res.status,
          `Falló para payload=${JSON.stringify(payload)}`
        ).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe rechazar con 400 decimales > 4 (alta precisión), micro-tasas y overflow extremo', async () => {
      const extremePayloads = [
        { usdRate: 75.12345678 }, // 8 decimales (excede Decimal 18,4)
        { usdRate: 75.12345 }, // 5 decimales
        { usdRate: 0.00001 }, // se truncaría a 0.0000
        { usdRate: 1e15 }, // overflow de Decimal(18, 4)
      ];

      for (const payload of extremePayloads) {
        const res = await request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);

        expect(
          res.status,
          `Falló para payload=${JSON.stringify(payload)}`
        ).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      // Aceptar exactamente 4 decimales válidos
      const validRes = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 75.1234, effectiveDate: '2020-06-01' });

      expect(validRes.status).toBe(200);
    });

    it('Debe rechazar con 404 monedas por ID o código inexistente sin escrituras parciales (atomicidad)', async () => {
      // ID inexistente
      const resBadId = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currencyId: 999999, rate: 80.5 });
      expect(resBadId.status).toBe(404);
      expect(resBadId.body.status).toBe('NOT_FOUND');

      // Código inexistente
      const resBadCode = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'BTC', rate: 80.5 });
      expect(resBadCode.status).toBe(404);
      expect(resBadCode.body.status).toBe('NOT_FOUND');

      // Lote parcialmente inválido: moneda válida + moneda inexistente -> NO debe persistir la válida
      const atomicDate = '2020-07-15';
      const resPartial = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          effectiveDate: atomicDate,
          rates: [
            { currencyId: vesCurrencyId, rate: 77.77 },
            { currencyId: 999999, rate: 90.0 },
          ],
        });
      expect(resPartial.status).toBe(404);

      const persisted = await prisma.currencyExchange.findFirst({
        where: {
          currencyId: vesCurrencyId,
          effectiveDate: new Date(`${atomicDate}T00:00:00.000Z`),
        },
      });
      expect(persisted).toBeNull();
    });
  });

  // =========================================================================
  // 3. CONCURRENCIA (Promise.all)
  // =========================================================================
  describe('3. Concurrencia', () => {
    it('Dos actualizaciones simultáneas para la misma moneda y fecha deben evitar 500/P2002 y mantener consistencia en GET /current', async () => {
      const today = getTodayLocalDateStr();

      const [resA, resB] = await Promise.all([
        request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ usdRate: 89.11, effectiveDate: today }),
        request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ usdRate: 89.22, effectiveDate: today }),
      ]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      // Consultar la verdad en BD y contrastarla con GET /current
      const latestDb = await prisma.currencyExchange.findFirst({
        where: {
          currencyId: vesCurrencyId,
          effectiveDate: { lte: new Date(`${today}T00:00:00.000Z`) },
        },
        orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
      });
      expect(latestDb).not.toBeNull();

      const currentRes = await request(app)
        .get('/api/exchange-rates/current')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(currentRes.status).toBe(200);
      expect([89.11, 89.22]).toContain(currentRes.body.data.usdRate);
      expect(currentRes.body.data.usdRate).toBe(Number(latestDb!.rate));
    });

    it('Dos actualizaciones multi-moneda simultáneas en orden inverso no deben generar deadlocks ni errores 500', async () => {
      const today = getTodayLocalDateStr();

      const [r1, r2, r3] = await Promise.all([
        request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            effectiveDate: today,
            rates: [
              { currencyId: vesCurrencyId, rate: 90.1 },
              { currencyId: eurCurrencyId, rate: 97.1 },
            ],
          }),
        request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            effectiveDate: today,
            rates: [
              { currencyId: eurCurrencyId, rate: 97.2 },
              { currencyId: vesCurrencyId, rate: 90.2 },
            ],
          }),
        request(app)
          .get('/api/exchange-rates/current')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(200);
    });
  });

  // =========================================================================
  // 4. INTEGRIDAD DEL BROADCAST SOCKET.IO
  // =========================================================================
  describe('4. Integridad del broadcast Socket.IO', () => {
    it('No debe emitir evento fantasma cuando falla validación Zod, moneda inexistente o RBAC', async () => {
      const noEventPromise1 = assertNoEvent(socketClient, 'exchange-rate:updated');
      const resBadRate = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: -5 });
      expect(resBadRate.status).toBe(400);
      await noEventPromise1;

      const noEventPromise2 = assertNoEvent(socketClient, 'exchange-rate:updated');
      const resBadCurrency = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currencyId: 999999, rate: 80 });
      expect(resBadCurrency.status).toBe(404);
      await noEventPromise2;

      const noEventPromise3 = assertNoEvent(socketClient, 'exchange-rate:updated');
      const resForbidden = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${getAuthTokenForRoles(['ALMACENISTA'])}`)
        .send({ usdRate: 91 });
      expect(resForbidden.status).toBe(403);
      await noEventPromise3;
    });

    it('No debe emitir evento fantasma si falla la escritura en base de datos', async () => {
      const txSpy = vi
        .spyOn(prisma, '$transaction')
        .mockRejectedValueOnce(new Error('Simulated DB transaction failure'));

      const noEventPromise = assertNoEvent(socketClient, 'exchange-rate:updated');
      const res = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 92.5 });

      txSpy.mockRestore();

      expect(res.status).toBeGreaterThanOrEqual(400);
      await noEventPromise;
    });

    it('El payload emitido por Socket.IO debe coincidir exactamente con lo persistido y con GET /current', async () => {
      const today = getTodayLocalDateStr();
      const eventPromise = waitForEvent<ExchangeRateUpdatedPayload>(
        socketClient,
        'exchange-rate:updated'
      );

      const res = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 91.25, eurRate: 98.75, effectiveDate: today });

      expect(res.status).toBe(200);
      const emitted = await eventPromise;

      expect(emitted.usdRate).toBe(91.25);
      expect(emitted.eurRate).toBe(98.75);
      expect(emitted.effectiveDate).toBe(today);
      expect(typeof emitted.updatedAt).toBe('string');

      const currentRes = await request(app)
        .get('/api/exchange-rates/current')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(currentRes.status).toBe(200);
      expect(currentRes.body.data.usdRate).toBe(emitted.usdRate);
      expect(currentRes.body.data.eurRate).toBe(emitted.eurRate);
      expect(currentRes.body.data.effectiveDate).toBe(emitted.effectiveDate);
    });

    it('Una actualización retroactiva no debe emitir effectiveDate antiguo mezclado con tasas actuales', async () => {
      const today = getTodayLocalDateStr();
      const eventPromise = waitForEvent<ExchangeRateUpdatedPayload>(
        socketClient,
        'exchange-rate:updated'
      );

      const res = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ usdRate: 50.0, effectiveDate: '2020-05-02' });

      expect(res.status).toBe(200);
      const emitted = await eventPromise;

      // El broadcast refleja la tasa vigente actual (91.25 de hoy), NO '2020-05-02' con 91.25
      expect(emitted.usdRate).toBe(91.25);
      expect(emitted.effectiveDate).toBe(today);
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA (.strict()) Y RBAC
  // =========================================================================
  describe('5. Validación estricta (.strict()) y RBAC', () => {
    it('Debe rechazar con 400 campos extra en el body y dentro de items de rates', async () => {
      const endpoints = [
        { method: 'post' as const, path: '/api/exchange-rates' },
        { method: 'put' as const, path: '/api/exchange-rates' },
        { method: 'post' as const, path: '/api/exchange-rates/current' },
        { method: 'put' as const, path: '/api/exchange-rates/current' },
      ];

      for (const ep of endpoints) {
        const res = await request(app)
          [ep.method](ep.path)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ usdRate: 85.0, extraField: 'unauthorized' });

        expect(res.status, `Falló en ${ep.method.toUpperCase()} ${ep.path}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      const resNestedExtra = await request(app)
        .put('/api/exchange-rates')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rates: [{ currencyId: vesCurrencyId, rate: 85.0, injected: true }],
        });
      expect(resNestedExtra.status).toBe(400);
      expect(resNestedExtra.body.status).toBe('VALIDATION_ERROR');
    });

    it('Debe devolver 401 UNAUTHORIZED en consultas y escrituras sin autenticación', async () => {
      const checks = [
        request(app).get('/api/exchange-rates/current'),
        request(app).get('/api/exchange-rates/by-date?date=2026-12-10'),
        request(app).post('/api/exchange-rates').send({ usdRate: 80 }),
        request(app).put('/api/exchange-rates').send({ usdRate: 80 }),
        request(app).post('/api/exchange-rates/current').send({ usdRate: 80 }),
        request(app).put('/api/exchange-rates/current').send({ usdRate: 80 }),
      ];

      const responses = await Promise.all(checks);
      for (const res of responses) {
        expect(res.status).toBe(401);
        expect(res.body.status).toBe('UNAUTHORIZED');
      }
    });

    it('Debe devolver 403 FORBIDDEN cuando roles no autorizados intentan registrar/modificar tasas', async () => {
      const forbiddenRoles = [
        'ALMACENISTA',
        'SOLICITANTE',
        'LABORATORIO',
        'COORDINADOR',
      ];

      for (const role of forbiddenRoles) {
        const token = getAuthTokenForRoles([role]);
        const res = await request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${token}`)
          .send({ usdRate: 85.0 });

        expect(res.status, `Rol ${role} debía recibir 403`).toBe(403);
        expect(res.body.status).toBe('FORBIDDEN');
      }
    });

    it('Debe permitir lectura a cualquier usuario autenticado y escritura a ADMINISTRADOR, COMPRAS y ADMINISTRACION', async () => {
      const readerToken = getAuthTokenForRoles(['ALMACENISTA']);
      const readCurrent = await request(app)
        .get('/api/exchange-rates/current')
        .set('Authorization', `Bearer ${readerToken}`);
      expect(readCurrent.status).toBe(200);

      const readByDate = await request(app)
        .get('/api/exchange-rates/by-date?date=2020-05-01')
        .set('Authorization', `Bearer ${readerToken}`);
      expect(readByDate.status).toBe(200);

      for (const role of ['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']) {
        const token = signTokenWithRealUser(realUserId, [role]);
        const res = await request(app)
          .put('/api/exchange-rates')
          .set('Authorization', `Bearer ${token}`)
          .send({ usdRate: 91.5, effectiveDate: '2020-08-01' });

        expect(res.status, `Rol autorizado ${role} debía recibir 200`).toBe(200);
      }
    });
  });
});
