import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { Prisma, PaymentOrderSourceType, PaymentOrderStatus } from '@prisma/client';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signToken(userId: number, roles: string[]) {
  return jwt.sign(
    {
      id: userId,
      username: 'ba_adv_tester',
      email: 'ba_adv_tester@idi.ucv.ve',
      department: 'Administración',
      roles,
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Adversarial Suite: Módulo /api/financial/bank-accounts (Blindaje completo)', () => {
  const ts = String(Date.now()).slice(-7);
  let seq = 0;

  function uniqueAccNum(prefix = '0134') {
    seq += 1;
    return `${prefix}-${ts}-${String(seq).padStart(4, '0')}`;
  }

  let testUserId: number;
  let adminToken: string;
  let adminisToken: string;
  let comprasToken: string;
  let coordToken: string;
  let solicitanteToken: string;
  let almacenToken: string;
  let labToken: string;

  const createdAccountIds: number[] = [];
  const createdOrderIds: bigint[] = [];
  const createdDirectPaymentIds: bigint[] = [];
  const createdPaymentOrderIds: bigint[] = [];
  const createdSupplierIds: number[] = [];

  async function createTestAccount(overrides?: Record<string, unknown>) {
    const res = await request(app)
      .post('/api/financial/bank-accounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bankName: `Banco Adversarial ${ts}-${seq + 1}`,
        accountNumber: uniqueAccNum(),
        type: 'CORRIENTE',
        currency: 'USD',
        holderName: 'INSTITUTO DE INMUNOLOGÍA CLÍNICA IDI',
        holderId: 'J-30589123-4',
        isActive: true,
        ...overrides,
      });
    if (res.status === 201 && res.body?.data?.id) {
      createdAccountIds.push(Number(res.body.data.id));
    }
    return res;
  }

  beforeAll(async () => {
    const existingUser = await prisma.user.findFirst();
    if (existingUser) {
      testUserId = existingUser.id;
    } else {
      const created = await prisma.user.create({
        data: {
          username: `ba_adv_${ts}`,
          email: `ba_adv_${ts}@idi.ucv.ve`,
          fullName: 'Tester Adversarial Bank Accounts',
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
    solicitanteToken = signToken(testUserId, ['SOLICITANTE']);
    almacenToken = signToken(testUserId, ['ALMACEN']);
    labToken = signToken(testUserId, ['LABORATORIO']);
  });

  afterAll(async () => {
    try {
      if (createdAccountIds.length > 0) {
        await prisma.bankAccountMovement.deleteMany({
          where: { bankAccountId: { in: createdAccountIds } },
        });
        await prisma.treasuryPaymentLine.deleteMany({
          where: { sourceAccountId: { in: createdAccountIds } },
        });
        await prisma.orderPayment.deleteMany({
          where: { sourceAccountId: { in: createdAccountIds } },
        });
      }
      if (createdPaymentOrderIds.length > 0) {
        await prisma.treasuryPayment.deleteMany({
          where: { paymentOrderId: { in: createdPaymentOrderIds } },
        });
        await prisma.paymentOrder.deleteMany({
          where: { id: { in: createdPaymentOrderIds } },
        });
      }
      if (createdDirectPaymentIds.length > 0) {
        await prisma.directPayment.deleteMany({
          where: { id: { in: createdDirectPaymentIds } },
        });
      }
      if (createdOrderIds.length > 0) {
        await prisma.orderPayment.deleteMany({
          where: { orderId: { in: createdOrderIds } },
        });
        await prisma.order.deleteMany({
          where: { id: { in: createdOrderIds } },
        });
      }
      if (createdAccountIds.length > 0) {
        await prisma.bankAccount.deleteMany({
          where: { id: { in: createdAccountIds } },
        });
      }
      if (createdSupplierIds.length > 0) {
        await prisma.supplier.deleteMany({
          where: { id: { in: createdSupplierIds } },
        });
      }
    } finally {
      await closeRedis().catch(() => undefined);
    }
  });

  // =========================================================================
  // 1. SALDOS Y MOVIMIENTOS
  // =========================================================================
  describe('1. Saldos y movimientos: montos inválidos, sobregiros y precisión decimal', () => {
    let balanceAccountId: number;

    beforeAll(async () => {
      const res = await createTestAccount({
        bankName: `Banco Saldos ${ts}`,
        currency: 'USD',
      });
      expect(res.status).toBe(201);
      expect(Number(res.body.data.currentBalance)).toBe(0);
      balanceAccountId = Number(res.body.data.id);
    });

    it('rechaza movimientos con monto 0, negativo, string o tipo inválido (400 VALIDATION_ERROR)', async () => {
      const invalidPayloads = [
        { type: 'INGRESO', amount: 0, description: 'Monto cero' },
        { type: 'INGRESO', amount: -50, description: 'Monto negativo' },
        { type: 'EGRESO', amount: -0.01, description: 'Egreso negativo' },
        { type: 'INGRESO', amount: '100', description: 'Monto string' },
        { type: 'AJUSTE_LOCO', amount: 10, description: 'Tipo inválido' },
        { type: 'INGRESO', amount: 10, description: '  ' },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .post(`/api/financial/bank-accounts/${balanceAccountId}/movements`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send(payload);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('rechaza decimales extremos (>2 decimales o desbordamiento Decimal(18,2))', async () => {
      const extremeAmounts = [10.123, 0.001, 0.009, 1e20, 999_999_999_999_999.99];

      for (const amount of extremeAmounts) {
        const res = await request(app)
          .post(`/api/financial/bank-accounts/${balanceAccountId}/movements`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            type: 'INGRESO',
            amount,
            description: `Monto extremo ${amount}`,
          });
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('bloquea egresos que superen el saldo disponible (evita sobregiros)', async () => {
      // Cuenta en 0.00 -> egreso de 0.01 debe fallar con 409 CONFLICT
      const over0 = await request(app)
        .post(`/api/financial/bank-accounts/${balanceAccountId}/movements`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          type: 'EGRESO',
          amount: 0.01,
          description: 'Intento sobregiro desde cero',
        });
      expect(over0.status).toBe(409);
      expect(over0.body.status).toBe('CONFLICT');

      // Fondear 100.00
      const dep = await request(app)
        .post(`/api/financial/bank-accounts/${balanceAccountId}/movements`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          type: 'INGRESO',
          amount: 100.0,
          referenceNumber: `DEP-INIT-${ts}`,
          description: 'Fondeo inicial de cuenta',
        });
      expect(dep.status).toBe(201);
      expect(Number(dep.body.data.currentBalance)).toBe(100);

      // Intentar egresar 100.01 -> rechazado
      const over100 = await request(app)
        .post(`/api/financial/bank-accounts/${balanceAccountId}/movements`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          type: 'EGRESO',
          amount: 100.01,
          description: 'Intento sobregiro por un centavo',
        });
      expect(over100.status).toBe(409);
      expect(over100.body.status).toBe('CONFLICT');

      // Egreso exacto de 100.00 -> permitido, saldo queda en 0.00
      const exact = await request(app)
        .post(`/api/financial/bank-accounts/${balanceAccountId}/movements`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          type: 'EGRESO',
          amount: 100.0,
          description: 'Retiro total exacto',
        });
      expect(exact.status).toBe(201);
      expect(Number(exact.body.data.currentBalance)).toBe(0);
    });

    it('mantiene consistencia exacta del saldo tras múltiples créditos y débitos con centavos', async () => {
      const ops: Array<{ type: 'INGRESO' | 'EGRESO'; amount: number }> = [
        { type: 'INGRESO', amount: 0.1 },
        { type: 'INGRESO', amount: 0.2 },
        { type: 'INGRESO', amount: 19.99 },
        { type: 'EGRESO', amount: 0.3 },
        { type: 'EGRESO', amount: 10.05 },
        { type: 'INGRESO', amount: 500.55 },
        { type: 'EGRESO', amount: 100.49 },
      ];
      // Saldo esperado: 0.10 + 0.20 + 19.99 - 0.30 - 10.05 + 500.55 - 100.49 = 410.00

      for (const [idx, op] of ops.entries()) {
        const res = await request(app)
          .post(`/api/financial/bank-accounts/${balanceAccountId}/movements`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            type: op.type,
            amount: op.amount,
            description: `Operación decimal #${idx + 1}`,
          });
        expect(res.status).toBe(201);
      }

      const accRes = await request(app)
        .get(`/api/financial/bank-accounts/${balanceAccountId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(accRes.status).toBe(200);
      expect(accRes.body.data.currentBalance).toBe('410');

      // Recalcular directamente desde bank_account_movements en PostgreSQL
      const movements = await prisma.bankAccountMovement.findMany({
        where: { bankAccountId: balanceAccountId },
      });
      const recomputed = movements.reduce((acc, m) => {
        if (m.type === 'EGRESO') return acc.minus(m.amount);
        return acc.plus(m.amount);
      }, new Prisma.Decimal(0));
      expect(recomputed.toFixed(2)).toBe('410.00');
    });
  });

  // =========================================================================
  // 2. UNICIDAD Y ESTADO DE CUENTA
  // =========================================================================
  describe('2. Unicidad de número de cuenta y bloqueo de cuentas inactivas', () => {
    it('rechaza números de cuenta duplicados (exacto, con espacios/guiones y en PUT)', async () => {
      const baseNum = uniqueAccNum('0105');
      const compactNum = baseNum.replace(/-/g, '');
      const spacedNum = baseNum.replace(/-/g, ' ');

      const first = await createTestAccount({
        bankName: `Mercantil Original ${ts}`,
        accountNumber: baseNum,
      });
      expect(first.status).toBe(201);

      // Duplicado exacto
      const dupExact = await createTestAccount({
        bankName: `Mercantil Dup Exacto ${ts}`,
        accountNumber: baseNum,
      });
      expect(dupExact.status).toBe(409);
      expect(dupExact.body.status).toBe('CONFLICT');

      // Duplicado sin guiones
      const dupCompact = await createTestAccount({
        bankName: `Mercantil Dup Compacto ${ts}`,
        accountNumber: compactNum,
      });
      expect(dupCompact.status).toBe(409);
      expect(dupCompact.body.status).toBe('CONFLICT');

      // Duplicado con espacios
      const dupSpaced = await createTestAccount({
        bankName: `Mercantil Dup Espacios ${ts}`,
        accountNumber: `  ${spacedNum}  `,
      });
      expect(dupSpaced.status).toBe(409);
      expect(dupSpaced.body.status).toBe('CONFLICT');

      // Crear segunda cuenta distinta e intentar actualizarla al número duplicado
      const second = await createTestAccount({
        bankName: `Mercantil Segunda ${ts}`,
        accountNumber: uniqueAccNum('0105'),
      });
      expect(second.status).toBe(201);

      const dupUpdate = await request(app)
        .put(`/api/financial/bank-accounts/${second.body.data.id}`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({ accountNumber: spacedNum });
      expect(dupUpdate.status).toBe(409);
      expect(dupUpdate.body.status).toBe('CONFLICT');
    });

    it('permite múltiples cuentas de caja/efectivo sin accountNumber (null)', async () => {
      const c1 = await createTestAccount({
        bankName: `Caja Chica 1 ${ts}`,
        accountNumber: null,
        type: 'EFECTIVO',
      });
      const c2 = await createTestAccount({
        bankName: `Caja Chica 2 ${ts}`,
        accountNumber: null,
        type: 'CAJA_CHICA',
      });
      expect(c1.status).toBe(201);
      expect(c2.status).toBe(201);
    });

    it('resuelve dos POST simultáneos con el mismo número de cuenta -> uno 201 y otro 409 (nunca 500 P2002)', async () => {
      const raceNum = uniqueAccNum('0191');
      const raceVariant = raceNum.replace(/-/g, ' ');

      const [r1, r2] = await Promise.all([
        createTestAccount({
          bankName: `BNC Carrera A ${ts}`,
          accountNumber: raceNum,
        }),
        createTestAccount({
          bankName: `BNC Carrera B ${ts}`,
          accountNumber: raceVariant,
        }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const conflictRes = r1.status === 409 ? r1 : r2;
      expect(conflictRes.body.status).toBe('CONFLICT');
    });

    it('rechaza registrar movimientos en una cuenta inactiva o cerrada', async () => {
      const acc = await createTestAccount({
        bankName: `Cuenta Inactiva ${ts}`,
      });
      expect(acc.status).toBe(201);
      const id = Number(acc.body.data.id);

      // Fondear primero para asegurar que no falla por saldo sino por estado inactivo
      const fund = await request(app)
        .post(`/api/financial/bank-accounts/${id}/movements`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: 'INGRESO',
          amount: 50,
          description: 'Fondeo antes de cerrar',
        });
      expect(fund.status).toBe(201);

      // Cerrar / desactivar la cuenta
      const deactivate = await request(app)
        .put(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });
      expect(deactivate.status).toBe(200);
      expect(deactivate.body.data.isActive).toBe(false);

      // Intentar INGRESO y EGRESO sobre cuenta inactiva
      const incRes = await request(app)
        .post(`/api/financial/bank-accounts/${id}/movements`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          type: 'INGRESO',
          amount: 25,
          description: 'Ingreso a cuenta cerrada',
        });
      expect(incRes.status).toBe(400);

      const expRes = await request(app)
        .post(`/api/financial/bank-accounts/${id}/movements`)
        .set('Authorization', `Bearer ${adminisToken}`)
        .send({
          type: 'EGRESO',
          amount: 10,
          description: 'Egreso de cuenta cerrada',
        });
      expect(expRes.status).toBe(400);
    });
  });

  // =========================================================================
  // 3. INTEGRIDAD REFERENCIAL E INMUTABILIDAD
  // =========================================================================
  describe('3. Integridad referencial (DELETE/cambio de moneda) e inmutabilidad de movimientos', () => {
    it('permite eliminar físicamente y cambiar moneda de una cuenta sin dependencias', async () => {
      const acc = await createTestAccount({
        bankName: `Cuenta Limpia ${ts}`,
        currency: 'USD',
      });
      expect(acc.status).toBe(201);
      const id = Number(acc.body.data.id);

      const changeCurr = await request(app)
        .put(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currency: 'EUR' });
      expect(changeCurr.status).toBe(200);
      expect(changeCurr.body.data.currency).toBe('EUR');

      const del = await request(app)
        .delete(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(del.status).toBe(200);

      const afterDel = await request(app)
        .get(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(afterDel.status).toBe(404);
    });

    it('bloquea DELETE (409) y cambio de moneda (409) cuando la cuenta tiene movimientos bancarios', async () => {
      const acc = await createTestAccount({
        bankName: `Cuenta Con Mov ${ts}`,
        currency: 'USD',
      });
      expect(acc.status).toBe(201);
      const id = Number(acc.body.data.id);

      const mov = await request(app)
        .post(`/api/financial/bank-accounts/${id}/movements`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: 'INGRESO',
          amount: 150,
          description: 'Depósito inicial',
        });
      expect(mov.status).toBe(201);
      const movementId = String(mov.body.data.movement.id);

      // Cambio de moneda -> 409 CONFLICT
      const currRes = await request(app)
        .put(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currency: 'VED' });
      expect(currRes.status).toBe(409);
      expect(currRes.body.status).toBe('CONFLICT');

      // Editar metadato descriptivo sin cambiar moneda -> 200 OK
      const nameRes = await request(app)
        .put(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bankName: `Cuenta Con Mov Renombrada ${ts}` });
      expect(nameRes.status).toBe(200);

      // Eliminar cuenta con movimientos -> 409 CONFLICT (nunca 500 P2003)
      const delRes = await request(app)
        .delete(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delRes.status).toBe(409);
      expect(delRes.body.status).toBe('CONFLICT');

      // Inmutabilidad: intentar modificar o eliminar el movimiento registrado -> 405 METHOD_NOT_ALLOWED
      const putMov = await request(app)
        .put(`/api/financial/bank-accounts/${id}/movements/${movementId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 999 });
      expect(putMov.status).toBe(405);

      const patchMov = await request(app)
        .patch(`/api/financial/bank-accounts/${id}/movements/${movementId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ description: 'Alterado' });
      expect(patchMov.status).toBe(405);

      const delMov = await request(app)
        .delete(`/api/financial/bank-accounts/${id}/movements/${movementId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delMov.status).toBe(405);

      // Confirmar que el movimiento sigue intacto en BD
      const persisted = await prisma.bankAccountMovement.findUnique({
        where: { id: BigInt(movementId) },
      });
      expect(persisted).not.toBeNull();
      expect(persisted?.amount.toFixed(2)).toBe('150.00');
    });

    it('bloquea DELETE (409) y cambio de moneda (409) cuando la cuenta tiene DirectPayment asociado', async () => {
      const acc = await createTestAccount({
        bankName: `Cuenta Con DirectPayment ${ts}`,
        currency: 'USD',
      });
      expect(acc.status).toBe(201);
      const id = Number(acc.body.data.id);

      const dp = await prisma.directPayment.create({
        data: {
          serviceOrderNumber: `OS-BA-ADV-${ts}`,
          concept: 'Servicio vinculado a cuenta',
          beneficiary: 'Proveedor Prueba (J-12345678-9)',
          sourceAccountId: id,
          amountPaid: new Prisma.Decimal(50),
          transactionCurrency: 'USD',
          exchangeRate: new Prisma.Decimal(1),
          equivalentAmountUsd: new Prisma.Decimal(50),
          registeredById: testUserId,
        },
      });
      createdDirectPaymentIds.push(dp.id);

      const currRes = await request(app)
        .put(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currency: 'VED' });
      expect(currRes.status).toBe(409);

      const delRes = await request(app)
        .delete(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delRes.status).toBe(409);
      expect(delRes.body.status).toBe('CONFLICT');
    });

    it('bloquea DELETE (409) y cambio de moneda (409) cuando la cuenta tiene OrderPayment o TreasuryPaymentLine', async () => {
      const acc = await createTestAccount({
        bankName: `Cuenta Con Liquidacion ${ts}`,
        currency: 'USD',
      });
      expect(acc.status).toBe(201);
      const id = Number(acc.body.data.id);

      const supplier = await prisma.supplier.create({
        data: {
          rifOrId: `J-8${ts}9`,
          name: `Proveedor BA Adv ${ts}`,
        },
      });
      createdSupplierIds.push(supplier.id);

      const usdCurrency = await prisma.currency.upsert({
        where: { code: 'USD' },
        update: {},
        create: { code: 'USD', name: 'Dólar', symbol: '$', isDefault: true },
      });

      const order = await prisma.order.create({
        data: {
          orderNumber: `OC-BA-ADV-${ts}`,
          supplierId: supplier.id,
          currency: 'USD',
          currencyId: usdCurrency.id,
          exchangeRate: new Prisma.Decimal(1),
          subtotal: new Prisma.Decimal(100),
          taxTotal: new Prisma.Decimal(0),
          total: new Prisma.Decimal(100),
          totalAmount: new Prisma.Decimal(100),
          totalAmountUsd: new Prisma.Decimal(100),
          createdById: testUserId,
        },
      });
      createdOrderIds.push(order.id);

      const po = await prisma.paymentOrder.create({
        data: {
          paymentOrderNumber: `OP-BA-ADV-${ts}`,
          sourceType: PaymentOrderSourceType.PURCHASE_ORDER,
          purchaseOrderId: order.id,
          supplierId: supplier.id,
          beneficiaryName: supplier.name,
          concept: 'Liquidación de prueba',
          debtCurrency: 'USD',
          totalDebtAmount: new Prisma.Decimal(100),
          paidAmount: new Prisma.Decimal(0),
          remainingBalance: new Prisma.Decimal(100),
          status: PaymentOrderStatus.APROBADA,
          createdById: testUserId,
        },
      });
      createdPaymentOrderIds.push(po.id);

      const tp = await prisma.treasuryPayment.create({
        data: {
          paymentNumber: `PAG-BA-ADV-${ts}`,
          paymentOrderId: po.id,
          paymentDate: new Date('2026-05-15T00:00:00.000Z'),
          totalEquivalentInDebtCurrency: new Prisma.Decimal(50),
          createdById: testUserId,
        },
      });

      await prisma.treasuryPaymentLine.create({
        data: {
          paymentId: tp.id,
          sourceAccountId: id,
          currency: 'USD',
          amountPaid: new Prisma.Decimal(50),
          exchangeRateValue: new Prisma.Decimal(1),
          equivalentDebtAmount: new Prisma.Decimal(50),
        },
      });

      const currRes = await request(app)
        .put(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currency: 'EUR' });
      expect(currRes.status).toBe(409);

      const delRes = await request(app)
        .delete(`/api/financial/bank-accounts/${id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delRes.status).toBe(409);
      expect(delRes.body.status).toBe('CONFLICT');
    });
  });

  // =========================================================================
  // 4. CONCURRENCIA SOBRE SALDO DISPONIBLE
  // =========================================================================
  describe('4. Concurrencia: egresos simultáneos compitiendo por el saldo', () => {
    it('dos egresos simultáneos de 70 USD sobre saldo de 100 USD -> uno 201, otro 409, saldo final 30.00', async () => {
      const acc = await createTestAccount({
        bankName: `Banco Carrera Saldo ${ts}`,
        currency: 'USD',
      });
      expect(acc.status).toBe(201);
      const id = Number(acc.body.data.id);

      const fund = await request(app)
        .post(`/api/financial/bank-accounts/${id}/movements`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: 'INGRESO',
          amount: 100.0,
          description: 'Fondeo para prueba de concurrencia',
        });
      expect(fund.status).toBe(201);

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/financial/bank-accounts/${id}/movements`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            type: 'EGRESO',
            amount: 70.0,
            description: 'Egreso concurrente #1',
          }),
        request(app)
          .post(`/api/financial/bank-accounts/${id}/movements`)
          .set('Authorization', `Bearer ${adminisToken}`)
          .send({
            type: 'EGRESO',
            amount: 70.0,
            description: 'Egreso concurrente #2',
          }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const dbAcc = await prisma.bankAccount.findUnique({ where: { id } });
      expect(dbAcc?.currentBalance.toFixed(2)).toBe('30.00');
    });

    it('5 egresos simultáneos de 30 USD sobre saldo de 100 USD -> exactamente 3 triunfan y 2 fallan, saldo final 10.00', async () => {
      const acc = await createTestAccount({
        bankName: `Banco Estres Saldo ${ts}`,
        currency: 'USD',
      });
      expect(acc.status).toBe(201);
      const id = Number(acc.body.data.id);

      const fund = await request(app)
        .post(`/api/financial/bank-accounts/${id}/movements`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: 'INGRESO',
          amount: 100.0,
          description: 'Fondeo estrés',
        });
      expect(fund.status).toBe(201);

      const responses = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          request(app)
            .post(`/api/financial/bank-accounts/${id}/movements`)
            .set('Authorization', `Bearer ${adminisToken}`)
            .send({
              type: 'EGRESO',
              amount: 30.0,
              description: `Egreso estrés #${i + 1}`,
            })
        )
      );

      const okCount = responses.filter((r) => r.status === 201).length;
      const conflictCount = responses.filter((r) => r.status === 409).length;
      expect(okCount).toBe(3);
      expect(conflictCount).toBe(2);

      const dbAcc = await prisma.bankAccount.findUnique({ where: { id } });
      expect(dbAcc?.currentBalance.toFixed(2)).toBe('10.00');

      const egressCount = await prisma.bankAccountMovement.count({
        where: { bankAccountId: id, type: 'EGRESO' },
      });
      expect(egressCount).toBe(3);
    });
  });

  // =========================================================================
  // 5. CONSULTAS, VALIDACIÓN ESTRICTA Y RBAC
  // =========================================================================
  describe('5. Consultas por fecha, validación estricta (.strict()), IDs y RBAC', () => {
    let queryAccountId: number;

    beforeAll(async () => {
      const acc = await createTestAccount({
        bankName: `Banco Consultas ${ts}`,
        currency: 'USD',
      });
      expect(acc.status).toBe(201);
      queryAccountId = Number(acc.body.data.id);

      // Registrar 3 movimientos en fechas distintas
      const dates = ['2026-05-14', '2026-05-15', '2026-05-16'];
      for (const d of dates) {
        const res = await request(app)
          .post(`/api/financial/bank-accounts/${queryAccountId}/movements`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            type: 'INGRESO',
            amount: 10,
            movementDate: d,
            description: `Movimiento del ${d}`,
          });
        expect(res.status).toBe(201);
      }
    });

    it('rechaza rango de fechas invertido (startDate > endDate) y fechas inexistentes (400 VALIDATION_ERROR)', async () => {
      const inverted = await request(app)
        .get(
          `/api/financial/bank-accounts/${queryAccountId}/movements?startDate=2026-05-20&endDate=2026-05-10`
        )
        .set('Authorization', `Bearer ${adminToken}`);
      expect(inverted.status).toBe(400);
      expect(inverted.body.status).toBe('VALIDATION_ERROR');

      const badCalendar = await request(app)
        .get(
          `/api/financial/bank-accounts/${queryAccountId}/movements?startDate=2026-02-30`
        )
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badCalendar.status).toBe(400);
      expect(badCalendar.body.status).toBe('VALIDATION_ERROR');

      const badLimit = await request(app)
        .get(`/api/financial/bank-accounts/${queryAccountId}/movements?limit=500`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badLimit.status).toBe(400);
      expect(badLimit.body.status).toBe('VALIDATION_ERROR');
    });

    it('incluye movimientos del día exacto cuando startDate === endDate (límite fin de día 23:59:59.999Z)', async () => {
      const res = await request(app)
        .get(
          `/api/financial/bank-accounts/${queryAccountId}/movements?startDate=2026-05-15&endDate=2026-05-15`
        )
        .set('Authorization', `Bearer ${comprasToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data.movements).toHaveLength(1);
      expect(res.body.data.movements[0].description).toBe(
        'Movimiento del 2026-05-15'
      );
    });

    it('rechaza IDs malformados (400 VALIDATION_ERROR) e IDs inexistentes (404 NOT_FOUND sin P2025)', async () => {
      const badIds = ['abc', '0', '-5', '1.5', '999999999999999'];
      for (const badId of badIds) {
        const g = await request(app)
          .get(`/api/financial/bank-accounts/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(g.status).toBe(400);
        expect(g.body.status).toBe('VALIDATION_ERROR');

        const p = await request(app)
          .put(`/api/financial/bank-accounts/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ bankName: 'Test' });
        expect(p.status).toBe(400);
        expect(p.body.status).toBe('VALIDATION_ERROR');

        const d = await request(app)
          .delete(`/api/financial/bank-accounts/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(d.status).toBe(400);
        expect(d.body.status).toBe('VALIDATION_ERROR');

        const m = await request(app)
          .get(`/api/financial/bank-accounts/${badId}/movements`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(m.status).toBe(400);
        expect(m.body.status).toBe('VALIDATION_ERROR');
      }

      const notFoundId = 99999999;
      const g404 = await request(app)
        .get(`/api/financial/bank-accounts/${notFoundId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(g404.status).toBe(404);
      expect(g404.body.status).toBe('NOT_FOUND');

      const p404 = await request(app)
        .put(`/api/financial/bank-accounts/${notFoundId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bankName: 'Inexistente' });
      expect(p404.status).toBe(404);
      expect(p404.body.status).toBe('NOT_FOUND');

      const d404 = await request(app)
        .delete(`/api/financial/bank-accounts/${notFoundId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(d404.status).toBe(404);
      expect(d404.body.status).toBe('NOT_FOUND');

      const m404 = await request(app)
        .post(`/api/financial/bank-accounts/${notFoundId}/movements`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: 'INGRESO',
          amount: 10,
          description: 'Cuenta no existe',
        });
      expect(m404.status).toBe(404);
      expect(m404.body.status).toBe('NOT_FOUND');
    });

    it('rechaza campos extra (.strict() en Zod) en body y query params', async () => {
      // POST con campo extra (ej. intento de inyectar currentBalance)
      const extraPost = await createTestAccount({
        currentBalance: 999999,
      });
      expect(extraPost.status).toBe(400);
      expect(extraPost.body.status).toBe('VALIDATION_ERROR');

      // PUT con campo extra y PUT vacío
      const extraPut = await request(app)
        .put(`/api/financial/bank-accounts/${queryAccountId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bankName: 'Valido', hackerField: true });
      expect(extraPut.status).toBe(400);
      expect(extraPut.body.status).toBe('VALIDATION_ERROR');

      const emptyPut = await request(app)
        .put(`/api/financial/bank-accounts/${queryAccountId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(emptyPut.status).toBe(400);
      expect(emptyPut.body.status).toBe('VALIDATION_ERROR');

      // POST movement con campo extra
      const extraMov = await request(app)
        .post(`/api/financial/bank-accounts/${queryAccountId}/movements`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: 'INGRESO',
          amount: 10,
          description: 'Con campo extra',
          currency: 'EUR',
        });
      expect(extraMov.status).toBe(400);
      expect(extraMov.body.status).toBe('VALIDATION_ERROR');

      // Query param extra en listado de cuentas y movimientos
      const extraQuery = await request(app)
        .get('/api/financial/bank-accounts?extraParam=1')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(extraQuery.status).toBe(400);
      expect(extraQuery.body.status).toBe('VALIDATION_ERROR');

      const badActiveOnly = await request(app)
        .get('/api/financial/bank-accounts?activeOnly=yes')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badActiveOnly.status).toBe(400);
      expect(badActiveOnly.body.status).toBe('VALIDATION_ERROR');

      const extraMovQuery = await request(app)
        .get(`/api/financial/bank-accounts/${queryAccountId}/movements?foo=bar`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(extraMovQuery.status).toBe(400);
      expect(extraMovQuery.body.status).toBe('VALIDATION_ERROR');

      // El cache-buster `_t` del cliente Axios debe ser aceptado en consultas GET
      const cacheBusterAccounts = await request(app)
        .get(`/api/financial/bank-accounts?_t=${Date.now()}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(cacheBusterAccounts.status).toBe(200);

      const cacheBusterMovs = await request(app)
        .get(
          `/api/financial/bank-accounts/${queryAccountId}/movements?_t=${Date.now()}`
        )
        .set('Authorization', `Bearer ${adminToken}`);
      expect(cacheBusterMovs.status).toBe(200);
    });

    it('aplica matriz RBAC estricta (401 sin token, 403 sin rol autorizado)', async () => {
      // Sin token -> 401
      const noAuth = await request(app).get('/api/financial/bank-accounts');
      expect(noAuth.status).toBe(401);

      // Roles sin acceso a lectura ni escritura
      for (const token of [solicitanteToken, almacenToken, labToken, coordToken]) {
        const rGet = await request(app)
          .get('/api/financial/bank-accounts')
          .set('Authorization', `Bearer ${token}`);
        expect(rGet.status).toBe(403);

        const rMovGet = await request(app)
          .get(`/api/financial/bank-accounts/${queryAccountId}/movements`)
          .set('Authorization', `Bearer ${token}`);
        expect(rMovGet.status).toBe(403);

        const rPost = await request(app)
          .post('/api/financial/bank-accounts')
          .set('Authorization', `Bearer ${token}`)
          .send({
            bankName: 'No permitido',
            type: 'CORRIENTE',
            currency: 'USD',
            holderName: 'IDI',
            holderId: 'J-12345678-0',
          });
        expect(rPost.status).toBe(403);

        const rMovPost = await request(app)
          .post(`/api/financial/bank-accounts/${queryAccountId}/movements`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            type: 'INGRESO',
            amount: 10,
            description: 'Sin permisos',
          });
        expect(rMovPost.status).toBe(403);
      }

      // COMPRAS puede leer, pero NO crear/editar/eliminar ni registrar movimientos
      const comprasRead = await request(app)
        .get(`/api/financial/bank-accounts/${queryAccountId}`)
        .set('Authorization', `Bearer ${comprasToken}`);
      expect(comprasRead.status).toBe(200);

      const comprasCreate = await request(app)
        .post('/api/financial/bank-accounts')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          bankName: 'Compras no crea',
          type: 'CORRIENTE',
          currency: 'USD',
          holderName: 'IDI',
          holderId: 'J-12345678-0',
        });
      expect(comprasCreate.status).toBe(403);

      const comprasMov = await request(app)
        .post(`/api/financial/bank-accounts/${queryAccountId}/movements`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          type: 'INGRESO',
          amount: 10,
          description: 'Compras no opera movimientos',
        });
      expect(comprasMov.status).toBe(403);

      // ADMINISTRACION NO puede eliminar cuentas (solo ADMINISTRADOR)
      const adminisDel = await request(app)
        .delete(`/api/financial/bank-accounts/${queryAccountId}`)
        .set('Authorization', `Bearer ${adminisToken}`);
      expect(adminisDel.status).toBe(403);
    });
  });
});
