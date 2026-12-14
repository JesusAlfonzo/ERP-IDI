import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import { getAdminAuthToken, getAuthTokenForRoles } from './setup.js';
import { BatchStatus, LocationType } from '@prisma/client';

const BASE = '/api/catalog';

const uniqueSuffix = () =>
  `${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

function expectNoPrismaLeak(res: request.Response) {
  const raw = JSON.stringify(res.body ?? {});
  expect(raw).not.toMatch(/P2002|P2003|P2025|PrismaClient|prisma\./i);
  expect(res.body?.error).toBeUndefined();
}

describe('TDD Red-Phase Adversarial Suite: /api/catalog', () => {
  let adminToken = '';
  let comprasToken = '';
  let almacenistaToken = '';
  let laboratorioToken = '';
  let solicitanteToken = '';

  let testCategoryId = 0;
  let testBrandId = 0;
  let testUnitId = 0;
  let testLocationId = 0;

  let activeProductId!: bigint;
  let activeProductSku = '';
  let specialProductId!: bigint;
  let specialProductSku = '';
  let inactiveProductId!: bigint;
  let inactiveProductSku = '';
  let inactiveDeptName = '';

  const createdProductIds: bigint[] = [];
  const createdBatchIds: bigint[] = [];
  const createdCategoryIds: number[] = [];
  const createdBrandIds: number[] = [];
  const createdUnitIds: number[] = [];
  const createdLocationIds: number[] = [];
  const createdUserIds: number[] = [];

  beforeAll(async () => {
    adminToken = getAdminAuthToken();
    comprasToken = getAuthTokenForRoles(['COMPRAS']);
    almacenistaToken = getAuthTokenForRoles(['ALMACENISTA']);
    laboratorioToken = getAuthTokenForRoles(['LABORATORIO']);
    solicitanteToken = getAuthTokenForRoles(['SOLICITANTE']);

    const suffix = uniqueSuffix();

    const category = await prisma.category.create({
      data: {
        name: `Cat Catalogo Adv ${suffix}`,
        code: `CAT-ADV-${suffix.slice(-6)}`,
      },
    });
    testCategoryId = category.id;
    createdCategoryIds.push(category.id);

    const brand = await prisma.brand.create({
      data: {
        name: `Marca Catalogo Adv ${suffix}`,
      },
    });
    testBrandId = brand.id;
    createdBrandIds.push(brand.id);

    const unit = await prisma.unit.create({
      data: {
        name: `Unidad Catalogo Adv ${suffix}`,
        abbreviation: `U${suffix.slice(-5)}`,
      },
    });
    testUnitId = unit.id;
    createdUnitIds.push(unit.id);

    const location = await prisma.location.create({
      data: {
        name: `Ubicacion Catalogo Adv ${suffix}`,
        type: LocationType.DEPOSITO,
      },
    });
    testLocationId = location.id;
    createdLocationIds.push(location.id);

    // 1. Producto activo estándar con lote DISPONIBLE y lote EN_CUARENTENA (con costPrice sensible)
    activeProductSku = `CAT-ACT-${suffix}`;
    const activeProd = await prisma.product.create({
      data: {
        name: `Alcohol Isopropilico Adv ${suffix}`,
        sku: activeProductSku,
        categoryId: testCategoryId,
        brandId: testBrandId,
        baseUnitId: testUnitId,
        isReagent: false,
        isActive: true,
      },
    });
    activeProductId = activeProd.id;
    createdProductIds.push(activeProd.id);

    const batch1 = await prisma.stockBatch.create({
      data: {
        productId: activeProd.id,
        locationId: testLocationId,
        lotNumber: `LOT-ACT-1-${suffix}`,
        currentQuantity: 15,
        costPrice: 42.75,
        status: BatchStatus.DISPONIBLE,
      },
    });
    createdBatchIds.push(batch1.id);

    const batch2 = await prisma.stockBatch.create({
      data: {
        productId: activeProd.id,
        locationId: testLocationId,
        lotNumber: `LOT-ACT-2-${suffix}`,
        currentQuantity: 5,
        costPrice: 99.99,
        status: BatchStatus.EN_CUARENTENA,
      },
    });
    createdBatchIds.push(batch2.id);

    // 2. Producto con caracteres especiales / Unicode / emojis
    specialProductSku = `CAT-SPC-${suffix}`;
    const specialProd = await prisma.product.create({
      data: {
        name: `Pipeta 100% µL_test \\ 🧪 Ñandú ${suffix}`,
        sku: specialProductSku,
        categoryId: testCategoryId,
        brandId: testBrandId,
        baseUnitId: testUnitId,
        isReagent: true,
        isActive: true,
      },
    });
    specialProductId = specialProd.id;
    createdProductIds.push(specialProd.id);

    // 3. Producto INACTIVO
    inactiveProductSku = `CAT-INACT-${suffix}`;
    const inactiveProd = await prisma.product.create({
      data: {
        name: `Insumo Descontinuado Adv ${suffix}`,
        sku: inactiveProductSku,
        categoryId: testCategoryId,
        brandId: testBrandId,
        baseUnitId: testUnitId,
        isReagent: false,
        isActive: false,
      },
    });
    inactiveProductId = inactiveProd.id;
    createdProductIds.push(inactiveProd.id);

    // 4. Usuario INACTIVO con departamento exclusivo
    inactiveDeptName = `DEPTO-INACTIVO-ADV-${suffix}`;
    const inactiveUser = await prisma.user.create({
      data: {
        username: `inact_cat_${suffix.toLowerCase()}`,
        email: `inact_cat_${suffix.toLowerCase()}@test.local`,
        passwordHash: 'not-a-real-hash',
        fullName: 'Usuario Inactivo Catalogo',
        department: inactiveDeptName,
        isActive: false,
      },
    });
    createdUserIds.push(inactiveUser.id);
  });

  afterAll(async () => {
    try {
      if (createdBatchIds.length > 0) {
        await prisma.stockBatch.deleteMany({
          where: { id: { in: createdBatchIds } },
        });
      }
      if (createdProductIds.length > 0) {
        await prisma.product.deleteMany({
          where: { id: { in: createdProductIds } },
        });
      }
      if (createdLocationIds.length > 0) {
        await prisma.location.deleteMany({
          where: { id: { in: createdLocationIds } },
        });
      }
      if (createdBrandIds.length > 0) {
        await prisma.brand.deleteMany({
          where: { id: { in: createdBrandIds } },
        });
      }
      if (createdUnitIds.length > 0) {
        await prisma.unit.deleteMany({
          where: { id: { in: createdUnitIds } },
        });
      }
      if (createdCategoryIds.length > 0) {
        await prisma.category.deleteMany({
          where: { id: { in: createdCategoryIds } },
        });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
    } finally {
      await closeRedis();
    }
  });

  // =========================================================================
  // 1. BÚSQUEDA, PAGINACIÓN Y CARACTERES ESPECIALES
  // =========================================================================
  describe('1. Búsqueda, paginación y caracteres especiales', () => {
    it('Trata wildcards SQL/LIKE (%, _, \\) como literales y no devuelve todo el catálogo', async () => {
      const pctRes = await request(app)
        .get(`${BASE}/products`)
        .query({ search: '%' })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(pctRes.status).toBe(200);
      expect(Array.isArray(pctRes.body.data)).toBe(true);
      // Debe encontrar el producto con "100%" pero NO el producto sin "%"
      const skusPct = pctRes.body.data.map((p: any) => p.sku);
      expect(skusPct).toContain(specialProductSku);
      expect(skusPct).not.toContain(activeProductSku);

      const underRes = await request(app)
        .get(`${BASE}/products`)
        .query({ search: '_' })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(underRes.status).toBe(200);
      const skusUnder = underRes.body.data.map((p: any) => p.sku);
      expect(skusUnder).toContain(specialProductSku);
      expect(skusUnder).not.toContain(activeProductSku);

      const slashRes = await request(app)
        .get(`${BASE}/products`)
        .query({ search: '\\' })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(slashRes.status).toBe(200);
      const skusSlash = slashRes.body.data.map((p: any) => p.sku);
      expect(skusSlash).toContain(specialProductSku);
      expect(skusSlash).not.toContain(activeProductSku);
    });

    it('Soporta búsquedas con Unicode, acentos, símbolos científicos y emojis', async () => {
      const res = await request(app)
        .get(`${BASE}/products`)
        .query({ search: '🧪 Ñandú' })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const skus = res.body.data.map((p: any) => p.sku);
      expect(skus).toContain(specialProductSku);
    });

    it('Maneja search vacío o solo espacios sin error y devuelve el catálogo activo', async () => {
      for (const search of ['', '   ', '\t\n  ']) {
        const res = await request(app)
          .get(`${BASE}/products`)
          .query({ search })
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body.data)).toBe(true);
        const skus = res.body.data.map((p: any) => p.sku);
        expect(skus).toContain(activeProductSku);
      }
    });

    it('Rechaza search excesivamente largo (>200 caracteres) con 400 VALIDATION_ERROR', async () => {
      for (const len of [201, 5000]) {
        const res = await request(app)
          .get(`${BASE}/products`)
          .query({ search: 'A'.repeat(len) })
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(res);
      }
    });

    it('Rechaza parámetros de paginación inválidos o fuera de rango con 400 VALIDATION_ERROR', async () => {
      const invalidQueries = [
        { page: '0' },
        { page: '-1' },
        { page: 'abc' },
        { page: '1.5' },
        { limit: '0' },
        { limit: '-5' },
        { limit: 'abc' },
        { limit: '100000' },
      ];

      for (const q of invalidQueries) {
        const res = await request(app)
          .get(`${BASE}/products`)
          .query(q)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(res);
      }
    });

    it('Aplica paginación válida (page=1&limit=1) devolviendo máximo 1 elemento', async () => {
      const res = await request(app)
        .get(`${BASE}/products`)
        .query({ categoryId: String(testCategoryId), page: '1', limit: '1' })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBe(1);
    });
  });

  // =========================================================================
  // 2. FILTROS Y VISIBILIDAD DE REGISTROS INACTIVOS
  // =========================================================================
  describe('2. Filtros y visibilidad de registros inactivos', () => {
    it('Rechaza categoryId, brandId, unitId y locationId malformados, negativos, cero u overflow con 400 VALIDATION_ERROR', async () => {
      const filterKeys = ['categoryId', 'brandId', 'unitId', 'locationId'];
      const badValues = ['abc', '-1', '0', '1.5', '999999999999999'];

      for (const key of filterKeys) {
        for (const val of badValues) {
          const res = await request(app)
            .get(`${BASE}/products`)
            .query({ [key]: val })
            .set('Authorization', `Bearer ${adminToken}`);

          expect(res.status).toBe(400);
          expect(res.body.status).toBe('VALIDATION_ERROR');
          expectNoPrismaLeak(res);
        }
      }
    });

    it('Devuelve lista vacía (200 []) para categoryId, brandId, unitId o locationId inexistentes pero válidos', async () => {
      for (const key of ['categoryId', 'brandId', 'unitId', 'locationId']) {
        const res = await request(app)
          .get(`${BASE}/products`)
          .query({ [key]: '999999999' })
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data).toEqual([]);
      }
    });

    it('Rechaza booleanos de filtro malformados (isReagent, isActive, includeInactive) con 400 VALIDATION_ERROR', async () => {
      const badBooleans = [
        { isReagent: 'si' },
        { isActive: '1' },
        { includeInactive: 'yes' },
      ];

      for (const q of badBooleans) {
        const res = await request(app)
          .get(`${BASE}/products`)
          .query(q)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(res);
      }
    });

    it('No expone productos inactivos en consultas por defecto ni permite a roles operativos forzar includeInactive/isActive=false', async () => {
      // Por defecto, inactivo no aparece
      const defaultRes = await request(app)
        .get(`${BASE}/products`)
        .query({ categoryId: String(testCategoryId) })
        .set('Authorization', `Bearer ${solicitanteToken}`);

      expect(defaultRes.status).toBe(200);
      const defaultSkus = defaultRes.body.data.map((p: any) => p.sku);
      expect(defaultSkus).not.toContain(inactiveProductSku);

      // Operativo intentando ver inactivos mediante ?includeInactive=true o ?isActive=false
      for (const token of [solicitanteToken, laboratorioToken]) {
        const resInclude = await request(app)
          .get(`${BASE}/products`)
          .query({ categoryId: String(testCategoryId), includeInactive: 'true' })
          .set('Authorization', `Bearer ${token}`);

        expect(resInclude.status).toBe(403);
        expect(resInclude.body.status).toBe('FORBIDDEN');

        const resIsActiveFalse = await request(app)
          .get(`${BASE}/products`)
          .query({ categoryId: String(testCategoryId), isActive: 'false' })
          .set('Authorization', `Bearer ${token}`);

        expect(resIsActiveFalse.status).toBe(403);
        expect(resIsActiveFalse.body.status).toBe('FORBIDDEN');
      }

      // Administrador sí puede consultar inactivos
      const adminRes = await request(app)
        .get(`${BASE}/products`)
        .query({ categoryId: String(testCategoryId), includeInactive: 'true' })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(adminRes.status).toBe(200);
      const adminSkus = adminRes.body.data.map((p: any) => p.sku);
      expect(adminSkus).toContain(inactiveProductSku);
    });

    it('No expone un producto inactivo por detalle GET /api/catalog/products/:id a roles operativos', async () => {
      const opRes = await request(app)
        .get(`${BASE}/products/${inactiveProductId}`)
        .set('Authorization', `Bearer ${solicitanteToken}`);

      expect([403, 404]).toContain(opRes.status);
      expectNoPrismaLeak(opRes);

      const adminRes = await request(app)
        .get(`${BASE}/products/${inactiveProductId}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(adminRes.status).toBe(200);
      expect(adminRes.body.data.sku).toBe(inactiveProductSku);
    });

    it('GET /api/catalog/departments no filtra departamentos de usuarios inactivos', async () => {
      const res = await request(app)
        .get(`${BASE}/departments`)
        .set('Authorization', `Bearer ${solicitanteToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data).not.toContain(inactiveDeptName);
    });
  });

  // =========================================================================
  // 3. PARIDAD E INTEGRIDAD DE LECTURA / ESCRITURA
  // =========================================================================
  describe('3. Paridad e integridad de lectura y escritura en /api/catalog', () => {
    it('Bloquea mutaciones de productos no soportadas bajo /api/catalog/products (sin puerta trasera)', async () => {
      const postRes = await request(app)
        .post(`${BASE}/products`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Producto Puerta Trasera', categoryId: testCategoryId, baseUnitId: testUnitId });
      expect(postRes.status).toBe(404);

      const delRes = await request(app)
        .delete(`${BASE}/products/${activeProductId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delRes.status).toBe(404);
    });

    it('Invalida caché de GET /api/catalog/categories inmediatamente tras POST/PATCH/DELETE', async () => {
      const s = uniqueSuffix();
      const name = `Cat Cache Test ${s}`;
      const updatedName = `Cat Cache Updated ${s}`;

      // Poblar caché
      const initialGet = await request(app)
        .get(`${BASE}/categories`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(initialGet.status).toBe(200);

      // Crear
      const createRes = await request(app)
        .post(`${BASE}/categories`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name, code: `CC-${s.slice(-6)}` });
      expect(createRes.status).toBe(201);
      const id = createRes.body.data.id;

      // Verificar presencia inmediata en GET
      const afterCreate = await request(app)
        .get(`${BASE}/categories`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(afterCreate.body.data.some((c: any) => c.id === id && c.name === name)).toBe(true);

      // Actualizar vía PUT
      const putRes = await request(app)
        .put(`${BASE}/categories/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: updatedName });
      expect(putRes.status).toBe(200);

      const afterUpdate = await request(app)
        .get(`${BASE}/categories`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(afterUpdate.body.data.some((c: any) => c.id === id && c.name === updatedName)).toBe(true);

      // Eliminar
      const delRes = await request(app)
        .delete(`${BASE}/categories/${id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delRes.status).toBe(200);

      const afterDelete = await request(app)
        .get(`${BASE}/categories`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(afterDelete.body.data.some((c: any) => c.id === id)).toBe(false);
    });

    it('Impide eliminar categoría, marca, unidad y ubicación en uso vía /api/catalog con 400 sin fuga P2003', async () => {
      const targets = [
        `${BASE}/categories/${testCategoryId}`,
        `${BASE}/brands/${testBrandId}`,
        `${BASE}/units/${testUnitId}`,
        `${BASE}/locations/${testLocationId}`,
      ];

      for (const path of targets) {
        const res = await request(app)
          .delete(path)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(400);
        expectNoPrismaLeak(res);
      }
    });

    it('Rechaza con 403 FORBIDDEN mutaciones en /api/catalog a roles no ADMINISTRADOR (COMPRAS, ALMACENISTA, LABORATORIO, SOLICITANTE)', async () => {
      const nonAdminTokens = [
        comprasToken,
        almacenistaToken,
        laboratorioToken,
        solicitanteToken,
      ];

      for (const token of nonAdminTokens) {
        const res = await request(app)
          .post(`${BASE}/categories`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'No Autorizada' });

        expect(res.status).toBe(403);
        expect(res.body.status).toBe('FORBIDDEN');
      }
    });
  });

  // =========================================================================
  // 4. VALIDACIÓN ESTRICTA, FUGA DE ERRORES Y RBAC
  // =========================================================================
  describe('4. Validación estricta, fuga de errores y RBAC', () => {
    it('Rechaza IDs malformados, negativos, cero u overflow BIGINT en GET /api/catalog/products/:id con 400 VALIDATION_ERROR', async () => {
      const badIds = ['abc', '-1', '0', '1.5', '99999999999999999999999'];

      for (const id of badIds) {
        const res = await request(app)
          .get(`${BASE}/products/${id}`)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(res);
      }
    });

    it('Devuelve 404 NOT_FOUND limpio para ID inexistente en GET /api/catalog/products/:id sin fuga Prisma', async () => {
      const res = await request(app)
        .get(`${BASE}/products/999999999`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(404);
      expect(res.body.status).toBe('NOT_FOUND');
      expectNoPrismaLeak(res);
    });

    it('Rechaza query params extra desconocidos (.strict()) en todos los GET de /api/catalog con 400 VALIDATION_ERROR', async () => {
      const endpoints = [
        `${BASE}`,
        `${BASE}/products`,
        `${BASE}/categories`,
        `${BASE}/brands`,
        `${BASE}/units`,
        `${BASE}/locations`,
        `${BASE}/departments`,
      ];

      for (const ep of endpoints) {
        const res = await request(app)
          .get(ep)
          .query({ unknownEvilParam: '1' })
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(res);
      }
    });

    it('Permite el cache-buster global _t en GET de /api/catalog sin romper .strict()', async () => {
      const res = await request(app)
        .get(`${BASE}/products`)
        .query({ _t: String(Date.now()) })
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
    });

    it('Exige autenticación (401 UNAUTHORIZED) en todos los endpoints de /api/catalog', async () => {
      const getEndpoints = [
        `${BASE}`,
        `${BASE}/products`,
        `${BASE}/products/${activeProductId}`,
        `${BASE}/categories`,
        `${BASE}/brands`,
        `${BASE}/units`,
        `${BASE}/locations`,
        `${BASE}/departments`,
      ];

      for (const ep of getEndpoints) {
        const res = await request(app).get(ep);
        expect(res.status).toBe(401);
      }

      const postRes = await request(app)
        .post(`${BASE}/categories`)
        .send({ name: 'Sin Token' });
      expect(postRes.status).toBe(401);
    });

    it('No expone costPrice de lotes a roles operativos (SOLICITANTE, LABORATORIO) en listado ni detalle', async () => {
      for (const token of [solicitanteToken, laboratorioToken]) {
        // Listado
        const listRes = await request(app)
          .get(`${BASE}/products`)
          .query({ search: activeProductSku })
          .set('Authorization', `Bearer ${token}`);

        expect(listRes.status).toBe(200);
        const found = listRes.body.data.find((p: any) => p.sku === activeProductSku);
        expect(found).toBeDefined();
        expect(found.batches.length).toBeGreaterThan(0);
        for (const batch of found.batches) {
          expect(batch.costPrice).toBeUndefined();
        }
        for (const batch of found.stockBatches ?? []) {
          expect(batch.costPrice).toBeUndefined();
        }

        // Detalle
        const detailRes = await request(app)
          .get(`${BASE}/products/${activeProductId}`)
          .set('Authorization', `Bearer ${token}`);

        expect(detailRes.status).toBe(200);
        for (const batch of detailRes.body.data.batches) {
          expect(batch.costPrice).toBeUndefined();
        }
        for (const batch of detailRes.body.data.stockBatches ?? []) {
          expect(batch.costPrice).toBeUndefined();
        }
      }

      // Administrador y Compras sí pueden ver costPrice
      for (const token of [adminToken, comprasToken]) {
        const detailRes = await request(app)
          .get(`${BASE}/products/${activeProductId}`)
          .set('Authorization', `Bearer ${token}`);

        expect(detailRes.status).toBe(200);
        expect(detailRes.body.data.batches[0].costPrice).toBeDefined();
      }
    });
  });
});
