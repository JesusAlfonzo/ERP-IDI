import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import {
  LocationType,
  OrderStatus,
  PaymentStatus,
  PurchaseRequisitionStatus,
  ReceptionStatus,
  SupplierType,
} from '@prisma/client';
import { getOrCreateTestDepartment } from './setup.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signToken(userId: number, roles: string[]): string {
  return jwt.sign(
    {
      id: userId,
      username: `ord_adv_${userId}`,
      email: `ord_adv_${userId}@idi.ucv.ve`,
      department: 'Pruebas',
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Adversarial Hardening Suite: /api/orders', () => {
  const RUN_TAG = `ORDADV${Date.now().toString().slice(-6)}`;

  let adminUserId: number;
  let adminToken: string;
  let comprasToken: string;
  let almacenistaToken: string;
  let administracionToken: string;
  let solicitanteToken: string;

  let categoryId: number;
  let baseUnitId: number;
  let purchaseUnitId: number;
  let locationId: number;
  let activeSalesSupplierId: number;
  let serviceOnlySupplierId: number;
  let inactiveSupplierId: number;
  let activeProductId: bigint;
  let inactiveProductId: bigint;
  let usdCurrencyId: number;
  let vesCurrencyId: number;
  let eurCurrencyId: number;
  let activeBankAccountId: number;
  let inactiveBankAccountId: number;

  const createdOrderIds: bigint[] = [];
  const createdBatchIds: bigint[] = [];
  const createdMovementIds: bigint[] = [];
  const createdRequisitionIds: bigint[] = [];

  async function createOrderInDb(
    overrides: Partial<{
      status: OrderStatus;
      receptionStatus: ReceptionStatus;
      paymentStatus: PaymentStatus;
      supplierId: number;
      currency: string;
      currencyId: number;
      exchangeRate: number;
      quantityOrdered: number;
      quantityReceived: number;
      unitPrice: number;
      multiplier: number;
    }> = {}
  ) {
    const qty = overrides.quantityOrdered ?? 10;
    const price = overrides.unitPrice ?? 20;
    const mult = overrides.multiplier ?? 1;
    const subtotal = Math.round(qty * price * 100) / 100;
    const tax = Math.round(subtotal * 0.16 * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;
    const rate = overrides.exchangeRate ?? 80;
    const currency = overrides.currency ?? 'USD';

    const order = await prisma.order.create({
      data: {
        orderNumber: `ORD-${RUN_TAG}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        supplierId: overrides.supplierId ?? activeSalesSupplierId,
        currency,
        currencyId: overrides.currencyId ?? usdCurrencyId,
        exchangeRate: rate,
        status: overrides.status ?? OrderStatus.ENVIADA,
        receptionStatus: overrides.receptionStatus ?? ReceptionStatus.PENDIENTE,
        paymentStatus: overrides.paymentStatus ?? PaymentStatus.PENDIENTE,
        subtotal,
        taxTotal: tax,
        total,
        taxableAmount: subtotal,
        exemptAmount: 0,
        taxAmount: tax,
        totalAmount: total,
        taxableAmountUsd: currency === 'USD' ? subtotal : Math.round((subtotal / rate) * 100) / 100,
        exemptAmountUsd: 0,
        taxAmountUsd: currency === 'USD' ? tax : Math.round((tax / rate) * 100) / 100,
        totalAmountUsd: currency === 'USD' ? total : Math.round((total / rate) * 100) / 100,
        totalAmountBs: currency === 'USD' ? Math.round(total * rate * 100) / 100 : total,
        createdById: adminUserId,
        items: {
          create: [
            {
              productId: activeProductId,
              unitId: baseUnitId,
              quantityOrdered: qty,
              quantityReceived: overrides.quantityReceived ?? 0,
              multiplier: mult,
              baseQuantity: qty * mult,
              unitPrice: price,
              taxRate: 16,
              isExempt: false,
              totalLine: total,
            },
          ],
        },
      },
      include: { items: true },
    });

    createdOrderIds.push(order.id);
    return order;
  }

  beforeAll(async () => {
    const adminUser =
      (await prisma.user.findUnique({ where: { username: 'admin' } })) ??
      (await prisma.user.findFirst({ where: { isActive: true }, orderBy: { id: 'asc' } }));

    if (!adminUser) {
      throw new Error('No hay usuario activo en la BD para ejecutar la suite de pruebas');
    }

    adminUserId = adminUser.id;
    adminToken = signToken(adminUserId, ['ADMINISTRADOR']);
    comprasToken = signToken(adminUserId, ['COMPRAS']);
    almacenistaToken = signToken(adminUserId, ['ALMACENISTA']);
    administracionToken = signToken(adminUserId, ['ADMINISTRACION']);
    solicitanteToken = signToken(adminUserId, ['SOLICITANTE']);

    const usd = await prisma.currency.upsert({
      where: { code: 'USD' },
      update: {},
      create: { code: 'USD', name: 'Dólar', symbol: '$', isDefault: true },
    });
    usdCurrencyId = usd.id;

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

    const latestVes = await prisma.currencyExchange.findFirst({
      where: { currencyId: ves.id },
      orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
    });
    if (!latestVes) {
      await prisma.currencyExchange.create({
        data: { currencyId: ves.id, rate: 80, effectiveDate: new Date(), createdById: adminUserId },
      });
    }
    const latestEur = await prisma.currencyExchange.findFirst({
      where: { currencyId: eur.id },
      orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
    });
    if (!latestEur) {
      await prisma.currencyExchange.create({
        data: { currencyId: eur.id, rate: 88, effectiveDate: new Date(), createdById: adminUserId },
      });
    }

    const cat = await prisma.category.create({
      data: { name: `Cat-${RUN_TAG}`, code: `CAT-${RUN_TAG}` },
    });
    categoryId = cat.id;

    const uBase = await prisma.unit.create({
      data: { name: `Unidad-${RUN_TAG}`, abbreviation: `U${RUN_TAG.slice(-5)}` },
    });
    baseUnitId = uBase.id;

    const uPurch = await prisma.unit.create({
      data: { name: `Caja-${RUN_TAG}`, abbreviation: `C${RUN_TAG.slice(-5)}` },
    });
    purchaseUnitId = uPurch.id;

    const loc = await prisma.location.create({
      data: {
        name: `Almacén-${RUN_TAG}`,
        type: LocationType.ALMACEN_GENERAL,
        description: 'Ubicación de pruebas adversariales',
      },
    });
    locationId = loc.id;

    const supSales = await prisma.supplier.create({
      data: {
        rifOrId: `J-${Date.now().toString().slice(-8)}-1`,
        name: `Proveedor Ventas ${RUN_TAG}`,
        supplierType: SupplierType.VENTAS,
        isActive: true,
      },
    });
    activeSalesSupplierId = supSales.id;

    const supServ = await prisma.supplier.create({
      data: {
        rifOrId: `J-${Date.now().toString().slice(-8)}-2`,
        name: `Proveedor Servicios ${RUN_TAG}`,
        supplierType: SupplierType.SERVICIOS,
        isActive: true,
      },
    });
    serviceOnlySupplierId = supServ.id;

    const supInactive = await prisma.supplier.create({
      data: {
        rifOrId: `J-${Date.now().toString().slice(-8)}-3`,
        name: `Proveedor Inactivo ${RUN_TAG}`,
        supplierType: SupplierType.VENTAS,
        isActive: false,
      },
    });
    inactiveSupplierId = supInactive.id;

    const prodActive = await prisma.product.create({
      data: {
        categoryId,
        baseUnitId,
        purchaseUnitId,
        conversionFactor: 10,
        name: `Producto Activo ${RUN_TAG}`,
        sku: `SKU-ACT-${RUN_TAG}`,
        isActive: true,
      },
    });
    activeProductId = prodActive.id;

    const prodInactive = await prisma.product.create({
      data: {
        categoryId,
        baseUnitId,
        name: `Producto Inactivo ${RUN_TAG}`,
        sku: `SKU-INA-${RUN_TAG}`,
        isActive: false,
      },
    });
    inactiveProductId = prodInactive.id;

    const activeAcc = await prisma.bankAccount.create({
      data: {
        bankName: `Banco Activo ${RUN_TAG}`,
        accountNumber: `0102-${RUN_TAG}-01`,
        type: 'CORRIENTE',
        currency: 'USD',
        holderName: 'IDI',
        holderId: 'J-00000001-0',
        isActive: true,
      },
    });
    activeBankAccountId = activeAcc.id;

    const inactiveAcc = await prisma.bankAccount.create({
      data: {
        bankName: `Banco Inactivo ${RUN_TAG}`,
        accountNumber: `0102-${RUN_TAG}-02`,
        type: 'CORRIENTE',
        currency: 'USD',
        holderName: 'IDI',
        holderId: 'J-00000001-0',
        isActive: false,
      },
    });
    inactiveBankAccountId = inactiveAcc.id;
  });

  afterAll(async () => {
    try {
      if (createdOrderIds.length > 0) {
        const movements = await prisma.stockMovement.findMany({
          where: { orderId: { in: createdOrderIds } },
          include: { items: true },
        });
        const batchIdsFromMovs = movements
          .flatMap((m) => m.items.map((i) => i.batchId))
          .filter((id): id is bigint => id !== null);
        const allBatchIds = Array.from(new Set([...createdBatchIds, ...batchIdsFromMovs]));
        const allMovIds = Array.from(
          new Set([...createdMovementIds, ...movements.map((m) => m.id)])
        );

        if (allMovIds.length > 0) {
          await prisma.stockMovementItem.deleteMany({
            where: { stockMovementId: { in: allMovIds } },
          });
          await prisma.stockMovement.deleteMany({
            where: { id: { in: allMovIds } },
          });
        }
        if (allBatchIds.length > 0) {
          await prisma.stockBatch.deleteMany({
            where: { id: { in: allBatchIds } },
          });
        }
        await prisma.orderPayment.deleteMany({
          where: { orderId: { in: createdOrderIds } },
        });
        await prisma.orderInvoice.deleteMany({
          where: { orderId: { in: createdOrderIds } },
        });
        await prisma.order.deleteMany({
          where: { id: { in: createdOrderIds } },
        });
      }
      if (createdRequisitionIds.length > 0) {
        await prisma.purchaseRequisition.deleteMany({
          where: { id: { in: createdRequisitionIds } },
        });
      }

      await prisma.bankAccount.deleteMany({
        where: { id: { in: [activeBankAccountId, inactiveBankAccountId] } },
      });
      await prisma.product.deleteMany({
        where: { id: { in: [activeProductId, inactiveProductId] } },
      });
      await prisma.supplier.deleteMany({
        where: {
          id: { in: [activeSalesSupplierId, serviceOnlySupplierId, inactiveSupplierId] },
        },
      });
      await prisma.location.deleteMany({ where: { id: locationId } });
      await prisma.unit.deleteMany({ where: { id: { in: [baseUnitId, purchaseUnitId] } } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
    } finally {
      await closeRedis();
    }
  });

  // =========================================================================
  // BLOQUE 1: Máquina de Estados y Recepción en Almacén
  // =========================================================================
  describe('Bloque 1: Máquina de estados y recepción en almacén', () => {
    it('1.1 Debe rechazar con 409 la recepción de una orden en estado BORRADOR sin crear lotes ni movimientos', async () => {
      const order = await createOrderInDb({ status: OrderStatus.BORRADOR });

      const res = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 5,
              lotNumber: `LOT-1-1-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');

      const movCount = await prisma.stockMovement.count({ where: { orderId: order.id } });
      expect(movCount).toBe(0);
    });

    it('1.2 Debe rechazar con 409 la recepción de una orden en estado CANCELADA sin crear lotes ni movimientos', async () => {
      const order = await createOrderInDb({ status: OrderStatus.CANCELADA });

      const res = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 5,
              lotNumber: `LOT-1-2-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');

      const movCount = await prisma.stockMovement.count({ where: { orderId: order.id } });
      expect(movCount).toBe(0);
    });

    it('1.3 Debe rechazar con 409 la recepción de una orden ya recibida al 100% (COMPLETADA / COMPLETO)', async () => {
      const order = await createOrderInDb({
        status: OrderStatus.COMPLETADA,
        receptionStatus: ReceptionStatus.COMPLETO,
        quantityOrdered: 10,
        quantityReceived: 10,
      });

      const res = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 1,
              lotNumber: `LOT-1-3-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');

      const movCount = await prisma.stockMovement.count({ where: { orderId: order.id } });
      expect(movCount).toBe(0);
    });

    it('1.4 Debe rechazar con 409 el envío (PATCH /send) de una orden que no está en BORRADOR', async () => {
      const orderEnviada = await createOrderInDb({ status: OrderStatus.ENVIADA });
      const orderCancelada = await createOrderInDb({ status: OrderStatus.CANCELADA });

      const res1 = await request(app)
        .patch(`/api/orders/${orderEnviada.id}/send`)
        .set('Authorization', `Bearer ${comprasToken}`);
      expect(res1.status).toBe(409);
      expect(res1.body.status).toBe('CONFLICT');

      const res2 = await request(app)
        .patch(`/api/orders/${orderCancelada.id}/send`)
        .set('Authorization', `Bearer ${comprasToken}`);
      expect(res2.status).toBe(409);
      expect(res2.body.status).toBe('CONFLICT');
    });

    it('1.5 Debe rechazar recepción parcial acumulativa que supere la cantidad ordenada', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });

      // 1ra recepción parcial: 6 de 10
      const res1 = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 6,
              lotNumber: `LOT-1-5A-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect(res1.status).toBe(200);
      expect(res1.body.data.status).toBe('PARCIAL');

      // 2da recepción parcial: intenta 5 (solo faltan 4)
      const res2 = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 5,
              lotNumber: `LOT-1-5B-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect([400, 409]).toContain(res2.status);

      const itemInDb = await prisma.orderItem.findUnique({ where: { id: order.items[0].id } });
      expect(Number(itemInDb?.quantityReceived)).toBe(6);
    });

    it('1.6 Debe rechazar ítems repetidos (orderItemId duplicado) en el mismo payload de recepción sin crear lotes', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });

      const res = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 8,
              lotNumber: `LOT-1-6A-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 8,
              lotNumber: `LOT-1-6B-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });

      expect(res.status).toBe(400);

      const itemInDb = await prisma.orderItem.findUnique({ where: { id: order.items[0].id } });
      expect(Number(itemInDb?.quantityReceived)).toBe(0);

      const movCount = await prisma.stockMovement.count({ where: { orderId: order.id } });
      expect(movCount).toBe(0);
    });

    it('1.7 Debe rechazar orderItemId perteneciente a otra orden sin crear StockMovement huérfano', async () => {
      const orderA = await createOrderInDb({ status: OrderStatus.ENVIADA });
      const orderB = await createOrderInDb({ status: OrderStatus.ENVIADA });

      const res = await request(app)
        .post(`/api/orders/${orderA.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(orderB.items[0].id),
              quantityReceived: 2,
              lotNumber: `LOT-1-7-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });

      expect([400, 404]).toContain(res.status);

      const movCount = await prisma.stockMovement.count({ where: { orderId: orderA.id } });
      expect(movCount).toBe(0);
    });

    it('1.8 Debe rechazar la creación de una orden de compra de bienes físicos con un proveedor exclusivo de SERVICIOS', async () => {
      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: serviceOnlySupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 10,
            },
          ],
        });

      if (res.status === 201 && res.body?.data?.id) {
        createdOrderIds.push(BigInt(res.body.data.id));
      }

      expect(res.status).toBe(400);
    });

    it('1.9 Debe devolver 409 CONFLICT controlado ante colisión de (productId, lotNumber, locationId) sin corromper quantityReceived', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });
      const sharedLot = `LOT-COLLISION-${RUN_TAG}`;

      const res1 = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 4,
              lotNumber: sharedLot,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect(res1.status).toBe(200);

      // Segundo intento usando exactamente el mismo lotNumber en la misma ubicación
      const res2 = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 4,
              lotNumber: sharedLot,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });

      expect(res2.status).toBe(409);
      expect(res2.body.status).toBe('CONFLICT');

      const itemInDb = await prisma.orderItem.findUnique({ where: { id: order.items[0].id } });
      expect(Number(itemInDb?.quantityReceived)).toBe(4);
    });
  });

  // =========================================================================
  // BLOQUE 2: Creación de Lotes, Costos y Referencias
  // =========================================================================
  describe('Bloque 2: Creación de lotes, costos y referencias', () => {
    it('2.1 Debe rechazar con 400 la recepción con fecha de vencimiento ya pasada o inválida', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });

      const pastRes = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 2,
              lotNumber: `LOT-PAST-${RUN_TAG}`,
              expirationDate: '2020-01-01',
              locationId,
            },
          ],
        });
      expect(pastRes.status).toBe(400);

      const invalidDateRes = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 2,
              lotNumber: `LOT-BADDATE-${RUN_TAG}`,
              expirationDate: 'no-es-una-fecha',
              locationId,
            },
          ],
        });
      expect(invalidDateRes.status).toBe(400);

      const movCount = await prisma.stockMovement.count({ where: { orderId: order.id } });
      expect(movCount).toBe(0);
    });

    it('2.2 Debe rechazar cantidades en 0 o negativas al crear orden y al recibir mercancía', async () => {
      const zeroCreate = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 0,
              unitPrice: 10,
            },
          ],
        });
      if (zeroCreate.status === 201 && zeroCreate.body?.data?.id) {
        createdOrderIds.push(BigInt(zeroCreate.body.data.id));
      }
      expect(zeroCreate.status).toBe(400);

      const negCreate = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: -5,
              unitPrice: 10,
            },
          ],
        });
      if (negCreate.status === 201 && negCreate.body?.data?.id) {
        createdOrderIds.push(BigInt(negCreate.body.data.id));
      }
      expect(negCreate.status).toBe(400);

      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });
      const negReceive = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: -3,
              lotNumber: `LOT-NEG-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect(negReceive.status).toBe(400);

      const zeroReceive = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 0,
              lotNumber: `LOT-ZERO-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect(zeroReceive.status).toBe(400);
    });

    it('2.3 Debe rechazar costos/precios unitarios o tasas de cambio en 0 o negativos', async () => {
      const negPrice = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: -10,
            },
          ],
        });
      if (negPrice.status === 201 && negPrice.body?.data?.id) {
        createdOrderIds.push(BigInt(negPrice.body.data.id));
      }
      expect(negPrice.status).toBe(400);

      const zeroPrice = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 0,
            },
          ],
        });
      if (zeroPrice.status === 201 && zeroPrice.body?.data?.id) {
        createdOrderIds.push(BigInt(zeroPrice.body.data.id));
      }
      expect(zeroPrice.status).toBe(400);

      const negRate = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: -80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 10,
            },
          ],
        });
      if (negRate.status === 201 && negRate.body?.data?.id) {
        createdOrderIds.push(BigInt(negRate.body.data.id));
      }
      expect(negRate.status).toBe(400);
    });

    it('2.4 Debe rechazar lotNumber vacío o con solo espacios en recepción', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });
      const res = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 2,
              lotNumber: '   ',
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect(res.status).toBe(400);
    });

    it('2.5 Debe devolver 404 NOT_FOUND si locationId no existe en recepción (sin P2003)', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });
      const res = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          items: [
            {
              orderItemId: Number(order.items[0].id),
              quantityReceived: 2,
              lotNumber: `LOT-NOLOC-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId: 999999,
            },
          ],
        });
      expect(res.status).toBe(404);
      expect(res.body.status).toBe('NOT_FOUND');
    });

    it('2.6 Debe rechazar proveedor inexistente (404) o inactivo (400/409) al crear/editar orden', async () => {
      const missingSup = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: 999999,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 10,
            },
          ],
        });
      expect(missingSup.status).toBe(404);
      expect(missingSup.body.status).toBe('NOT_FOUND');

      const inactiveSup = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: inactiveSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 10,
            },
          ],
        });
      if (inactiveSup.status === 201 && inactiveSup.body?.data?.id) {
        createdOrderIds.push(BigInt(inactiveSup.body.data.id));
      }
      expect([400, 409]).toContain(inactiveSup.status);
    });

    it('2.7 Debe rechazar producto inexistente/inactivo, unitId inexistente o currencyId inexistente (404/400 sin P2003)', async () => {
      const missingProd = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            { productId: 999999999, unitId: baseUnitId, quantityOrdered: 2, unitPrice: 10 },
          ],
        });
      expect(missingProd.status).toBe(404);

      const inactiveProd = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(inactiveProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      expect([400, 409]).toContain(inactiveProd.status);

      const missingUnit = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            { productId: Number(activeProductId), unitId: 999999, quantityOrdered: 2, unitPrice: 10 },
          ],
        });
      expect(missingUnit.status).toBe(404);

      const missingCurr = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: 999999,
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      if (missingCurr.status === 201 && missingCurr.body?.data?.id) {
        createdOrderIds.push(BigInt(missingCurr.body.data.id));
      }
      expect(missingCurr.status).toBe(404);
    });

    it('2.8 Debe rechazar requisitionId inexistente (404) o ya ADJUDICADA/CANCELADA (409)', async () => {
      const missingReq = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          requisitionId: 999999999,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      expect(missingReq.status).toBe(404);

      const dept = await getOrCreateTestDepartment();
      const canceledReq = await prisma.purchaseRequisition.create({
        data: {
          requisitionNumber: `REQ-CANC-${RUN_TAG}`,
          departmentId: dept.id,
          justification: 'Requisición cancelada de prueba',
          status: PurchaseRequisitionStatus.CANCELADA,
          createdById: adminUserId,
        },
      });
      createdRequisitionIds.push(canceledReq.id);

      const resCanceled = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          requisitionId: Number(canceledReq.id),
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      if (resCanceled.status === 201 && resCanceled.body?.data?.id) {
        createdOrderIds.push(BigInt(resCanceled.body.data.id));
      }
      expect(resCanceled.status).toBe(409);
    });
  });

  // =========================================================================
  // BLOQUE 3: Facturación, Pagos Multimoneda e Integridad ante Edición
  // =========================================================================
  describe('Bloque 3: Facturación, pagos multimoneda e integridad ante edición', () => {
    it('3.1 Debe rechazar con 409 registrar factura sobre orden BORRADOR o CANCELADA', async () => {
      const draftOrder = await createOrderInDb({ status: OrderStatus.BORRADOR });
      const canceledOrder = await createOrderInDb({ status: OrderStatus.CANCELADA });

      const resDraft = await request(app)
        .post(`/api/orders/${draftOrder.id}/invoices`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          invoiceNumber: `FAC-DRF-${RUN_TAG}`,
          invoiceDate: '2026-12-10',
          taxAmount: 16,
          totalAmount: 116,
        });
      expect(resDraft.status).toBe(409);

      const resCanc = await request(app)
        .post(`/api/orders/${canceledOrder.id}/invoices`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          invoiceNumber: `FAC-CNC-${RUN_TAG}`,
          invoiceDate: '2026-12-10',
          taxAmount: 16,
          totalAmount: 116,
        });
      expect(resCanc.status).toBe(409);
    });

    it('3.2 Debe rechazar factura con totalAmount <= 0, taxAmount < 0, taxAmount > totalAmount o fecha inválida', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });

      const badPayloads = [
        { invoiceNumber: `F1-${RUN_TAG}`, invoiceDate: '2026-12-10', taxAmount: 0, totalAmount: 0 },
        { invoiceNumber: `F2-${RUN_TAG}`, invoiceDate: '2026-12-10', taxAmount: 0, totalAmount: -50 },
        { invoiceNumber: `F3-${RUN_TAG}`, invoiceDate: '2026-12-10', taxAmount: -5, totalAmount: 50 },
        { invoiceNumber: `F4-${RUN_TAG}`, invoiceDate: '2026-12-10', taxAmount: 60, totalAmount: 50 },
        { invoiceNumber: `F5-${RUN_TAG}`, invoiceDate: 'fecha-mala', taxAmount: 5, totalAmount: 50 },
      ];

      for (const payload of badPayloads) {
        const res = await request(app)
          .post(`/api/orders/${order.id}/invoices`)
          .set('Authorization', `Bearer ${administracionToken}`)
          .send(payload);
        expect(res.status).toBe(400);
      }
    });

    it('3.3 Debe rechazar facturas cuyo monto acumulado exceda el total de la orden', async () => {
      // Orden total = 10 * 10 * 1.16 = 116.00 USD
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });

      const res1 = await request(app)
        .post(`/api/orders/${order.id}/invoices`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          invoiceNumber: `FAC-ACC-1-${RUN_TAG}`,
          invoiceDate: '2026-12-10',
          taxAmount: 12,
          totalAmount: 90,
        });
      expect(res1.status).toBe(201);

      // 2da factura: 90 + 30 = 120 > 116 -> debe rechazarse
      const res2 = await request(app)
        .post(`/api/orders/${order.id}/invoices`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          invoiceNumber: `FAC-ACC-2-${RUN_TAG}`,
          invoiceDate: '2026-12-10',
          taxAmount: 4,
          totalAmount: 30,
        });
      expect([400, 409]).toContain(res2.status);
    });

    it('3.4 Debe rechazar con 409 un invoiceNumber duplicado en la misma orden', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });
      const dupNumber = `FAC-DUP-${RUN_TAG}`;

      const res1 = await request(app)
        .post(`/api/orders/${order.id}/invoices`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          invoiceNumber: dupNumber,
          invoiceDate: '2026-12-10',
          taxAmount: 5,
          totalAmount: 40,
        });
      expect(res1.status).toBe(201);

      const res2 = await request(app)
        .post(`/api/orders/${order.id}/invoices`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          invoiceNumber: dupNumber,
          invoiceDate: '2026-12-10',
          taxAmount: 5,
          totalAmount: 40,
        });
      expect(res2.status).toBe(409);
    });

    it('3.5 Debe rechazar con 409 registrar pago sobre orden BORRADOR, CANCELADA o ya PAGADO', async () => {
      const draftOrder = await createOrderInDb({ status: OrderStatus.BORRADOR });
      const canceledOrder = await createOrderInDb({ status: OrderStatus.CANCELADA });
      const paidOrder = await createOrderInDb({
        status: OrderStatus.ENVIADA,
        paymentStatus: PaymentStatus.PAGADO,
      });

      for (const ord of [draftOrder, canceledOrder, paidOrder]) {
        const res = await request(app)
          .post(`/api/orders/${ord.id}/payments`)
          .set('Authorization', `Bearer ${administracionToken}`)
          .send({
            method: 'TRANSFERENCIA',
            amountPaid: 10,
            transactionCurrency: 'USD',
          });
        expect(res.status).toBe(409);
      }
    });

    it('3.6 Debe rechazar un pago que exceda el saldo pendiente (único o acumulado)', async () => {
      // Total = 116 USD
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });

      const res1 = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          amountPaid: 80,
          transactionCurrency: 'USD',
        });
      expect(res1.status).toBe(201);

      // Saldo restante = 36 USD; intenta pagar 50 USD
      const res2 = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          amountPaid: 50,
          transactionCurrency: 'USD',
        });
      expect(res2.status).toBe(400);
      expect(res2.body.message).toContain('supera la deuda restante');
    });

    it('3.7 Debe amortizar correctamente un pago en USD sobre una orden en VED sin exchangeRate explícito (usando tasa BCV, no 1.0)', async () => {
      // Obtener tasa BCV actual
      const ves = await prisma.currency.findFirst({
        where: { code: { in: ['VES', 'VED'] } },
        include: {
          exchanges: { orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }], take: 1 },
        },
      });
      const bcvUsd = ves?.exchanges[0]?.rate ? Number(ves.exchanges[0].rate) : 75;

      // Orden en VED por 100 * bcvUsd (ej. 8000 Bs. = 100 USD)
      const order = await createOrderInDb({
        status: OrderStatus.ENVIADA,
        currency: 'VED',
        currencyId: vesCurrencyId,
        exchangeRate: bcvUsd,
        quantityOrdered: 10,
        unitPrice: Math.round(bcvUsd * 10 * 100) / 100, // subtotal = 100 * bcvUsd, total = 116 * bcvUsd
      });

      // Pagamos 50 USD sin especificar exchangeRate
      const payRes = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          amountPaid: 50,
          transactionCurrency: 'USD',
        });
      expect(payRes.status).toBe(201);

      const expectedAmortizedBs = Math.round(50 * bcvUsd * 100) / 100;
      expect(payRes.body.data.alreadyPaidAgreed).toBeCloseTo(expectedAmortizedBs, 1);

      const summaryRes = await request(app)
        .get(`/api/orders/${order.id}/finance`)
        .set('Authorization', `Bearer ${administracionToken}`);
      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.data.alreadyPaidAgreed).toBeCloseTo(expectedAmortizedBs, 1);
    });

    it('3.8 Debe mantener consistencia exacta en conversión cruzada EUR ↔ VED entre registerPayment y GET /finance', async () => {
      // Orden en EUR por 116 EUR (10 * 10 + 16% IVA)
      const order = await createOrderInDb({
        status: OrderStatus.ENVIADA,
        currency: 'EUR',
        currencyId: eurCurrencyId,
        exchangeRate: 88,
        quantityOrdered: 10,
        unitPrice: 10,
      });

      // Pago en VED con tasa explícita 90 Bs/EUR: 4500 Bs -> 50 EUR
      const payRes = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          amountPaid: 4500,
          transactionCurrency: 'VED',
          exchangeRate: 90,
        });
      expect(payRes.status).toBe(201);
      expect(payRes.body.data.alreadyPaidAgreed).toBe(50);
      expect(payRes.body.data.remainingDebtAgreed).toBe(66);

      const summaryRes = await request(app)
        .get(`/api/orders/${order.id}/finance`)
        .set('Authorization', `Bearer ${administracionToken}`);
      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.data.alreadyPaidAgreed).toBe(50);
      expect(summaryRes.body.data.remainingAgreed).toBe(66);
    });

    it('3.9 Debe rechazar decimales extremos que amorticen 0.00 o montos fuera de rango', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });

      // 0.0001 USD redondea a 0.00 amortizado -> debe rechazarse
      const tinyRes = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'EFECTIVO',
          amountPaid: 0.0001,
          transactionCurrency: 'USD',
        });
      expect(tinyRes.status).toBe(400);

      // Monto gigantesco
      const hugeRes = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          amountPaid: 1e18,
          transactionCurrency: 'USD',
        });
      expect(hugeRes.status).toBe(400);
    });

    it('3.10 Debe rechazar sourceAccountId inexistente (404) o inactiva (409)', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });

      const missingAcc = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          sourceAccountId: 999999,
          amountPaid: 20,
          transactionCurrency: 'USD',
        });
      expect(missingAcc.status).toBe(404);

      const inactiveAcc = await request(app)
        .post(`/api/orders/${order.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          sourceAccountId: inactiveBankAccountId,
          amountPaid: 20,
          transactionCurrency: 'USD',
        });
      expect(inactiveAcc.status).toBe(409);
    });

    it('3.11 Debe rechazar con 409 editar una orden que no está en BORRADOR o que tiene facturas/pagos asociados', async () => {
      const sentOrder = await createOrderInDb({ status: OrderStatus.ENVIADA });

      const resSent = await request(app)
        .put(`/api/orders/${sentOrder.id}`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 1,
              unitPrice: 5,
            },
          ],
        });
      expect(resSent.status).toBe(409);

      // Orden en BORRADOR que tiene una factura asociada en DB (defensa en profundidad)
      const draftWithInv = await createOrderInDb({ status: OrderStatus.BORRADOR });
      await prisma.orderInvoice.create({
        data: {
          orderId: draftWithInv.id,
          invoiceNumber: `FAC-LOCK-${RUN_TAG}`,
          invoiceDate: new Date(),
          taxAmount: 10,
          totalAmount: 100,
        },
      });

      const resDraftLocked = await request(app)
        .put(`/api/orders/${draftWithInv.id}`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 1,
              unitPrice: 5,
            },
          ],
        });
      expect(resDraftLocked.status).toBe(409);
    });
  });

  // =========================================================================
  // BLOQUE 4: Concurrencia (Promise.all)
  // =========================================================================
  describe('Bloque 4: Concurrencia (Promise.all)', () => {
    it('4.1 Dos recepciones simultáneas por el 100% de la misma orden: solo 1 debe triunfar y sin doble ingreso de stock', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/orders/${order.id}/receive`)
          .set('Authorization', `Bearer ${almacenistaToken}`)
          .send({
            items: [
              {
                orderItemId: Number(order.items[0].id),
                quantityReceived: 10,
                lotNumber: `LOT-CONC-1A-${RUN_TAG}`,
                expirationDate: '2029-12-31',
                locationId,
              },
            ],
          }),
        request(app)
          .post(`/api/orders/${order.id}/receive`)
          .set('Authorization', `Bearer ${almacenistaToken}`)
          .send({
            items: [
              {
                orderItemId: Number(order.items[0].id),
                quantityReceived: 10,
                lotNumber: `LOT-CONC-1B-${RUN_TAG}`,
                expirationDate: '2029-12-31',
                locationId,
              },
            ],
          }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);

      const itemInDb = await prisma.orderItem.findUnique({ where: { id: order.items[0].id } });
      expect(Number(itemInDb?.quantityReceived)).toBe(10);

      const movs = await prisma.stockMovement.findMany({
        where: { orderId: order.id },
        include: { items: true },
      });
      expect(movs.length).toBe(1);
      const totalStockAdded = movs.flatMap((m) => m.items).reduce((s, i) => s + Number(i.quantity), 0);
      expect(totalStockAdded).toBe(10);
    });

    it('4.2 Dos recepciones parciales simultáneas (60% + 60%): solo 1 debe triunfar', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10 });

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/orders/${order.id}/receive`)
          .set('Authorization', `Bearer ${almacenistaToken}`)
          .send({
            items: [
              {
                orderItemId: Number(order.items[0].id),
                quantityReceived: 6,
                lotNumber: `LOT-CONC-2A-${RUN_TAG}`,
                expirationDate: '2029-12-31',
                locationId,
              },
            ],
          }),
        request(app)
          .post(`/api/orders/${order.id}/receive`)
          .set('Authorization', `Bearer ${almacenistaToken}`)
          .send({
            items: [
              {
                orderItemId: Number(order.items[0].id),
                quantityReceived: 6,
                lotNumber: `LOT-CONC-2B-${RUN_TAG}`,
                expirationDate: '2029-12-31',
                locationId,
              },
            ],
          }),
      ]);

      const okCount = [r1, r2].filter((r) => r.status === 200).length;
      const failCount = [r1, r2].filter((r) => r.status === 400 || r.status === 409).length;
      expect(okCount).toBe(1);
      expect(failCount).toBe(1);

      const itemInDb = await prisma.orderItem.findUnique({ where: { id: order.items[0].id } });
      expect(Number(itemInDb?.quantityReceived)).toBe(6);
    });

    it('4.3 Dos pagos simultáneos por el 100% del saldo: solo 1 debe triunfar (sin doble pago)', async () => {
      // Total = 116 USD
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/orders/${order.id}/payments`)
          .set('Authorization', `Bearer ${administracionToken}`)
          .send({
            method: 'TRANSFERENCIA',
            amountPaid: 116,
            transactionCurrency: 'USD',
            referenceNumber: `PAY-CONC-1A-${RUN_TAG}`,
          }),
        request(app)
          .post(`/api/orders/${order.id}/payments`)
          .set('Authorization', `Bearer ${administracionToken}`)
          .send({
            method: 'TRANSFERENCIA',
            amountPaid: 116,
            transactionCurrency: 'USD',
            referenceNumber: `PAY-CONC-1B-${RUN_TAG}`,
          }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const payments = await prisma.orderPayment.findMany({ where: { orderId: order.id } });
      expect(payments.length).toBe(1);
    });

    it('4.4 Dos pagos parciales simultáneos (60% + 60%) compitiendo por el saldo: solo 1 debe triunfar', async () => {
      // Total = 116 USD; 70 + 70 = 140 > 116
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA, quantityOrdered: 10, unitPrice: 10 });

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/orders/${order.id}/payments`)
          .set('Authorization', `Bearer ${administracionToken}`)
          .send({
            method: 'TRANSFERENCIA',
            amountPaid: 70,
            transactionCurrency: 'USD',
            referenceNumber: `PAY-CONC-2A-${RUN_TAG}`,
          }),
        request(app)
          .post(`/api/orders/${order.id}/payments`)
          .set('Authorization', `Bearer ${administracionToken}`)
          .send({
            method: 'TRANSFERENCIA',
            amountPaid: 70,
            transactionCurrency: 'USD',
            referenceNumber: `PAY-CONC-2B-${RUN_TAG}`,
          }),
      ]);

      const okCount = [r1, r2].filter((r) => r.status === 201).length;
      const failCount = [r1, r2].filter((r) => r.status === 400 || r.status === 409).length;
      expect(okCount).toBe(1);
      expect(failCount).toBe(1);

      const payments = await prisma.orderPayment.findMany({ where: { orderId: order.id } });
      expect(payments.length).toBe(1);
    });

    it('4.5 Dos envíos simultáneos (PATCH /send) sobre la misma orden BORRADOR: solo 1 debe triunfar', async () => {
      const order = await createOrderInDb({ status: OrderStatus.BORRADOR });

      const [r1, r2] = await Promise.all([
        request(app)
          .patch(`/api/orders/${order.id}/send`)
          .set('Authorization', `Bearer ${comprasToken}`),
        request(app)
          .patch(`/api/orders/${order.id}/send`)
          .set('Authorization', `Bearer ${comprasToken}`),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);
    });

    it('4.6 Dos creaciones simultáneas (POST /api/orders) deben generar orderNumber únicos sin P2002', async () => {
      const payload = {
        supplierId: activeSalesSupplierId,
        currency: 'USD',
        exchangeRate: 80,
        items: [
          {
            productId: Number(activeProductId),
            unitId: baseUnitId,
            quantityOrdered: 2,
            unitPrice: 10,
          },
        ],
      };

      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send(payload),
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send(payload),
      ]);

      if (r1.status === 201 && r1.body?.data?.id) createdOrderIds.push(BigInt(r1.body.data.id));
      if (r2.status === 201 && r2.body?.data?.id) createdOrderIds.push(BigInt(r2.body.data.id));

      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(r1.body.data.orderNumber).not.toBe(r2.body.data.orderNumber);
    });
  });

  // =========================================================================
  // BLOQUE 5: Validación Estricta (Zod .strict()), Errores HTTP y RBAC
  // =========================================================================
  describe('Bloque 5: Validación estricta (Zod .strict()), errores HTTP y RBAC', () => {
    it('5.1 Debe devolver 400 VALIDATION_ERROR para IDs malformados en todos los endpoints con :id / :orderId', async () => {
      const badIds = ['abc', '0', '-5', '1.5', '999999999999999999999999'];

      for (const badId of badIds) {
        const rGet = await request(app)
          .get(`/api/orders/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(rGet.status).toBe(400);
        expect(rGet.body.status).toBe('VALIDATION_ERROR');

        const rSend = await request(app)
          .patch(`/api/orders/${badId}/send`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(rSend.status).toBe(400);
        expect(rSend.body.status).toBe('VALIDATION_ERROR');

        const rRec = await request(app)
          .post(`/api/orders/${badId}/receive`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            items: [
              {
                orderItemId: 1,
                quantityReceived: 1,
                lotNumber: 'L1',
                expirationDate: '2029-12-31',
                locationId,
              },
            ],
          });
        expect(rRec.status).toBe(400);
        expect(rRec.body.status).toBe('VALIDATION_ERROR');

        const rFin = await request(app)
          .get(`/api/orders/${badId}/finance`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(rFin.status).toBe(400);
        expect(rFin.body.status).toBe('VALIDATION_ERROR');

        const rInv = await request(app)
          .post(`/api/orders/${badId}/invoices`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            invoiceNumber: 'F-BAD',
            invoiceDate: '2026-12-10',
            taxAmount: 1,
            totalAmount: 10,
          });
        expect(rInv.status).toBe(400);
        expect(rInv.body.status).toBe('VALIDATION_ERROR');

        const rPay = await request(app)
          .post(`/api/orders/${badId}/payments`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ method: 'TRANSFERENCIA', amountPaid: 10, transactionCurrency: 'USD' });
        expect(rPay.status).toBe(400);
        expect(rPay.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('5.2 Debe devolver 404 NOT_FOUND (sin 400 ni 500) para IDs inexistentes en todos los endpoints', async () => {
      const ghostId = '999999999';

      const rGet = await request(app)
        .get(`/api/orders/${ghostId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(rGet.status).toBe(404);
      expect(rGet.body.status).toBe('NOT_FOUND');

      const rPut = await request(app)
        .put(`/api/orders/${ghostId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 1,
              unitPrice: 10,
            },
          ],
        });
      expect(rPut.status).toBe(404);
      expect(rPut.body.status).toBe('NOT_FOUND');

      const rSend = await request(app)
        .patch(`/api/orders/${ghostId}/send`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(rSend.status).toBe(404);
      expect(rSend.body.status).toBe('NOT_FOUND');

      const rRec = await request(app)
        .post(`/api/orders/${ghostId}/receive`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              orderItemId: 1,
              quantityReceived: 1,
              lotNumber: 'L1',
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect(rRec.status).toBe(404);
      expect(rRec.body.status).toBe('NOT_FOUND');

      const rFin = await request(app)
        .get(`/api/orders/${ghostId}/finance`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(rFin.status).toBe(404);
      expect(rFin.body.status).toBe('NOT_FOUND');

      const rInv = await request(app)
        .post(`/api/orders/${ghostId}/invoices`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          invoiceNumber: 'F-404',
          invoiceDate: '2026-12-10',
          taxAmount: 1,
          totalAmount: 10,
        });
      expect(rInv.status).toBe(404);
      expect(rInv.body.status).toBe('NOT_FOUND');

      const rPay = await request(app)
        .post(`/api/orders/${ghostId}/payments`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ method: 'TRANSFERENCIA', amountPaid: 10, transactionCurrency: 'USD' });
      expect(rPay.status).toBe(404);
      expect(rPay.body.status).toBe('NOT_FOUND');
    });

    it('5.3 Debe rechazar con 400 VALIDATION_ERROR campos extra (.strict() en Zod) en payloads de escritura', async () => {
      const draftOrder = await createOrderInDb({ status: OrderStatus.BORRADOR });
      const sentOrder = await createOrderInDb({ status: OrderStatus.ENVIADA });

      const rCreate = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          status: 'COMPLETADA', // campo prohibido
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      if (rCreate.status === 201 && rCreate.body?.data?.id) {
        createdOrderIds.push(BigInt(rCreate.body.data.id));
      }
      expect(rCreate.status).toBe(400);
      expect(rCreate.body.status).toBe('VALIDATION_ERROR');

      const rUpdate = await request(app)
        .put(`/api/orders/${draftOrder.id}`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currency: 'USD',
          exchangeRate: 80,
          injectedHack: true,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      expect(rUpdate.status).toBe(400);
      expect(rUpdate.body.status).toBe('VALIDATION_ERROR');

      const rReceive = await request(app)
        .post(`/api/orders/${sentOrder.id}/receive`)
        .set('Authorization', `Bearer ${almacenistaToken}`)
        .send({
          extraField: 'nope',
          items: [
            {
              orderItemId: Number(sentOrder.items[0].id),
              quantityReceived: 1,
              lotNumber: `LOT-EXT-${RUN_TAG}`,
              expirationDate: '2029-12-31',
              locationId,
            },
          ],
        });
      expect(rReceive.status).toBe(400);
      expect(rReceive.body.status).toBe('VALIDATION_ERROR');

      const rInv = await request(app)
        .post(`/api/orders/${sentOrder.id}/invoices`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          invoiceNumber: `FAC-EXT-${RUN_TAG}`,
          invoiceDate: '2026-12-10',
          taxAmount: 1,
          totalAmount: 10,
          unknownField: 123,
        });
      expect(rInv.status).toBe(400);
      expect(rInv.body.status).toBe('VALIDATION_ERROR');

      const rPay = await request(app)
        .post(`/api/orders/${sentOrder.id}/payments`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          method: 'TRANSFERENCIA',
          amountPaid: 10,
          transactionCurrency: 'USD',
          paymentStatus: 'PAGADO',
        });
      expect(rPay.status).toBe(400);
      expect(rPay.body.status).toBe('VALIDATION_ERROR');
    });

    it('5.4 Debe rechazar query params inválidos en GET /api/orders con 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get('/api/orders?status=ESTADO_INVENTADO')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('5.5 Matriz RBAC: roles no autorizados (SOLICITANTE, BIOANALISTA, COORDINADOR, INVESTIGADOR) reciben 403', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA });
      const unauthorizedRoles = ['SOLICITANTE', 'BIOANALISTA', 'COORDINADOR', 'INVESTIGADOR'];

      for (const role of unauthorizedRoles) {
        const tok = signToken(adminUserId, [role]);

        expect((await request(app).get('/api/orders').set('Authorization', `Bearer ${tok}`)).status).toBe(403);
        expect((await request(app).get(`/api/orders/${order.id}`).set('Authorization', `Bearer ${tok}`)).status).toBe(403);
        expect((await request(app).post('/api/orders').set('Authorization', `Bearer ${tok}`).send({})).status).toBe(403);
        expect((await request(app).put(`/api/orders/${order.id}`).set('Authorization', `Bearer ${tok}`).send({})).status).toBe(403);
        expect((await request(app).patch(`/api/orders/${order.id}/send`).set('Authorization', `Bearer ${tok}`)).status).toBe(403);
        expect((await request(app).post(`/api/orders/${order.id}/receive`).set('Authorization', `Bearer ${tok}`).send({})).status).toBe(403);
        expect((await request(app).get(`/api/orders/${order.id}/finance`).set('Authorization', `Bearer ${tok}`)).status).toBe(403);
        expect((await request(app).post(`/api/orders/${order.id}/invoices`).set('Authorization', `Bearer ${tok}`).send({})).status).toBe(403);
        expect((await request(app).post(`/api/orders/${order.id}/payments`).set('Authorization', `Bearer ${tok}`).send({})).status).toBe(403);
      }
    });

    it('5.6 Matriz RBAC: segregación estricta entre COMPRAS, ALMACENISTA y ADMINISTRACION', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA });

      // COMPRAS no puede recibir mercancía física
      const comprasReceive = await request(app)
        .post(`/api/orders/${order.id}/receive`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({});
      expect(comprasReceive.status).toBe(403);

      // ALMACENISTA no puede crear, editar, enviar, facturar, pagar ni consultar finanzas
      expect((await request(app).post('/api/orders').set('Authorization', `Bearer ${almacenistaToken}`).send({})).status).toBe(403);
      expect((await request(app).put(`/api/orders/${order.id}`).set('Authorization', `Bearer ${almacenistaToken}`).send({})).status).toBe(403);
      expect((await request(app).patch(`/api/orders/${order.id}/send`).set('Authorization', `Bearer ${almacenistaToken}`)).status).toBe(403);
      expect((await request(app).get(`/api/orders/${order.id}/finance`).set('Authorization', `Bearer ${almacenistaToken}`)).status).toBe(403);
      expect((await request(app).post(`/api/orders/${order.id}/invoices`).set('Authorization', `Bearer ${almacenistaToken}`).send({})).status).toBe(403);
      expect((await request(app).post(`/api/orders/${order.id}/payments`).set('Authorization', `Bearer ${almacenistaToken}`).send({})).status).toBe(403);

      // ADMINISTRACION no puede crear, editar, enviar ni recibir mercancía física
      expect((await request(app).post('/api/orders').set('Authorization', `Bearer ${administracionToken}`).send({})).status).toBe(403);
      expect((await request(app).put(`/api/orders/${order.id}`).set('Authorization', `Bearer ${administracionToken}`).send({})).status).toBe(403);
      expect((await request(app).patch(`/api/orders/${order.id}/send`).set('Authorization', `Bearer ${administracionToken}`)).status).toBe(403);
      expect((await request(app).post(`/api/orders/${order.id}/receive`).set('Authorization', `Bearer ${administracionToken}`).send({})).status).toBe(403);
    });

    it('5.7 Coherencia RBAC: ADMINISTRACION debe poder leer GET /api/orders y GET /api/orders/:id (200)', async () => {
      const order = await createOrderInDb({ status: OrderStatus.ENVIADA });

      const listRes = await request(app)
        .get('/api/orders')
        .set('Authorization', `Bearer ${administracionToken}`);
      expect(listRes.status).toBe(200);

      const detailRes = await request(app)
        .get(`/api/orders/${order.id}`)
        .set('Authorization', `Bearer ${administracionToken}`);
      expect(detailRes.status).toBe(200);
    });

    it('5.8 Sin token JWT o con token inválido debe devolver 401 UNAUTHORIZED', async () => {
      const rNoToken = await request(app).get('/api/orders');
      expect(rNoToken.status).toBe(401);

      const rBadToken = await request(app)
        .get('/api/orders')
        .set('Authorization', 'Bearer token.invalido.aqui');
      expect(rBadToken.status).toBe(401);
    });
  });
});
