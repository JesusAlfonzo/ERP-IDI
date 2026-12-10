import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import {
  getAdminAuthToken,
  getAuthTokenForRoles,
  getOrCreateTestDepartment,
} from './setup.js';
import {
  BatchStatus,
  RequestPriority,
  RequestStatus,
  StockMovementType,
} from '@prisma/client';

describe('TDD Red-Phase Adversarial Suite: /api/products', () => {
  let adminToken = '';
  let solicitanteToken = '';
  let almacenistaToken = '';
  let laboratorioToken = '';
  let comprasToken = '';

  let categoryId = 0;
  let baseUnitId = 0;
  let purchaseUnitId = 0;
  let brandId: number | null = null;
  let labAreaId: number | null = null;
  let locationId = 0;
  let departmentId = 0;
  let adminUserId = 0;

  let baseProductId!: bigint;
  let baseProductSku = '';

  const createdProductIds: bigint[] = [];
  const createdCategoryIds: number[] = [];
  const createdBrandIds: number[] = [];
  const createdBatchIds: bigint[] = [];
  const createdMovementIds: bigint[] = [];
  const createdRequestIds: bigint[] = [];

  const uniqueSuffix = () =>
    `${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

  function trackProductFromRes(res: request.Response) {
    const id = res.body?.data?.id;
    if (id !== undefined && id !== null) {
      createdProductIds.push(BigInt(id));
    }
  }

  beforeAll(async () => {
    adminToken = getAdminAuthToken();
    solicitanteToken = getAuthTokenForRoles(['SOLICITANTE']);
    almacenistaToken = getAuthTokenForRoles(['ALMACENISTA']);
    laboratorioToken = getAuthTokenForRoles(['LABORATORIO']);
    comprasToken = getAuthTokenForRoles(['COMPRAS']);

    const [category, units, brand, labArea, location, user, dept] =
      await Promise.all([
        prisma.category.findFirst({ orderBy: { id: 'asc' } }),
        prisma.unit.findMany({ orderBy: { id: 'asc' }, take: 2 }),
        prisma.brand.findFirst({ orderBy: { id: 'asc' } }),
        prisma.labArea.findFirst({ orderBy: { id: 'asc' } }),
        prisma.location.findFirst({ orderBy: { id: 'asc' } }),
        prisma.user.findFirst({
          where: { isActive: true },
          orderBy: { id: 'asc' },
          select: { id: true },
        }),
        getOrCreateTestDepartment(),
      ]);

    if (!category || units.length < 2 || !location || !user) {
      throw new Error(
        'Faltan datos semilla (category, >=2 units, location, user) para ejecutar tests de /api/products'
      );
    }

    categoryId = category.id;
    baseUnitId = units[0].id;
    purchaseUnitId = units[1].id;
    brandId = brand?.id ?? null;
    labAreaId = labArea?.id ?? null;
    locationId = location.id;
    adminUserId = user.id;
    departmentId = dept.id;

    baseProductSku = `PROD-ADV-BASE-${uniqueSuffix()}`;
    const baseProduct = await prisma.product.create({
      data: {
        name: `Producto Base Adversarial ${uniqueSuffix()}`,
        sku: baseProductSku,
        categoryId,
        baseUnitId,
        purchaseUnitId,
        conversionFactor: 10,
        minStockAlert: 5,
      },
    });
    baseProductId = baseProduct.id;
    createdProductIds.push(baseProduct.id);
  });

  afterAll(async () => {
    try {
      if (createdMovementIds.length > 0) {
        await prisma.stockMovement.deleteMany({
          where: { id: { in: createdMovementIds } },
        });
      }
      if (createdRequestIds.length > 0) {
        await prisma.requestItem.deleteMany({
          where: { requestId: { in: createdRequestIds } },
        });
        await prisma.request.deleteMany({
          where: { id: { in: createdRequestIds } },
        });
      }
      if (createdBatchIds.length > 0) {
        await prisma.stockBatch.deleteMany({
          where: { id: { in: createdBatchIds } },
        });
      }
      if (createdProductIds.length > 0) {
        await prisma.labAreaProduct.deleteMany({
          where: { productId: { in: createdProductIds } },
        });
        await prisma.labExamProduct.deleteMany({
          where: { productId: { in: createdProductIds } },
        });
        await prisma.product.deleteMany({
          where: { id: { in: createdProductIds } },
        });
      }
      if (createdCategoryIds.length > 0) {
        await prisma.category.deleteMany({
          where: { id: { in: createdCategoryIds } },
        });
      }
      if (createdBrandIds.length > 0) {
        await prisma.brand.deleteMany({
          where: { id: { in: createdBrandIds } },
        });
      }
    } finally {
      await closeRedis();
    }
  });

  // =========================================================================
  // 1. UNICIDAD DE SKU, BARCODE, CATÁLOGOS Y CONCURRENCIA
  // =========================================================================
  describe('1. Unicidad de SKU, Barcode, Catálogos y Concurrencia', () => {
    it('1.1 POST /api/products con sku manual debe normalizarlo (trim + uppercase) y persistirlo', async () => {
      const rawSku = `  sku-norm-${uniqueSuffix().toLowerCase()}  `;
      const expectedSku = rawSku.trim().toUpperCase();

      const res = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `Producto SKU Manual ${uniqueSuffix()}`,
          sku: rawSku,
          categoryId,
          baseUnitId,
        });

      trackProductFromRes(res);
      expect(res.status).toBe(201);
      expect(res.body.data.sku).toBe(expectedSku);
    });

    it('1.2 POST /api/products con SKU duplicado (variación de mayúsculas y espacios) debe responder 409 CONFLICT', async () => {
      const res = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `Producto SKU Dup ${uniqueSuffix()}`,
          sku: `  ${baseProductSku.toLowerCase()}  `,
          categoryId,
          baseUnitId,
        });

      trackProductFromRes(res);
      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');
    });

    it('1.3 PUT /api/products/:id intentando usar el SKU de otro producto (case/espacios) debe responder 409 CONFLICT', async () => {
      const other = await prisma.product.create({
        data: {
          name: `Producto Otro SKU ${uniqueSuffix()}`,
          sku: `PROD-OTHER-${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
        },
      });
      createdProductIds.push(other.id);

      const res = await request(app)
        .put(`/api/products/${other.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sku: ` ${baseProductSku.toLowerCase()} `,
        });

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');
    });

    it('1.4 Concurrencia: dos POST simultáneos (Promise.all) con el mismo SKU deben responder exactamente uno 201 y uno 409 CONFLICT (nunca 500)', async () => {
      const sharedSku = `SKU-RACE-${uniqueSuffix()}`;
      const payloadA = {
        name: `Producto Race A ${uniqueSuffix()}`,
        sku: sharedSku,
        categoryId,
        baseUnitId,
      };
      const payloadB = {
        name: `Producto Race B ${uniqueSuffix()}`,
        sku: `  ${sharedSku.toLowerCase()}  `,
        categoryId,
        baseUnitId,
      };

      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payloadA),
        request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payloadB),
      ]);

      trackProductFromRes(resA);
      trackProductFromRes(resB);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const conflictRes = resA.status === 409 ? resA : resB;
      expect(conflictRes.body.status).toBe('CONFLICT');
    });

    it('1.5 Concurrencia: cinco POST simultáneos sin SKU (autogenerado) deben responder todos 201 con SKUs únicos', async () => {
      const requests = Array.from({ length: 5 }, (_, idx) =>
        request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            name: `Producto AutoSKU ${idx} ${uniqueSuffix()}`,
            categoryId,
            baseUnitId,
          })
      );

      const responses = await Promise.all(requests);
      responses.forEach(trackProductFromRes);

      const statuses = responses.map((r) => r.status);
      expect(statuses).toEqual([201, 201, 201, 201, 201]);

      const skus = new Set(responses.map((r) => r.body?.data?.sku));
      expect(skus.size).toBe(5);
    });

    it('1.6 Barcode duplicado (variación de espacios/mayúsculas) en POST debe responder 409 CONFLICT', async () => {
      const code = `BAR-${uniqueSuffix()}`;
      const first = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `Producto Bar 1 ${uniqueSuffix()}`,
          barcode: code,
          categoryId,
          baseUnitId,
        });
      trackProductFromRes(first);
      expect(first.status).toBe(201);

      const dup = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `Producto Bar 2 ${uniqueSuffix()}`,
          barcode: `  ${code.toLowerCase()}  `,
          categoryId,
          baseUnitId,
        });
      trackProductFromRes(dup);
      expect(dup.status).toBe(409);
      expect(dup.body.status).toBe('CONFLICT');
    });

    it('1.7 POST /api/products/categories y /brands con nombre duplicado (case/espacios) deben responder 409 CONFLICT', async () => {
      const catName = `CatAdv-${uniqueSuffix()}`;
      const cat1 = await request(app)
        .post('/api/products/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: catName });
      if (cat1.body?.data?.id) createdCategoryIds.push(cat1.body.data.id);
      expect(cat1.status).toBe(201);

      const cat2 = await request(app)
        .post('/api/products/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `  ${catName.toLowerCase()}  ` });
      if (cat2.body?.data?.id) createdCategoryIds.push(cat2.body.data.id);
      expect(cat2.status).toBe(409);
      expect(cat2.body.status).toBe('CONFLICT');

      const brandName = `BrandAdv-${uniqueSuffix()}`;
      const b1 = await request(app)
        .post('/api/products/brands')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: brandName });
      if (b1.body?.data?.id) createdBrandIds.push(b1.body.data.id);
      expect(b1.status).toBe(201);

      const b2 = await request(app)
        .post('/api/products/brands')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `  ${brandName.toUpperCase()}  ` });
      if (b2.body?.data?.id) createdBrandIds.push(b2.body.data.id);
      expect(b2.status).toBe(409);
      expect(b2.body.status).toBe('CONFLICT');
    });
  });

  // =========================================================================
  // 2. INTEGRIDAD REFERENCIAL Y BORRADO
  // =========================================================================
  describe('2. Integridad Referencial y Borrado', () => {
    it('2.1 POST con categoryId inexistente debe responder 400/404 controlado (sin filtrar P2003/FOREIGN_KEY_VIOLATION)', async () => {
      const res = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `Producto Cat Inexistente ${uniqueSuffix()}`,
          categoryId: 99999999,
          baseUnitId,
        });

      trackProductFromRes(res);
      expect([400, 404]).toContain(res.status);
      expect(res.body.status).not.toBe('FOREIGN_KEY_VIOLATION');
      expect(res.body.message).not.toMatch(/P2003/i);
    });

    it('2.2 POST con baseUnitId, purchaseUnitId o brandId inexistentes debe responder 400/404 controlado (sin P2003)', async () => {
      const payloads = [
        { name: `Bad BaseUnit ${uniqueSuffix()}`, categoryId, baseUnitId: 99999999 },
        {
          name: `Bad PurchUnit ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          purchaseUnitId: 99999999,
        },
        {
          name: `Bad Brand ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          brandId: 99999999,
        },
      ];

      for (const payload of payloads) {
        const res = await request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);

        trackProductFromRes(res);
        expect([400, 404]).toContain(res.status);
        expect(res.body.status).not.toBe('FOREIGN_KEY_VIOLATION');
        expect(res.body.message).not.toMatch(/P2003/i);
      }
    });

    it('2.3 PUT con categoryId o brandId inexistente debe responder 400/404 controlado (sin P2003)', async () => {
      const resCat = await request(app)
        .put(`/api/products/${baseProductId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ categoryId: 99999999 });

      expect([400, 404]).toContain(resCat.status);
      expect(resCat.body.status).not.toBe('FOREIGN_KEY_VIOLATION');

      const resBrand = await request(app)
        .put(`/api/products/${baseProductId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ brandId: 99999999 });

      expect([400, 404]).toContain(resBrand.status);
      expect(resBrand.body.status).not.toBe('FOREIGN_KEY_VIOLATION');
    });

    it('2.4 POST con allowedLabAreaIds inexistentes o duplicados en el mismo array no debe filtrar P2003 ni P2002', async () => {
      const resBadArea = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `Bad LabArea ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          allowedLabAreaIds: [99999999],
        });
      trackProductFromRes(resBadArea);
      expect([400, 404]).toContain(resBadArea.status);
      expect(resBadArea.body.status).not.toBe('FOREIGN_KEY_VIOLATION');

      if (labAreaId !== null) {
        const resDupAreas = await request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            name: `Dup LabAreas ${uniqueSuffix()}`,
            categoryId,
            baseUnitId,
            isReagent: true,
            isLabReagent: true,
            allowedLabAreaIds: [labAreaId, labAreaId],
          });
        trackProductFromRes(resDupAreas);
        expect([201, 400]).toContain(resDupAreas.status);
        expect(resDupAreas.status).not.toBe(409);
        expect(resDupAreas.status).not.toBe(500);
      }
    });

    it('2.5 DELETE /api/products/:id debe bloquearse con 409 CONFLICT si tiene lotes (stockBatches) asociados', async () => {
      const prod = await prisma.product.create({
        data: {
          name: `Prod Con Lote ${uniqueSuffix()}`,
          sku: `DEL-BATCH-${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
        },
      });
      createdProductIds.push(prod.id);

      const batch = await prisma.stockBatch.create({
        data: {
          productId: prod.id,
          locationId,
          lotNumber: `LOT-ADV-${uniqueSuffix()}`,
          currentQuantity: 10,
          costPrice: 5,
          status: BatchStatus.DISPONIBLE,
        },
      });
      createdBatchIds.push(batch.id);

      const res = await request(app)
        .delete(`/api/products/${prod.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');
    });

    it('2.6 DELETE /api/products/:id debe bloquearse con 409 CONFLICT si tiene movimientos Kardex (stockMovements) asociados', async () => {
      const prod = await prisma.product.create({
        data: {
          name: `Prod Con Kardex ${uniqueSuffix()}`,
          sku: `DEL-MOV-${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
        },
      });
      createdProductIds.push(prod.id);

      const mov = await prisma.stockMovement.create({
        data: {
          productId: prod.id,
          type: StockMovementType.AJUSTE_INVENTARIO,
          referenceNumber: `MOV-ADV-${uniqueSuffix()}`,
          createdById: adminUserId,
          notes: 'Movimiento adversarial',
        },
      });
      createdMovementIds.push(mov.id);

      const res = await request(app)
        .delete(`/api/products/${prod.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');
    });

    it('2.7 DELETE /api/products/:id debe bloquearse con 409 CONFLICT si tiene solicitudes (requestItems) asociadas', async () => {
      const prod = await prisma.product.create({
        data: {
          name: `Prod Con Solicitud ${uniqueSuffix()}`,
          sku: `DEL-REQ-${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
        },
      });
      createdProductIds.push(prod.id);

      const reqRec = await prisma.request.create({
        data: {
          requestNumber: `SOL-PROD-ADV-${uniqueSuffix()}`,
          userId: adminUserId,
          status: RequestStatus.PENDIENTE,
          priority: RequestPriority.RUTINA,
          departmentId,
          departmentSection: 'Pruebas Productos',
          justification: 'Prueba de protección de borrado de producto',
          weeklyTokenCycle: '2020-W01',
          items: {
            create: [
              {
                productId: prod.id,
                quantityRequested: 3,
                quantityApproved: 0,
                quantityDispatched: 0,
              },
            ],
          },
        },
      });
      createdRequestIds.push(reqRec.id);

      const res = await request(app)
        .delete(`/api/products/${prod.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');
    });

    it('2.8 DELETE /api/products/:id debe eliminar un producto limpio sin dependencias y luego GET /:id debe devolver 404', async () => {
      const prod = await prisma.product.create({
        data: {
          name: `Prod Limpio Borrable ${uniqueSuffix()}`,
          sku: `DEL-CLEAN-${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
        },
      });
      createdProductIds.push(prod.id);

      const delRes = await request(app)
        .delete(`/api/products/${prod.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(delRes.status).toBe(200);
      expect(delRes.body.status).toBe('SUCCESS');

      const getRes = await request(app)
        .get(`/api/products/${prod.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(getRes.status).toBe(404);
      expect(getRes.body.status).toBe('NOT_FOUND');
    });
  });

  // =========================================================================
  // 3. PARÁMETROS DE REACTIVOS Y LÍMITES NUMÉRICOS / STRINGS
  // =========================================================================
  describe('3. Parámetros de Reactivos y Límites Numéricos / Strings', () => {
    it('3.1 minStockAlert negativo, decimal o fuera de INT4 debe responder 400 VALIDATION_ERROR en POST y PUT', async () => {
      const invalidValues = [-1, -100, 1.5, 2_147_483_648, 'abc'];

      for (const val of invalidValues) {
        const postRes = await request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            name: `Bad MinStock ${uniqueSuffix()}`,
            categoryId,
            baseUnitId,
            minStockAlert: val,
          });
        trackProductFromRes(postRes);
        expect(postRes.status).toBe(400);
        expect(postRes.body.status).toBe('VALIDATION_ERROR');

        const putRes = await request(app)
          .put(`/api/products/${baseProductId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ minStockAlert: val });
        expect(putRes.status).toBe(400);
        expect(putRes.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('3.2 conversionFactor en 0, negativo, >2 decimales o no numérico debe responder 400 VALIDATION_ERROR (sin fallback silencioso a 1)', async () => {
      const invalidFactors = [0, -5, 1.123, 100_000_000, 'abc'];

      for (const factor of invalidFactors) {
        const postRes = await request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            name: `Bad Factor ${uniqueSuffix()}`,
            categoryId,
            baseUnitId,
            purchaseUnitId,
            conversionFactor: factor,
          });
        trackProductFromRes(postRes);
        expect(postRes.status).toBe(400);
        expect(postRes.body.status).toBe('VALIDATION_ERROR');

        const putRes = await request(app)
          .put(`/api/products/${baseProductId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ conversionFactor: factor });
        expect(putRes.status).toBe(400);
        expect(putRes.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('3.3 Parámetros de reactivo inválidos o inconsistentes deben responder 400 VALIDATION_ERROR', async () => {
      const invalidPayloads = [
        // labItemType inválido
        {
          name: `Bad LabType ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          labItemType: 'NO_EXISTE',
        },
        // theoreticalYield <= 0 o decimal
        {
          name: `Bad Yield 0 ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          theoreticalYield: 0,
        },
        {
          name: `Bad Yield Neg ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          theoreticalYield: -10,
        },
        {
          name: `Bad Yield Float ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          theoreticalYield: 10.5,
        },
        // calibratorsPerRun <= 0 o sin includesCalibrator o >= theoreticalYield
        {
          name: `Bad Calib Neg ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          includesCalibrator: true,
          calibratorsPerRun: -2,
        },
        {
          name: `Bad Calib Without Flag ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          includesCalibrator: false,
          calibratorsPerRun: 2,
        },
        {
          name: `Bad Calib >= Yield ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: true,
          isLabReagent: true,
          theoreticalYield: 10,
          includesCalibrator: true,
          calibratorsPerRun: 10,
        },
        // isLabReagent: true pero isReagent: false
        {
          name: `Bad Reagent Flag ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isLabReagent: true,
          isReagent: false,
        },
        // Campos exclusivos de reactivo cuando no es reactivo
        {
          name: `NonReagent With Yield ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          isReagent: false,
          isLabReagent: false,
          theoreticalYield: 50,
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);

        trackProductFromRes(res);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('3.4 Strings vacíos, solo espacios o gigantes deben responder 400 VALIDATION_ERROR', async () => {
      const invalidStringPayloads = [
        { name: '', categoryId, baseUnitId },
        { name: '     ', categoryId, baseUnitId },
        { name: 'A'.repeat(250), categoryId, baseUnitId },
        {
          name: `Valid ${uniqueSuffix()}`,
          sku: '   ',
          categoryId,
          baseUnitId,
        },
        {
          name: `Valid ${uniqueSuffix()}`,
          sku: 'S'.repeat(100),
          categoryId,
          baseUnitId,
        },
        {
          name: `Valid ${uniqueSuffix()}`,
          barcode: 'B'.repeat(150),
          categoryId,
          baseUnitId,
        },
        {
          name: `Valid ${uniqueSuffix()}`,
          description: 'D'.repeat(5000),
          categoryId,
          baseUnitId,
        },
      ];

      for (const payload of invalidStringPayloads) {
        const res = await request(app)
          .post('/api/products')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload);
        trackProductFromRes(res);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      // También en PUT (name vacío/espacios) y en categories/brands
      const putEmptyName = await request(app)
        .put(`/api/products/${baseProductId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: '   ' });
      expect(putEmptyName.status).toBe(400);
      expect(putEmptyName.body.status).toBe('VALIDATION_ERROR');

      const catEmpty = await request(app)
        .post('/api/products/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: '   ' });
      if (catEmpty.body?.data?.id) createdCategoryIds.push(catEmpty.body.data.id);
      expect(catEmpty.status).toBe(400);
      expect(catEmpty.body.status).toBe('VALIDATION_ERROR');

      const brandHuge = await request(app)
        .post('/api/products/brands')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'X'.repeat(200) });
      if (brandHuge.body?.data?.id) createdBrandIds.push(brandHuge.body.data.id);
      expect(brandHuge.status).toBe(400);
      expect(brandHuge.body.status).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 4. VALIDACIÓN ESTRICTA (.strict()), IDs Y FILTROS
  // =========================================================================
  describe('4. Validación Estricta (.strict()), IDs y Filtros', () => {
    it('4.1 IDs malformados (abc, 0, -5, 1.5) deben responder 400 VALIDATION_ERROR en todos los endpoints /:id', async () => {
      const badIds = ['abc', '0', '-5', '1.5'];

      for (const badId of badIds) {
        const [g, p, pa, st, d] = await Promise.all([
          request(app)
            .get(`/api/products/${badId}`)
            .set('Authorization', `Bearer ${adminToken}`),
          request(app)
            .put(`/api/products/${badId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Test' }),
          request(app)
            .patch(`/api/products/${badId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Test' }),
          request(app)
            .patch(`/api/products/${badId}/status`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ isActive: false }),
          request(app)
            .delete(`/api/products/${badId}`)
            .set('Authorization', `Bearer ${adminToken}`),
        ]);

        for (const r of [g, p, pa, st, d]) {
          expect(r.status).toBe(400);
          expect(r.body.status).toBe('VALIDATION_ERROR');
        }
      }
    });

    it('4.2 ID inexistente (999999999) debe responder 404 NOT_FOUND en GET, PUT, PATCH, PATCH /status y DELETE', async () => {
      const missingId = '999999999';
      const [g, p, pa, st, d] = await Promise.all([
        request(app)
          .get(`/api/products/${missingId}`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .put(`/api/products/${missingId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: 'No Existe' }),
        request(app)
          .patch(`/api/products/${missingId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: 'No Existe' }),
        request(app)
          .patch(`/api/products/${missingId}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ isActive: false }),
        request(app)
          .delete(`/api/products/${missingId}`)
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      for (const r of [g, p, pa, st, d]) {
        expect(r.status).toBe(404);
        expect(r.body.status).toBe('NOT_FOUND');
      }
    });

    it('4.3 Campos extra en POST, PUT, PATCH, PATCH /status, POST /categories y POST /brands deben rechazarse con 400 VALIDATION_ERROR (.strict())', async () => {
      const postExtra = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `Extra Field ${uniqueSuffix()}`,
          categoryId,
          baseUnitId,
          injectedField: 'hack',
        });
      trackProductFromRes(postExtra);
      expect(postExtra.status).toBe(400);
      expect(postExtra.body.status).toBe('VALIDATION_ERROR');

      const putExtra = await request(app)
        .put(`/api/products/${baseProductId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Updated', unknownProp: 123 });
      expect(putExtra.status).toBe(400);
      expect(putExtra.body.status).toBe('VALIDATION_ERROR');

      const patchExtra = await request(app)
        .patch(`/api/products/${baseProductId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Updated', unknownProp: 123 });
      expect(patchExtra.status).toBe(400);
      expect(patchExtra.body.status).toBe('VALIDATION_ERROR');

      const statusExtra = await request(app)
        .patch(`/api/products/${baseProductId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: true, extra: 'nope' });
      expect(statusExtra.status).toBe(400);
      expect(statusExtra.body.status).toBe('VALIDATION_ERROR');

      const catExtra = await request(app)
        .post('/api/products/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `CatExtra-${uniqueSuffix()}`, extra: true });
      if (catExtra.body?.data?.id) createdCategoryIds.push(catExtra.body.data.id);
      expect(catExtra.status).toBe(400);
      expect(catExtra.body.status).toBe('VALIDATION_ERROR');

      const brandExtra = await request(app)
        .post('/api/products/brands')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `BrandExtra-${uniqueSuffix()}`, extra: true });
      if (brandExtra.body?.data?.id) createdBrandIds.push(brandExtra.body.data.id);
      expect(brandExtra.status).toBe(400);
      expect(brandExtra.body.status).toBe('VALIDATION_ERROR');
    });

    it('4.4 Body vacío {} en PUT y PATCH debe responder 400 VALIDATION_ERROR', async () => {
      const putEmpty = await request(app)
        .put(`/api/products/${baseProductId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(putEmpty.status).toBe(400);
      expect(putEmpty.body.status).toBe('VALIDATION_ERROR');

      const patchEmpty = await request(app)
        .patch(`/api/products/${baseProductId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(patchEmpty.status).toBe(400);
      expect(patchEmpty.body.status).toBe('VALIDATION_ERROR');
    });

    it('4.5 GET /api/products debe aceptar centinelas del frontend (all, todas, 0, "") y rechazar query params inválidos con 400 VALIDATION_ERROR', async () => {
      const validQueries = [
        '?categoryId=all',
        '?categoryId=todas',
        '?categoryId=0',
        '?categoryId=',
      ];
      for (const q of validQueries) {
        const res = await request(app)
          .get(`/api/products${q}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(200);
      }

      const invalidQueries = [
        '?categoryId=abc',
        '?categoryId=-5',
        '?labAreaId=xyz',
        '?labAreaId=-1',
        '?isReagent=maybe',
        '?isLabReagent=1',
        '?includeInactive=yes',
        '?isActive=invalid',
        `?search=${'a'.repeat(250)}`,
      ];
      for (const q of invalidQueries) {
        const res = await request(app)
          .get(`/api/products${q}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });
  });

  // =========================================================================
  // 5. AUTORIZACIÓN (RBAC) Y AUTENTICACIÓN
  // =========================================================================
  describe('5. Autorización (RBAC) y Autenticación', () => {
    it('5.1 Rutas sin token deben responder 401', async () => {
      const [g, c, p, d] = await Promise.all([
        request(app).get('/api/products'),
        request(app).post('/api/products').send({ name: 'X', categoryId, baseUnitId }),
        request(app).put(`/api/products/${baseProductId}`).send({ name: 'Y' }),
        request(app).delete(`/api/products/${baseProductId}`),
      ]);

      expect(g.status).toBe(401);
      expect(c.status).toBe(401);
      expect(p.status).toBe(401);
      expect(d.status).toBe(401);
    });

    it('5.2 SOLICITANTE intentando crear, modificar, cambiar estado o eliminar debe recibir 403 FORBIDDEN', async () => {
      const [postProd, putProd, patchProd, patchStatus, delProd, postCat, postBrand] =
        await Promise.all([
          request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${solicitanteToken}`)
            .send({ name: 'No Auth', categoryId, baseUnitId }),
          request(app)
            .put(`/api/products/${baseProductId}`)
            .set('Authorization', `Bearer ${solicitanteToken}`)
            .send({ name: 'No Auth' }),
          request(app)
            .patch(`/api/products/${baseProductId}`)
            .set('Authorization', `Bearer ${solicitanteToken}`)
            .send({ name: 'No Auth' }),
          request(app)
            .patch(`/api/products/${baseProductId}/status`)
            .set('Authorization', `Bearer ${solicitanteToken}`)
            .send({ isActive: false }),
          request(app)
            .delete(`/api/products/${baseProductId}`)
            .set('Authorization', `Bearer ${solicitanteToken}`),
          request(app)
            .post('/api/products/categories')
            .set('Authorization', `Bearer ${solicitanteToken}`)
            .send({ name: `CatForb-${uniqueSuffix()}` }),
          request(app)
            .post('/api/products/brands')
            .set('Authorization', `Bearer ${solicitanteToken}`)
            .send({ name: `BrandForb-${uniqueSuffix()}` }),
        ]);

      for (const r of [postProd, putProd, patchProd, patchStatus, delProd, postCat, postBrand]) {
        expect(r.status).toBe(403);
      }
    });

    it('5.3 ALMACENISTA, LABORATORIO y COMPRAS respetan los límites de RBAC (403 en acciones no permitidas)', async () => {
      const [almPost, almDel, labPut, labStatus, labDel, compDel] =
        await Promise.all([
          request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${almacenistaToken}`)
            .send({ name: 'Alm No Post', categoryId, baseUnitId }),
          request(app)
            .delete(`/api/products/${baseProductId}`)
            .set('Authorization', `Bearer ${almacenistaToken}`),
          request(app)
            .put(`/api/products/${baseProductId}`)
            .set('Authorization', `Bearer ${laboratorioToken}`)
            .send({ name: 'Lab No Put' }),
          request(app)
            .patch(`/api/products/${baseProductId}/status`)
            .set('Authorization', `Bearer ${laboratorioToken}`)
            .send({ isActive: false }),
          request(app)
            .delete(`/api/products/${baseProductId}`)
            .set('Authorization', `Bearer ${laboratorioToken}`),
          request(app)
            .delete(`/api/products/${baseProductId}`)
            .set('Authorization', `Bearer ${comprasToken}`),
        ]);

      for (const r of [almPost, almDel, labPut, labStatus, labDel, compDel]) {
        expect(r.status).toBe(403);
      }
    });
  });
});
