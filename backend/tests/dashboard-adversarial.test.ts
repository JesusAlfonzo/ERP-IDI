import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import {
  BatchStatus,
  OrderStatus,
  PaymentStatus,
  PurchaseRequisitionStatus,
  RequestStatus,
  ServiceOrderStatus,
} from '@prisma/client';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { initRedis, closeRedis } from '../src/config/redis.js';
import { DashboardService } from '../src/services/dashboard.service.js';
import { RealtimeService } from '../src/services/realtime.service.js';
import {
  getAdminAuthToken,
  getAuthTokenForRoles,
  getOrCreateTestDepartment,
} from './setup.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signUserToken(user: {
  id: number;
  username: string;
  email: string;
  department: string;
  roles: string[];
}): string {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      email: user.email,
      department: user.department,
      roles: user.roles,
      jti: `dash-adv-${Date.now()}-${user.id}-${Math.random()}`,
    },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '1h' }
  );
}

function assertNoInvalidNumbers(obj: unknown, path = 'root'): void {
  if (typeof obj === 'number') {
    expect(Number.isNaN(obj), `${path} is NaN`).toBe(false);
    expect(Number.isFinite(obj), `${path} is not finite`).toBe(true);
    return;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => assertNoInvalidNumbers(item, `${path}[${idx}]`));
    return;
  }
  if (obj && typeof obj === 'object') {
    for (const [key, val] of Object.entries(obj)) {
      assertNoInvalidNumbers(val, `${path}.${key}`);
    }
  }
}

describe('Adversarial Hardening Suite: /api/dashboard', () => {
  const runId = Date.now();

  let adminToken = '';
  let adminUserId = 0;

  let userAId = 0;
  let userAToken = '';
  let userBId = 0;
  let userBToken = '';
  let userEmptyId = 0;
  let userEmptyToken = '';

  let departmentId = 0;
  let categoryId = 0;
  let unitId = 0;
  let locationId = 0;
  let currencyId = 1;

  let lowStockProductId = 0n;
  let zeroMinStockProductId = 0n;
  let expiringBatchId = 0n;

  let requestAId = 0n;
  let requestBId = 0n;
  let requisitionBId = 0n;

  const createdSupplierIds: number[] = [];
  const createdOrderIds: bigint[] = [];
  const createdOrderPaymentIds: bigint[] = [];
  const createdDirectPaymentIds: bigint[] = [];

  // Fecha histórica aislada para probar filtro startDate / endDate inclusivo hasta 23:59:59.999Z
  const isolatedDateStr = '2024-06-15';
  const isolatedLateTimestamp = new Date('2024-06-15T23:59:59.500Z');

  beforeAll(async () => {
    await initRedis();
    adminToken = getAdminAuthToken();
    const decoded = jwt.decode(adminToken) as { id: number };
    adminUserId = decoded.id;

    const dept = await getOrCreateTestDepartment();
    departmentId = dept.id;

    const [firstUnit, firstLoc, firstCurrency] = await Promise.all([
      prisma.unit.findFirst({ orderBy: { id: 'asc' } }),
      prisma.location.findFirst({ orderBy: { id: 'asc' } }),
      prisma.currency.findFirst({ orderBy: { id: 'asc' } }),
    ]);

    if (!firstUnit || !firstLoc || !firstCurrency) {
      throw new Error('Base catalog records (unit/location/currency) missing in test DB');
    }
    unitId = firstUnit.id;
    locationId = firstLoc.id;
    currencyId = firstCurrency.id;

    const category = await prisma.category.create({
      data: {
        name: `Cat Dash Adv ${runId}`,
        code: `CDA-${String(runId).slice(-6)}`,
      },
    });
    categoryId = category.id;

    const passwordHash = await bcrypt.hash('DashAdvPass#123', 10);

    const [userA, userB, userEmpty] = await Promise.all([
      prisma.user.create({
        data: {
          username: `dash_user_a_${runId}`,
          email: `dash_user_a_${runId}@idi.org`,
          passwordHash,
          fullName: 'Solicitante A',
          department: 'Laboratorio A',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          username: `dash_user_b_${runId}`,
          email: `dash_user_b_${runId}@idi.org`,
          passwordHash,
          fullName: 'Solicitante B',
          department: 'Laboratorio B',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          username: `dash_user_empty_${runId}`,
          email: `dash_user_empty_${runId}@idi.org`,
          passwordHash,
          fullName: 'Solicitante Sin Datos',
          department: 'Docencia',
          isActive: true,
        },
      }),
    ]);

    userAId = userA.id;
    userBId = userB.id;
    userEmptyId = userEmpty.id;

    userAToken = signUserToken({
      id: userA.id,
      username: userA.username,
      email: userA.email,
      department: userA.department,
      roles: ['SOLICITANTE'],
    });
    userBToken = signUserToken({
      id: userB.id,
      username: userB.username,
      email: userB.email,
      department: userB.department,
      roles: ['SOLICITANTE'],
    });
    userEmptyToken = signUserToken({
      id: userEmpty.id,
      username: userEmpty.username,
      email: userEmpty.email,
      department: userEmpty.department,
      roles: ['SOLICITANTE'],
    });

    // Producto con stock mínimo > 0 y lote próximo a vencer (10 días)
    const lowStockProduct = await prisma.product.create({
      data: {
        categoryId,
        baseUnitId: unitId,
        name: `Insumo Alerta Dash ${runId}`,
        sku: `DASH-LOW-${runId}`,
        minStockAlert: 50,
        isActive: true,
      },
    });
    lowStockProductId = lowStockProduct.id;

    // Producto con minStockAlert = 0 (sin alerta configurada) y stock 0
    const zeroMinProduct = await prisma.product.create({
      data: {
        categoryId,
        baseUnitId: unitId,
        name: `Insumo Sin Minimo Dash ${runId}`,
        sku: `DASH-ZERO-${runId}`,
        minStockAlert: 0,
        isActive: true,
      },
    });
    zeroMinStockProductId = zeroMinProduct.id;

    const tenDaysFromNow = new Date();
    tenDaysFromNow.setUTCDate(tenDaysFromNow.getUTCDate() + 10);

    const expiringBatch = await prisma.stockBatch.create({
      data: {
        productId: lowStockProductId,
        locationId,
        lotNumber: `LOT-DASH-${runId}`,
        currentQuantity: 5,
        costPrice: 12.5,
        expirationDate: tenDaysFromNow,
        status: BatchStatus.DISPONIBLE,
      },
    });
    expiringBatchId = expiringBatch.id;

    // Solicitudes personales para User A y User B
    const [reqA, reqB, prB] = await Promise.all([
      prisma.request.create({
        data: {
          requestNumber: `REQ-DA-${runId}`,
          userId: userAId,
          status: RequestStatus.APROBADA,
          departmentId,
          justification: 'Prueba aislamiento User A',
          weeklyTokenCycle: `2026-W50-${runId}-A`,
        },
      }),
      prisma.request.create({
        data: {
          requestNumber: `REQ-DB-${runId}`,
          userId: userBId,
          status: RequestStatus.APROBADA,
          departmentId,
          justification: 'Prueba aislamiento User B',
          weeklyTokenCycle: `2026-W50-${runId}-B`,
        },
      }),
      prisma.purchaseRequisition.create({
        data: {
          requisitionNumber: `PR-DB-${runId}`,
          departmentId,
          justification: 'Preorden privada User B',
          status: PurchaseRequisitionStatus.EN_COTIZACION,
          createdById: userBId,
        },
      }),
    ]);

    requestAId = reqA.id;
    requestBId = reqB.id;
    requisitionBId = prB.id;

    // 8 proveedores con deuda activa para verificar que pendingSuppliersWithDebtCount no se trunque a 7
    for (let i = 0; i < 8; i++) {
      const sup = await prisma.supplier.create({
        data: {
          rifOrId: `J-${String(runId).slice(-7)}-${i}`,
          name: `Proveedor Deuda Dash ${runId}-${i}`,
          isActive: true,
        },
      });
      createdSupplierIds.push(sup.id);

      const ord = await prisma.order.create({
        data: {
          orderNumber: `OC-DASH-${runId}-${i}`,
          supplierId: sup.id,
          currency: 'USD',
          currencyId,
          exchangeRate: 75,
          status: OrderStatus.ENVIADA,
          paymentStatus: PaymentStatus.PENDIENTE,
          subtotal: 200,
          taxTotal: 0,
          total: 200,
          totalAmount: 200,
          totalAmountUsd: 200,
          createdById: adminUserId,
        },
      });
      createdOrderIds.push(ord.id);
    }

    // Pago en VED sin amortizedAmountUsd (7500 Bs a tasa 75 = 100 USD, NO 7500 USD)
    const vedPayment = await prisma.orderPayment.create({
      data: {
        orderId: createdOrderIds[0]!,
        currencyId,
        method: 'TRANSFERENCIA',
        transactionCurrency: 'VED',
        exchangeRate: 75,
        amount: 7500,
        amountPaid: 7500,
        amortizedAmountUsd: 0,
        paymentDate: new Date(),
        registeredById: adminUserId,
      },
    });
    createdOrderPaymentIds.push(vedPayment.id);

    // Egreso directo CANCELADA este mes (NO debe sumarse en executiveSection.monthlyDirectPaymentsUsd)
    const cancelledDirectPayment = await prisma.directPayment.create({
      data: {
        serviceOrderNumber: `OS-ANUL-${runId}`,
        status: ServiceOrderStatus.CANCELADA,
        concept: 'Pago cancelado de prueba dashboard',
        beneficiary: 'Beneficiario Cancelado',
        paymentDate: new Date(),
        amountPaid: 9999.99,
        transactionCurrency: 'USD',
        exchangeRate: 1,
        equivalentAmountUsd: 9999.99,
        registeredById: adminUserId,
      },
    });
    createdDirectPaymentIds.push(cancelledDirectPayment.id);

    // Egreso directo PAGADA en fecha histórica aislada al filo del fin de día (23:59:59.500Z)
    const lateDayDirectPayment = await prisma.directPayment.create({
      data: {
        serviceOrderNumber: `OS-LATE-${runId}`,
        status: ServiceOrderStatus.PAGADA,
        concept: 'Pago al filo de medianoche',
        beneficiary: 'Beneficiario Medianoche',
        paymentDate: isolatedLateTimestamp,
        amountPaid: 123.45,
        transactionCurrency: 'USD',
        exchangeRate: 1,
        equivalentAmountUsd: 123.45,
        registeredById: adminUserId,
      },
    });
    createdDirectPaymentIds.push(lateDayDirectPayment.id);

    await DashboardService.invalidateCache();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await DashboardService.invalidateCache();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await DashboardService.invalidateCache();

    if (createdDirectPaymentIds.length > 0) {
      await prisma.directPayment.deleteMany({
        where: { id: { in: createdDirectPaymentIds } },
      });
    }
    if (createdOrderPaymentIds.length > 0) {
      await prisma.orderPayment.deleteMany({
        where: { id: { in: createdOrderPaymentIds } },
      });
    }
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({
        where: { id: { in: createdOrderIds } },
      });
    }
    if (createdSupplierIds.length > 0) {
      await prisma.supplier.deleteMany({
        where: { id: { in: createdSupplierIds } },
      });
    }
    if (requisitionBId) {
      await prisma.purchaseRequisition.deleteMany({ where: { id: requisitionBId } });
    }
    if (requestAId || requestBId) {
      await prisma.request.deleteMany({
        where: { id: { in: [requestAId, requestBId].filter(Boolean) } },
      });
    }
    if (expiringBatchId) {
      await prisma.stockBatch.deleteMany({ where: { id: expiringBatchId } });
    }
    if (lowStockProductId || zeroMinStockProductId) {
      await prisma.product.deleteMany({
        where: { id: { in: [lowStockProductId, zeroMinStockProductId].filter(Boolean) } },
      });
    }
    if (categoryId) {
      await prisma.category.deleteMany({ where: { id: categoryId } });
    }
    const userIds = [userAId, userBId, userEmptyId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }

    await closeRedis();
  });

  // =========================================================================
  // 1. CONCURRENCIA E IDEMPOTENCIA EN ALERTAS (POST /alerts/run-check)
  // =========================================================================
  describe('1. Concurrencia e idempotencia en POST /api/dashboard/alerts/run-check', () => {
    it('1.1 No debe emitir notificaciones duplicadas ante 5 peticiones concurrentes (Promise.all)', async () => {
      const notifySpy = vi.spyOn(RealtimeService, 'notifyRoles').mockImplementation(() => {});

      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(app)
            .post('/api/dashboard/alerts/run-check')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ daysThreshold: 30 })
        )
      );

      for (const res of responses) {
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('SUCCESS');
        expect(res.body.data.inventory.expiringCount).toBeGreaterThanOrEqual(1);
        expect(res.body.data.inventory.lowStockCount).toBeGreaterThanOrEqual(1);
      }

      const inventoryCalls = notifySpy.mock.calls.filter(
        ([, payload]) => payload.title === 'Revisión Automática de Inventario'
      );
      const bcvCalls = notifySpy.mock.calls.filter(
        ([, payload]) => payload.title === 'Recordatorio: Tasa BCV del día pendiente'
      );

      expect(inventoryCalls.length).toBeLessThanOrEqual(1);
      expect(bcvCalls.length).toBeLessThanOrEqual(1);
    });

    it('1.2 Debe responder limpio y sin emitir alertas cuando no existen condiciones activas', async () => {
      vi.spyOn(prisma.stockBatch, 'count').mockResolvedValue(0);
      vi.spyOn(prisma.product, 'findMany').mockResolvedValue([]);
      vi.spyOn(prisma.currencyExchange, 'count').mockResolvedValue(1);
      const notifySpy = vi.spyOn(RealtimeService, 'notifyRoles').mockImplementation(() => {});
      const invalidateSpy = vi
        .spyOn(DashboardService, 'invalidateCache')
        .mockResolvedValue(undefined);

      const res = await request(app)
        .post('/api/dashboard/alerts/run-check')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ daysThreshold: 30 });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('SUCCESS');
      expect(res.body.data.inventory).toMatchObject({
        expiredCount: 0,
        expiringCount: 0,
        lowStockCount: 0,
        daysThreshold: 30,
      });
      expect(res.body.data.exchangeRate.hasTodayRate).toBe(true);
      expect(notifySpy).not.toHaveBeenCalled();
      expect(invalidateSpy).not.toHaveBeenCalled();
    });

    it('1.3 Producto con minStockAlert = 0 no debe generar alerta de stock bajo en warehouseSection ni notifications', async () => {
      vi.spyOn(prisma.product, 'findMany').mockResolvedValue([
        {
          id: zeroMinStockProductId,
          name: `Insumo Sin Minimo Dash ${runId}`,
          sku: `DASH-ZERO-${runId}`,
          minStockAlert: 0,
          category: { name: 'Cat' },
          baseUnit: { abbreviation: 'UND' },
          stockBatches: [],
        } as any,
      ]);

      const almacenToken = getAuthTokenForRoles(['ALMACENISTA']);
      const metricsRes = await request(app)
        .get('/api/dashboard/metrics')
        .set('Authorization', `Bearer ${almacenToken}`);

      expect(metricsRes.status).toBe(200);
      expect(metricsRes.body.data.warehouseSection.lowStockCount).toBe(0);

      const comprasToken = getAuthTokenForRoles(['COMPRAS']);
      const notifRes = await request(app)
        .get('/api/dashboard/notifications')
        .set('Authorization', `Bearer ${comprasToken}`);

      expect(notifRes.status).toBe(200);
      const hasLowStockNotif = notifRes.body.data.some((n: { id: string }) =>
        n.id.startsWith('pur-low-stock-')
      );
      expect(hasLowStockNotif).toBe(false);
    });
  });

  // =========================================================================
  // 2. AISLAMIENTO DE NOTIFICACIONES Y RBAC
  // =========================================================================
  describe('2. Aislamiento de notificaciones y RBAC', () => {
    it('2.1 Debe rechazar con 401 UNAUTHORIZED peticiones sin token o con token inválido', async () => {
      const [m1, n1, a1, m2] = await Promise.all([
        request(app).get('/api/dashboard/metrics'),
        request(app).get('/api/dashboard/notifications'),
        request(app).post('/api/dashboard/alerts/run-check').send({}),
        request(app)
          .get('/api/dashboard/metrics')
          .set('Authorization', 'Bearer token.invalido.aqui'),
      ]);

      expect(m1.status).toBe(401);
      expect(n1.status).toBe(401);
      expect(a1.status).toBe(401);
      expect(m2.status).toBe(401);
    });

    it('2.2 Debe bloquear con 403 FORBIDDEN POST /alerts/run-check para roles sin privilegios administrativos', async () => {
      const forbiddenRoles = [
        'SOLICITANTE',
        'LABORATORIO',
        'ALMACENISTA',
        'COMPRAS',
        'ADMINISTRACION',
      ];

      for (const role of forbiddenRoles) {
        const token = getAuthTokenForRoles([role]);
        const res = await request(app)
          .post('/api/dashboard/alerts/run-check')
          .set('Authorization', `Bearer ${token}`)
          .send({ daysThreshold: 30 });

        expect(res.status, `Role ${role} should receive 403`).toBe(403);
      }

      const coordToken = getAuthTokenForRoles(['COORDINADOR']);
      const coordRes = await request(app)
        .post('/api/dashboard/alerts/run-check')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({ daysThreshold: 30 });
      expect(coordRes.status).toBe(200);
    });

    it('2.3 Debe aislar notificaciones personales entre Usuario A y Usuario B y bloquear alertas de áreas ajenas', async () => {
      const [resA, resB] = await Promise.all([
        request(app)
          .get('/api/dashboard/notifications')
          .set('Authorization', `Bearer ${userAToken}`),
        request(app)
          .get('/api/dashboard/notifications')
          .set('Authorization', `Bearer ${userBToken}`),
      ]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      const idsA: string[] = resA.body.data.map((n: { id: string }) => n.id);
      const idsB: string[] = resB.body.data.map((n: { id: string }) => n.id);

      expect(idsA).toContain(`req-app-${requestAId}`);
      expect(idsA).not.toContain(`req-app-${requestBId}`);
      expect(idsA).not.toContain(`my-pre-${requisitionBId}-EN_COTIZACION`);
      expect(
        idsA.some((id) =>
          /^(pre-buy-|ord-rec-|pur-low-stock-|req-new-|req-disp-|ord-inc-|alm-|fin-)/.test(id)
        )
      ).toBe(false);

      expect(idsB).toContain(`req-app-${requestBId}`);
      expect(idsB).toContain(`my-pre-${requisitionBId}-EN_COTIZACION`);
      expect(idsB).not.toContain(`req-app-${requestAId}`);

      // excludeIds de Usuario A solo filtra su propia vista
      const resAFiltered = await request(app)
        .get(`/api/dashboard/notifications?excludeIds=req-app-${requestAId}`)
        .set('Authorization', `Bearer ${userAToken}`);
      expect(resAFiltered.status).toBe(200);
      expect(
        resAFiltered.body.data.map((n: { id: string }) => n.id)
      ).not.toContain(`req-app-${requestAId}`);
    });

    it('2.4 Debe ocultar métricas financieras restringidas (paymentsSection y executiveSection) a roles no financieros', async () => {
      const solRes = await request(app)
        .get('/api/dashboard/metrics')
        .set('Authorization', `Bearer ${userAToken}`);
      expect(solRes.status).toBe(200);
      expect(solRes.body.data.userSection).toBeDefined();
      expect(solRes.body.data.warehouseSection).toBeUndefined();
      expect(solRes.body.data.purchasingSection).toBeUndefined();
      expect(solRes.body.data.paymentsSection).toBeUndefined();
      expect(solRes.body.data.executiveSection).toBeUndefined();

      const almRes = await request(app)
        .get('/api/dashboard/metrics')
        .set('Authorization', `Bearer ${getAuthTokenForRoles(['ALMACENISTA'])}`);
      expect(almRes.status).toBe(200);
      expect(almRes.body.data.warehouseSection).toBeDefined();
      expect(almRes.body.data.paymentsSection).toBeUndefined();
      expect(almRes.body.data.executiveSection).toBeUndefined();

      // COMPRAS solo debe ver purchasingSection, NO tesorería/pagos ni dirección ejecutiva
      const comprasRes = await request(app)
        .get('/api/dashboard/metrics')
        .set('Authorization', `Bearer ${getAuthTokenForRoles(['COMPRAS'])}`);
      expect(comprasRes.status).toBe(200);
      expect(comprasRes.body.data.purchasingSection).toBeDefined();
      expect(comprasRes.body.data.paymentsSection).toBeUndefined();
      expect(comprasRes.body.data.executiveSection).toBeUndefined();
    });
  });

  // =========================================================================
  // 3. MÉTRICAS CON DATOS VACÍOS, PRECISIÓN FINANCIERA Y FILTROS DE FECHA
  // =========================================================================
  describe('3. Métricas con datos vacíos, precisión financiera y límites de fecha', () => {
    it('3.1 Usuario solicitante sin registros y escenario sin tasa BCV ni lotes no deben devolver NaN/Infinity/500', async () => {
      const emptyUserRes = await request(app)
        .get('/api/dashboard/metrics')
        .set('Authorization', `Bearer ${userEmptyToken}`);

      expect(emptyUserRes.status).toBe(200);
      expect(emptyUserRes.body.data.userSection.totalMyRequests).toBe(0);
      expect(emptyUserRes.body.data.userSection.recentRequests).toEqual([]);
      assertNoInvalidNumbers(emptyUserRes.body.data);

      // Simular BD completamente vacía (sin tasa BCV, sin lotes, sin órdenes, sin pagos)
      vi.spyOn(prisma.currency, 'findMany').mockResolvedValue([]);
      vi.spyOn(prisma.stockBatch, 'findMany').mockResolvedValue([]);
      vi.spyOn(prisma.order, 'findMany').mockResolvedValue([]);
      vi.spyOn(prisma.directPayment, 'findMany').mockResolvedValue([]);
      vi.spyOn(prisma.orderPayment, 'findMany').mockResolvedValue([]);
      vi.spyOn(prisma.category, 'findMany').mockResolvedValue([
        { id: 999, name: 'Vacía', code: 'VAC', products: [] } as any,
      ]);
      vi.spyOn(prisma.department, 'findMany').mockResolvedValue([]);
      vi.spyOn(prisma.request, 'groupBy').mockResolvedValue([] as any);

      const emptyAdminRes = await request(app)
        .get('/api/dashboard/metrics')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(emptyAdminRes.status).toBe(200);
      expect(emptyAdminRes.body.data.executiveSection.totalInventoryValueUsd).toBe(0);
      expect(emptyAdminRes.body.data.executiveSection.categoryValuation[0]?.percentage).toBe(0);
      expect(emptyAdminRes.body.data.executiveSection.bcvRate).toBeGreaterThan(0);
      assertNoInvalidNumbers(emptyAdminRes.body.data);
    });

    it('3.2 Precisión financiera: excluir pagos directos ANULADA en executiveSection, convertir VED a USD y no truncar conteo de deudores', async () => {
      const res = await request(app)
        .get('/api/dashboard/metrics')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const { paymentsSection, executiveSection } = res.body.data;

      // 3.2.a: executiveSection.monthlyDirectPaymentsUsd no debe incluir egresos ANULADA (9999.99)
      expect(executiveSection.monthlyDirectPaymentsUsd).toBe(
        paymentsSection.directPaymentsMonthUsd
      );

      // 3.2.b: El pago en VED (7500 Bs / tasa 75 = 100 USD) no debe sumarse como 7500 USD
      expect(paymentsSection.paidOrdersMonthUsd).toBeLessThan(7000);
      expect(executiveSection.monthlyOrderPaymentsUsd).toBeLessThan(7000);

      // 3.2.c: Creamos 8 proveedores con deuda; el conteo real debe ser >= 8 (no truncado a 7)
      expect(paymentsSection.pendingSuppliersWithDebtCount).toBeGreaterThanOrEqual(8);
    });

    it('3.3 Filtros de fecha en GET /metrics: rechazar rango invertido y respetar endDate inclusivo hasta 23:59:59.999Z', async () => {
      const invertedRes = await request(app)
        .get('/api/dashboard/metrics?startDate=2025-12-31&endDate=2025-01-01')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(invertedRes.status).toBe(400);
      expect(invertedRes.body.status).toBe('VALIDATION_ERROR');

      const invalidDateRes = await request(app)
        .get('/api/dashboard/metrics?startDate=fecha-invalida')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(invalidDateRes.status).toBe(400);
      expect(invalidDateRes.body.status).toBe('VALIDATION_ERROR');

      // Mismo día startDate=endDate=2024-06-15 debe incluir pago a las 23:59:59.500Z (123.45 USD)
      const sameDayRes = await request(app)
        .get(`/api/dashboard/metrics?startDate=${isolatedDateStr}&endDate=${isolatedDateStr}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(sameDayRes.status).toBe(200);
      expect(sameDayRes.body.data.paymentsSection.directPaymentsMonthUsd).toBe(123.45);
      expect(sameDayRes.body.data.executiveSection.monthlyDirectPaymentsUsd).toBe(123.45);
    });
  });

  // =========================================================================
  // 4. PAGINACIÓN, VALIDACIÓN ESTRICTA (.strict()) Y MANEJO DE ERRORES
  // =========================================================================
  describe('4. Paginación, validación estricta y manejo de errores', () => {
    it('4.1 POST /alerts/run-check debe rechazar daysThreshold inválido y campos extra con 400 VALIDATION_ERROR', async () => {
      const invalidPayloads = [
        { daysThreshold: 0 },
        { daysThreshold: -5 },
        { daysThreshold: 366 },
        { daysThreshold: 100000 },
        { daysThreshold: 15.5 },
        { daysThreshold: 'abc' },
        { daysThreshold: 30, force: true },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .post('/api/dashboard/alerts/run-check')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);

        expect(res.status, `Payload ${JSON.stringify(payload)} must return 400`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('4.2 GET /notifications debe validar limit/page/excludeIds, rechazar params extra y soportar paginación', async () => {
      const invalidQueries = [
        'limit=0',
        'limit=-1',
        'limit=100000',
        'page=0',
        'page=abc',
        'foo=bar',
        'excludeIds=a&excludeIds=b',
      ];

      for (const qs of invalidQueries) {
        const res = await request(app)
          .get(`/api/dashboard/notifications?${qs}`)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status, `Query ?${qs} must return 400`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      // Paginación válida y compatibilidad con cache-buster _t
      const paginatedRes = await request(app)
        .get('/api/dashboard/notifications?limit=1&page=1&_t=1700000000')
        .set('Authorization', `Bearer ${userBToken}`);
      expect(paginatedRes.status).toBe(200);
      expect(Array.isArray(paginatedRes.body.data)).toBe(true);
      expect(paginatedRes.body.data.length).toBeLessThanOrEqual(1);
    });

    it('4.3 GET /metrics debe rechazar query params desconocidos (.strict()) y permitir _t', async () => {
      const extraParamRes = await request(app)
        .get('/api/dashboard/metrics?foo=bar')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(extraParamRes.status).toBe(400);
      expect(extraParamRes.body.status).toBe('VALIDATION_ERROR');

      const cacheBusterRes = await request(app)
        .get('/api/dashboard/metrics?_t=1700000000')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(cacheBusterRes.status).toBe(200);
    });

    it('4.4 Subrutas inexistentes bajo /api/dashboard deben responder 404 sin filtrar 500 ni P2025', async () => {
      const [res1, res2] = await Promise.all([
        request(app)
          .get('/api/dashboard/notifications/99999999')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .patch('/api/dashboard/notifications/not-a-valid-id/read')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      expect(res1.status).toBe(404);
      expect(res2.status).toBe(404);
    });
  });
});
