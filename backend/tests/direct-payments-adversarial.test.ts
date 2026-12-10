import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { ServiceOrderStatus } from '@prisma/client';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signToken(userId: number, roles: string[]) {
  return jwt.sign(
    {
      id: userId,
      username: 'dp_adv_tester',
      email: 'dp_adv_tester@idi.ucv.ve',
      department: 'Administración',
      roles,
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Adversarial Suite: Módulo /api/financial/direct-payments (Blindaje completo)', () => {
  const ts = String(Date.now()).slice(-6);

  let testUserId: number;
  let adminToken: string;
  let adminisToken: string;
  let comprasToken: string;
  let coordToken: string;
  let labToken: string;
  let solicitanteToken: string;

  let activeDeptId: number;
  let inactiveDeptId: number;
  let activeSupplierId: number;
  let inactiveSupplierId: number;

  let usdAccountId: number;
  let vedAccountId: number;
  let vedAccount2Id: number;
  let eurAccountId: number;
  let inactiveAccountId: number;

  let vesCurrencyId: number;
  let eurCurrencyId: number;

  let seq = 0;
  function uniqueRef(prefix = 'DP-ADV') {
    seq += 1;
    return `${prefix}-${ts}-${seq}`;
  }

  async function createOrderReadyToPay(opts?: {
    amountPaid?: number;
    transactionCurrency?: 'USD' | 'VED' | 'EUR';
    exchangeRate?: number;
    sourceAccountId?: number;
  }): Promise<string> {
    const createRes = await request(app)
      .post('/api/financial/direct-payments')
      .set('Authorization', `Bearer ${comprasToken}`)
      .send({
        concept: `Servicio adversarial ${uniqueRef('SRV')}`,
        supplierId: activeSupplierId,
        departmentId: activeDeptId,
        amountPaid: opts?.amountPaid ?? 100,
        transactionCurrency: opts?.transactionCurrency ?? 'USD',
        ...(opts?.exchangeRate !== undefined
          ? { exchangeRate: opts.exchangeRate }
          : {}),
        ...(opts?.sourceAccountId !== undefined
          ? { sourceAccountId: opts.sourceAccountId }
          : {}),
      });
    expect(createRes.status).toBe(201);
    const id = String(createRes.body.data.id);

    const sub = await request(app)
      .post(`/api/financial/direct-payments/${id}/submit`)
      .set('Authorization', `Bearer ${comprasToken}`);
    expect(sub.status).toBe(200);

    const appRes = await request(app)
      .post(`/api/financial/direct-payments/${id}/approve`)
      .set('Authorization', `Bearer ${coordToken}`)
      .send({ notes: 'Aprobado para prueba adversarial' });
    expect(appRes.status).toBe(200);

    const opRes = await request(app)
      .post(`/api/financial/direct-payments/${id}/payment-order`)
      .set('Authorization', `Bearer ${adminisToken}`)
      .send({ notes: 'OP generada para prueba adversarial' });
    expect(opRes.status).toBe(200);

    return id;
  }

  beforeAll(async () => {
    const existingUser = await prisma.user.findFirst();
    if (existingUser) {
      testUserId = existingUser.id;
    } else {
      const created = await prisma.user.create({
        data: {
          username: `dp_adv_${ts}`,
          email: `dp_adv_${ts}@idi.ucv.ve`,
          fullName: 'Tester Adversarial Direct Payments',
          passwordHash: 'fakehash',
          department: 'Administración',
        },
      });
      testUserId = created.id;
    }

    adminToken = signToken(testUserId, ['ADMINISTRADOR']);
    adminisToken = signToken(testUserId, ['ADMINISTRACION']);
    comprasToken = signToken(testUserId, ['COMPRAS']);
    coordToken = signToken(testUserId, ['COORDINADOR']);
    labToken = signToken(testUserId, ['LABORATORIO']);
    solicitanteToken = signToken(testUserId, ['SOLICITANTE']);

    // Monedas y tasas vigentes conocidas
    await prisma.currency.upsert({
      where: { code: 'USD' },
      update: {},
      create: { code: 'USD', name: 'Dólar', symbol: '$', isDefault: true },
    });
    const ves = await prisma.currency.upsert({
      where: { code: 'VES' },
      update: {},
      create: { code: 'VES', name: 'Bolívar', symbol: 'Bs.', isDefault: false },
    });
    vesCurrencyId = ves.id;

    const eur = await prisma.currency.upsert({
      where: { code: 'EUR' },
      update: {},
      create: { code: 'EUR', name: 'Euro', symbol: '€', isDefault: false },
    });
    eurCurrencyId = eur.id;

    const futureDate = new Date('2026-12-31T00:00:00.000Z');
    await prisma.currencyExchange.create({
      data: {
        currencyId: vesCurrencyId,
        rate: 80.0,
        effectiveDate: futureDate,
        createdById: testUserId,
      },
    });
    await prisma.currencyExchange.create({
      data: {
        currencyId: eurCurrencyId,
        rate: 88.0,
        effectiveDate: futureDate,
        createdById: testUserId,
      },
    });

    // Departamentos activo e inactivo
    const activeDept = await prisma.department.create({
      data: {
        code: `DP-ACT-${ts}`,
        name: `Depto Activo DP ${ts}`,
        isActive: true,
      },
    });
    activeDeptId = activeDept.id;

    const inactiveDept = await prisma.department.create({
      data: {
        code: `DP-INA-${ts}`,
        name: `Depto Inactivo DP ${ts}`,
        isActive: false,
      },
    });
    inactiveDeptId = inactiveDept.id;

    // Proveedores activo e inactivo
    const activeSup = await prisma.supplier.create({
      data: {
        rifOrId: `J-41${ts.padStart(6, '0')}-1`,
        name: `Proveedor Activo DP ${ts}`,
        supplierType: 'SERVICIOS',
        isActive: true,
      },
    });
    activeSupplierId = activeSup.id;

    const inactiveSup = await prisma.supplier.create({
      data: {
        rifOrId: `J-42${ts.padStart(6, '0')}-2`,
        name: `Proveedor Inactivo DP ${ts}`,
        supplierType: 'SERVICIOS',
        isActive: false,
      },
    });
    inactiveSupplierId = inactiveSup.id;

    // Cuentas bancarias: USD, VED (x2), EUR e Inactiva
    const usdAcc = await prisma.bankAccount.create({
      data: {
        bankName: `Banco USD Adv ${ts}`,
        accountNumber: `0001-USD-${ts}`,
        type: 'CUSTODIA',
        currency: 'USD',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: true,
      },
    });
    usdAccountId = usdAcc.id;

    const vedAcc = await prisma.bankAccount.create({
      data: {
        bankName: `Banesco VED Adv ${ts}`,
        accountNumber: `0134-VED1-${ts}`,
        type: 'CORRIENTE',
        currency: 'VED',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: true,
      },
    });
    vedAccountId = vedAcc.id;

    const vedAcc2 = await prisma.bankAccount.create({
      data: {
        bankName: `Mercantil VED Adv ${ts}`,
        accountNumber: `0105-VED2-${ts}`,
        type: 'CORRIENTE',
        currency: 'VED',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: true,
      },
    });
    vedAccount2Id = vedAcc2.id;

    const eurAcc = await prisma.bankAccount.create({
      data: {
        bankName: `Banco EUR Adv ${ts}`,
        accountNumber: `0002-EUR-${ts}`,
        type: 'CUSTODIA',
        currency: 'EUR',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: true,
      },
    });
    eurAccountId = eurAcc.id;

    const inactAcc = await prisma.bankAccount.create({
      data: {
        bankName: `Banco Inactivo Adv ${ts}`,
        accountNumber: `0000-INA-${ts}`,
        type: 'CORRIENTE',
        currency: 'USD',
        holderName: 'IDI',
        holderId: 'J-30710739-1',
        isActive: false,
      },
    });
    inactiveAccountId = inactAcc.id;
  });

  afterAll(async () => {
    await closeRedis();
  });

  // =========================================================================
  // 1. MONTOS, MONEDAS Y TASAS DE CAMBIO
  // =========================================================================
  describe('1. Montos, monedas y tasas de cambio', () => {
    it.each([
      ['monto 0', 0],
      ['monto negativo', -150.5],
      ['más de 2 decimales', 10.129],
      ['monto extremo que desborda Decimal(18,2)', 1e20],
      ['string no numérico', 'abc' as unknown as number],
    ])(
      'Debe rechazar POST / con %s (400 VALIDATION_ERROR)',
      async (_label, amountPaid) => {
        const res = await request(app)
          .post('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            concept: 'Prueba monto inválido',
            supplierId: activeSupplierId,
            amountPaid,
            transactionCurrency: 'USD',
          });

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    );

    it('Debe rechazar POST /:id/pay con amountPaid = 0 o negativo (no ignorar silenciosamente)', async () => {
      const orderId = await createOrderReadyToPay({ amountPaid: 100 });

      for (const badAmount of [0, -25, 10.999]) {
        const res = await request(app)
          .post(`/api/financial/direct-payments/${orderId}/pay`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            referenceNumber: uniqueRef('BAD-AMT'),
            sourceAccountId: usdAccountId,
            amountPaid: badAmount,
            transactionCurrency: 'USD',
          });

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      // Verificar que sigue en ORDEN_PAGO
      const check = await prisma.directPayment.findUnique({
        where: { id: BigInt(orderId) },
      });
      expect(check?.status).toBe(ServiceOrderStatus.ORDEN_PAGO);
    });

    it('Debe rechazar monedas inválidas (ej. BTC, COP) con 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Moneda no soportada',
          supplierId: activeSupplierId,
          amountPaid: 50,
          transactionCurrency: 'BTC',
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it.each([
      ['tasa 0', 0, 'VED'],
      ['tasa negativa', -80, 'VED'],
      ['más de 4 decimales', 80.12345, 'VED'],
      ['tasa != 1 en USD', 50, 'USD'],
    ])(
      'Debe rechazar exchangeRate inválida (%s) con 400 VALIDATION_ERROR',
      async (_label, exchangeRate, transactionCurrency) => {
        const res = await request(app)
          .post('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            concept: 'Prueba tasa inválida',
            supplierId: activeSupplierId,
            amountPaid: 100,
            transactionCurrency,
            exchangeRate,
          });

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    );

    it('Debe rechazar incompatibilidad de moneda entre cuenta bancaria y pago (USD vs VED)', async () => {
      const res = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Cruce de monedas en cuenta',
          supplierId: activeSupplierId,
          sourceAccountId: vedAccountId, // Cuenta en VED
          amountPaid: 100,
          transactionCurrency: 'USD', // Pago en USD
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/moneda/i);
    });

    it('Debe calcular conversión exacta en VES (-> VED) y EUR contra USD', async () => {
      // VES -> VED: 8000 Bs / 80 = 100.00 USD
      const vesRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Servicio en VES normalizado',
          supplierId: activeSupplierId,
          sourceAccountId: vedAccountId,
          amountPaid: 8000,
          transactionCurrency: 'VES',
        });

      expect(vesRes.status).toBe(201);
      expect(vesRes.body.data.transactionCurrency).toBe('VED');
      expect(Number(vesRes.body.data.exchangeRate)).toBe(80);
      expect(Number(vesRes.body.data.equivalentAmountUsd)).toBe(100);

      // EUR -> USD: 100 EUR * 88 / 80 = 110.00 USD
      const eurRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Servicio en EUR',
          supplierId: activeSupplierId,
          sourceAccountId: eurAccountId,
          amountPaid: 100,
          transactionCurrency: 'EUR',
        });

      expect(eurRes.status).toBe(201);
      expect(eurRes.body.data.transactionCurrency).toBe('EUR');
      expect(Number(eurRes.body.data.exchangeRate)).toBe(88);
      expect(Number(eurRes.body.data.equivalentAmountUsd)).toBe(110);
    });

    it('Debe resolver tasa BCV vigente (no heredar 1.0) cuando una orden USD se paga en VED sin enviar exchangeRate', async () => {
      const orderId = await createOrderReadyToPay({
        amountPaid: 100,
        transactionCurrency: 'USD',
      });

      const payRes = await request(app)
        .post(`/api/financial/direct-payments/${orderId}/pay`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          method: 'TRANSFERENCIA',
          sourceAccountId: vedAccountId,
          referenceNumber: uniqueRef('USD-TO-VED'),
          amountPaid: 8000,
          transactionCurrency: 'VED',
          // exchangeRate omitido intencionalmente
        });

      expect(payRes.status).toBe(200);
      expect(Number(payRes.body.data.exchangeRate)).toBe(80);
      expect(Number(payRes.body.data.equivalentAmountUsd)).toBe(100);
    });

    it('Debe fallar (400) si se crea pago en EUR sin tasa explícita y no existe tasa EUR en BD (sin fallback hardcoded)', async () => {
      const existingEurRates = await prisma.currencyExchange.findMany({
        where: { currencyId: eurCurrencyId },
      });

      try {
        await prisma.currencyExchange.deleteMany({
          where: { currencyId: eurCurrencyId },
        });

        const res = await request(app)
          .post('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            concept: 'Pago EUR sin tasa en BD',
            supplierId: activeSupplierId,
            amountPaid: 50,
            transactionCurrency: 'EUR',
          });

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/tasa de cambio/i);
      } finally {
        if (existingEurRates.length > 0) {
          await prisma.currencyExchange.createMany({
            data: existingEurRates.map((r) => ({
              currencyId: r.currencyId,
              rate: r.rate,
              effectiveDate: r.effectiveDate,
              createdById: r.createdById,
            })),
          });
        }
      }
    });
  });

  // =========================================================================
  // 2. INTEGRIDAD CON CUENTAS BANCARIAS Y MAESTROS
  // =========================================================================
  describe('2. Integridad con cuentas bancarias y maestros', () => {
    it('Debe rechazar sourceAccountId inexistente (404) e inactiva (400) en POST /', async () => {
      const notFoundRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Cuenta inexistente',
          supplierId: activeSupplierId,
          sourceAccountId: 99999999,
          amountPaid: 50,
          transactionCurrency: 'USD',
        });
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.body.status).toBe('NOT_FOUND');

      const inactiveRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Cuenta inactiva',
          supplierId: activeSupplierId,
          sourceAccountId: inactiveAccountId,
          amountPaid: 50,
          transactionCurrency: 'USD',
        });
      expect(inactiveRes.status).toBe(400);
      expect(inactiveRes.body.message).toMatch(/inactiva/i);
    });

    it('Debe rechazar supplierId y departmentId inexistentes (404) o inactivos (400)', async () => {
      const supNotFound = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Proveedor inexistente',
          supplierId: 99999999,
          amountPaid: 50,
        });
      expect(supNotFound.status).toBe(404);

      const supInactive = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Proveedor inactivo',
          supplierId: inactiveSupplierId,
          amountPaid: 50,
        });
      expect(supInactive.status).toBe(400);
      expect(supInactive.body.message).toMatch(/inactivo/i);

      const deptNotFound = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Depto inexistente',
          supplierId: activeSupplierId,
          departmentId: 99999999,
          amountPaid: 50,
        });
      expect(deptNotFound.status).toBe(404);

      const deptInactive = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Depto inactivo',
          supplierId: activeSupplierId,
          departmentId: inactiveDeptId,
          amountPaid: 50,
        });
      expect(deptInactive.status).toBe(400);
      expect(deptInactive.body.message).toMatch(/inactivo/i);
    });

    it('Debe rechazar método de pago inválido, concepto vacío y beneficiario sin RIF', async () => {
      const badMethod = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Método inválido',
          supplierId: activeSupplierId,
          method: 'CRYPTO',
          amountPaid: 50,
        });
      expect(badMethod.status).toBe(400);
      expect(badMethod.body.status).toBe('VALIDATION_ERROR');

      const emptyConcept = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: '   ',
          supplierId: activeSupplierId,
          amountPaid: 50,
        });
      expect(emptyConcept.status).toBe(400);
      expect(emptyConcept.body.message).toMatch(/concepto/i);

      const noRifBeneficiary = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Sin RIF',
          beneficiary: 'Persona Desconocida Sin Documento',
          amountPaid: 50,
        });
      expect(noRifBeneficiary.status).toBe(400);
      expect(noRifBeneficiary.body.message).toMatch(/RIF/i);
    });

    it('Debe registrar atómicamente BankAccountMovement, StockMovement y sincronizar PaymentOrder al pagar', async () => {
      const orderId = await createOrderReadyToPay({
        amountPaid: 125.5,
        transactionCurrency: 'USD',
      });
      const ref = uniqueRef('ATOMIC-PAY');

      const payRes = await request(app)
        .post(`/api/financial/direct-payments/${orderId}/pay`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          method: 'TRANSFERENCIA',
          sourceAccountId: usdAccountId,
          referenceNumber: ref,
          amountPaid: 125.5,
          transactionCurrency: 'USD',
        });

      expect(payRes.status).toBe(200);
      expect(payRes.body.data.status).toBe('PAGADA');

      // Verificar BankAccountMovement creado
      const bankMov = await prisma.bankAccountMovement.findFirst({
        where: {
          bankAccountId: usdAccountId,
          referenceNumber: ref,
          type: 'EGRESO',
        },
      });
      expect(bankMov).toBeTruthy();
      expect(Number(bankMov?.amount)).toBe(125.5);
      expect(bankMov?.currency).toBe('USD');

      // Verificar StockMovement creado
      const stockMov = await prisma.stockMovement.findFirst({
        where: {
          type: 'EGRESO_DIRECTO',
          notes: { contains: ref },
        },
      });
      expect(stockMov).toBeTruthy();

      // Verificar PaymentOrder sincronizada
      const po = await prisma.paymentOrder.findFirst({
        where: { serviceOrderId: BigInt(orderId) },
      });
      expect(po?.status).toBe('PAGADA');
      expect(Number(po?.remainingBalance)).toBe(0);
    });

    it('Debe hacer rollback total si falla /:id/pay con cuenta bancaria inactiva (sin movimientos huérfanos)', async () => {
      const orderId = await createOrderReadyToPay({
        amountPaid: 75,
        transactionCurrency: 'USD',
      });
      const ref = uniqueRef('ROLLBACK-INA');

      const res = await request(app)
        .post(`/api/financial/direct-payments/${orderId}/pay`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          method: 'TRANSFERENCIA',
          sourceAccountId: inactiveAccountId,
          referenceNumber: ref,
          amountPaid: 75,
          transactionCurrency: 'USD',
        });

      expect(res.status).toBe(400);

      const bankMov = await prisma.bankAccountMovement.findFirst({
        where: { referenceNumber: ref },
      });
      expect(bankMov).toBeNull();

      const stockMov = await prisma.stockMovement.findFirst({
        where: { notes: { contains: ref } },
      });
      expect(stockMov).toBeNull();

      const order = await prisma.directPayment.findUnique({
        where: { id: BigInt(orderId) },
      });
      expect(order?.status).toBe(ServiceOrderStatus.ORDEN_PAGO);
    });
  });

  // =========================================================================
  // 3. REFERENCIAS DUPLICADAS Y CONCURRENCIA
  // =========================================================================
  describe('3. Referencias duplicadas y concurrencia', () => {
    it('Debe bloquear referencia duplicada en la misma cuenta bancaria (case-insensitive) con 409 CONFLICT, pero permitirla en otra cuenta', async () => {
      const sharedRef = uniqueRef('DUP-REF');

      const first = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Pago 1 referencia única',
          supplierId: activeSupplierId,
          sourceAccountId: vedAccountId,
          referenceNumber: sharedRef,
          amountPaid: 800,
          transactionCurrency: 'VED',
          exchangeRate: 80,
          immediateSettlement: true,
        });
      expect(first.status).toBe(201);

      // Misma cuenta, distinta capitalización y espacios -> 409 CONFLICT
      const dupSameAccount = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Pago 2 referencia duplicada misma cuenta',
          supplierId: activeSupplierId,
          sourceAccountId: vedAccountId,
          referenceNumber: `  ${sharedRef.toLowerCase()}  `,
          amountPaid: 800,
          transactionCurrency: 'VED',
          exchangeRate: 80,
          immediateSettlement: true,
        });
      expect(dupSameAccount.status).toBe(409);
      expect(dupSameAccount.body.status).toBe('CONFLICT');

      // Distinta cuenta bancaria -> permitido (201)
      const sameRefOtherAccount = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Pago 3 misma referencia otra cuenta',
          supplierId: activeSupplierId,
          sourceAccountId: vedAccount2Id,
          referenceNumber: sharedRef,
          amountPaid: 800,
          transactionCurrency: 'VED',
          exchangeRate: 80,
          immediateSettlement: true,
        });
      expect(sameRefOtherAccount.status).toBe(201);
    });

    it('Concurrencia: Dos POST / simultáneos deben generar correlativos OS-YYYY-XXXX únicos sin colisión P2002', async () => {
      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            concept: 'Concurrencia OS 1',
            supplierId: activeSupplierId,
            amountPaid: 40,
            transactionCurrency: 'USD',
          }),
        request(app)
          .post('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            concept: 'Concurrencia OS 2',
            supplierId: activeSupplierId,
            amountPaid: 60,
            transactionCurrency: 'USD',
          }),
      ]);

      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(r1.body.data.serviceOrderNumber).not.toBe(
        r2.body.data.serviceOrderNumber
      );
    });

    it('Concurrencia: Dos POST /:id/pay simultáneos sobre la misma orden solo deben permitir 1 pago efectivo', async () => {
      const orderId = await createOrderReadyToPay({
        amountPaid: 90,
        transactionCurrency: 'USD',
      });
      const ref1 = uniqueRef('RACE-SAME-1');
      const ref2 = uniqueRef('RACE-SAME-2');

      const [p1, p2] = await Promise.all([
        request(app)
          .post(`/api/financial/direct-payments/${orderId}/pay`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            method: 'TRANSFERENCIA',
            sourceAccountId: usdAccountId,
            referenceNumber: ref1,
            amountPaid: 90,
            transactionCurrency: 'USD',
          }),
        request(app)
          .post(`/api/financial/direct-payments/${orderId}/pay`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            method: 'TRANSFERENCIA',
            sourceAccountId: usdAccountId,
            referenceNumber: ref2,
            amountPaid: 90,
            transactionCurrency: 'USD',
          }),
      ]);

      const statuses = [p1.status, p2.status].sort();
      expect(statuses).toEqual([200, 409]);

      // Solo 1 movimiento bancario asentado
      const movs = await prisma.bankAccountMovement.findMany({
        where: {
          bankAccountId: usdAccountId,
          referenceNumber: { in: [ref1, ref2] },
        },
      });
      expect(movs).toHaveLength(1);
    });

    it('Concurrencia: Dos POST /:id/pay simultáneos en órdenes distintas con la misma referencia bancaria deben serializarse (1 gana 200, 1 falla 409)', async () => {
      const orderId1 = await createOrderReadyToPay({ amountPaid: 55 });
      const orderId2 = await createOrderReadyToPay({ amountPaid: 55 });
      const raceRef = uniqueRef('RACE-REF');

      const [p1, p2] = await Promise.all([
        request(app)
          .post(`/api/financial/direct-payments/${orderId1}/pay`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            method: 'TRANSFERENCIA',
            sourceAccountId: usdAccountId,
            referenceNumber: raceRef,
            amountPaid: 55,
            transactionCurrency: 'USD',
          }),
        request(app)
          .post(`/api/financial/direct-payments/${orderId2}/pay`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            method: 'TRANSFERENCIA',
            sourceAccountId: usdAccountId,
            referenceNumber: raceRef,
            amountPaid: 55,
            transactionCurrency: 'USD',
          }),
      ]);

      const statuses = [p1.status, p2.status].sort();
      expect(statuses).toEqual([200, 409]);

      const movs = await prisma.bankAccountMovement.findMany({
        where: {
          bankAccountId: usdAccountId,
          referenceNumber: raceRef,
        },
      });
      expect(movs).toHaveLength(1);
    });

    it('Concurrencia: Dos POST /:id/payment-order simultáneos solo deben generar 1 PaymentOrder', async () => {
      const createRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          concept: 'Concurrencia OP',
          supplierId: activeSupplierId,
          amountPaid: 120,
        });
      const id = String(createRes.body.data.id);
      await request(app)
        .post(`/api/financial/direct-payments/${id}/submit`)
        .set('Authorization', `Bearer ${comprasToken}`);
      await request(app)
        .post(`/api/financial/direct-payments/${id}/approve`)
        .set('Authorization', `Bearer ${coordToken}`)
        .send({});

      const [op1, op2] = await Promise.all([
        request(app)
          .post(`/api/financial/direct-payments/${id}/payment-order`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({}),
        request(app)
          .post(`/api/financial/direct-payments/${id}/payment-order`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({}),
      ]);

      const statuses = [op1.status, op2.status].sort();
      expect(statuses).toEqual([200, 400]);

      const pos = await prisma.paymentOrder.findMany({
        where: { serviceOrderId: BigInt(id) },
      });
      expect(pos).toHaveLength(1);
    });
  });

  // =========================================================================
  // 4. CONSULTAS, FILTROS, TRANSICIONES Y REVERSOS
  // =========================================================================
  describe('4. Consultas, filtros, transiciones y reversos', () => {
    it('Debe rechazar rango de fechas invertido (startDate > endDate) y fechas inválidas con 400 VALIDATION_ERROR', async () => {
      const inverted = await request(app)
        .get('/api/financial/direct-payments?startDate=2026-12-20&endDate=2026-12-10')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(inverted.status).toBe(400);
      expect(inverted.body.status).toBe('VALIDATION_ERROR');

      const badCalendar = await request(app)
        .get('/api/financial/direct-payments?startDate=2026-02-30')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badCalendar.status).toBe(400);
      expect(badCalendar.body.status).toBe('VALIDATION_ERROR');

      const badString = await request(app)
        .get('/api/financial/direct-payments?endDate=not-a-date')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badString.status).toBe(400);
      expect(badString.body.status).toBe('VALIDATION_ERROR');
    });

    it('Debe incluir registros hasta las 23:59:59.999Z del endDate y excluir el día siguiente', async () => {
      const tag = `EOD-${ts}`;
      const inside = await prisma.directPayment.create({
        data: {
          serviceOrderNumber: `OS-EOD-IN-${ts}`,
          status: ServiceOrderStatus.BORRADOR,
          concept: `Dentro del día ${tag}`,
          beneficiary: 'Proveedor EOD (J-12345678-9)',
          amountPaid: 10,
          transactionCurrency: 'USD',
          exchangeRate: 1,
          equivalentAmountUsd: 10,
          registeredById: testUserId,
          createdAt: new Date('2026-06-15T23:59:59.500Z'),
        },
      });
      const outside = await prisma.directPayment.create({
        data: {
          serviceOrderNumber: `OS-EOD-OUT-${ts}`,
          status: ServiceOrderStatus.BORRADOR,
          concept: `Día siguiente ${tag}`,
          beneficiary: 'Proveedor EOD (J-12345678-9)',
          amountPaid: 10,
          transactionCurrency: 'USD',
          exchangeRate: 1,
          equivalentAmountUsd: 10,
          registeredById: testUserId,
          createdAt: new Date('2026-06-16T00:00:00.000Z'),
        },
      });

      const res = await request(app)
        .get(
          `/api/financial/direct-payments?search=${tag}&startDate=2026-06-15&endDate=2026-06-15`
        )
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const ids = res.body.data.map((p: any) => String(p.id));
      expect(ids).toContain(String(inside.id));
      expect(ids).not.toContain(String(outside.id));
    });

    it.each([
      'status=INVENTADO',
      'currency=BTC',
      'method=TRUEQUE',
      'sourceAccountId=abc',
      'sourceAccountId=-5',
      'departmentId=0',
      'supplierId=abc',
    ])(
      'Debe rechazar filtro inválido en GET / (%s) con 400 VALIDATION_ERROR',
      async (query) => {
        const res = await request(app)
          .get(`/api/financial/direct-payments?${query}`)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    );

    it('Debe impedir cualquier transición sobre una orden ya PAGADA o CANCELADA', async () => {
      const paidId = await createOrderReadyToPay({ amountPaid: 45 });
      const payRes = await request(app)
        .post(`/api/financial/direct-payments/${paidId}/pay`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          sourceAccountId: usdAccountId,
          referenceNumber: uniqueRef('IMMUTABLE'),
          amountPaid: 45,
          transactionCurrency: 'USD',
        });
      expect(payRes.status).toBe(200);

      expect(
        (
          await request(app)
            .post(`/api/financial/direct-payments/${paidId}/submit`)
            .set('Authorization', `Bearer ${adminToken}`)
        ).status
      ).toBe(400);
      expect(
        (
          await request(app)
            .post(`/api/financial/direct-payments/${paidId}/approve`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({})
        ).status
      ).toBe(400);
      expect(
        (
          await request(app)
            .post(`/api/financial/direct-payments/${paidId}/reject`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ reason: 'Intento rechazar pagada' })
        ).status
      ).toBe(400);
      expect(
        (
          await request(app)
            .post(`/api/financial/direct-payments/${paidId}/payment-order`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({})
        ).status
      ).toBe(400);
      expect(
        (
          await request(app)
            .post(`/api/financial/direct-payments/${paidId}/cancel`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ reason: 'Intento cancelar pagada' })
        ).status
      ).toBe(400);
      expect(
        (
          await request(app)
            .post(`/api/financial/direct-payments/${paidId}/pay`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              sourceAccountId: usdAccountId,
              referenceNumber: uniqueRef('REPAY'),
            })
        ).status
      ).toBe(409);
    });

    it('DELETE /:id sobre orden PAGADA con PaymentOrder vinculada debe ejecutarse sin P2003 y asentar reverso bancario + Kardex', async () => {
      const orderId = await createOrderReadyToPay({ amountPaid: 85 });
      const ref = uniqueRef('REV-BANK');

      const payRes = await request(app)
        .post(`/api/financial/direct-payments/${orderId}/pay`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          sourceAccountId: usdAccountId,
          referenceNumber: ref,
          amountPaid: 85,
          transactionCurrency: 'USD',
        });
      expect(payRes.status).toBe(200);

      // Eliminar dos veces en paralelo: uno 200, el otro 404
      const [del1, del2] = await Promise.all([
        request(app)
          .delete(`/api/financial/direct-payments/${orderId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Anulación administrativa de prueba' }),
        request(app)
          .delete(`/api/financial/direct-payments/${orderId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Anulación administrativa duplicada' }),
      ]);

      expect([del1.status, del2.status].sort()).toEqual([200, 404]);

      // Verificar reverso en BankAccountMovement
      const revBank = await prisma.bankAccountMovement.findFirst({
        where: {
          bankAccountId: usdAccountId,
          referenceNumber: ref,
          type: 'REVERSO',
        },
      });
      expect(revBank).toBeTruthy();
      expect(Number(revBank?.amount)).toBe(85);

      // Verificar reverso en StockMovement
      const revStock = await prisma.stockMovement.findFirst({
        where: {
          referenceNumber: { startsWith: 'REV-EGR-' },
          notes: { contains: ref },
        },
      });
      expect(revStock).toBeTruthy();
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA Y RBAC
  // =========================================================================
  describe('5. Validación estricta y RBAC', () => {
    it.each(['abc', '0', '-5', '1.5', '99999999999999999999999'])(
      'Debe rechazar ID malformado (%s) con 400 VALIDATION_ERROR en todos los endpoints',
      async (badId) => {
        const getRes = await request(app)
          .get(`/api/financial/direct-payments/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(getRes.status).toBe(400);
        expect(getRes.body.status).toBe('VALIDATION_ERROR');

        const payRes = await request(app)
          .post(`/api/financial/direct-payments/${badId}/pay`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ referenceNumber: 'REF-X' });
        expect(payRes.status).toBe(400);
        expect(payRes.body.status).toBe('VALIDATION_ERROR');

        const delRes = await request(app)
          .delete(`/api/financial/direct-payments/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(delRes.status).toBe(400);
        expect(delRes.body.status).toBe('VALIDATION_ERROR');
      }
    );

    it('Debe devolver 404 NOT_FOUND (sin filtrar P2025/500) para IDs inexistentes en todos los endpoints', async () => {
      const ghostId = '999999999';

      const checks = await Promise.all([
        request(app)
          .get(`/api/financial/direct-payments/${ghostId}`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post(`/api/financial/direct-payments/${ghostId}/submit`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post(`/api/financial/direct-payments/${ghostId}/approve`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .post(`/api/financial/direct-payments/${ghostId}/reject`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Motivo válido para 404' }),
        request(app)
          .post(`/api/financial/direct-payments/${ghostId}/payment-order`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .post(`/api/financial/direct-payments/${ghostId}/pay`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ referenceNumber: 'REF-GHOST' }),
        request(app)
          .post(`/api/financial/direct-payments/${ghostId}/cancel`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .delete(`/api/financial/direct-payments/${ghostId}`)
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      for (const res of checks) {
        expect(res.status).toBe(404);
        expect(res.body.status).toBe('NOT_FOUND');
      }
    });

    it('Debe rechazar campos extra (.strict() en Zod) en body y query con 400 VALIDATION_ERROR', async () => {
      const extraQuery = await request(app)
        .get('/api/financial/direct-payments?unknownParam=123')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(extraQuery.status).toBe(400);
      expect(extraQuery.body.status).toBe('VALIDATION_ERROR');

      const extraCreate = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Con campo extra',
          supplierId: activeSupplierId,
          amountPaid: 50,
          status: 'PAGADA', // campo inyectado
        });
      expect(extraCreate.status).toBe(400);
      expect(extraCreate.body.status).toBe('VALIDATION_ERROR');

      const extraSubmit = await request(app)
        .post('/api/financial/direct-payments/1/submit')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ injected: true });
      expect(extraSubmit.status).toBe(400);
      expect(extraSubmit.body.status).toBe('VALIDATION_ERROR');

      const extraPay = await request(app)
        .post('/api/financial/direct-payments/1/pay')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ referenceNumber: 'REF-1', hacked: true });
      expect(extraPay.status).toBe(400);
      expect(extraPay.body.status).toBe('VALIDATION_ERROR');
    });

    it('RBAC: Sin token (401), roles no autorizados (403) y bloqueo de immediateSettlement para COMPRAS/COORDINADOR (403)', async () => {
      // Sin JWT -> 401
      const noAuth = await request(app).get('/api/financial/direct-payments');
      expect(noAuth.status).toBe(401);

      // LABORATORIO y SOLICITANTE -> 403 en lectura y creación
      for (const token of [labToken, solicitanteToken]) {
        const listRes = await request(app)
          .get('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${token}`);
        expect(listRes.status).toBe(403);

        const postRes = await request(app)
          .post('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${token}`)
          .send({
            concept: 'Intento sin permiso',
            supplierId: activeSupplierId,
            amountPaid: 50,
          });
        expect(postRes.status).toBe(403);
      }

      // Bypass de immediateSettlement bloqueado para COMPRAS y COORDINADOR -> 403
      for (const token of [comprasToken, coordToken]) {
        const res = await request(app)
          .post('/api/financial/direct-payments')
          .set('Authorization', `Bearer ${token}`)
          .send({
            concept: 'Intento de liquidación inmediata sin rol Tesorería',
            supplierId: activeSupplierId,
            amountPaid: 50,
            transactionCurrency: 'USD',
            immediateSettlement: true,
          });
        expect(res.status).toBe(403);
      }

      // Segregación en acciones sensibles
      expect(
        (
          await request(app)
            .post('/api/financial/direct-payments/1/pay')
            .set('Authorization', `Bearer ${coordToken}`)
            .send({ referenceNumber: 'REF-NO' })
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .delete('/api/financial/direct-payments/1')
            .set('Authorization', `Bearer ${adminisToken}`)
        ).status
      ).toBe(403);
    });
  });
});
