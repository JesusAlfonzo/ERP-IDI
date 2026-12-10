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
import { StockMovementType } from '@prisma/client';

const MASTERS_BASE = '/api/inventory/masters';
const CATALOG_BASE = '/api/catalog';

const uniqueSuffix = () =>
  `${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

function expectNoPrismaLeak(res: request.Response) {
  const raw = JSON.stringify(res.body ?? {});
  expect(raw).not.toMatch(/P2002|P2003|P2025|PrismaClient|prisma\./i);
  expect(res.body?.error).toBeUndefined();
}

function unwrapData<T = any>(res: request.Response): T {
  return (res.body?.data ?? res.body) as T;
}

type MasterKey =
  | 'categories'
  | 'brands'
  | 'units'
  | 'locations'
  | 'payment-methods'
  | 'justification-concepts';

interface MasterSpec {
  key: MasterKey;
  label: string;
  buildValidCreate: (suffix: string) => Record<string, unknown>;
  buildDuplicateCaseSpace: (
    basePayload: Record<string, unknown>,
    suffix: string
  ) => Record<string, unknown>;
  buildValidUpdate: (suffix: string) => Record<string, unknown>;
  buildWhitespacePayload: () => Record<string, unknown>;
  buildGiantPayload: () => Record<string, unknown>;
}

const MASTER_SPECS: MasterSpec[] = [
  {
    key: 'categories',
    label: 'Categorías',
    buildValidCreate: (s) => ({
      name: `  Cat Adv ${s}  `,
      code: `  cat-${s.toLowerCase()}  `,
      description: 'Descripción de categoría adversarial',
    }),
    buildDuplicateCaseSpace: (base) => ({
      name: String(base.name).trim().toLowerCase(),
      code: `DIFF-${uniqueSuffix()}`,
    }),
    buildValidUpdate: (s) => ({
      name: `Cat Updated ${s}`,
      description: 'Actualizada',
    }),
    buildWhitespacePayload: () => ({ name: '    ', code: '   ' }),
    buildGiantPayload: () => ({ name: 'C'.repeat(5000) }),
  },
  {
    key: 'brands',
    label: 'Marcas',
    buildValidCreate: (s) => ({
      name: `  Marca Adv ${s}  `,
      description: 'Descripción de marca adversarial',
    }),
    buildDuplicateCaseSpace: (base) => ({
      name: String(base.name).trim().toLowerCase(),
    }),
    buildValidUpdate: (s) => ({
      name: `Marca Updated ${s}`,
      description: 'Actualizada',
    }),
    buildWhitespacePayload: () => ({ name: '    ' }),
    buildGiantPayload: () => ({ name: 'B'.repeat(5000) }),
  },
  {
    key: 'units',
    label: 'Unidades',
    buildValidCreate: (s) => ({
      name: `  Unidad Adv ${s}  `,
      abbreviation: `  u${s.slice(-6).toLowerCase()}  `,
    }),
    buildDuplicateCaseSpace: (base, s) => ({
      name: `Otra Unidad ${s}`,
      abbreviation: String(base.abbreviation).trim().toUpperCase(),
    }),
    buildValidUpdate: (s) => ({
      name: `Unidad Updated ${s}`,
    }),
    buildWhitespacePayload: () => ({ name: '   ', abbreviation: '   ' }),
    buildGiantPayload: () => ({
      name: 'U'.repeat(5000),
      abbreviation: 'A'.repeat(500),
    }),
  },
  {
    key: 'locations',
    label: 'Ubicaciones',
    buildValidCreate: (s) => ({
      name: `  Ubicacion Adv ${s}  `,
      type: 'DEPOSITO',
      description: 'Ubicación de prueba',
    }),
    buildDuplicateCaseSpace: (base) => ({
      name: String(base.name).trim().toLowerCase(),
      type: 'ALMACEN_GENERAL',
    }),
    buildValidUpdate: (s) => ({
      name: `Ubicacion Updated ${s}`,
      type: 'OFICINA',
    }),
    buildWhitespacePayload: () => ({ name: '   ', type: 'DEPOSITO' }),
    buildGiantPayload: () => ({ name: 'L'.repeat(5000), type: 'DEPOSITO' }),
  },
  {
    key: 'payment-methods',
    label: 'Métodos de Pago',
    buildValidCreate: (s) => ({
      code: `  pm_${s.toLowerCase()}  `,
      name: `  Metodo Adv ${s}  `,
      description: 'Método adversarial',
      isActive: true,
    }),
    buildDuplicateCaseSpace: (base, s) => ({
      code: String(base.code).trim().toUpperCase(),
      name: `Otro Metodo ${s}`,
    }),
    buildValidUpdate: (s) => ({
      name: `Metodo Updated ${s}`,
      isActive: false,
    }),
    buildWhitespacePayload: () => ({ code: '   ', name: '   ' }),
    buildGiantPayload: () => ({
      code: 'P'.repeat(500),
      name: 'M'.repeat(5000),
    }),
  },
  {
    key: 'justification-concepts',
    label: 'Conceptos de Justificación',
    buildValidCreate: (s) => ({
      code: `  jc_${s.toLowerCase()}  `,
      title: `  Concepto Adv ${s}  `,
      description: 'Concepto adversarial',
      category: 'COMPRA',
      isActive: true,
    }),
    buildDuplicateCaseSpace: (base, s) => ({
      code: String(base.code).trim().toUpperCase(),
      title: `Otro Concepto ${s}`,
      category: 'SOLICITUD',
    }),
    buildValidUpdate: (s) => ({
      title: `Concepto Updated ${s}`,
      category: 'GENERAL',
    }),
    buildWhitespacePayload: () => ({ code: '   ', title: '   ' }),
    buildGiantPayload: () => ({
      code: 'J'.repeat(500),
      title: 'T'.repeat(5000),
    }),
  },
];

describe('Adversarial Suite: /api/inventory/masters (6 maestros) + /api/catalog aliases', () => {
  let adminToken = '';
  let solicitanteToken = '';
  let almacenistaToken = '';
  let comprasToken = '';
  let laboratorioToken = '';

  let adminUserId = 0;
  let departmentId = 0;
  let baseCategoryId = 0;
  let baseUnitId = 0;
  let baseLocationId = 0;

  const createdIds: Record<MasterKey, number[]> = {
    categories: [],
    brands: [],
    units: [],
    locations: [],
    'payment-methods': [],
    'justification-concepts': [],
  };

  const cleanupProductIds: bigint[] = [];
  const cleanupRequisitionIds: bigint[] = [];
  const cleanupBatchIds: bigint[] = [];
  const cleanupFridgeIds: number[] = [];
  const cleanupMovementIds: bigint[] = [];
  const cleanupDirectPaymentIds: bigint[] = [];

  function trackCreated(key: MasterKey, res: request.Response) {
    const data = unwrapData(res);
    if (data && typeof data.id === 'number') {
      createdIds[key].push(data.id);
    }
  }

  beforeAll(async () => {
    adminToken = getAdminAuthToken();
    solicitanteToken = getAuthTokenForRoles(['SOLICITANTE']);
    almacenistaToken = getAuthTokenForRoles(['ALMACENISTA']);
    comprasToken = getAuthTokenForRoles(['COMPRAS']);
    laboratorioToken = getAuthTokenForRoles(['LABORATORIO']);

    const [user, dept, cat, unit, loc] = await Promise.all([
      prisma.user.findFirst({
        where: { isActive: true },
        orderBy: { id: 'asc' },
        select: { id: true },
      }),
      getOrCreateTestDepartment(),
      prisma.category.findFirst({ orderBy: { id: 'asc' } }),
      prisma.unit.findFirst({ orderBy: { id: 'asc' } }),
      prisma.location.findFirst({ orderBy: { id: 'asc' } }),
    ]);

    if (!user || !cat || !unit || !loc) {
      throw new Error(
        'Faltan datos semilla (user, category, unit, location) para ejecutar la suite adversarial'
      );
    }

    adminUserId = user.id;
    departmentId = dept.id;
    baseCategoryId = cat.id;
    baseUnitId = unit.id;
    baseLocationId = loc.id;

    // Asegurar que los catálogos base del sistema existan
    await prisma.paymentMethodCatalog.upsert({
      where: { code: 'TRANSFERENCIA_NACIONAL' },
      update: {},
      create: {
        code: 'TRANSFERENCIA_NACIONAL',
        name: 'Transferencia Bancaria Nacional (Bs.)',
        description:
          'Transferencia electrónica bancaria en moneda de curso legal (Bs.)',
      },
    });
    await prisma.justificationConcept.upsert({
      where: { code: 'REP_STOCK' },
      update: {},
      create: {
        code: 'REP_STOCK',
        title: 'Reposición de Stock Operativo',
        description:
          'Reposición rutinaria de insumos y reactivos por alcanzar punto de reorden en almacén',
        category: 'COMPRA',
      },
    });
  });

  afterAll(async () => {
    try {
      if (cleanupDirectPaymentIds.length > 0) {
        await prisma.directPayment.deleteMany({
          where: { id: { in: cleanupDirectPaymentIds } },
        });
      }
      if (cleanupMovementIds.length > 0) {
        await prisma.stockMovement.deleteMany({
          where: { id: { in: cleanupMovementIds } },
        });
      }
      if (cleanupBatchIds.length > 0) {
        await prisma.stockBatch.deleteMany({
          where: { id: { in: cleanupBatchIds } },
        });
      }
      if (cleanupFridgeIds.length > 0) {
        await prisma.fridge.deleteMany({
          where: { id: { in: cleanupFridgeIds } },
        });
      }
      if (cleanupRequisitionIds.length > 0) {
        await prisma.purchaseRequisitionItem.deleteMany({
          where: { requisitionId: { in: cleanupRequisitionIds } },
        });
        await prisma.purchaseRequisition.deleteMany({
          where: { id: { in: cleanupRequisitionIds } },
        });
      }
      if (cleanupProductIds.length > 0) {
        await prisma.product.deleteMany({
          where: { id: { in: cleanupProductIds } },
        });
      }

      if (createdIds.categories.length > 0) {
        await prisma.category.deleteMany({
          where: { id: { in: createdIds.categories } },
        });
      }
      if (createdIds.brands.length > 0) {
        await prisma.brand.deleteMany({
          where: { id: { in: createdIds.brands } },
        });
      }
      if (createdIds.units.length > 0) {
        await prisma.unit.deleteMany({
          where: { id: { in: createdIds.units } },
        });
      }
      if (createdIds.locations.length > 0) {
        await prisma.location.deleteMany({
          where: { id: { in: createdIds.locations } },
        });
      }
      if (createdIds['payment-methods'].length > 0) {
        await prisma.paymentMethodCatalog.deleteMany({
          where: { id: { in: createdIds['payment-methods'] } },
        });
      }
      if (createdIds['justification-concepts'].length > 0) {
        await prisma.justificationConcept.deleteMany({
          where: { id: { in: createdIds['justification-concepts'] } },
        });
      }
    } finally {
      await closeRedis();
    }
  });

  // =========================================================================
  // 1. UNICIDAD, NORMALIZACIÓN Y CONCURRENCIA
  // =========================================================================
  describe('1. Unicidad, normalización (case/espacios) y concurrencia (Promise.all)', () => {
    for (const spec of MASTER_SPECS) {
      it(`[${spec.key}] rechaza con 409 CONFLICT duplicados variando mayúsculas/minúsculas y espacios`, async () => {
        const suffix = uniqueSuffix();
        const firstPayload = spec.buildValidCreate(suffix);

        const res1 = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(firstPayload);
        expect(res1.status).toBe(201);
        trackCreated(spec.key, res1);

        const dupPayload = spec.buildDuplicateCaseSpace(
          firstPayload,
          uniqueSuffix()
        );
        const resDup = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(dupPayload);

        if (resDup.status === 201) {
          trackCreated(spec.key, resDup);
        }

        expect(resDup.status).toBe(409);
        expect(resDup.body.status).toBe('CONFLICT');
        expectNoPrismaLeak(resDup);
      });

      it(`[${spec.key}] rechaza con 409 CONFLICT en PATCH cuando colisiona con otro registro (case-insensitive)`, async () => {
        const s1 = uniqueSuffix();
        const s2 = uniqueSuffix();
        const p1 = spec.buildValidCreate(s1);
        const p2 = spec.buildValidCreate(s2);

        const r1 = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(p1);
        expect(r1.status).toBe(201);
        trackCreated(spec.key, r1);

        const r2 = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(p2);
        expect(r2.status).toBe(201);
        trackCreated(spec.key, r2);
        const id2 = unwrapData(r2).id;

        const conflictPatch = spec.buildDuplicateCaseSpace(p1, uniqueSuffix());
        const patchRes = await request(app)
          .patch(`${MASTERS_BASE}/${spec.key}/${id2}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(conflictPatch);

        expect(patchRes.status).toBe(409);
        expect(patchRes.body.status).toBe('CONFLICT');
        expectNoPrismaLeak(patchRes);
      });

      it(`[${spec.key}] dos POST simultáneos (Promise.all) con mismo nombre/código devuelven exactamente 1x 201 y 1x 409 (nunca 500 P2002)`, async () => {
        const payload = spec.buildValidCreate(uniqueSuffix());

        const [resA, resB] = await Promise.all([
          request(app)
            .post(`${MASTERS_BASE}/${spec.key}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send(payload),
          request(app)
            .post(`${MASTERS_BASE}/${spec.key}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send(payload),
        ]);

        if (resA.status === 201) trackCreated(spec.key, resA);
        if (resB.status === 201) trackCreated(spec.key, resB);

        const statuses = [resA.status, resB.status].sort((a, b) => a - b);
        expect(statuses).toEqual([201, 409]);

        const conflictRes = resA.status === 409 ? resA : resB;
        expect(conflictRes.body.status).toBe('CONFLICT');
        expectNoPrismaLeak(conflictRes);
      });
    }

    it('[units] rechaza con 409 CONFLICT dos unidades con el mismo nombre variando mayúsculas/espacios aunque cambie la abreviatura', async () => {
      const s = uniqueSuffix();
      const r1 = await request(app)
        .post(`${MASTERS_BASE}/units`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `  Caja Especial ${s}  `, abbreviation: `CE${s.slice(-4)}` });
      expect(r1.status).toBe(201);
      trackCreated('units', r1);

      const r2 = await request(app)
        .post(`${MASTERS_BASE}/units`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `caja especial ${s}`, abbreviation: `CX${s.slice(-4)}` });
      if (r2.status === 201) trackCreated('units', r2);

      expect(r2.status).toBe(409);
      expect(r2.body.status).toBe('CONFLICT');
      expectNoPrismaLeak(r2);
    });
  });

  // =========================================================================
  // 2. INTEGRIDAD REFERENCIAL AL ELIMINAR
  // =========================================================================
  describe('2. Integridad referencial al eliminar (bloqueo 400/409, nunca 500 P2003)', () => {
    it('[categories] bloquea eliminación de categoría asociada a un producto', async () => {
      const cat = await prisma.category.create({
        data: { name: `Cat Ref ${uniqueSuffix()}` },
      });
      createdIds.categories.push(cat.id);

      const prod = await prisma.product.create({
        data: {
          name: `Prod Ref Cat ${uniqueSuffix()}`,
          sku: `SKU-CAT-REF-${uniqueSuffix()}`,
          categoryId: cat.id,
          baseUnitId,
        },
      });
      cleanupProductIds.push(prod.id);

      const res = await request(app)
        .delete(`${MASTERS_BASE}/categories/${cat.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect([400, 409]).toContain(res.status);
      expectNoPrismaLeak(res);
      expect(
        await prisma.category.findUnique({ where: { id: cat.id } })
      ).not.toBeNull();
    });

    it('[brands] bloquea eliminación de marca asociada a un producto', async () => {
      const brand = await prisma.brand.create({
        data: { name: `Brand Ref ${uniqueSuffix()}` },
      });
      createdIds.brands.push(brand.id);

      const prod = await prisma.product.create({
        data: {
          name: `Prod Ref Brand ${uniqueSuffix()}`,
          sku: `SKU-BRD-REF-${uniqueSuffix()}`,
          categoryId: baseCategoryId,
          brandId: brand.id,
          baseUnitId,
        },
      });
      cleanupProductIds.push(prod.id);

      const res = await request(app)
        .delete(`${MASTERS_BASE}/brands/${brand.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect([400, 409]).toContain(res.status);
      expectNoPrismaLeak(res);
      expect(
        await prisma.brand.findUnique({ where: { id: brand.id } })
      ).not.toBeNull();
    });

    it('[units] bloquea eliminación de unidad asociada a PurchaseRequisitionItem (sin filtrar P2003 en 500)', async () => {
      const s = uniqueSuffix();
      const unit = await prisma.unit.create({
        data: { name: `Unit Req Ref ${s}`, abbreviation: `UR${s.slice(-5)}` },
      });
      createdIds.units.push(unit.id);

      const prod = await prisma.product.create({
        data: {
          name: `Prod Req Ref ${s}`,
          sku: `SKU-REQ-REF-${s}`,
          categoryId: baseCategoryId,
          baseUnitId,
        },
      });
      cleanupProductIds.push(prod.id);

      const reqDoc = await prisma.purchaseRequisition.create({
        data: {
          requisitionNumber: `REQ-ADV-${s}`,
          departmentId,
          justification: 'Prueba integridad referencial unidad',
          createdById: adminUserId,
          items: {
            create: {
              productId: prod.id,
              unitId: unit.id,
              quantityRequested: 5,
            },
          },
        },
      });
      cleanupRequisitionIds.push(reqDoc.id);

      const res = await request(app)
        .delete(`${MASTERS_BASE}/units/${unit.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect([400, 409]).toContain(res.status);
      expectNoPrismaLeak(res);
      expect(
        await prisma.unit.findUnique({ where: { id: unit.id } })
      ).not.toBeNull();
    });

    it('[locations] bloquea eliminación de ubicación asociada a un lote (StockBatch)', async () => {
      const s = uniqueSuffix();
      const loc = await prisma.location.create({
        data: { name: `Loc Batch Ref ${s}`, type: 'DEPOSITO' },
      });
      createdIds.locations.push(loc.id);

      const prod = await prisma.product.create({
        data: {
          name: `Prod Loc Ref ${s}`,
          sku: `SKU-LOC-REF-${s}`,
          categoryId: baseCategoryId,
          baseUnitId,
        },
      });
      cleanupProductIds.push(prod.id);

      const batch = await prisma.stockBatch.create({
        data: {
          productId: prod.id,
          locationId: loc.id,
          lotNumber: `LOT-REF-${s}`,
          currentQuantity: 10,
          costPrice: 5,
        },
      });
      cleanupBatchIds.push(batch.id);

      const res = await request(app)
        .delete(`${MASTERS_BASE}/locations/${loc.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect([400, 409]).toContain(res.status);
      expectNoPrismaLeak(res);
      expect(
        await prisma.location.findUnique({ where: { id: loc.id } })
      ).not.toBeNull();
    });

    it('[payment-methods] bloquea eliminación de método de pago usado en DirectPayment', async () => {
      const s = uniqueSuffix();
      const code = `PM_USED_${s.slice(-6)}`;
      const pm = await prisma.paymentMethodCatalog.create({
        data: { code, name: `Metodo Usado ${s}` },
      });
      createdIds['payment-methods'].push(pm.id);

      const dp = await prisma.directPayment.create({
        data: {
          concept: 'Pago prueba integridad referencial',
          beneficiary: 'Proveedor Test',
          method: code,
          amountPaid: 100,
          registeredById: adminUserId,
        },
      });
      cleanupDirectPaymentIds.push(dp.id);

      const res = await request(app)
        .delete(`${MASTERS_BASE}/payment-methods/${pm.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect([400, 409]).toContain(res.status);
      expectNoPrismaLeak(res);
      expect(
        await prisma.paymentMethodCatalog.findUnique({ where: { id: pm.id } })
      ).not.toBeNull();
    });

    it('[justification-concepts] bloquea eliminación de concepto usado en movimientos Kardex (StockMovement)', async () => {
      const s = uniqueSuffix();
      const code = `JC_USED_${s.slice(-6)}`;
      const jc = await prisma.justificationConcept.create({
        data: {
          code,
          title: `Concepto Kardex ${s}`,
          category: 'AJUSTE',
        },
      });
      createdIds['justification-concepts'].push(jc.id);

      const mov = await prisma.stockMovement.create({
        data: {
          referenceNumber: `MOV-JC-REF-${s}`,
          type: StockMovementType.AJUSTE_INVENTARIO,
          originLocationId: baseLocationId,
          notes: `[${code}] Ajuste por protocolo de prueba`,
          createdById: adminUserId,
        },
      });
      cleanupMovementIds.push(mov.id);

      const res = await request(app)
        .delete(`${MASTERS_BASE}/justification-concepts/${jc.id}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect([400, 409]).toContain(res.status);
      expectNoPrismaLeak(res);
      expect(
        await prisma.justificationConcept.findUnique({ where: { id: jc.id } })
      ).not.toBeNull();
    });
  });

  // =========================================================================
  // 3. REGISTROS PROTEGIDOS / DEL SISTEMA
  // =========================================================================
  describe('3. Registros protegidos / del sistema (códigos base sembrados)', () => {
    it('[payment-methods] bloquea DELETE y cambio de code en método base del sistema, pero permite editar descripción', async () => {
      const sysPm = await prisma.paymentMethodCatalog.findUnique({
        where: { code: 'TRANSFERENCIA_NACIONAL' },
      });
      expect(sysPm).not.toBeNull();

      // Bloquea eliminación
      const delRes = await request(app)
        .delete(`${MASTERS_BASE}/payment-methods/${sysPm!.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect([400, 403, 409]).toContain(delRes.status);
      expectNoPrismaLeak(delRes);

      // Bloquea cambio de code
      const codeChangeRes = await request(app)
        .patch(`${MASTERS_BASE}/payment-methods/${sysPm!.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'TRANSFERENCIA_HACKED' });
      expect([400, 403, 409]).toContain(codeChangeRes.status);
      expectNoPrismaLeak(codeChangeRes);

      // Permite editar descripción y restaurar
      const origDesc = sysPm!.description ?? '';
      const editRes = await request(app)
        .patch(`${MASTERS_BASE}/payment-methods/${sysPm!.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ description: 'Descripción actualizada temporalmente' });
      expect(editRes.status).toBe(200);

      await prisma.paymentMethodCatalog.update({
        where: { id: sysPm!.id },
        data: { description: origDesc },
      });
    });

    it('[justification-concepts] bloquea DELETE y cambio de code en concepto base del sistema, pero permite editar descripción', async () => {
      const sysJc = await prisma.justificationConcept.findUnique({
        where: { code: 'REP_STOCK' },
      });
      expect(sysJc).not.toBeNull();

      // Bloquea eliminación
      const delRes = await request(app)
        .delete(`${MASTERS_BASE}/justification-concepts/${sysJc!.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect([400, 403, 409]).toContain(delRes.status);
      expectNoPrismaLeak(delRes);

      // Bloquea cambio de code
      const codeChangeRes = await request(app)
        .patch(`${MASTERS_BASE}/justification-concepts/${sysJc!.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'REP_STOCK_HACKED' });
      expect([400, 403, 409]).toContain(codeChangeRes.status);
      expectNoPrismaLeak(codeChangeRes);

      // Permite editar descripción y restaurar
      const origDesc = sysJc!.description ?? '';
      const editRes = await request(app)
        .patch(`${MASTERS_BASE}/justification-concepts/${sysJc!.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ description: 'Descripción temporal de concepto base' });
      expect(editRes.status).toBe(200);

      await prisma.justificationConcept.update({
        where: { id: sysJc!.id },
        data: { description: origDesc },
      });
    });
  });

  // =========================================================================
  // 4. VALIDACIÓN ESTRICTA Y NO-FUGA DE ERRORES PRISMA
  // =========================================================================
  describe('4. Validación estricta (Zod .strict()) y no-fuga de errores Prisma (P2025 -> 404)', () => {
    const badIds = ['abc', '0', '-5', '1.5', '9999999999999'];
    const nonExistentId = 999999999;

    for (const spec of MASTER_SPECS) {
      it(`[${spec.key}] soporta GET /:id para registro existente y retorna 404 NOT_FOUND para ID inexistente`, async () => {
        const createRes = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(spec.buildValidCreate(uniqueSuffix()));
        expect(createRes.status).toBe(201);
        trackCreated(spec.key, createRes);
        const createdId = unwrapData(createRes).id;

        const getOk = await request(app)
          .get(`${MASTERS_BASE}/${spec.key}/${createdId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(getOk.status).toBe(200);
        expect(unwrapData(getOk).id).toBe(createdId);

        const get404 = await request(app)
          .get(`${MASTERS_BASE}/${spec.key}/${nonExistentId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(get404.status).toBe(404);
        expect(get404.body.status).toBe('NOT_FOUND');
        expectNoPrismaLeak(get404);
      });

      it(`[${spec.key}] rechaza IDs malformados con 400 VALIDATION_ERROR en GET, PUT, PATCH y DELETE`, async () => {
        for (const badId of badIds) {
          const [g, put, patch, del] = await Promise.all([
            request(app)
              .get(`${MASTERS_BASE}/${spec.key}/${badId}`)
              .set('Authorization', `Bearer ${adminToken}`),
            request(app)
              .put(`${MASTERS_BASE}/${spec.key}/${badId}`)
              .set('Authorization', `Bearer ${adminToken}`)
              .send(spec.buildValidUpdate(uniqueSuffix())),
            request(app)
              .patch(`${MASTERS_BASE}/${spec.key}/${badId}`)
              .set('Authorization', `Bearer ${adminToken}`)
              .send(spec.buildValidUpdate(uniqueSuffix())),
            request(app)
              .delete(`${MASTERS_BASE}/${spec.key}/${badId}`)
              .set('Authorization', `Bearer ${adminToken}`),
          ]);

          for (const res of [g, put, patch, del]) {
            expect(res.status).toBe(400);
            expect(res.body.status).toBe('VALIDATION_ERROR');
            expectNoPrismaLeak(res);
          }
        }
      });

      it(`[${spec.key}] captura P2025 -> 404 NOT_FOUND en PUT, PATCH y DELETE con ID inexistente`, async () => {
        const [putRes, patchRes, delRes] = await Promise.all([
          request(app)
            .put(`${MASTERS_BASE}/${spec.key}/${nonExistentId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send(spec.buildValidUpdate(uniqueSuffix())),
          request(app)
            .patch(`${MASTERS_BASE}/${spec.key}/${nonExistentId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send(spec.buildValidUpdate(uniqueSuffix())),
          request(app)
            .delete(`${MASTERS_BASE}/${spec.key}/${nonExistentId}`)
            .set('Authorization', `Bearer ${adminToken}`),
        ]);

        for (const res of [putRes, patchRes, delRes]) {
          expect(res.status).toBe(404);
          expect(res.body.status).toBe('NOT_FOUND');
          expectNoPrismaLeak(res);
        }
      });

      it(`[${spec.key}] rechaza strings solo espacios, strings gigantes, campos extra (.strict) y body vacío en PATCH`, async () => {
        // Solo espacios
        const wsRes = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(spec.buildWhitespacePayload());
        expect(wsRes.status).toBe(400);
        expect(wsRes.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(wsRes);

        // Strings gigantes
        const giantRes = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(spec.buildGiantPayload());
        expect(giantRes.status).toBe(400);
        expect(giantRes.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(giantRes);

        // Campos extra en POST (.strict())
        const extraPost = await request(app)
          .post(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            ...spec.buildValidCreate(uniqueSuffix()),
            unexpectedEvilField: 'injected',
          });
        expect(extraPost.status).toBe(400);
        expect(extraPost.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(extraPost);

        // Body vacío en PATCH
        const emptyPatch = await request(app)
          .patch(`${MASTERS_BASE}/${spec.key}/1`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect(emptyPatch.status).toBe(400);
        expect(emptyPatch.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(emptyPatch);

        // Campos extra en PATCH
        const extraPatch = await request(app)
          .patch(`${MASTERS_BASE}/${spec.key}/1`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            ...spec.buildValidUpdate(uniqueSuffix()),
            isSystemOverride: true,
          });
        expect(extraPatch.status).toBe(400);
        expect(extraPatch.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(extraPatch);
      });
    }
  });

  // =========================================================================
  // 5. AUTORIZACIÓN (RBAC) Y AUTENTICACIÓN
  // =========================================================================
  describe('5. Autorización (RBAC) y Autenticación uniforme en los 6 maestros', () => {
    for (const spec of MASTER_SPECS) {
      it(`[${spec.key}] rechaza sin token con 401 en GET, POST, PUT, PATCH y DELETE`, async () => {
        const [g, p, put, patch, del] = await Promise.all([
          request(app).get(`${MASTERS_BASE}/${spec.key}`),
          request(app)
            .post(`${MASTERS_BASE}/${spec.key}`)
            .send(spec.buildValidCreate(uniqueSuffix())),
          request(app)
            .put(`${MASTERS_BASE}/${spec.key}/1`)
            .send(spec.buildValidUpdate(uniqueSuffix())),
          request(app)
            .patch(`${MASTERS_BASE}/${spec.key}/1`)
            .send(spec.buildValidUpdate(uniqueSuffix())),
          request(app).delete(`${MASTERS_BASE}/${spec.key}/1`),
        ]);

        for (const res of [g, p, put, patch, del]) {
          expect(res.status).toBe(401);
        }
      });

      it(`[${spec.key}] permite GET a SOLICITANTE (200) pero rechaza POST/PUT/PATCH/DELETE con 403 FORBIDDEN a roles no-admin`, async () => {
        const getRes = await request(app)
          .get(`${MASTERS_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${solicitanteToken}`);
        expect(getRes.status).toBe(200);

        const nonAdminTokens = [
          solicitanteToken,
          almacenistaToken,
          comprasToken,
          laboratorioToken,
        ];

        for (const token of nonAdminTokens) {
          const [p, put, patch, del] = await Promise.all([
            request(app)
              .post(`${MASTERS_BASE}/${spec.key}`)
              .set('Authorization', `Bearer ${token}`)
              .send(spec.buildValidCreate(uniqueSuffix())),
            request(app)
              .put(`${MASTERS_BASE}/${spec.key}/1`)
              .set('Authorization', `Bearer ${token}`)
              .send(spec.buildValidUpdate(uniqueSuffix())),
            request(app)
              .patch(`${MASTERS_BASE}/${spec.key}/1`)
              .set('Authorization', `Bearer ${token}`)
              .send(spec.buildValidUpdate(uniqueSuffix())),
            request(app)
              .delete(`${MASTERS_BASE}/${spec.key}/1`)
              .set('Authorization', `Bearer ${token}`),
          ]);

          for (const res of [p, put, patch, del]) {
            expect(res.status).toBe(403);
            expect(res.body.status).toBe('FORBIDDEN');
          }
        }
      });
    }
  });

  // =========================================================================
  // 6. RUTAS ALIAS /api/catalog/*
  // =========================================================================
  describe('6. Coherencia de rutas alias /api/catalog/{categories,brands,units,locations}', () => {
    const aliasSpecs = MASTER_SPECS.filter((s) =>
      ['categories', 'brands', 'units', 'locations'].includes(s.key)
    );

    for (const spec of aliasSpecs) {
      it(`[alias /api/catalog/${spec.key}] valida IDs malformados (400), campos extra (400), P2025 (404), duplicados case-insensitive (409) y RBAC (403)`, async () => {
        // RBAC
        const forbRes = await request(app)
          .post(`${CATALOG_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${solicitanteToken}`)
          .send(spec.buildValidCreate(uniqueSuffix()));
        expect(forbRes.status).toBe(403);

        // Campos extra
        const extraRes = await request(app)
          .post(`${CATALOG_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            ...spec.buildValidCreate(uniqueSuffix()),
            rogueField: 123,
          });
        expect(extraRes.status).toBe(400);
        expect(extraRes.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(extraRes);

        // ID malformado
        const badIdRes = await request(app)
          .delete(`${CATALOG_BASE}/${spec.key}/abc`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(badIdRes.status).toBe(400);
        expect(badIdRes.body.status).toBe('VALIDATION_ERROR');
        expectNoPrismaLeak(badIdRes);

        // ID inexistente -> 404
        const notFoundRes = await request(app)
          .delete(`${CATALOG_BASE}/${spec.key}/999999999`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(notFoundRes.status).toBe(404);
        expect(notFoundRes.body.status).toBe('NOT_FOUND');
        expectNoPrismaLeak(notFoundRes);

        // Duplicado case-insensitive -> 409
        const p1 = spec.buildValidCreate(uniqueSuffix());
        const r1 = await request(app)
          .post(`${CATALOG_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(p1);
        expect(r1.status).toBe(201);
        trackCreated(spec.key, r1);

        const r2 = await request(app)
          .post(`${CATALOG_BASE}/${spec.key}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(spec.buildDuplicateCaseSpace(p1, uniqueSuffix()));
        if (r2.status === 201) trackCreated(spec.key, r2);
        expect(r2.status).toBe(409);
        expect(r2.body.status).toBe('CONFLICT');
        expectNoPrismaLeak(r2);
      });
    }
  });
});
