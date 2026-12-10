import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import {
  OrderStatus,
  PaymentOrderSourceType,
  PaymentOrderStatus,
  PaymentStatus,
  ReceptionStatus,
  ServiceOrderStatus,
} from '@prisma/client';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signToken(userId: number, roles: string[]) {
  return jwt.sign(
    {
      id: userId,
      username: 'treasury_adv_tester',
      email: 'treasury_adv_tester@idi.ucv.ve',
      department: 'Tesorería',
      roles,
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Adversarial Suite: Módulo /api/treasury (Blindaje completo)', () => {
  const RATE_DATE = '2026-11-28';
  const FRACTIONAL_RATE_DATE = '2026-11-29';
  const NO_RATE_DATE = '2025-01-04';
  const ONLY_USD_RATE_DATE = '2026-11-30';
  const ts = String(Date.now()).slice(-6);

  let testUserId: number;
  let adminToken: string;
  let adminRoleToken: string;
  let comprasToken: string;
  let coordToken: string;
  let labToken: string;

  let usdCurrencyId: number;
  let vesCurrencyId: number;
  let eurCurrencyId: number;
  let supplierId: number;

  let usdAccountId: number;
  let vesAccountId: number;
  let eurAccountId: number;
  let inactiveAccountId: number;

  let orderCounter = 0;

  async function createPurchaseOrder(opts?: {
    currency?: 'USD' | 'VED' | 'EUR';
    total?: number;
    status?: OrderStatus;
    paymentStatus?: PaymentStatus;
  }) {
    orderCounter += 1;
    const currency = opts?.currency ?? 'USD';
    const total = opts?.total ?? 100;
    const currencyId =
      currency === 'VED'
        ? vesCurrencyId
        : currency === 'EUR'
          ? eurCurrencyId
          : usdCurrencyId;

    return prisma.order.create({
      data: {
        orderNumber: `ORD-ADV-${ts}-${orderCounter}`,
        supplierId,
        currency,
        currencyId,
        exchangeRate: currency === 'VED' ? 80 : 1,
        status: opts?.status ?? OrderStatus.ENVIADA,
        paymentStatus: opts?.paymentStatus ?? PaymentStatus.PENDIENTE,
        receptionStatus: ReceptionStatus.PENDIENTE,
        subtotal: total,
        taxTotal: 0,
        total,
        exemptAmount: total,
        totalAmount: total,
        totalAmountUsd: currency === 'USD' ? total : 0,
        totalAmountBs: currency === 'VED' ? total : 0,
        createdById: testUserId,
      },
    });
  }

  async function createServiceOrder(opts?: {
    currency?: 'USD' | 'VED' | 'EUR';
    amount?: number;
    status?: ServiceOrderStatus;
  }) {
    orderCounter += 1;
    const currency = opts?.currency ?? 'USD';
    const amount = opts?.amount ?? 100;

    return prisma.directPayment.create({
      data: {
        serviceOrderNumber: `OS-ADV-${ts}-${orderCounter}`,
        status: opts?.status ?? ServiceOrderStatus.APROBADA,
        concept: `Servicio adversarial #${orderCounter}`,
        beneficiary: `Proveedor Adv ${ts}`,
        supplierId,
        amountPaid: amount,
        transactionCurrency: currency,
        exchangeRate: 1,
        equivalentAmountUsd: amount,
        registeredById: testUserId,
        approvedByUserId: testUserId,
        approvedAt: new Date(),
      },
    });
  }

  async function createAndApprovePoFromOrder(opts?: {
    currency?: 'USD' | 'VED' | 'EUR';
    total?: number;
  }) {
    const order = await createPurchaseOrder(opts);
    const createRes = await request(app)
      .post('/api/treasury/payment-orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        sourceType: 'PURCHASE_ORDER',
        purchaseOrderId: order.id.toString(),
      });
    expect(createRes.status).toBe(201);
    const poId = String(createRes.body.data.id);

    const approveRes = await request(app)
      .post(`/api/treasury/payment-orders/${poId}/approve`)
      .set('Authorization', `Bearer ${adminRoleToken}`)
      .send({});
    expect(approveRes.status).toBe(200);

    return { order, poId };
  }

  beforeAll(async () => {
    const existingUser = await prisma.user.findFirst();
    if (existingUser) {
      testUserId = existingUser.id;
    } else {
      const created = await prisma.user.create({
        data: {
          username: `treasury_adv_${ts}`,
          email: `treasury_adv_${ts}@idi.ucv.ve`,
          fullName: 'Tester Adversarial Tesorería',
          passwordHash: 'fakehash',
          department: 'Tesorería',
        },
      });
      testUserId = created.id;
    }

    adminToken = signToken(testUserId, ['ADMINISTRADOR']);
    adminRoleToken = signToken(testUserId, ['ADMINISTRACION']);
    comprasToken = signToken(testUserId, ['COMPRAS']);
    coordToken = signToken(testUserId, ['COORDINADOR']);
    labToken = signToken(testUserId, ['LABORATORIO']);

    const usdCurr =
      (await prisma.currency.findFirst({ where: { code: 'USD' } })) ||
      (await prisma.currency.create({
        data: { code: 'USD', name: 'Dólar', symbol: '$', isDefault: true },
      }));
    usdCurrencyId = usdCurr.id;

    const vesCurr =
      (await prisma.currency.findFirst({ where: { code: { in: ['VES', 'VED'] } } })) ||
      (await prisma.currency.create({
        data: { code: 'VES', name: 'Bolívar Digital', symbol: 'Bs.', isDefault: false },
      }));
    vesCurrencyId = vesCurr.id;

    const eurCurr =
      (await prisma.currency.findFirst({ where: { code: 'EUR' } })) ||
      (await prisma.currency.create({
        data: { code: 'EUR', name: 'Euro', symbol: '€', isDefault: false },
      }));
    eurCurrencyId = eurCurr.id;

    // Limpiar fechas de prueba para evitar contaminación entre corridas
    await prisma.currencyExchange.deleteMany({
      where: {
        effectiveDate: {
          in: [
            new Date(`${NO_RATE_DATE}T00:00:00.000Z`),
            new Date(`${RATE_DATE}T00:00:00.000Z`),
            new Date(`${FRACTIONAL_RATE_DATE}T00:00:00.000Z`),
            new Date(`${ONLY_USD_RATE_DATE}T00:00:00.000Z`),
          ],
        },
      },
    });

    // Tasas exactas: RATE_DATE -> USD=80.00, EUR=88.00
    await prisma.currencyExchange.createMany({
      data: [
        {
          currencyId: vesCurrencyId,
          rate: 80.0,
          effectiveDate: new Date(`${RATE_DATE}T00:00:00.000Z`),
          createdById: testUserId,
        },
        {
          currencyId: eurCurrencyId,
          rate: 88.0,
          effectiveDate: new Date(`${RATE_DATE}T00:00:00.000Z`),
          createdById: testUserId,
        },
        // FRACTIONAL_RATE_DATE -> USD=78.4567, EUR=85.1234
        {
          currencyId: vesCurrencyId,
          rate: 78.4567,
          effectiveDate: new Date(`${FRACTIONAL_RATE_DATE}T00:00:00.000Z`),
          createdById: testUserId,
        },
        {
          currencyId: eurCurrencyId,
          rate: 85.1234,
          effectiveDate: new Date(`${FRACTIONAL_RATE_DATE}T00:00:00.000Z`),
          createdById: testUserId,
        },
        // ONLY_USD_RATE_DATE -> solo tasa USD (sin EUR)
        {
          currencyId: vesCurrencyId,
          rate: 80.0,
          effectiveDate: new Date(`${ONLY_USD_RATE_DATE}T00:00:00.000Z`),
          createdById: testUserId,
        },
      ],
    });

    const supplier = await prisma.supplier.create({
      data: {
        rifOrId: `J-77${ts}-9`,
        name: `Proveedor Adversarial ${ts}`,
      },
    });
    supplierId = supplier.id;

    const accUsd = await prisma.bankAccount.create({
      data: {
        bankName: `Banco USD Adv ${ts}`,
        accountNumber: `USD-ADV-${ts}`,
        type: 'DIVISAS',
        currency: 'USD',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: true,
      },
    });
    usdAccountId = accUsd.id;

    const accVes = await prisma.bankAccount.create({
      data: {
        bankName: `Banco VED Adv ${ts}`,
        accountNumber: `01020099${ts}`,
        type: 'CORRIENTE',
        currency: 'VED',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: true,
      },
    });
    vesAccountId = accVes.id;

    const accEur = await prisma.bankAccount.create({
      data: {
        bankName: `Banco EUR Adv ${ts}`,
        accountNumber: `EUR-ADV-${ts}`,
        type: 'DIVISAS',
        currency: 'EUR',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: true,
      },
    });
    eurAccountId = accEur.id;

    const accInactive = await prisma.bankAccount.create({
      data: {
        bankName: `Banco Inactivo Adv ${ts}`,
        accountNumber: `INACT-${ts}`,
        type: 'CORRIENTE',
        currency: 'USD',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: false,
      },
    });
    inactiveAccountId = accInactive.id;
  });

  afterAll(async () => {
    await closeRedis();
  });

  // =========================================================================
  // BLOQUE 1: Máquina de Estados (Órdenes de Pago y Liquidaciones)
  // =========================================================================
  describe('Bloque 1: Máquina de estados de órdenes de pago y liquidaciones', () => {
    it('debe rechazar crear Orden de Pago contra OC en BORRADOR, CANCELADA, PAGADO o EXONERADO', async () => {
      const ocDraft = await createPurchaseOrder({ status: OrderStatus.BORRADOR });
      const ocCancelled = await createPurchaseOrder({ status: OrderStatus.CANCELADA });
      const ocPaid = await createPurchaseOrder({ paymentStatus: PaymentStatus.PAGADO });
      const ocExempt = await createPurchaseOrder({
        paymentStatus: PaymentStatus.EXONERADO,
      });

      for (const badOrder of [ocDraft, ocCancelled, ocPaid, ocExempt]) {
        const res = await request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'PURCHASE_ORDER',
            purchaseOrderId: badOrder.id.toString(),
          });
        expect(res.status).toBe(400);
      }
    });

    it('debe rechazar crear Orden de Pago contra OS no APROBADA y rechazar duplicar OP activa', async () => {
      const osDraft = await createServiceOrder({ status: ServiceOrderStatus.BORRADOR });
      const osPaid = await createServiceOrder({ status: ServiceOrderStatus.PAGADA });
      const osCancelled = await createServiceOrder({
        status: ServiceOrderStatus.CANCELADA,
      });

      for (const badOs of [osDraft, osPaid, osCancelled]) {
        const res = await request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'SERVICE_ORDER',
            serviceOrderId: badOs.id.toString(),
          });
        expect(res.status).toBe(400);
      }

      // Duplicar OP activa sobre la misma OC -> 409 CONFLICT
      const validOrder = await createPurchaseOrder();
      const first = await request(app)
        .post('/api/treasury/payment-orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceType: 'PURCHASE_ORDER',
          purchaseOrderId: validOrder.id.toString(),
        });
      expect(first.status).toBe(201);

      const dup = await request(app)
        .post('/api/treasury/payment-orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceType: 'PURCHASE_ORDER',
          purchaseOrderId: validOrder.id.toString(),
        });
      expect(dup.status).toBe(409);
    });

    it('debe bloquear liquidación en OP BORRADOR, PENDIENTE_APROBACION, RECHAZADA, ANULADA y PAGADA', async () => {
      const order = await createPurchaseOrder({ total: 100 });
      // Crear OP directamente en BORRADOR para probar el estado BORRADOR de forma explícita
      const poDraft = await prisma.paymentOrder.create({
        data: {
          paymentOrderNumber: `OP-ADV-DRAFT-${ts}`,
          sourceType: PaymentOrderSourceType.PURCHASE_ORDER,
          purchaseOrderId: order.id,
          supplierId,
          beneficiaryName: 'Proveedor Draft',
          concept: 'Prueba borrador',
          debtCurrency: 'USD',
          totalDebtAmount: 100,
          paidAmount: 0,
          remainingBalance: 100,
          status: PaymentOrderStatus.BORRADOR,
          createdById: testUserId,
        },
      });

      const payPayload = {
        paymentDate: RATE_DATE,
        confirmImmediately: true,
        lines: [{ sourceAccountId: usdAccountId, amountPaid: 50 }],
      };

      // 1. BORRADOR -> 400
      const payDraft = await request(app)
        .post(`/api/treasury/payment-orders/${poDraft.id}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send(payPayload);
      expect(payDraft.status).toBe(400);

      // 2. Cancelar OP en BORRADOR -> ANULADA, intentar pagar -> 400
      const cancelDraft = await request(app)
        .post(`/api/treasury/payment-orders/${poDraft.id}/cancel`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({ reason: 'Anulación de prueba' });
      expect(cancelDraft.status).toBe(200);
      expect(cancelDraft.body.data.status).toBe('ANULADA');

      const payCancelled = await request(app)
        .post(`/api/treasury/payment-orders/${poDraft.id}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send(payPayload);
      expect(payCancelled.status).toBe(400);

      // Intentar anular de nuevo o aprobar una ANULADA -> 400
      const cancelAgain = await request(app)
        .post(`/api/treasury/payment-orders/${poDraft.id}/cancel`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({});
      expect(cancelAgain.status).toBe(400);

      const approveCancelled = await request(app)
        .post(`/api/treasury/payment-orders/${poDraft.id}/approve`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({});
      expect(approveCancelled.status).toBe(400);

      // 3. Flujo PENDIENTE -> RECHAZADA -> APROBADA -> PAGADA
      const order2 = await createPurchaseOrder({ total: 100 });
      const createRes = await request(app)
        .post('/api/treasury/payment-orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceType: 'PURCHASE_ORDER',
          purchaseOrderId: order2.id.toString(),
        });
      const poId = String(createRes.body.data.id);

      // Reject con motivo corto (< 5 chars) -> 400
      const shortReject = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/reject`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({ reason: 'abc' });
      expect(shortReject.status).toBe(400);

      // Resubmit estando en PENDIENTE_APROBACION -> 400
      const badResubmit = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/resubmit`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({});
      expect(badResubmit.status).toBe(400);

      // Reject válido -> RECHAZADA
      const rejectRes = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/reject`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({ reason: 'Falta factura fiscal adjunta' });
      expect(rejectRes.status).toBe(200);

      // Aprobar estando RECHAZADA -> 400
      const approveRejected = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/approve`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({});
      expect(approveRejected.status).toBe(400);

      // Pagar estando RECHAZADA -> 400
      const payRejected = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send(payPayload);
      expect(payRejected.status).toBe(400);

      // Resubmit -> Approve -> Liquidar completa -> PAGADA
      await request(app)
        .post(`/api/treasury/payment-orders/${poId}/resubmit`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({});
      await request(app)
        .post(`/api/treasury/payment-orders/${poId}/approve`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({});

      // Aprobar una ya APROBADA -> 400
      const approveTwice = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/approve`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({});
      expect(approveTwice.status).toBe(400);

      // Rechazar una ya APROBADA -> 400
      const rejectApproved = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/reject`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({ reason: 'Intento tardío de rechazo' });
      expect(rejectApproved.status).toBe(400);

      // Liquidar 100%
      const fullPay = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 100 }],
        });
      expect(fullPay.status).toBe(201);
      expect(fullPay.body.data.paymentOrder.status).toBe('PAGADA');

      // Intentar pagar de nuevo sobre OP PAGADA -> 400
      const payAgain = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send(payPayload);
      expect(payAgain.status).toBe(400);

      // Intentar anular OP PAGADA -> 400
      const cancelPaid = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/cancel`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({ reason: 'Intento de anular pagada' });
      expect(cancelPaid.status).toBe(400);
    });

    it('debe bloquear anular OP PAGADA_PARCIALMENTE y bloquear confirmar/anular pagos ya CONFIRMADO o ANULADO', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      // Crear dos borradores: uno se confirma ($40), el otro se anula ($30)
      const draft1 = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 40 }],
        });
      expect(draft1.status).toBe(201);
      const p1Id = String(draft1.body.data.payment.id);

      const draft2 = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 30 }],
        });
      expect(draft2.status).toBe(201);
      const p2Id = String(draft2.body.data.payment.id);

      // Confirmar p1 -> CONFIRMADO, OP pasa a PAGADA_PARCIALMENTE
      const confirm1 = await request(app)
        .post(`/api/treasury/payments/${p1Id}/confirm`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(confirm1.status).toBe(200);

      // Confirmar p1 de nuevo -> 400
      const confirm1Again = await request(app)
        .post(`/api/treasury/payments/${p1Id}/confirm`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(confirm1Again.status).toBe(400);

      // Anular p1 ya CONFIRMADO -> 400
      const voidConfirmed = await request(app)
        .post(`/api/treasury/payments/${p1Id}/void`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(voidConfirmed.status).toBe(400);

      // Anular OP PAGADA_PARCIALMENTE -> 400
      const cancelPartialPo = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/cancel`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({ reason: 'Intento de anular OP con abono confirmado' });
      expect(cancelPartialPo.status).toBe(400);

      // Anular borrador p2 -> ANULADO
      const void2 = await request(app)
        .post(`/api/treasury/payments/${p2Id}/void`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(void2.status).toBe(200);

      // Anular p2 de nuevo -> 400
      const void2Again = await request(app)
        .post(`/api/treasury/payments/${p2Id}/void`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(void2Again.status).toBe(400);

      // Confirmar p2 ya ANULADO -> 400
      const confirmVoided = await request(app)
        .post(`/api/treasury/payments/${p2Id}/confirm`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(confirmVoided.status).toBe(400);
    });

    it('al anular una OP APROBADA de Orden de Servicio sin pagos confirmados, debe anular borradores y revertir la OS a APROBADA', async () => {
      const svc = await createServiceOrder({ amount: 150 });

      const createPo = await request(app)
        .post('/api/treasury/payment-orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceType: 'SERVICE_ORDER',
          serviceOrderId: svc.id.toString(),
        });
      expect(createPo.status).toBe(201);
      const poId = String(createPo.body.data.id);

      const approvePo = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/approve`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({});
      expect(approvePo.status).toBe(200);

      // Crear un borrador de pago
      const draftRes = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 50 }],
        });
      expect(draftRes.status).toBe(201);
      const staleDraftId = String(draftRes.body.data.payment.id);

      // Anular la OP
      const cancelRes = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/cancel`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({ reason: 'Corrección de monto en servicio' });
      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.data.status).toBe('ANULADA');

      // El borrador debe haber quedado ANULADO y no se puede confirmar
      const confirmStale = await request(app)
        .post(`/api/treasury/payments/${staleDraftId}/confirm`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(confirmStale.status).toBe(400);

      // La OS debe volver a APROBADA con paymentOrderNumber = null y permitir nueva OP
      const svcAfter = await prisma.directPayment.findUnique({ where: { id: svc.id } });
      expect(svcAfter?.status).toBe(ServiceOrderStatus.APROBADA);
      expect(svcAfter?.paymentOrderNumber).toBeNull();

      const recreatePo = await request(app)
        .post('/api/treasury/payment-orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceType: 'SERVICE_ORDER',
          serviceOrderId: svc.id.toString(),
        });
      expect(recreatePo.status).toBe(201);
    });
  });

  // =========================================================================
  // BLOQUE 2: Cuentas por Pagar y Cálculos Multimoneda (USD, VED, EUR + BCV)
  // =========================================================================
  describe('Bloque 2: Cuentas por pagar y cálculos multimoneda', () => {
    it('debe rechazar montos en 0, negativos, > 2 decimales, extremos, lines vacío y equivalentes que redondean a 0.00', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      const invalidPayloads = [
        // lines vacío
        { paymentDate: RATE_DATE, confirmImmediately: true, lines: [] },
        // monto 0
        {
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 0 }],
        },
        // monto negativo
        {
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: -25 }],
        },
        // más de 2 decimales
        {
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 10.999 }],
        },
        // fuera de rango Decimal(18,2)
        {
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 1e16 }],
        },
        // string en lugar de number
        {
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: '50' }],
        },
        // fecha calendario inexistente (2026-02-30)
        {
          paymentDate: '2026-02-30',
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
        },
        // fecha año no bisiesto (2025-02-29)
        {
          paymentDate: '2025-02-29',
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
        },
        // fecha con sufijo basura
        {
          paymentDate: `${RATE_DATE}GARBAGE`,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send(payload);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      // Monto diminuto en VED (Bs. 0.10 / 80.00 = $0.00125 -> redondea a $0.00) -> rechazado
      const tinyVes = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: vesAccountId, amountPaid: 0.1 }],
        });
      expect(tinyVes.status).toBe(400);
      expect(tinyVes.body.message).toMatch(/0\.00/);
    });

    it('debe impedir sobrepago por 0.01 en pago simple o suma de pago mixto (split) y preservar saldo', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      // Pago simple por 100.01 -> 400
      const overSingle = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 100.01 }],
        });
      expect(overSingle.status).toBe(400);
      expect(overSingle.body.message).toMatch(/supera el saldo pendiente/i);

      // Pago mixto: $60 USD + Bs. 3200.80 (= $40.01 @ 80) = $100.01 > $100.00 -> 400
      const overSplit = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [
            { sourceAccountId: usdAccountId, amountPaid: 60 },
            { sourceAccountId: vesAccountId, amountPaid: 3200.8 },
          ],
        });
      expect(overSplit.status).toBe(400);
      expect(overSplit.body.message).toMatch(/supera el saldo pendiente/i);

      // Verificar que el saldo quedó intacto en 100
      const poCheck = await prisma.paymentOrder.findUnique({
        where: { id: BigInt(poId) },
      });
      expect(Number(poCheck?.remainingBalance)).toBe(100);
      expect(Number(poCheck?.paidAmount)).toBe(0);
    });

    it('debe convertir correctamente con tasas BCV fraccionales (4 decimales) y soportar matriz completa USD/VED/EUR', async () => {
      // 1. Deuda VED (Bs. 7845.67) pagada en USD ($100.00 @ 78.4567) -> exacto 7845.67
      const { poId: poVedId } = await createAndApprovePoFromOrder({
        currency: 'VED',
        total: 7845.67,
      });
      const payVedWithUsd = await request(app)
        .post(`/api/treasury/payment-orders/${poVedId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: FRACTIONAL_RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 100 }],
        });
      expect(payVedWithUsd.status).toBe(201);
      expect(payVedWithUsd.body.data.paymentOrder.status).toBe('PAGADA');
      expect(Number(payVedWithUsd.body.data.paymentOrder.remainingBalance)).toBe(0);
      expect(Number(payVedWithUsd.body.data.payment.lines[0].equivalentDebtAmount)).toBe(
        7845.67
      );
      expect(Number(payVedWithUsd.body.data.payment.lines[0].exchangeRateValue)).toBe(
        78.4567
      );

      // 2. Deuda EUR (€100.00) pagada en VED (Bs. 8800.00 @ EUR=88.00) -> exacto €100.00
      const { poId: poEurId } = await createAndApprovePoFromOrder({
        currency: 'EUR',
        total: 100,
      });
      const payEurWithVes = await request(app)
        .post(`/api/treasury/payment-orders/${poEurId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: vesAccountId, amountPaid: 8800 }],
        });
      expect(payEurWithVes.status).toBe(201);
      expect(payEurWithVes.body.data.paymentOrder.status).toBe('PAGADA');
      expect(Number(payEurWithVes.body.data.payment.lines[0].equivalentDebtAmount)).toBe(
        100
      );

      // 3. Cruce triangular: Deuda USD ($110.00) pagada en EUR (€100.00 @ EUR=88, USD=80 -> 100*88/80 = $110.00)
      const { poId: poCrossUsdId } = await createAndApprovePoFromOrder({
        currency: 'USD',
        total: 110,
      });
      // En fecha donde falta tasa EUR (ONLY_USD_RATE_DATE) -> debe rechazar (400)
      const missingEurCross = await request(app)
        .post(`/api/treasury/payment-orders/${poCrossUsdId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: ONLY_USD_RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: eurAccountId, amountPaid: 100 }],
        });
      expect(missingEurCross.status).toBe(400);
      expect(missingEurCross.body.message).toMatch(/EUR/i);

      // En RATE_DATE con ambas tasas -> liquida exacto $110.00
      const okCross = await request(app)
        .post(`/api/treasury/payment-orders/${poCrossUsdId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: eurAccountId, amountPaid: 100 }],
        });
      expect(okCross.status).toBe(201);
      expect(okCross.body.data.paymentOrder.status).toBe('PAGADA');
      expect(Number(okCross.body.data.payment.lines[0].equivalentDebtAmount)).toBe(110);
      expect(Number(okCross.body.data.payment.lines[0].exchangeRateValue)).toBe(1.1);

      // 4. Misma moneda (USD -> USD) en fecha SIN tasa BCV -> debe permitirse con tasa 1.0000
      const { poId: poSameCurrId } = await createAndApprovePoFromOrder({
        currency: 'USD',
        total: 50,
      });
      const sameCurrNoRate = await request(app)
        .post(`/api/treasury/payment-orders/${poSameCurrId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: NO_RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 50 }],
        });
      expect(sameCurrNoRate.status).toBe(201);
      expect(Number(sameCurrNoRate.body.data.payment.lines[0].exchangeRateValue)).toBe(1);
    });
  });

  // =========================================================================
  // BLOQUE 3: Integridad con Cuentas Bancarias y Maestros
  // =========================================================================
  describe('Bloque 3: Integridad con cuentas bancarias y maestros', () => {
    it('debe rechazar cuenta bancaria inexistente, inactiva o método de pago fuera de catálogo', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      // 1. Cuenta inexistente (999999) -> 400 sin fuga P2003 ni 500
      const missingAcc = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: 999999, amountPaid: 50 }],
        });
      expect(missingAcc.status).toBe(400);
      expect(missingAcc.body.message).toMatch(/no existe o está inactiva/i);

      // 2. Cuenta inactiva -> 400
      const inactiveAcc = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [{ sourceAccountId: inactiveAccountId, amountPaid: 50 }],
        });
      expect(inactiveAcc.status).toBe(400);
      expect(inactiveAcc.body.message).toMatch(/no existe o está inactiva/i);

      // 3. Método de pago arbitrario fuera de catálogo -> 400 VALIDATION_ERROR
      const badMethod = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [
            {
              sourceAccountId: usdAccountId,
              paymentMethod: 'CRYPTO_HACK',
              amountPaid: 50,
            },
          ],
        });
      expect(badMethod.status).toBe(400);
      expect(badMethod.body.status).toBe('VALIDATION_ERROR');
    });

    it('TOCTOU: debe bloquear confirmación de borrador si la cuenta bancaria fue desactivada después de crearlo', async () => {
      const tempAcc = await prisma.bankAccount.create({
        data: {
          bankName: `Banco Temporal TOCTOU ${ts}`,
          accountNumber: `TOCTOU-${ts}`,
          type: 'DIVISAS',
          currency: 'USD',
          holderName: 'IDI',
          holderId: 'J-30710739-1',
          isActive: true,
        },
      });

      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      // Crear borrador mientras la cuenta está activa
      const draftRes = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: tempAcc.id, amountPaid: 50 }],
        });
      expect(draftRes.status).toBe(201);
      const paymentId = String(draftRes.body.data.payment.id);

      // Desactivar la cuenta antes de confirmar
      await prisma.bankAccount.update({
        where: { id: tempAcc.id },
        data: { isActive: false },
      });

      // Intentar confirmar -> debe fallar (400) y no generar movimientos
      const confirmRes = await request(app)
        .post(`/api/treasury/payments/${paymentId}/confirm`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(confirmRes.status).toBe(400);
      expect(confirmRes.body.message).toMatch(/desactivada/i);

      const movements = await prisma.bankAccountMovement.findMany({
        where: { bankAccountId: tempAcc.id },
      });
      expect(movements).toHaveLength(0);
    });

    it('debe mantener consistencia 1:1 de BankAccountMovement (0 en borrador/anulado, exacto en confirmado) y 404 en cuenta inexistente', async () => {
      const { order, poId } = await createAndApprovePoFromOrder({ total: 100 });

      // Borrador -> 0 movimientos y 0 orderPayments
      const draftRes = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [
            {
              sourceAccountId: usdAccountId,
              paymentMethod: 'TRANSFERENCIA',
              amountPaid: 40,
              referenceNumber: `MOV-DRAFT-${ts}`,
            },
          ],
        });
      expect(draftRes.status).toBe(201);
      const draftPaymentId = String(draftRes.body.data.payment.id);
      const draftLineId = BigInt(draftRes.body.data.payment.lines[0].id);

      expect(
        await prisma.bankAccountMovement.count({ where: { paymentLineId: draftLineId } })
      ).toBe(0);
      expect(await prisma.orderPayment.count({ where: { orderId: order.id } })).toBe(0);

      // Anular borrador -> sigue en 0 movimientos
      await request(app)
        .post(`/api/treasury/payments/${draftPaymentId}/void`)
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(
        await prisma.bankAccountMovement.count({ where: { paymentLineId: draftLineId } })
      ).toBe(0);

      // Confirmar pago split (2 líneas: $40 USD + Bs. 4800 = $60 USD) -> exactamente 2 movimientos
      const splitConfirm = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: true,
          lines: [
            {
              sourceAccountId: usdAccountId,
              paymentMethod: 'ZELLE',
              amountPaid: 40,
              referenceNumber: `MOV-CONF-1-${ts}`,
            },
            {
              sourceAccountId: vesAccountId,
              paymentMethod: 'PAGO_MOVIL',
              amountPaid: 4800,
              referenceNumber: `MOV-CONF-2-${ts}`,
            },
          ],
        });
      expect(splitConfirm.status).toBe(201);
      const confirmedLineIds = splitConfirm.body.data.payment.lines.map(
        (l: { id: string }) => BigInt(l.id)
      );
      const movs = await prisma.bankAccountMovement.findMany({
        where: { paymentLineId: { in: confirmedLineIds } },
      });
      expect(movs).toHaveLength(2);
      expect(movs.every((m) => m.type === 'EGRESO')).toBe(true);
      expect(await prisma.orderPayment.count({ where: { orderId: order.id } })).toBe(2);

      // Consultar movimientos de cuenta inexistente -> 404 NOT_FOUND
      const missingMovs = await request(app)
        .get('/api/treasury/bank-accounts/999999/movements')
        .set('Authorization', `Bearer ${adminRoleToken}`);
      expect(missingMovs.status).toBe(404);
      expect(missingMovs.body.status).toBe('NOT_FOUND');
    });
  });

  // =========================================================================
  // BLOQUE 4: Concurrencia (Promise.all) y Race Conditions
  // =========================================================================
  describe('Bloque 4: Concurrencia y prevención de doble pago', () => {
    it('Promise.all: doble confirmación simultánea del mismo borrador -> solo 1 éxito, 1 rechazo y 1 movimiento', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      const draftRes = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 60 }],
        });
      expect(draftRes.status).toBe(201);
      const paymentId = String(draftRes.body.data.payment.id);
      const lineId = BigInt(draftRes.body.data.payment.lines[0].id);

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/treasury/payments/${paymentId}/confirm`)
          .set('Authorization', `Bearer ${adminRoleToken}`),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/confirm`)
          .set('Authorization', `Bearer ${adminRoleToken}`),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);

      const poAfter = await prisma.paymentOrder.findUnique({
        where: { id: BigInt(poId) },
      });
      expect(Number(poAfter?.paidAmount)).toBe(60);
      expect(Number(poAfter?.remainingBalance)).toBe(40);
      expect(poAfter?.status).toBe(PaymentOrderStatus.PAGADA_PARCIALMENTE);

      expect(
        await prisma.bankAccountMovement.count({ where: { paymentLineId: lineId } })
      ).toBe(1);
    });

    it('Promise.all: dos liquidaciones simultáneas (confirmImmediately) compitiendo por el mismo saldo ($80 c/u sobre $100)', async () => {
      const { order, poId } = await createAndApprovePoFromOrder({ total: 100 });

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send({
            paymentDate: RATE_DATE,
            confirmImmediately: true,
            lines: [
              {
                sourceAccountId: usdAccountId,
                amountPaid: 80,
                referenceNumber: `RACE-A-${ts}`,
              },
            ],
          }),
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send({
            paymentDate: RATE_DATE,
            confirmImmediately: true,
            lines: [
              {
                sourceAccountId: usdAccountId,
                amountPaid: 80,
                referenceNumber: `RACE-B-${ts}`,
              },
            ],
          }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 400]);

      const poAfter = await prisma.paymentOrder.findUnique({
        where: { id: BigInt(poId) },
        include: { payments: true },
      });
      expect(Number(poAfter?.paidAmount)).toBe(80);
      expect(Number(poAfter?.remainingBalance)).toBe(20);
      expect(poAfter?.status).toBe(PaymentOrderStatus.PAGADA_PARCIALMENTE);
      expect(poAfter?.payments.filter((p) => p.status === 'CONFIRMADO')).toHaveLength(1);
      expect(await prisma.orderPayment.count({ where: { orderId: order.id } })).toBe(1);
    });

    it('Promise.all: confirmación simultánea de dos borradores distintos ($70 + $70 sobre saldo $100)', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      const d1 = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 70 }],
        });
      const d2 = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 70 }],
        });
      expect(d1.status).toBe(201);
      expect(d2.status).toBe(201);

      const [c1, c2] = await Promise.all([
        request(app)
          .post(`/api/treasury/payments/${d1.body.data.payment.id}/confirm`)
          .set('Authorization', `Bearer ${adminRoleToken}`),
        request(app)
          .post(`/api/treasury/payments/${d2.body.data.payment.id}/confirm`)
          .set('Authorization', `Bearer ${adminRoleToken}`),
      ]);

      const statuses = [c1.status, c2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);

      const poAfter = await prisma.paymentOrder.findUnique({
        where: { id: BigInt(poId) },
      });
      expect(Number(poAfter?.paidAmount)).toBe(70);
      expect(Number(poAfter?.remainingBalance)).toBe(30);
    });

    it('Promise.all: creación simultánea de 2 Órdenes de Pago para la misma OC -> exactamente 1 creada (201) y 1 conflicto (409)', async () => {
      const order = await createPurchaseOrder({ total: 200 });

      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'PURCHASE_ORDER',
            purchaseOrderId: order.id.toString(),
          }),
        request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'PURCHASE_ORDER',
            purchaseOrderId: order.id.toString(),
          }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const count = await prisma.paymentOrder.count({
        where: { purchaseOrderId: order.id },
      });
      expect(count).toBe(1);
    });

    it('Promise.all: carrera entre anular OP (cancel) y confirmar borrador de pago -> estado final estrictamente consistente', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      const draft = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 100 }],
        });
      expect(draft.status).toBe(201);
      const paymentId = String(draft.body.data.payment.id);
      const lineId = BigInt(draft.body.data.payment.lines[0].id);

      const [cancelRes, confirmRes] = await Promise.all([
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/cancel`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send({ reason: 'Anulación en carrera' }),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/confirm`)
          .set('Authorization', `Bearer ${adminRoleToken}`),
      ]);

      // Exactamente uno debe ganar (200) y el otro ser rechazado (400)
      const statuses = [cancelRes.status, confirmRes.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);

      const poAfter = await prisma.paymentOrder.findUnique({
        where: { id: BigInt(poId) },
      });
      const movCount = await prisma.bankAccountMovement.count({
        where: { paymentLineId: lineId },
      });

      if (cancelRes.status === 200) {
        expect(poAfter?.status).toBe(PaymentOrderStatus.ANULADA);
        expect(Number(poAfter?.paidAmount)).toBe(0);
        expect(movCount).toBe(0);
      } else {
        expect(poAfter?.status).toBe(PaymentOrderStatus.PAGADA);
        expect(Number(poAfter?.paidAmount)).toBe(100);
        expect(movCount).toBe(1);
      }
    });
  });

  // =========================================================================
  // BLOQUE 5: Validación Estricta (Zod .strict()) y RBAC
  // =========================================================================
  describe('Bloque 5: Validación estricta y RBAC', () => {
    it('debe devolver 400 VALIDATION_ERROR para IDs malformados y query params inválidos', async () => {
      const badBigInts = ['abc', '-1', '0', '1.5', '99999999999999999999999'];

      for (const badId of badBigInts) {
        const g = await request(app)
          .get(`/api/treasury/payment-orders/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(g.status).toBe(400);
        expect(g.body.status).toBe('VALIDATION_ERROR');

        const a = await request(app)
          .post(`/api/treasury/payment-orders/${badId}/approve`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect(a.status).toBe(400);
        expect(a.body.status).toBe('VALIDATION_ERROR');

        const c = await request(app)
          .post(`/api/treasury/payments/${badId}/confirm`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(c.status).toBe(400);
        expect(c.body.status).toBe('VALIDATION_ERROR');

        const v = await request(app)
          .post(`/api/treasury/payments/${badId}/void`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(v.status).toBe(400);
        expect(v.body.status).toBe('VALIDATION_ERROR');
      }

      // ID de cuenta bancaria malformado
      for (const badInt of ['abc', '-5', '0', '99999999999']) {
        const m = await request(app)
          .get(`/api/treasury/bank-accounts/${badInt}/movements`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(m.status).toBe(400);
        expect(m.body.status).toBe('VALIDATION_ERROR');
      }

      // Query params inválidos o extra
      const badQueries = [
        '/api/treasury/payment-orders?supplierId=abc',
        '/api/treasury/payment-orders?status=ESTADO_FALSO',
        '/api/treasury/payment-orders?sourceType=OTRO',
        '/api/treasury/payment-orders?campoExtra=1',
        `/api/treasury/bank-accounts/${usdAccountId}/movements?limit=abc`,
        `/api/treasury/bank-accounts/${usdAccountId}/movements?limit=0`,
        `/api/treasury/bank-accounts/${usdAccountId}/movements?limit=500`,
        `/api/treasury/bank-accounts/${usdAccountId}/movements?extra=1`,
      ];

      for (const url of badQueries) {
        const res = await request(app)
          .get(url)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('debe devolver 404 NOT_FOUND limpio para IDs inexistentes sin filtrar P2025/P2003 ni 500', async () => {
      const nonExistentBigInt = '999999999';

      const checks = [
        request(app)
          .get(`/api/treasury/payment-orders/${nonExistentBigInt}`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post(`/api/treasury/payment-orders/${nonExistentBigInt}/approve`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .post(`/api/treasury/payment-orders/${nonExistentBigInt}/reject`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Motivo válido de rechazo' }),
        request(app)
          .post(`/api/treasury/payment-orders/${nonExistentBigInt}/resubmit`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .post(`/api/treasury/payment-orders/${nonExistentBigInt}/cancel`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .post(`/api/treasury/payment-orders/${nonExistentBigInt}/payments`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            paymentDate: RATE_DATE,
            lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
          }),
        request(app)
          .post(`/api/treasury/payments/${nonExistentBigInt}/confirm`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post(`/api/treasury/payments/${nonExistentBigInt}/void`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'PURCHASE_ORDER',
            purchaseOrderId: nonExistentBigInt,
          }),
        request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'SERVICE_ORDER',
            serviceOrderId: nonExistentBigInt,
          }),
        request(app)
          .get('/api/treasury/bank-accounts/99999999/movements')
          .set('Authorization', `Bearer ${adminToken}`),
      ];

      const responses = await Promise.all(checks);
      for (const res of responses) {
        expect(res.status).toBe(404);
        expect(res.body.status).toBe('NOT_FOUND');
        expect(JSON.stringify(res.body)).not.toMatch(/P2025|P2003|Prisma/i);
      }
    });

    it('debe rechazar campos extra (.strict() en Zod) en todos los payloads POST', async () => {
      const { order, poId } = await createAndApprovePoFromOrder({ total: 100 });

      const draft = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 20 }],
        });
      expect(draft.status).toBe(201);
      const paymentId = String(draft.body.data.payment.id);

      const strictChecks = [
        // Extra en createPaymentOrder
        request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'PURCHASE_ORDER',
            purchaseOrderId: order.id.toString(),
            status: 'APROBADA',
          }),
        // Enviar ambos purchaseOrderId y serviceOrderId
        request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceType: 'PURCHASE_ORDER',
            purchaseOrderId: order.id.toString(),
            serviceOrderId: '1',
          }),
        // Extra en approve
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/approve`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ notes: 'ok', approvedById: 1 }),
        // Extra en reject
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/reject`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Motivo válido', injected: true }),
        // Extra en resubmit
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/resubmit`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'APROBADA' }),
        // Extra en cancel
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/cancel`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Motivo', force: true }),
        // Extra en cabecera de createTreasuryPayment
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send({
            paymentDate: RATE_DATE,
            totalEquivalentInDebtCurrency: 1,
            lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
          }),
        // Extra dentro de lines[]
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send({
            paymentDate: RATE_DATE,
            lines: [
              {
                sourceAccountId: usdAccountId,
                amountPaid: 10,
                exchangeRateValue: 1,
              },
            ],
          }),
        // Extra en confirm
        request(app)
          .post(`/api/treasury/payments/${paymentId}/confirm`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send({ bypass: true }),
        // Extra en void
        request(app)
          .post(`/api/treasury/payments/${paymentId}/void`)
          .set('Authorization', `Bearer ${adminRoleToken}`)
          .send({ force: true }),
      ];

      const results = await Promise.all(strictChecks);
      for (const res of results) {
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('debe exigir autenticación (401) y hacer cumplir matriz RBAC estricta (403 FORBIDDEN)', async () => {
      const { poId } = await createAndApprovePoFromOrder({ total: 100 });

      const draft = await request(app)
        .post(`/api/treasury/payment-orders/${poId}/payments`)
        .set('Authorization', `Bearer ${adminRoleToken}`)
        .send({
          paymentDate: RATE_DATE,
          confirmImmediately: false,
          lines: [{ sourceAccountId: usdAccountId, amountPaid: 20 }],
        });
      const paymentId = String(draft.body.data.payment.id);

      // 1. Sin token -> 401
      const noAuth = await request(app).get('/api/treasury/payment-orders');
      expect(noAuth.status).toBe(401);

      // 2. LABORATORIO no tiene acceso a ningún endpoint de tesorería -> 403
      const labChecks = [
        request(app)
          .get('/api/treasury/eligible-sources')
          .set('Authorization', `Bearer ${labToken}`),
        request(app)
          .get('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${labToken}`),
        request(app)
          .get(`/api/treasury/payment-orders/${poId}`)
          .set('Authorization', `Bearer ${labToken}`),
        request(app)
          .post('/api/treasury/payment-orders')
          .set('Authorization', `Bearer ${labToken}`)
          .send({ sourceType: 'PURCHASE_ORDER', purchaseOrderId: '1' }),
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/approve`)
          .set('Authorization', `Bearer ${labToken}`)
          .send({}),
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${labToken}`)
          .send({
            paymentDate: RATE_DATE,
            lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
          }),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/confirm`)
          .set('Authorization', `Bearer ${labToken}`),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/void`)
          .set('Authorization', `Bearer ${labToken}`),
        request(app)
          .get(`/api/treasury/bank-accounts/${usdAccountId}/movements`)
          .set('Authorization', `Bearer ${labToken}`),
      ];
      for (const res of await Promise.all(labChecks)) {
        expect(res.status).toBe(403);
      }

      // 3. COMPRAS no puede aprobar, rechazar, anular ni emitir/confirmar/anular pagos -> 403
      const comprasForbidden = [
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/approve`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({}),
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/reject`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({ reason: 'Intento sin permiso' }),
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/cancel`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({}),
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            paymentDate: RATE_DATE,
            lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
          }),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/confirm`)
          .set('Authorization', `Bearer ${comprasToken}`),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/void`)
          .set('Authorization', `Bearer ${comprasToken}`),
      ];
      for (const res of await Promise.all(comprasForbidden)) {
        expect(res.status).toBe(403);
      }

      // 4. COORDINADOR puede aprobar pero NO puede pagar, confirmar, anular pago ni ver movimientos bancarios -> 403
      const coordForbidden = [
        request(app)
          .post(`/api/treasury/payment-orders/${poId}/payments`)
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            paymentDate: RATE_DATE,
            lines: [{ sourceAccountId: usdAccountId, amountPaid: 10 }],
          }),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/confirm`)
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .post(`/api/treasury/payments/${paymentId}/void`)
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get(`/api/treasury/bank-accounts/${usdAccountId}/movements`)
          .set('Authorization', `Bearer ${coordToken}`),
      ];
      for (const res of await Promise.all(coordForbidden)) {
        expect(res.status).toBe(403);
      }
    });
  });
});
