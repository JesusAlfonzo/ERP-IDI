import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import { PurchaseRequisitionStatus, SupplierType } from '@prisma/client';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signToken(userId: number, roles: string[]): string {
  return jwt.sign(
    {
      id: userId,
      username: `pr_adv_${userId}`,
      email: `pr_adv_${userId}@idi.ucv.ve`,
      department: 'Pruebas',
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Adversarial Hardening Suite: /api/purchase-requisitions', () => {
  const RUN_TAG = `PRADV${Date.now().toString().slice(-6)}`;

  let adminUserId: number;
  let adminToken: string;
  let comprasToken: string;
  let administracionToken: string;
  let almacenistaToken: string;
  let solicitanteToken: string;
  let laboratorioToken: string;
  let coordinadorToken: string;

  let categoryId: number;
  let baseUnitId: number;
  let purchaseUnitId: number;
  let activeDeptId: number;
  let inactiveDeptId: number;
  let activeProductId: bigint;
  let secondActiveProductId: bigint;
  let inactiveProductId: bigint;
  let activeSalesSupplierId: number;
  let inactiveSupplierId: number;
  let serviceOnlySupplierId: number;
  let usdCurrencyId: number;
  let eurCurrencyId: number;
  let vesCurrencyId: number;

  const createdRequisitionIds: bigint[] = [];
  const createdOrderIds: bigint[] = [];

  async function createRequisitionInDb(
    status: PurchaseRequisitionStatus = PurchaseRequisitionStatus.BORRADOR
  ) {
    const req = await prisma.purchaseRequisition.create({
      data: {
        requisitionNumber: `PRE-DB-${RUN_TAG}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        departmentId: activeDeptId,
        departmentSection: `Area-${RUN_TAG}`,
        justification: 'Preorden creada en BD para pruebas adversariales',
        status,
        createdById: adminUserId,
        items: {
          create: [
            {
              productId: activeProductId,
              unitId: baseUnitId,
              quantityRequested: 5,
              estimatedPrice: 25.5,
            },
          ],
        },
      },
      include: { items: true },
    });
    createdRequisitionIds.push(req.id);
    return req;
  }

  beforeAll(async () => {
    const adminUser =
      (await prisma.user.findUnique({ where: { username: 'admin' } })) ??
      (await prisma.user.findFirst({ where: { isActive: true }, orderBy: { id: 'asc' } }));

    if (!adminUser) {
      throw new Error('No hay usuario activo en la BD para ejecutar la suite');
    }

    adminUserId = adminUser.id;
    adminToken = signToken(adminUserId, ['ADMINISTRADOR']);
    comprasToken = signToken(adminUserId, ['COMPRAS']);
    administracionToken = signToken(adminUserId, ['ADMINISTRACION']);
    almacenistaToken = signToken(adminUserId, ['ALMACENISTA']);
    solicitanteToken = signToken(adminUserId, ['SOLICITANTE']);
    laboratorioToken = signToken(adminUserId, ['LABORATORIO']);
    coordinadorToken = signToken(adminUserId, ['COORDINADOR']);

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
      data: { name: `Unidad-${RUN_TAG}`, abbreviation: `UB${RUN_TAG.slice(-5)}` },
    });
    baseUnitId = uBase.id;

    const uPurch = await prisma.unit.create({
      data: { name: `Caja10-${RUN_TAG}`, abbreviation: `CJ${RUN_TAG.slice(-5)}` },
    });
    purchaseUnitId = uPurch.id;

    const depActive = await prisma.department.create({
      data: { name: `DepAct-${RUN_TAG}`, code: `DA-${RUN_TAG}`, isActive: true },
    });
    activeDeptId = depActive.id;

    const depInactive = await prisma.department.create({
      data: { name: `DepInact-${RUN_TAG}`, code: `DI-${RUN_TAG}`, isActive: false },
    });
    inactiveDeptId = depInactive.id;

    const prod1 = await prisma.product.create({
      data: {
        name: `ProdActivo1-${RUN_TAG}`,
        sku: `SKU-PR1-${RUN_TAG}`,
        categoryId,
        baseUnitId,
        purchaseUnitId,
        conversionFactor: 10,
        isTaxExempt: false,
        isActive: true,
      },
    });
    activeProductId = prod1.id;

    const prod2 = await prisma.product.create({
      data: {
        name: `ProdActivo2-${RUN_TAG}`,
        sku: `SKU-PR2-${RUN_TAG}`,
        categoryId,
        baseUnitId,
        conversionFactor: 1,
        isTaxExempt: true,
        isActive: true,
      },
    });
    secondActiveProductId = prod2.id;

    const prodInact = await prisma.product.create({
      data: {
        name: `ProdInactivo-${RUN_TAG}`,
        sku: `SKU-PRI-${RUN_TAG}`,
        categoryId,
        baseUnitId,
        conversionFactor: 1,
        isActive: false,
      },
    });
    inactiveProductId = prodInact.id;

    const supActive = await prisma.supplier.create({
      data: {
        rifOrId: `J-A-${RUN_TAG}`,
        name: `ProvVentas-${RUN_TAG}`,
        supplierType: SupplierType.VENTAS,
        isActive: true,
      },
    });
    activeSalesSupplierId = supActive.id;

    const supInactive = await prisma.supplier.create({
      data: {
        rifOrId: `J-I-${RUN_TAG}`,
        name: `ProvInact-${RUN_TAG}`,
        supplierType: SupplierType.VENTAS,
        isActive: false,
      },
    });
    inactiveSupplierId = supInactive.id;

    const supService = await prisma.supplier.create({
      data: {
        rifOrId: `J-S-${RUN_TAG}`,
        name: `ProvServ-${RUN_TAG}`,
        supplierType: SupplierType.SERVICIOS,
        isActive: true,
      },
    });
    serviceOnlySupplierId = supService.id;
  });

  afterAll(async () => {
    try {
      const linkedOrders = await prisma.order.findMany({
        where: {
          OR: [
            { id: { in: createdOrderIds } },
            { requisitionId: { in: createdRequisitionIds } },
            { supplierId: { in: [activeSalesSupplierId, inactiveSupplierId, serviceOnlySupplierId] } },
          ],
        },
        select: { id: true },
      });
      const orderIdsToDelete = linkedOrders.map((o) => o.id);

      if (orderIdsToDelete.length > 0) {
        await prisma.orderItem.deleteMany({
          where: { orderId: { in: orderIdsToDelete } },
        });
        await prisma.order.deleteMany({
          where: { id: { in: orderIdsToDelete } },
        });
      }

      if (createdRequisitionIds.length > 0) {
        await prisma.purchaseRequisitionItem.deleteMany({
          where: { requisitionId: { in: createdRequisitionIds } },
        });
        await prisma.purchaseRequisition.deleteMany({
          where: { id: { in: createdRequisitionIds } },
        });
      }

      await prisma.purchaseRequisition.deleteMany({
        where: { departmentId: { in: [activeDeptId, inactiveDeptId] } },
      });

      await prisma.product.deleteMany({
        where: { id: { in: [activeProductId, secondActiveProductId, inactiveProductId] } },
      });
      await prisma.supplier.deleteMany({
        where: { id: { in: [activeSalesSupplierId, inactiveSupplierId, serviceOnlySupplierId] } },
      });
      await prisma.department.deleteMany({
        where: { id: { in: [activeDeptId, inactiveDeptId] } },
      });
      await prisma.unit.deleteMany({
        where: { id: { in: [baseUnitId, purchaseUnitId] } },
      });
      await prisma.category.deleteMany({
        where: { id: categoryId },
      });
    } finally {
      await closeRedis();
    }
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA (.strict()) Y RBAC
  // =========================================================================
  describe('5. Validación estricta y RBAC', () => {
    it('5.1 Debe rechazar IDs malformados con 400 VALIDATION_ERROR en todos los endpoints /:id', async () => {
      const badIds = ['abc', '0', '-5', '1.5'];

      for (const badId of badIds) {
        const resGet = await request(app)
          .get(`/api/purchase-requisitions/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(resGet.status).toBe(400);
        expect(resGet.body.status).toBe('VALIDATION_ERROR');

        const resPatch = await request(app)
          .patch(`/api/purchase-requisitions/${badId}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'EN_COTIZACION' });
        expect(resPatch.status).toBe(400);
        expect(resPatch.body.status).toBe('VALIDATION_ERROR');

        const resConvert = await request(app)
          .post(`/api/purchase-requisitions/${badId}/convert-to-order`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            supplierId: activeSalesSupplierId,
            currencyId: usdCurrencyId,
            items: [
              {
                productId: Number(activeProductId),
                unitId: baseUnitId,
                quantityOrdered: 1,
                unitPrice: 10,
              },
            ],
          });
        expect(resConvert.status).toBe(400);
        expect(resConvert.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('5.2 Debe responder 404 NOT_FOUND para IDs inexistentes sin filtrar P2025/P2003 en 500', async () => {
      const missingId = '999999999';

      const resGet = await request(app)
        .get(`/api/purchase-requisitions/${missingId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(resGet.status).toBe(404);
      expect(resGet.body.status).toBe('NOT_FOUND');

      const resPatch = await request(app)
        .patch(`/api/purchase-requisitions/${missingId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'EN_COTIZACION' });
      expect(resPatch.status).toBe(404);
      expect(resPatch.body.status).toBe('NOT_FOUND');

      const resConvert = await request(app)
        .post(`/api/purchase-requisitions/${missingId}/convert-to-order`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 1,
              unitPrice: 10,
            },
          ],
        });
      expect(resConvert.status).toBe(404);
      expect(resConvert.body.status).toBe('NOT_FOUND');
    });

    it('5.3 Debe rechazar campos extra (.strict()) en body y query, permitiendo _t en query', async () => {
      const existing = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);

      const resQueryExtra = await request(app)
        .get('/api/purchase-requisitions?extraField=malicious')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(resQueryExtra.status).toBe(400);
      expect(resQueryExtra.body.status).toBe('VALIDATION_ERROR');

      const resQueryCacheBuster = await request(app)
        .get('/api/purchase-requisitions?_t=1700000000')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(resQueryCacheBuster.status).toBe(200);

      const resCreateExtra = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Prueba con campo extra',
          status: 'ADJUDICADA',
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityRequested: 2,
            },
          ],
        });
      expect(resCreateExtra.status).toBe(400);
      expect(resCreateExtra.body.status).toBe('VALIDATION_ERROR');

      const resPatchExtra = await request(app)
        .patch(`/api/purchase-requisitions/${existing.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'CANCELADA', hacked: true });
      expect(resPatchExtra.status).toBe(400);
      expect(resPatchExtra.body.status).toBe('VALIDATION_ERROR');

      const resConvertExtra = await request(app)
        .post(`/api/purchase-requisitions/${existing.id}/convert-to-order`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          extraProp: 'nope',
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 1,
              unitPrice: 10,
            },
          ],
        });
      expect(resConvertExtra.status).toBe(400);
      expect(resConvertExtra.body.status).toBe('VALIDATION_ERROR');
    });

    it('5.4 Debe rechazar peticiones sin autenticación o con token inválido con 401', async () => {
      const resNoAuth = await request(app).get('/api/purchase-requisitions');
      expect(resNoAuth.status).toBe(401);

      const resBadToken = await request(app)
        .get('/api/purchase-requisitions')
        .set('Authorization', 'Bearer token.invalido.aqui');
      expect(resBadToken.status).toBe(401);
    });

    it('5.5 Debe denegar (403) a roles sin permiso (SOLICITANTE, LABORATORIO, COORDINADOR) en todos los endpoints', async () => {
      const existing = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const unauthorizedTokens = [solicitanteToken, laboratorioToken, coordinadorToken];

      for (const token of unauthorizedTokens) {
        expect(
          (await request(app).get('/api/purchase-requisitions').set('Authorization', `Bearer ${token}`)).status
        ).toBe(403);
        expect(
          (await request(app).get(`/api/purchase-requisitions/${existing.id}`).set('Authorization', `Bearer ${token}`)).status
        ).toBe(403);
        expect(
          (
            await request(app)
              .post('/api/purchase-requisitions')
              .set('Authorization', `Bearer ${token}`)
              .send({
                departmentId: activeDeptId,
                justification: 'No autorizado',
                items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 1 }],
              })
          ).status
        ).toBe(403);
        expect(
          (
            await request(app)
              .patch(`/api/purchase-requisitions/${existing.id}/status`)
              .set('Authorization', `Bearer ${token}`)
              .send({ status: 'CANCELADA' })
          ).status
        ).toBe(403);
        expect(
          (
            await request(app)
              .post(`/api/purchase-requisitions/${existing.id}/convert-to-order`)
              .set('Authorization', `Bearer ${token}`)
              .send({
                supplierId: activeSalesSupplierId,
                currencyId: usdCurrencyId,
                items: [
                  { productId: Number(activeProductId), unitId: baseUnitId, quantityOrdered: 1, unitPrice: 10 },
                ],
              })
          ).status
        ).toBe(403);
      }
    });

    it('5.6 Debe permitir lectura (200) a ALMACENISTA pero denegar (403) creación, cambio de estado y conversión', async () => {
      const existing = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);

      expect(
        (await request(app).get('/api/purchase-requisitions').set('Authorization', `Bearer ${almacenistaToken}`)).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/purchase-requisitions/${existing.id}`)
            .set('Authorization', `Bearer ${almacenistaToken}`)
        ).status
      ).toBe(200);

      expect(
        (
          await request(app)
            .post('/api/purchase-requisitions')
            .set('Authorization', `Bearer ${almacenistaToken}`)
            .send({
              departmentId: activeDeptId,
              justification: 'Almacenista intentando crear',
              items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 1 }],
            })
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .patch(`/api/purchase-requisitions/${existing.id}/status`)
            .set('Authorization', `Bearer ${almacenistaToken}`)
            .send({ status: 'CANCELADA' })
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${existing.id}/convert-to-order`)
            .set('Authorization', `Bearer ${almacenistaToken}`)
            .send({
              supplierId: activeSalesSupplierId,
              currencyId: usdCurrencyId,
              items: [
                { productId: Number(activeProductId), unitId: baseUnitId, quantityOrdered: 1, unitPrice: 10 },
              ],
            })
        ).status
      ).toBe(403);

      // Verificar que COMPRAS y ADMINISTRACION sí pueden leer
      expect(
        (await request(app).get(`/api/purchase-requisitions/${existing.id}`).set('Authorization', `Bearer ${comprasToken}`)).status
      ).toBe(200);
      expect(
        (await request(app).get(`/api/purchase-requisitions/${existing.id}`).set('Authorization', `Bearer ${administracionToken}`)).status
      ).toBe(200);
    });
  });
});
