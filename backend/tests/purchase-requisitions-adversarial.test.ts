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
    it('5.1 Debe rechazar IDs malformados y overflow BIGINT (> int8 max) con 400 VALIDATION_ERROR en todos los endpoints /:id', async () => {
      const badIds = ['abc', '0', '-5', '1.5', '9223372036854775808', '9999999999999999999'];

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

  // =========================================================================
  // 3. ÍTEMS, LÍMITES NUMÉRICOS E INTEGRIDAD DE CATÁLOGOS
  // =========================================================================
  describe('3. Ítems y límites numéricos', () => {
    it('3.1 Debe rechazar lista de ítems vacía o ausente con 400 VALIDATION_ERROR', async () => {
      const resEmpty = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Sin ítems',
          items: [],
        });
      expect(resEmpty.status).toBe(400);
      expect(resEmpty.body.status).toBe('VALIDATION_ERROR');

      const resMissing = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Sin propiedad items',
        });
      expect(resMissing.status).toBe(400);
      expect(resMissing.body.status).toBe('VALIDATION_ERROR');
    });

    it('3.2 Debe rechazar quantityRequested en 0, negativo, >2 decimales o overflow Decimal(12,2)', async () => {
      const invalidQuantities: unknown[] = [0, -5, 0.001, 1.123, 99_999_999_999.99, 'abc'];

      for (const qty of invalidQuantities) {
        const res = await request(app)
          .post('/api/purchase-requisitions')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            departmentId: activeDeptId,
            justification: 'Prueba límite cantidad',
            items: [
              {
                productId: Number(activeProductId),
                unitId: baseUnitId,
                quantityRequested: qty,
              },
            ],
          });
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('3.3 Debe rechazar estimatedPrice en 0, negativo, >4 decimales o overflow, y aceptar null/omitido', async () => {
      const invalidPrices: unknown[] = [0, -10, 10.12345, 100_000_000_000_000, 'invalid'];

      for (const price of invalidPrices) {
        const res = await request(app)
          .post('/api/purchase-requisitions')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            departmentId: activeDeptId,
            justification: 'Prueba límite precio estimado',
            items: [
              {
                productId: Number(activeProductId),
                unitId: baseUnitId,
                quantityRequested: 2,
                estimatedPrice: price,
              },
            ],
          });
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      const resNullPrice = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Precio estimado nulo permitido',
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityRequested: 2.25,
              estimatedPrice: null,
            },
          ],
        });
      expect(resNullPrice.status).toBe(201);
      createdRequisitionIds.push(BigInt(resNullPrice.body.data.id));
    });

    it('3.4 Debe rechazar productos duplicados en el mismo payload de creación', async () => {
      const res = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Productos duplicados',
          items: [
            { productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 2 },
            { productId: Number(activeProductId), unitId: purchaseUnitId, quantityRequested: 3 },
          ],
        });
      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('3.5 Debe rechazar justificación vacía/solo espacios y departmentSection solo espacios sin departmentId', async () => {
      const resBlankJust = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: '    ',
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 1 }],
        });
      expect(resBlankJust.status).toBe(400);
      expect(resBlankJust.body.status).toBe('VALIDATION_ERROR');

      const resBlankDept = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentSection: '   ',
          justification: 'Justificación válida',
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 1 }],
        });
      expect(resBlankDept.status).toBe(400);
      expect(resBlankDept.body.status).toBe('VALIDATION_ERROR');
    });

    it('3.6 Debe validar existencia y estado activo de departamento, unidad y producto (404/409 sin P2003)', async () => {
      // Departamento inexistente -> 404
      const resNoDep = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: 999999999,
          justification: 'Dep inexistente',
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 1 }],
        });
      expect(resNoDep.status).toBe(404);
      expect(resNoDep.body.status).toBe('NOT_FOUND');

      // Departamento inactivo -> 409
      const resInactDep = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: inactiveDeptId,
          justification: 'Dep inactivo',
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 1 }],
        });
      expect(resInactDep.status).toBe(409);
      expect(resInactDep.body.status).toBe('CONFLICT');

      // Departamento inactivo vía departmentSection (sin departmentId) -> 409
      const resInactDepSection = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentSection: `DepInact-${RUN_TAG}`,
          justification: 'Dep inactivo por nombre',
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityRequested: 1 }],
        });
      expect(resInactDepSection.status).toBe(409);
      expect(resInactDepSection.body.status).toBe('CONFLICT');

      // Unidad inexistente -> 404 (nunca P2003)
      const resNoUnit = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Unidad inexistente',
          items: [{ productId: Number(activeProductId), unitId: 999999999, quantityRequested: 1 }],
        });
      expect(resNoUnit.status).toBe(404);
      expect(resNoUnit.body.status).toBe('NOT_FOUND');

      // Producto inexistente -> 404
      const resNoProd = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Producto inexistente',
          items: [{ productId: 999999999, unitId: baseUnitId, quantityRequested: 1 }],
        });
      expect(resNoProd.status).toBe(404);
      expect(resNoProd.body.status).toBe('NOT_FOUND');

      // Producto inactivo -> 409
      const resInactProd = await request(app)
        .post('/api/purchase-requisitions')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          departmentId: activeDeptId,
          justification: 'Producto inactivo',
          items: [{ productId: Number(inactiveProductId), unitId: baseUnitId, quantityRequested: 1 }],
        });
      expect(resInactProd.status).toBe(409);
      expect(resInactProd.body.status).toBe('CONFLICT');
      expect(resInactProd.body.message).toMatch(/deshabilitado/i);
    });
  });

  // =========================================================================
  // 1. MÁQUINA DE ESTADOS (PATCH /:id/status)
  // =========================================================================
  describe('1. Máquina de estados', () => {
    it('1.1 Debe permitir transiciones válidas: BORRADOR -> EN_COTIZACION, BORRADOR -> CANCELADA y EN_COTIZACION -> CANCELADA', async () => {
      const req1 = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const resToCot = await request(app)
        .patch(`/api/purchase-requisitions/${req1.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'EN_COTIZACION' });
      expect(resToCot.status).toBe(200);
      expect(resToCot.body.data.status).toBe('EN_COTIZACION');

      const resCotToCanc = await request(app)
        .patch(`/api/purchase-requisitions/${req1.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'CANCELADA' });
      expect(resCotToCanc.status).toBe(200);
      expect(resCotToCanc.body.data.status).toBe('CANCELADA');

      const req2 = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const resBorToCanc = await request(app)
        .patch(`/api/purchase-requisitions/${req2.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'CANCELADA' });
      expect(resBorToCanc.status).toBe(200);
      expect(resBorToCanc.body.data.status).toBe('CANCELADA');
    });

    it('1.2 Debe rechazar (409 CONFLICT) la transición manual a ADJUDICADA vía PATCH /:id/status', async () => {
      const reqBor = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const res1 = await request(app)
        .patch(`/api/purchase-requisitions/${reqBor.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'ADJUDICADA' });
      expect(res1.status).toBe(409);
      expect(res1.body.status).toBe('CONFLICT');

      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const res2 = await request(app)
        .patch(`/api/purchase-requisitions/${reqCot.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'ADJUDICADA' });
      expect(res2.status).toBe(409);
      expect(res2.body.status).toBe('CONFLICT');
    });

    it('1.3 Debe bloquear (409 CONFLICT) cualquier cambio de estado sobre una preorden ya ADJUDICADA', async () => {
      const reqAdj = await createRequisitionInDb(PurchaseRequisitionStatus.ADJUDICADA);

      for (const nextStatus of ['BORRADOR', 'EN_COTIZACION', 'CANCELADA', 'ADJUDICADA']) {
        const res = await request(app)
          .patch(`/api/purchase-requisitions/${reqAdj.id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: nextStatus });
        expect(res.status).toBe(409);
        expect(res.body.status).toBe('CONFLICT');
      }

      const verify = await prisma.purchaseRequisition.findUnique({ where: { id: reqAdj.id } });
      expect(verify?.status).toBe(PurchaseRequisitionStatus.ADJUDICADA);
    });

    it('1.4 Debe bloquear (409 CONFLICT) cualquier cambio de estado sobre una preorden ya CANCELADA', async () => {
      const reqCanc = await createRequisitionInDb(PurchaseRequisitionStatus.CANCELADA);

      for (const nextStatus of ['BORRADOR', 'EN_COTIZACION', 'ADJUDICADA', 'CANCELADA']) {
        const res = await request(app)
          .patch(`/api/purchase-requisitions/${reqCanc.id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: nextStatus });
        expect(res.status).toBe(409);
        expect(res.body.status).toBe('CONFLICT');
      }

      const verify = await prisma.purchaseRequisition.findUnique({ where: { id: reqCanc.id } });
      expect(verify?.status).toBe(PurchaseRequisitionStatus.CANCELADA);
    });

    it('1.5 Debe bloquear (409 CONFLICT) retrocesos (EN_COTIZACION -> BORRADOR) y transiciones redundantes', async () => {
      const reqBor = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const resSameBor = await request(app)
        .patch(`/api/purchase-requisitions/${reqBor.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'BORRADOR' });
      expect(resSameBor.status).toBe(409);

      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const resBack = await request(app)
        .patch(`/api/purchase-requisitions/${reqCot.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'BORRADOR' });
      expect(resBack.status).toBe(409);

      const resSameCot = await request(app)
        .patch(`/api/purchase-requisitions/${reqCot.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'EN_COTIZACION' });
      expect(resSameCot.status).toBe(409);
    });

    it('1.6 Debe rechazar estados inexistentes con 400 VALIDATION_ERROR', async () => {
      const reqBor = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const res = await request(app)
        .patch(`/api/purchase-requisitions/${reqBor.id}/status`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ status: 'APROBADA' });
      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 2. CONVERSIÓN A ORDEN DE COMPRA (POST /:id/convert-to-order)
  // =========================================================================
  describe('2. Conversión a Orden de Compra', () => {
    it('2.1 Debe rechazar (409 CONFLICT) convertir una preorden en estado BORRADOR sin crear órdenes', async () => {
      const reqBor = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const res = await request(app)
        .post(`/api/purchase-requisitions/${reqBor.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 20,
            },
          ],
        });
      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');

      const ordersCount = await prisma.order.count({ where: { requisitionId: reqBor.id } });
      expect(ordersCount).toBe(0);
    });

    it('2.2 Debe rechazar (409 CONFLICT) convertir una preorden en estado CANCELADA', async () => {
      const reqCanc = await createRequisitionInDb(PurchaseRequisitionStatus.CANCELADA);
      const res = await request(app)
        .post(`/api/purchase-requisitions/${reqCanc.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          exchangeRate: 80,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 20,
            },
          ],
        });
      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');

      const ordersCount = await prisma.order.count({ where: { requisitionId: reqCanc.id } });
      expect(ordersCount).toBe(0);
    });

    it('2.3 Debe rechazar (409 CONFLICT) convertir por segunda vez una preorden ya ADJUDICADA', async () => {
      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const payload = {
        supplierId: activeSalesSupplierId,
        currencyId: usdCurrencyId,
        exchangeRate: 80,
        items: [
          {
            productId: Number(activeProductId),
            unitId: baseUnitId,
            quantityOrdered: 4,
            unitPrice: 15,
          },
        ],
      };

      const first = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send(payload);
      expect(first.status).toBe(201);
      createdOrderIds.push(BigInt(first.body.data.id));

      const second = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send(payload);
      expect(second.status).toBe(409);
      expect(second.body.status).toBe('CONFLICT');

      const ordersCount = await prisma.order.count({ where: { requisitionId: reqCot.id } });
      expect(ordersCount).toBe(1);
    });

    it('2.4 Debe rechazar (409 CONFLICT) crear orden directa vía POST /api/orders vinculada a preorden en BORRADOR', async () => {
      const reqBor = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          exchangeRate: 80,
          requisitionId: Number(reqBor.id),
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');
    });

    it('2.5 Debe rechazar payloads inválidos al convertir (sin proveedor, sin moneda, items vacíos, <=0, duplicados)', async () => {
      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);

      // Sin supplierId
      const resNoSup = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          currencyId: usdCurrencyId,
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityOrdered: 1, unitPrice: 10 }],
        });
      expect(resNoSup.status).toBe(400);
      expect(resNoSup.body.status).toBe('VALIDATION_ERROR');

      // Sin moneda
      const resNoCurr = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityOrdered: 1, unitPrice: 10 }],
        });
      expect(resNoCurr.status).toBe(400);
      expect(resNoCurr.body.status).toBe('VALIDATION_ERROR');

      // items vacíos
      const resEmptyItems = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          items: [],
        });
      expect(resEmptyItems.status).toBe(400);
      expect(resEmptyItems.body.status).toBe('VALIDATION_ERROR');

      // unitPrice = 0 y quantityOrdered = -1
      const resZeroPrice = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          items: [{ productId: Number(activeProductId), unitId: baseUnitId, quantityOrdered: 1, unitPrice: 0 }],
        });
      expect(resZeroPrice.status).toBe(400);
      expect(resZeroPrice.body.status).toBe('VALIDATION_ERROR');

      // Productos duplicados
      const resDup = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          items: [
            { productId: Number(activeProductId), unitId: baseUnitId, quantityOrdered: 1, unitPrice: 10 },
            { productId: Number(activeProductId), unitId: purchaseUnitId, quantityOrdered: 2, unitPrice: 50 },
          ],
        });
      expect(resDup.status).toBe(400);
      expect(resDup.body.status).toBe('VALIDATION_ERROR');
    });

    it('2.6 Debe rechazar proveedor, producto, unidad o moneda inexistentes/inactivos al convertir', async () => {
      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const validItem = {
        productId: Number(activeProductId),
        unitId: baseUnitId,
        quantityOrdered: 2,
        unitPrice: 10,
      };

      // Proveedor inexistente -> 404
      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
            .set('Authorization', `Bearer ${comprasToken}`)
            .send({ supplierId: 999999999, currencyId: usdCurrencyId, items: [validItem] })
        ).status
      ).toBe(404);

      // Proveedor inactivo -> 409
      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
            .set('Authorization', `Bearer ${comprasToken}`)
            .send({ supplierId: inactiveSupplierId, currencyId: usdCurrencyId, items: [validItem] })
        ).status
      ).toBe(409);

      // Proveedor de SERVICIOS -> 400
      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
            .set('Authorization', `Bearer ${comprasToken}`)
            .send({ supplierId: serviceOnlySupplierId, currencyId: usdCurrencyId, items: [validItem] })
        ).status
      ).toBe(400);

      // Producto inexistente -> 404
      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
            .set('Authorization', `Bearer ${comprasToken}`)
            .send({
              supplierId: activeSalesSupplierId,
              currencyId: usdCurrencyId,
              items: [{ ...validItem, productId: 999999999 }],
            })
        ).status
      ).toBe(404);

      // Producto inactivo -> 409
      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
            .set('Authorization', `Bearer ${comprasToken}`)
            .send({
              supplierId: activeSalesSupplierId,
              currencyId: usdCurrencyId,
              items: [{ ...validItem, productId: Number(inactiveProductId) }],
            })
        ).status
      ).toBe(409);

      // Unidad inexistente -> 404
      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
            .set('Authorization', `Bearer ${comprasToken}`)
            .send({
              supplierId: activeSalesSupplierId,
              currencyId: usdCurrencyId,
              items: [{ ...validItem, unitId: 999999999 }],
            })
        ).status
      ).toBe(404);

      // Moneda inexistente -> 404
      expect(
        (
          await request(app)
            .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
            .set('Authorization', `Bearer ${comprasToken}`)
            .send({
              supplierId: activeSalesSupplierId,
              currencyId: 999999999,
              items: [validItem],
            })
        ).status
      ).toBe(404);

      // La preorden sigue EN_COTIZACION y sin órdenes huérfanas
      const verify = await prisma.purchaseRequisition.findUnique({ where: { id: reqCot.id } });
      expect(verify?.status).toBe(PurchaseRequisitionStatus.EN_COTIZACION);
      expect(await prisma.order.count({ where: { requisitionId: reqCot.id } })).toBe(0);
    });

    it('2.7 Debe rechazar (404 NOT_FOUND) itemId inexistente o perteneciente a otra preorden', async () => {
      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const otherReq = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);
      const foreignItemId = otherReq.items[0]!.id;

      const resForeign = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          items: [
            {
              itemId: Number(foreignItemId),
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      expect(resForeign.status).toBe(404);
      expect(resForeign.body.status).toBe('NOT_FOUND');

      // itemId existente en la misma preorden pero con productId distinto -> 400
      const resMismatch = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          items: [
            {
              itemId: Number(reqCot.items[0]!.id),
              productId: Number(secondActiveProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });
      expect(resMismatch.status).toBe(400);

      // itemId duplicado en la misma conversión -> 400 VALIDATION_ERROR
      const resDupItemId = await request(app)
        .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          items: [
            {
              itemId: Number(reqCot.items[0]!.id),
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 1,
              unitPrice: 10,
            },
            {
              itemId: Number(reqCot.items[0]!.id),
              productId: Number(secondActiveProductId),
              unitId: baseUnitId,
              quantityOrdered: 1,
              unitPrice: 10,
            },
          ],
        });
      expect(resDupItemId.status).toBe(400);
      expect(resDupItemId.body.status).toBe('VALIDATION_ERROR');

      const verify = await prisma.purchaseRequisition.findUnique({ where: { id: reqCot.id } });
      expect(verify?.status).toBe(PurchaseRequisitionStatus.EN_COTIZACION);
      expect(await prisma.order.count({ where: { requisitionId: reqCot.id } })).toBe(0);
    });

    it('2.8 Debe conservar exactamente ítems, cantidades, precios, moneda y cálculo SENIAT al convertir (USD y EUR)', async () => {
      // Caso A: USD con ítem gravable (empaque x10) + ítem exento
      const reqUsd = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const resUsd = await request(app)
        .post(`/api/purchase-requisitions/${reqUsd.id}/convert-to-order`)
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: usdCurrencyId,
          exchangeRate: 80,
          notes: 'Adjudicación exacta USD',
          items: [
            {
              itemId: Number(reqUsd.items[0]!.id),
              productId: Number(activeProductId),
              unitId: purchaseUnitId,
              quantityOrdered: 3,
              unitPrice: 100,
              isExempt: false,
            },
            {
              productId: Number(secondActiveProductId),
              unitId: baseUnitId,
              quantityOrdered: 5,
              unitPrice: 20,
              isExempt: true,
            },
          ],
        });

      expect(resUsd.status).toBe(201);
      const orderUsd = resUsd.body.data;
      createdOrderIds.push(BigInt(orderUsd.id));

      expect(String(orderUsd.requisitionId)).toBe(String(reqUsd.id));
      expect(orderUsd.supplierId).toBe(activeSalesSupplierId);
      expect(orderUsd.currency).toBe('USD');
      expect(Number(orderUsd.exchangeRate)).toBe(80);
      expect(Number(orderUsd.taxableAmount)).toBe(300);
      expect(Number(orderUsd.exemptAmount)).toBe(100);
      expect(Number(orderUsd.taxAmount)).toBe(48);
      expect(Number(orderUsd.totalAmount)).toBe(448);
      expect(Number(orderUsd.totalAmountUsd)).toBe(448);
      expect(Number(orderUsd.totalAmountBs)).toBe(35840);
      expect(orderUsd.items).toHaveLength(2);

      const item1 = orderUsd.items.find((i: any) => String(i.productId) === String(activeProductId));
      expect(Number(item1.quantityOrdered)).toBe(3);
      expect(Number(item1.unitPrice)).toBe(100);
      expect(Number(item1.multiplier)).toBe(10);
      expect(Number(item1.baseQuantity)).toBe(30);
      expect(item1.unitId).toBe(purchaseUnitId);

      const verifyUsdReq = await prisma.purchaseRequisition.findUnique({ where: { id: reqUsd.id } });
      expect(verifyUsdReq?.status).toBe(PurchaseRequisitionStatus.ADJUDICADA);

      // Caso B: EUR
      const reqEur = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const resEur = await request(app)
        .post(`/api/purchase-requisitions/${reqEur.id}/convert-to-order`)
        .set('Authorization', `Bearer ${administracionToken}`)
        .send({
          supplierId: activeSalesSupplierId,
          currencyId: eurCurrencyId,
          currency: 'EUR',
          exchangeRate: 90,
          items: [
            {
              productId: Number(activeProductId),
              unitId: baseUnitId,
              quantityOrdered: 2,
              unitPrice: 50,
              isExempt: false,
            },
          ],
        });

      expect(resEur.status).toBe(201);
      const orderEur = resEur.body.data;
      createdOrderIds.push(BigInt(orderEur.id));
      expect(orderEur.currency).toBe('EUR');
      expect(Number(orderEur.taxableAmount)).toBe(100);
      expect(Number(orderEur.taxAmount)).toBe(16);
      expect(Number(orderEur.totalAmount)).toBe(116);
      expect(Number(orderEur.totalAmountBs)).toBe(10440);
    });
  });

  // =========================================================================
  // 4. CONCURRENCIA TRANSACCIONAL (Promise.all)
  // =========================================================================
  describe('4. Concurrencia transaccional (Promise.all)', () => {
    it('4.1 Dos peticiones simultáneas a convert-to-order sobre la misma preorden deben producir exactamente 1 orden (201 + 409, cero 500)', async () => {
      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const payload = {
        supplierId: activeSalesSupplierId,
        currencyId: usdCurrencyId,
        exchangeRate: 80,
        items: [
          {
            productId: Number(activeProductId),
            unitId: baseUnitId,
            quantityOrdered: 5,
            unitPrice: 25,
          },
        ],
      };

      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send(payload),
        request(app)
          .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
          .set('Authorization', `Bearer ${administracionToken}`)
          .send(payload),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const winner = resA.status === 201 ? resA : resB;
      createdOrderIds.push(BigInt(winner.body.data.id));

      const ordersCount = await prisma.order.count({ where: { requisitionId: reqCot.id } });
      expect(ordersCount).toBe(1);

      const verifyReq = await prisma.purchaseRequisition.findUnique({ where: { id: reqCot.id } });
      expect(verifyReq?.status).toBe(PurchaseRequisitionStatus.ADJUDICADA);
    });

    it('4.2 Carrera simultánea convert-to-order vs PATCH /:id/status CANCELADA debe serializar sin inconsistencias', async () => {
      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);

      const [resConvert, resCancel] = await Promise.all([
        request(app)
          .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            supplierId: activeSalesSupplierId,
            currencyId: usdCurrencyId,
            exchangeRate: 80,
            items: [
              {
                productId: Number(activeProductId),
                unitId: baseUnitId,
                quantityOrdered: 2,
                unitPrice: 30,
              },
            ],
          }),
        request(app)
          .patch(`/api/purchase-requisitions/${reqCot.id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'CANCELADA' }),
      ]);

      // Ninguna debe devolver 500
      expect(resConvert.status).not.toBe(500);
      expect(resCancel.status).not.toBe(500);

      const verifyReq = await prisma.purchaseRequisition.findUnique({ where: { id: reqCot.id } });
      const ordersCount = await prisma.order.count({ where: { requisitionId: reqCot.id } });

      if (resConvert.status === 201) {
        createdOrderIds.push(BigInt(resConvert.body.data.id));
        expect(resCancel.status).toBe(409);
        expect(verifyReq?.status).toBe(PurchaseRequisitionStatus.ADJUDICADA);
        expect(ordersCount).toBe(1);
      } else {
        expect(resConvert.status).toBe(409);
        expect(resCancel.status).toBe(200);
        expect(verifyReq?.status).toBe(PurchaseRequisitionStatus.CANCELADA);
        expect(ordersCount).toBe(0);
      }
    });

    it('4.3 Dos peticiones simultáneas a PATCH /:id/status sobre la misma preorden deben resultar en 200 + 409', async () => {
      const reqBor = await createRequisitionInDb(PurchaseRequisitionStatus.BORRADOR);

      const [resA, resB] = await Promise.all([
        request(app)
          .patch(`/api/purchase-requisitions/${reqBor.id}/status`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({ status: 'EN_COTIZACION' }),
        request(app)
          .patch(`/api/purchase-requisitions/${reqBor.id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'EN_COTIZACION' }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);
    });

    it('4.4 Tres creaciones simultáneas (POST /) deben generar 3 correlativos PRE-YYYY-XXXX únicos sin P2002', async () => {
      const makePayload = (idx: number) => ({
        departmentId: activeDeptId,
        justification: `Creación concurrente #${idx}`,
        items: [
          {
            productId: Number(activeProductId),
            unitId: baseUnitId,
            quantityRequested: idx + 1,
          },
        ],
      });

      const results = await Promise.all([
        request(app)
          .post('/api/purchase-requisitions')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send(makePayload(1)),
        request(app)
          .post('/api/purchase-requisitions')
          .set('Authorization', `Bearer ${administracionToken}`)
          .send(makePayload(2)),
        request(app)
          .post('/api/purchase-requisitions')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(makePayload(3)),
      ]);

      for (const res of results) {
        expect(res.status).toBe(201);
        createdRequisitionIds.push(BigInt(res.body.data.id));
      }

      const numbers = new Set(results.map((r) => r.body.data.requisitionNumber));
      expect(numbers.size).toBe(3);
    });

    it('4.5 Carrera simultánea convert-to-order vs POST /api/orders con mismo requisitionId debe serializar sin deadlock P2034 (201 + 409)', async () => {
      const reqCot = await createRequisitionInDb(PurchaseRequisitionStatus.EN_COTIZACION);
      const itemPayload = [
        {
          productId: Number(activeProductId),
          unitId: baseUnitId,
          quantityOrdered: 3,
          unitPrice: 20,
        },
      ];

      const [resConvert, resDirectOrder] = await Promise.all([
        request(app)
          .post(`/api/purchase-requisitions/${reqCot.id}/convert-to-order`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            supplierId: activeSalesSupplierId,
            currencyId: usdCurrencyId,
            exchangeRate: 80,
            items: itemPayload,
          }),
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({
            supplierId: activeSalesSupplierId,
            currencyId: usdCurrencyId,
            exchangeRate: 80,
            requisitionId: Number(reqCot.id),
            items: itemPayload,
          }),
      ]);

      const statuses = [resConvert.status, resDirectOrder.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const winner = resConvert.status === 201 ? resConvert : resDirectOrder;
      createdOrderIds.push(BigInt(winner.body.data.id));

      const ordersCount = await prisma.order.count({ where: { requisitionId: reqCot.id } });
      expect(ordersCount).toBe(1);
    });
  });
});
