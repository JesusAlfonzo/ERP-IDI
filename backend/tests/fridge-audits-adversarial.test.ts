import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import {
  BatchStatus,
  FridgeAuditAdjustmentStatus,
  FridgeStatus,
  LabItemType,
  LabUnitStatus,
  LocationType,
  StockOwnership,
} from '@prisma/client';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';
const RUN_TAG = `FAADV_${Date.now().toString(36).toUpperCase()}`;

function signToken(userId: number, username: string, roles: string[]): string {
  return jwt.sign(
    {
      id: userId,
      username,
      email: `${username}@idi.ucv.ve`,
      department: 'Laboratorio',
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('TDD Adversarial Suite: /api/fridge-audits', () => {
  let adminUserId: number;
  let coordUserId: number;
  let bioAUserId: number;
  let bioBUserId: number;
  let almacenistaUserId: number;

  let adminToken: string;
  let coordToken: string;
  let bioAToken: string;
  let bioBToken: string;
  let almacenistaToken: string;

  let locationId: number;
  let fridge1Id: number;
  let fridge2Id: number;
  let fridgeOutOfServiceId: number;

  let areaAId: number;
  let areaBId: number;

  let productId: bigint;

  const createdBatchIds: bigint[] = [];
  const createdUnitIds: bigint[] = [];
  const createdAuditIds: number[] = [];

  async function createTestUnit(
    overrides: Partial<{
      fridgeId: number | null;
      assignedLabAreaId: number | null;
      status: LabUnitStatus;
      remainingUses: number;
      initialTheoreticalUses: number;
      expirationDate: Date | null;
      ownershipType: StockOwnership;
    }> = {}
  ) {
    const batch = await prisma.stockBatch.create({
      data: {
        productId,
        locationId,
        lotNumber: `${RUN_TAG}-LOT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        currentQuantity: 10,
        costPrice: 100,
        status: BatchStatus.DISPONIBLE,
        ownershipType: overrides.ownershipType ?? StockOwnership.CLINICAL_ROUTINE,
        expirationDate:
          overrides.expirationDate !== undefined
            ? overrides.expirationDate
            : new Date(Date.now() + 90 * 86_400_000),
        origin: 'TEST_FA_ADV',
      },
    });
    createdBatchIds.push(batch.id);

    const rem = overrides.remainingUses ?? 20;
    const init = overrides.initialTheoreticalUses ?? Math.max(rem, 20);
    const unit = await prisma.labReagentUnit.create({
      data: {
        productId,
        batchId: batch.id,
        fridgeId: overrides.fridgeId !== undefined ? overrides.fridgeId : fridge1Id,
        unitCode: `${RUN_TAG}-U-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        initialVolume: init,
        currentVolume: rem,
        initialTheoreticalUses: init,
        remainingUses: rem,
        consumedUses: 0,
        yieldVariance: 0,
        unitCostPerUse: 2,
        status: overrides.status ?? LabUnitStatus.EN_USO,
        ownershipType: overrides.ownershipType ?? StockOwnership.CLINICAL_ROUTINE,
        assignedLabAreaId:
          overrides.assignedLabAreaId !== undefined
            ? overrides.assignedLabAreaId
            : areaAId,
        expirationDate:
          overrides.expirationDate !== undefined
            ? overrides.expirationDate
            : new Date(Date.now() + 90 * 86_400_000),
      },
    });
    createdUnitIds.push(unit.id);
    return unit;
  }

  beforeAll(async () => {
    const makeUser = async (suffix: string) => {
      const uname = `${RUN_TAG.toLowerCase()}_${suffix}`;
      return prisma.user.create({
        data: {
          username: uname,
          email: `${uname}@idi.ucv.ve`,
          passwordHash: 'test_hash',
          fullName: `FA Adv ${suffix}`,
          department: 'Laboratorio',
          isActive: true,
        },
      });
    };

    const [uAdmin, uCoord, uBioA, uBioB, uAlm] = await Promise.all([
      makeUser('admin'),
      makeUser('coord'),
      makeUser('bio_a'),
      makeUser('bio_b'),
      makeUser('almacen'),
    ]);

    adminUserId = uAdmin.id;
    coordUserId = uCoord.id;
    bioAUserId = uBioA.id;
    bioBUserId = uBioB.id;
    almacenistaUserId = uAlm.id;

    adminToken = signToken(adminUserId, uAdmin.username, ['ADMINISTRADOR']);
    coordToken = signToken(coordUserId, uCoord.username, ['COORDINADOR_LABORATORIO']);
    bioAToken = signToken(bioAUserId, uBioA.username, ['BIOANALISTA']);
    bioBToken = signToken(bioBUserId, uBioB.username, ['BIOANALISTA']);
    almacenistaToken = signToken(almacenistaUserId, uAlm.username, ['ALMACENISTA']);

    const loc = await prisma.location.create({
      data: {
        name: `${RUN_TAG} Lab Loc`,
        type: LocationType.LABORATORIO,
        description: 'Ubicación adversarial fridge-audits',
      },
    });
    locationId = loc.id;

    const [f1, f2, fOut] = await Promise.all([
      prisma.fridge.create({
        data: {
          locationId,
          code: `${RUN_TAG}-FR1`,
          name: 'Nevera Operativa 1',
          targetTempCelsius: 4,
          status: FridgeStatus.OPERATIVO,
        },
      }),
      prisma.fridge.create({
        data: {
          locationId,
          code: `${RUN_TAG}-FR2`,
          name: 'Nevera Operativa 2',
          targetTempCelsius: -20,
          status: FridgeStatus.OPERATIVO,
        },
      }),
      prisma.fridge.create({
        data: {
          locationId,
          code: `${RUN_TAG}-FROUT`,
          name: 'Nevera Fuera de Servicio',
          targetTempCelsius: 4,
          status: FridgeStatus.FUERA_DE_SERVICIO,
        },
      }),
    ]);

    fridge1Id = f1.id;
    fridge2Id = f2.id;
    fridgeOutOfServiceId = fOut.id;

    const [aA, aB] = await Promise.all([
      prisma.labArea.create({
        data: { code: `${RUN_TAG}-AA`, name: `${RUN_TAG} Área A`, isActive: true },
      }),
      prisma.labArea.create({
        data: { code: `${RUN_TAG}-AB`, name: `${RUN_TAG} Área B`, isActive: true },
      }),
    ]);
    areaAId = aA.id;
    areaBId = aB.id;

    await prisma.userLabArea.createMany({
      data: [
        { userId: bioAUserId, labAreaId: areaAId },
        { userId: bioBUserId, labAreaId: areaBId },
      ],
    });

    const category =
      (await prisma.category.findFirst()) ??
      (await prisma.category.create({ data: { name: `${RUN_TAG} Cat` } }));
    const unitMeasure =
      (await prisma.unit.findFirst()) ??
      (await prisma.unit.create({ data: { name: `${RUN_TAG} Kit`, abbreviation: 'KIT' } }));

    const prod = await prisma.product.create({
      data: {
        sku: `${RUN_TAG}-SKU-1`,
        name: `${RUN_TAG} Reactivo Auditoría`,
        categoryId: category.id,
        baseUnitId: unitMeasure.id,
        isReagent: true,
        isLabReagent: true,
        labItemType: LabItemType.PRIMARY_REAGENT_KIT,
        theoreticalYield: 50,
      },
    });
    productId = prod.id;
  });

  afterAll(async () => {
    try {
      if (!productId) return;

      await prisma.fridgePhysicalAuditItem.deleteMany({
        where: {
          OR: [
            ...(createdUnitIds.length > 0
              ? [{ labReagentUnitId: { in: createdUnitIds } }]
              : []),
            ...(createdAuditIds.length > 0
              ? [{ auditId: { in: createdAuditIds } }]
              : []),
            { audit: { performedById: { in: [adminUserId, coordUserId] } } },
          ],
        },
      });
      await prisma.fridgePhysicalAudit.deleteMany({
        where: {
          OR: [
            ...(createdAuditIds.length > 0 ? [{ id: { in: createdAuditIds } }] : []),
            { performedById: { in: [adminUserId, coordUserId] } },
          ],
        },
      });
      if (createdUnitIds.length > 0) {
        await prisma.labConsumptionAuditLog.deleteMany({
          where: { labReagentUnitId: { in: createdUnitIds } },
        });
        await prisma.labStockMovement.deleteMany({
          where: { labReagentUnitId: { in: createdUnitIds } },
        });
        await prisma.labReagentUnit.deleteMany({
          where: { id: { in: createdUnitIds } },
        });
      }
      if (createdBatchIds.length > 0) {
        await prisma.stockBatch.deleteMany({
          where: { id: { in: createdBatchIds } },
        });
      }
      await prisma.userLabArea.deleteMany({
        where: { labAreaId: { in: [areaAId, areaBId] } },
      });
      await prisma.labArea.deleteMany({
        where: { id: { in: [areaAId, areaBId] } },
      });
      await prisma.fridge.deleteMany({
        where: { id: { in: [fridge1Id, fridge2Id, fridgeOutOfServiceId] } },
      });
      await prisma.location.deleteMany({ where: { id: locationId } });
      await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.user.deleteMany({
        where: {
          id: {
            in: [adminUserId, coordUserId, bioAUserId, bioBUserId, almacenistaUserId],
          },
        },
      });
    } finally {
      await closeRedis();
    }
  });

  // =========================================================================
  // 1. DISCREPANCIAS Y CANTIDADES LÍMITE
  // =========================================================================
  describe('1. Discrepancias y Cantidades Límite', () => {
    it('conteo físico en 0 debe agotar la unidad sincronizando remainingUses=0, currentVolume=0, Kardex y 5D sin negativos', async () => {
      const unit = await createTestUnit({
        remainingUses: 12,
        initialTheoreticalUses: 20,
        assignedLabAreaId: areaAId,
      });

      const res = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          fridgeId: fridge1Id,
          notes: 'Conteo físico en cero',
          items: [
            {
              labReagentUnitId: unit.id.toString(),
              physicalRemainingUses: 0,
              notes: 'Frasco completamente vacío',
            },
          ],
        });

      expect(res.status).toBe(201);
      createdAuditIds.push(res.body.data.id);

      const updated = await prisma.labReagentUnit.findUnique({ where: { id: unit.id } });
      expect(updated?.remainingUses).toBe(0);
      expect(Number(updated?.currentVolume)).toBe(0);
      expect(updated?.status).toBe(LabUnitStatus.AGOTADO);
      expect(updated?.yieldVariance).toBe(-12);

      const movement = await prisma.labStockMovement.findFirst({
        where: { labReagentUnitId: unit.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(movement).not.toBeNull();
      expect(Number(movement?.amountUsed)).toBe(12);
    });

    it('debe rechazar cantidades negativas, decimales y valores extremos con 400 VALIDATION_ERROR', async () => {
      const unit = await createTestUnit({ remainingUses: 10 });

      const badValues: unknown[] = [-1, -500, 3.5, 0.0001, 1e15, 'abc'];
      for (const val of badValues) {
        const res = await request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            items: [
              {
                labReagentUnitId: unit.id.toString(),
                physicalRemainingUses: val,
              },
            ],
          });

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('reconcileFridgeAudit debe recalcular varianza contra el stock actual bloqueado y sincronizar currentVolume', async () => {
      const unit = await createTestUnit({ remainingUses: 20, assignedLabAreaId: areaAId });

      // Crear auditoría en modo pendiente (autoReconcile: false) reportando 10 físicos (varianza inicial -10)
      const createRes = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          fridgeId: fridge1Id,
          autoReconcile: false,
          notes: 'Auditoría pendiente de reconciliación',
          items: [
            {
              labReagentUnitId: unit.id.toString(),
              physicalRemainingUses: 10,
            },
          ],
        });
      expect(createRes.status).toBe(201);
      const auditId = createRes.body.data.id;
      createdAuditIds.push(auditId);

      // Entre la inspección y la reconciliación, se consumieron 4 usos (queda en 16)
      await prisma.labReagentUnit.update({
        where: { id: unit.id },
        data: { remainingUses: 16, currentVolume: 16, consumedUses: 4 },
      });

      const recRes = await request(app)
        .post(`/api/fridge-audits/${auditId}/reconcile`)
        .set('Authorization', `Bearer ${coordToken}`);
      expect(recRes.status).toBe(200);

      const updated = await prisma.labReagentUnit.findUnique({ where: { id: unit.id } });
      expect(updated?.remainingUses).toBe(10);
      expect(Number(updated?.currentVolume)).toBe(10);
      // Varianza real contra stock actual (16) es 10 - 16 = -6 (no -10)
      expect(updated?.yieldVariance).toBe(-6);
    });
  });

  // =========================================================================
  // 2. INTEGRIDAD DE NEVERAS Y LOTES
  // =========================================================================
  describe('2. Integridad de Neveras y Lotes', () => {
    it('debe rechazar auditar una nevera inexistente (404), inactiva (409) o lotes de otra nevera (409)', async () => {
      const unitInFridge1 = await createTestUnit({ fridgeId: fridge1Id });
      const unitInFridge2 = await createTestUnit({ fridgeId: fridge2Id });
      const unitInOutFridge = await createTestUnit({ fridgeId: fridgeOutOfServiceId });

      // Nevera inexistente -> 404
      const resNotFound = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          fridgeId: 999999999,
          items: [{ labReagentUnitId: unitInFridge1.id.toString(), physicalRemainingUses: 10 }],
        });
      expect(resNotFound.status).toBe(404);
      expect(resNotFound.body.status).toBe('NOT_FOUND');

      // Nevera fuera de servicio -> 409
      const resOut = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          fridgeId: fridgeOutOfServiceId,
          items: [{ labReagentUnitId: unitInOutFridge.id.toString(), physicalRemainingUses: 10 }],
        });
      expect(resOut.status).toBe(409);

      // Unidad en nevera fuera de servicio aunque no se pase fridgeId -> 409
      const resUnitOut = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          items: [{ labReagentUnitId: unitInOutFridge.id.toString(), physicalRemainingUses: 10 }],
        });
      expect(resUnitOut.status).toBe(409);

      // Lote pertenece a fridge2 pero se audita fridge1 -> 409
      const resCrossFridge = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          fridgeId: fridge1Id,
          items: [{ labReagentUnitId: unitInFridge2.id.toString(), physicalRemainingUses: 10 }],
        });
      expect(resCrossFridge.status).toBe(409);
    });

    it('debe bloquear lotes en cuarentena, descartados, vencidos y lotes duplicados en el mismo payload', async () => {
      const quarantineUnit = await createTestUnit({
        status: LabUnitStatus.INTERNAL_QUARANTINE,
      });
      const discardedUnit = await createTestUnit({
        status: LabUnitStatus.DESCARTADO,
      });
      const expiredUnit = await createTestUnit({
        expirationDate: new Date(Date.now() - 3 * 86_400_000),
      });
      const validUnit = await createTestUnit({ remainingUses: 15 });

      const [rQ, rD, rE] = await Promise.all([
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            items: [{ labReagentUnitId: quarantineUnit.id.toString(), physicalRemainingUses: 5 }],
          }),
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            items: [{ labReagentUnitId: discardedUnit.id.toString(), physicalRemainingUses: 0 }],
          }),
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            items: [{ labReagentUnitId: expiredUnit.id.toString(), physicalRemainingUses: 5 }],
          }),
      ]);

      expect(rQ.status).toBe(409);
      expect(rD.status).toBe(409);
      expect(rE.status).toBe(409);

      // Lote duplicado dentro del mismo payload -> 400 VALIDATION_ERROR
      const resDup = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          items: [
            { labReagentUnitId: validUnit.id.toString(), physicalRemainingUses: 10 },
            { labReagentUnitId: validUnit.id.toString(), physicalRemainingUses: 8 },
          ],
        });
      expect(resDup.status).toBe(400);
      expect(resDup.body.status).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 3. CONCURRENCIA (PROMISE.ALL) E INMUTABILIDAD
  // =========================================================================
  describe('3. Concurrencia e Inmutabilidad', () => {
    it('dos auditorías simultáneas (Promise.all) sobre la misma unidad no deben colisionar en código ni corromper stock', async () => {
      const unit = await createTestUnit({ remainingUses: 20 });

      const [a1, a2] = await Promise.all([
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            fridgeId: fridge1Id,
            notes: 'Auditoría concurrente 1',
            items: [{ labReagentUnitId: unit.id.toString(), physicalRemainingUses: 15 }],
          }),
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            fridgeId: fridge1Id,
            notes: 'Auditoría concurrente 2',
            items: [{ labReagentUnitId: unit.id.toString(), physicalRemainingUses: 12 }],
          }),
      ]);

      expect(a1.status).toBe(201);
      expect(a2.status).toBe(201);
      expect(a1.body.data.code).not.toBe(a2.body.data.code);
      createdAuditIds.push(a1.body.data.id, a2.body.data.id);

      const freshUnit = await prisma.labReagentUnit.findUnique({ where: { id: unit.id } });
      expect([12, 15]).toContain(freshUnit?.remainingUses);
      expect(Number(freshUnit?.currentVolume)).toBe(freshUnit?.remainingUses);
      // yieldVariance acumulado debe ser exactamente remainingUses_final - 20
      expect(freshUnit?.yieldVariance).toBe((freshUnit?.remainingUses ?? 0) - 20);
    });

    it('doble reconciliación simultánea solo permite 1 éxito (200) y bloquea re-conciliación posterior (409)', async () => {
      const unit = await createTestUnit({ remainingUses: 20 });

      const createRes = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          autoReconcile: false,
          items: [{ labReagentUnitId: unit.id.toString(), physicalRemainingUses: 14 }],
        });
      expect(createRes.status).toBe(201);
      const auditId = createRes.body.data.id;
      createdAuditIds.push(auditId);

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/fridge-audits/${auditId}/reconcile`)
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .post(`/api/fridge-audits/${auditId}/reconcile`)
          .set('Authorization', `Bearer ${coordToken}`),
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([200, 409]);

      // Tercer intento sobre auditoría ya cerrada/conciliada -> 409
      const r3 = await request(app)
        .post(`/api/fridge-audits/${auditId}/reconcile`)
        .set('Authorization', `Bearer ${coordToken}`);
      expect(r3.status).toBe(409);

      // Inmutabilidad: PUT/PATCH/DELETE no permitidos
      const [putRes, delRes] = await Promise.all([
        request(app)
          .put(`/api/fridge-audits/${auditId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ notes: 'Alteración ilegal' }),
        request(app)
          .delete(`/api/fridge-audits/${auditId}`)
          .set('Authorization', `Bearer ${adminToken}`),
      ]);
      expect([404, 405]).toContain(putRes.status);
      expect([404, 405]).toContain(delRes.status);
    });
  });

  // =========================================================================
  // 4. CONSULTAS Y FILTROS
  // =========================================================================
  describe('4. Consultas y Filtros', () => {
    it('debe rechazar startDate > endDate (400), incluir todo el día en endDate YYYY-MM-DD y filtrar por fridgeId y labAreaId', async () => {
      const unitA = await createTestUnit({ fridgeId: fridge1Id, assignedLabAreaId: areaAId });

      const createRes = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          fridgeId: fridge1Id,
          notes: `${RUN_TAG} Filtro Fecha`,
          items: [{ labReagentUnitId: unitA.id.toString(), physicalRemainingUses: 19 }],
        });
      expect(createRes.status).toBe(201);
      const auditId = createRes.body.data.id;
      createdAuditIds.push(auditId);

      // Rango invertido -> 400 VALIDATION_ERROR
      const invertedRes = await request(app)
        .get('/api/fridge-audits?startDate=2026-12-20&endDate=2026-12-01')
        .set('Authorization', `Bearer ${coordToken}`);
      expect(invertedRes.status).toBe(400);
      expect(invertedRes.body.status).toBe('VALIDATION_ERROR');

      // Filtro por fecha de hoy (YYYY-MM-DD) debe incluir la auditoría recién creada (hasta 23:59:59.999Z)
      const todayStr = new Date().toISOString().slice(0, 10);
      const todayRes = await request(app)
        .get(`/api/fridge-audits?startDate=${todayStr}&endDate=${todayStr}&fridgeId=${fridge1Id}&labAreaId=${areaAId}`)
        .set('Authorization', `Bearer ${coordToken}`);
      expect(todayRes.status).toBe(200);
      const ids = todayRes.body.data.map((a: any) => a.id);
      expect(ids).toContain(auditId);

      // Filtros malformados -> 400 VALIDATION_ERROR
      const badFilters = await Promise.all([
        request(app)
          .get('/api/fridge-audits?fridgeId=abc')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/fridge-audits?labAreaId=-3')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/fridge-audits?startDate=not-a-date')
          .set('Authorization', `Bearer ${coordToken}`),
      ]);
      for (const r of badFilters) {
        expect(r.status).toBe(400);
        expect(r.body.status).toBe('VALIDATION_ERROR');
      }
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA (.strict()) Y RBAC POR ÁREA
  // =========================================================================
  describe('5. Validación Estricta (.strict()), IDs y RBAC por Área', () => {
    it('RBAC por rol y por área: bioanalista del Área A recibe 403 al ver auditorías del Área B o crear/conciliar', async () => {
      const unitB = await createTestUnit({ fridgeId: fridge2Id, assignedLabAreaId: areaBId });

      const auditBRes = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          fridgeId: fridge2Id,
          notes: `${RUN_TAG} Auditoría Área B`,
          items: [{ labReagentUnitId: unitB.id.toString(), physicalRemainingUses: 18 }],
        });
      expect(auditBRes.status).toBe(201);
      const auditBId = auditBRes.body.data.id;
      createdAuditIds.push(auditBId);

      // Bioanalista A no puede ver detalle de auditoría de Área B -> 403 FORBIDDEN
      const getB = await request(app)
        .get(`/api/fridge-audits/${auditBId}`)
        .set('Authorization', `Bearer ${bioAToken}`);
      expect(getB.status).toBe(403);
      expect(getB.body.status).toBe('FORBIDDEN');

      // Bioanalista A no puede filtrar explícitamente por Área B -> 403 FORBIDDEN
      const listOtherArea = await request(app)
        .get(`/api/fridge-audits?labAreaId=${areaBId}`)
        .set('Authorization', `Bearer ${bioAToken}`);
      expect(listOtherArea.status).toBe(403);
      expect(listOtherArea.body.status).toBe('FORBIDDEN');

      // Bioanalista A listando sin filtro NO debe ver auditBId
      const listOwn = await request(app)
        .get('/api/fridge-audits')
        .set('Authorization', `Bearer ${bioAToken}`);
      expect(listOwn.status).toBe(200);
      expect(listOwn.body.data.map((a: any) => a.id)).not.toContain(auditBId);

      // Bioanalista A no puede crear ni reconciliar -> 403
      const createByBio = await request(app)
        .post('/api/fridge-audits')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          items: [{ labReagentUnitId: unitB.id.toString(), physicalRemainingUses: 10 }],
        });
      expect(createByBio.status).toBe(403);

      // Almacenista no tiene acceso a /api/fridge-audits -> 403
      const almList = await request(app)
        .get('/api/fridge-audits')
        .set('Authorization', `Bearer ${almacenistaToken}`);
      expect(almList.status).toBe(403);
    });

    it('IDs malformados (400 VALIDATION_ERROR), IDs inexistentes (404 NOT_FOUND) y campos extra (.strict())', async () => {
      const unit = await createTestUnit({ remainingUses: 10 });

      // IDs malformados -> 400 VALIDATION_ERROR
      const malformed = await Promise.all([
        request(app)
          .get('/api/fridge-audits/abc')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/fridge-audits/-5')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/fridge-audits/0')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .post('/api/fridge-audits/1.5/reconcile')
          .set('Authorization', `Bearer ${coordToken}`),
      ]);
      for (const r of malformed) {
        expect(r.status).toBe(400);
        expect(r.body.status).toBe('VALIDATION_ERROR');
      }

      // IDs inexistentes -> 404 NOT_FOUND
      const notFound = await Promise.all([
        request(app)
          .get('/api/fridge-audits/999999999')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .post('/api/fridge-audits/999999999/reconcile')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            items: [{ labReagentUnitId: '999999999', physicalRemainingUses: 5 }],
          }),
      ]);
      for (const r of notFound) {
        expect(r.status).toBe(404);
        expect(r.body.status).toBe('NOT_FOUND');
      }

      // Campos extra (.strict()) -> 400 VALIDATION_ERROR
      const extraFields = await Promise.all([
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            performedById: 1,
            extraField: true,
            items: [{ labReagentUnitId: unit.id.toString(), physicalRemainingUses: 5 }],
          }),
        request(app)
          .post('/api/fridge-audits')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            items: [
              {
                labReagentUnitId: unit.id.toString(),
                physicalRemainingUses: 5,
                injected: 'boom',
              },
            ],
          }),
        request(app)
          .get('/api/fridge-audits?unknownParam=1')
          .set('Authorization', `Bearer ${coordToken}`),
      ]);
      for (const r of extraFields) {
        expect(r.status).toBe(400);
        expect(r.body.status).toBe('VALIDATION_ERROR');
      }
    });
  });
});
