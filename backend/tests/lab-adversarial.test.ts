import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import { getOrCreateTestDepartment } from './setup.js';
import {
  BatchStatus,
  ConsumptionConcept,
  FridgeStatus,
  LabItemType,
  LabUnitStatus,
  LocationType,
  StockOwnership,
} from '@prisma/client';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';
const RUN_TAG = `LADV_${Date.now().toString(36).toUpperCase()}`;

function signToken(userId: number, username: string, roles: string[]): string {
  return jwt.sign(
    {
      id: userId,
      username,
      email: `${username}@idi.ucv.ve`,
      department: 'Laboratorio Adversarial',
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('TDD Adversarial Suite: /api/lab', () => {
  let departmentId: number;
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
  let fridgeOpId: number;
  let fridgeOp2Id: number;
  let fridgeOutOfServiceId: number;
  let fridgeMaintenanceId: number;

  let areaAId: number;
  let areaBId: number;
  let areaInactiveId: number;

  let examAreaAId: number;
  let examAreaBId: number;
  let examInactiveId: number;

  let productReagentId: bigint;
  let productOtherId: bigint;
  let productCalibratorId: bigint;

  const createdUnitIds: bigint[] = [];
  const createdBatchIds: bigint[] = [];
  const createdRequestIds: number[] = [];
  const createdRunIds: number[] = [];

  async function createTestBatch(
    overrides: Partial<{
      productId: bigint;
      currentQuantity: number;
      status: BatchStatus;
      ownershipType: StockOwnership;
      expirationDate: Date | null;
      costPrice: number;
    }> = {}
  ) {
    const batch = await prisma.stockBatch.create({
      data: {
        productId: overrides.productId ?? productReagentId,
        locationId,
        lotNumber: `${RUN_TAG}-LOT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        currentQuantity: overrides.currentQuantity ?? 20,
        costPrice: overrides.costPrice ?? 100,
        status: overrides.status ?? BatchStatus.DISPONIBLE,
        ownershipType: overrides.ownershipType ?? StockOwnership.CLINICAL_ROUTINE,
        expirationDate:
          overrides.expirationDate !== undefined
            ? overrides.expirationDate
            : new Date(Date.now() + 90 * 86_400_000),
        origin: 'TEST_LAB_ADV',
      },
    });
    createdBatchIds.push(batch.id);
    return batch;
  }

  async function createTestUnit(
    overrides: Partial<{
      productId: bigint;
      batchId: bigint;
      fridgeId: number | null;
      status: LabUnitStatus;
      ownershipType: StockOwnership;
      remainingUses: number;
      initialTheoreticalUses: number;
      assignedLabAreaId: number | null;
      expirationDate: Date | null;
      unitCostPerUse: number;
    }> = {}
  ) {
    const prodId = overrides.productId ?? productReagentId;
    const batchId =
      overrides.batchId ??
      (
        await createTestBatch({
          productId: prodId,
          expirationDate: overrides.expirationDate,
          ownershipType: overrides.ownershipType,
        })
      ).id;
    const rem = overrides.remainingUses ?? 20;
    const init = overrides.initialTheoreticalUses ?? Math.max(rem, 20);
    const unit = await prisma.labReagentUnit.create({
      data: {
        productId: prodId,
        batchId,
        fridgeId: overrides.fridgeId !== undefined ? overrides.fridgeId : fridgeOpId,
        unitCode: `${RUN_TAG}-U-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        initialVolume: init,
        currentVolume: rem,
        initialTheoreticalUses: init,
        remainingUses: rem,
        consumedUses: 0,
        yieldVariance: 0,
        unitCostPerUse: overrides.unitCostPerUse ?? 2,
        status: overrides.status ?? LabUnitStatus.SELLADO,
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
    const dept = await getOrCreateTestDepartment();
    departmentId = dept.id;

    // Users
    const makeUser = async (suffix: string) => {
      const uname = `${RUN_TAG.toLowerCase()}_${suffix}`;
      return prisma.user.create({
        data: {
          username: uname,
          email: `${uname}@idi.ucv.ve`,
          passwordHash: 'test_hash',
          fullName: `Lab Adv ${suffix}`,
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

    // Location & Fridges
    const location = await prisma.location.create({
      data: {
        name: `${RUN_TAG} Lab Location`,
        type: LocationType.LABORATORIO,
        description: 'Ubicación de pruebas adversariales',
      },
    });
    locationId = location.id;

    const [f1, f2, fOut, fMaint] = await Promise.all([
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
      prisma.fridge.create({
        data: {
          locationId,
          code: `${RUN_TAG}-FRMAINT`,
          name: 'Nevera en Mantenimiento',
          targetTempCelsius: 4,
          status: FridgeStatus.MANTENIMIENTO,
        },
      }),
    ]);

    fridgeOpId = f1.id;
    fridgeOp2Id = f2.id;
    fridgeOutOfServiceId = fOut.id;
    fridgeMaintenanceId = fMaint.id;

    // Areas
    const [areaA, areaB, areaInactive] = await Promise.all([
      prisma.labArea.create({
        data: { code: `${RUN_TAG}-AA`, name: `${RUN_TAG} Inmunología A`, isActive: true },
      }),
      prisma.labArea.create({
        data: { code: `${RUN_TAG}-AB`, name: `${RUN_TAG} Hematología B`, isActive: true },
      }),
      prisma.labArea.create({
        data: { code: `${RUN_TAG}-AI`, name: `${RUN_TAG} Área Inactiva`, isActive: false },
      }),
    ]);

    areaAId = areaA.id;
    areaBId = areaB.id;
    areaInactiveId = areaInactive.id;

    await prisma.userLabArea.createMany({
      data: [
        { userId: bioAUserId, labAreaId: areaAId },
        { userId: bioBUserId, labAreaId: areaBId },
      ],
    });

    // Category & Base Unit
    const category =
      (await prisma.category.findFirst()) ??
      (await prisma.category.create({ data: { name: `${RUN_TAG} Cat` } }));
    const unitMeasure =
      (await prisma.unit.findFirst()) ??
      (await prisma.unit.create({
        data: { name: `${RUN_TAG} Kit`, abbreviation: 'KIT' },
      }));

    // Products
    const [pReagent, pOther, pCal] = await Promise.all([
      prisma.product.create({
        data: {
          sku: `${RUN_TAG}-REA-1`,
          name: `${RUN_TAG} Reactivo Principal`,
          categoryId: category.id,
          baseUnitId: unitMeasure.id,
          isReagent: true,
          isLabReagent: true,
          labItemType: LabItemType.PRIMARY_REAGENT_KIT,
          theoreticalYield: 50,
        },
      }),
      prisma.product.create({
        data: {
          sku: `${RUN_TAG}-REA-2`,
          name: `${RUN_TAG} Reactivo Secundario`,
          categoryId: category.id,
          baseUnitId: unitMeasure.id,
          isReagent: true,
          isLabReagent: true,
          labItemType: LabItemType.PRIMARY_REAGENT_KIT,
          theoreticalYield: 40,
        },
      }),
      prisma.product.create({
        data: {
          sku: `${RUN_TAG}-CAL-1`,
          name: `${RUN_TAG} Calibrador Externo`,
          categoryId: category.id,
          baseUnitId: unitMeasure.id,
          isReagent: true,
          isLabReagent: true,
          labItemType: LabItemType.EXTERNAL_CALIBRATOR,
          theoreticalYield: 30,
        },
      }),
    ]);

    productReagentId = pReagent.id;
    productOtherId = pOther.id;
    productCalibratorId = pCal.id;

    await prisma.labAreaProduct.createMany({
      data: [
        { labAreaId: areaAId, productId: productReagentId },
        { labAreaId: areaBId, productId: productReagentId },
        { labAreaId: areaAId, productId: productOtherId },
        { labAreaId: areaAId, productId: productCalibratorId },
      ],
    });

    // Exams
    const [eA, eB, eInact] = await Promise.all([
      prisma.labExam.create({
        data: {
          code: `${RUN_TAG}-EX-A`,
          name: `${RUN_TAG} Examen Área A`,
          areaId: areaAId,
          isActive: true,
          defaultCalibratorUses: 2,
          defaultControlUses: 2,
        },
      }),
      prisma.labExam.create({
        data: {
          code: `${RUN_TAG}-EX-B`,
          name: `${RUN_TAG} Examen Área B`,
          areaId: areaBId,
          isActive: true,
          defaultCalibratorUses: 1,
          defaultControlUses: 1,
        },
      }),
      prisma.labExam.create({
        data: {
          code: `${RUN_TAG}-EX-I`,
          name: `${RUN_TAG} Examen Inactivo`,
          areaId: areaAId,
          isActive: false,
          defaultCalibratorUses: 0,
          defaultControlUses: 0,
        },
      }),
    ]);

    examAreaAId = eA.id;
    examAreaBId = eB.id;
    examInactiveId = eInact.id;
  });

  afterAll(async () => {
    try {
      if (!examAreaAId) return;
      await prisma.labConsumptionAuditLog.deleteMany({
        where: {
          OR: [
            { labAreaId: { in: [areaAId, areaBId, areaInactiveId] } },
            ...(createdUnitIds.length > 0
              ? [{ labReagentUnitId: { in: createdUnitIds } }]
              : []),
          ],
        },
      });
      await prisma.labRunConsumption.deleteMany({
        where: {
          run: { labAreaId: { in: [areaAId, areaBId, areaInactiveId] } },
        },
      });
      await prisma.labWeeklyRun.deleteMany({
        where: { labAreaId: { in: [areaAId, areaBId, areaInactiveId] } },
      });
      await prisma.labInternalRequestItem.deleteMany({
        where: {
          request: { labAreaId: { in: [areaAId, areaBId, areaInactiveId] } },
        },
      });
      await prisma.labInternalRequest.deleteMany({
        where: { labAreaId: { in: [areaAId, areaBId, areaInactiveId] } },
      });
      if (createdUnitIds.length > 0) {
        await prisma.batchIncident.deleteMany({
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
        await prisma.labReagentUnit.deleteMany({
          where: { batchId: { in: createdBatchIds } },
        });
        await prisma.stockMovementItem.deleteMany({
          where: { batchId: { in: createdBatchIds } },
        });
        await prisma.stockBatch.deleteMany({
          where: { id: { in: createdBatchIds } },
        });
      }
      await prisma.labExamProduct.deleteMany({
        where: { labExamId: { in: [examAreaAId, examAreaBId, examInactiveId] } },
      });
      await prisma.labExam.deleteMany({
        where: { id: { in: [examAreaAId, examAreaBId, examInactiveId] } },
      });
      await prisma.labAreaProduct.deleteMany({
        where: { labAreaId: { in: [areaAId, areaBId, areaInactiveId] } },
      });
      await prisma.userLabArea.deleteMany({
        where: { labAreaId: { in: [areaAId, areaBId, areaInactiveId] } },
      });
      await prisma.labArea.deleteMany({
        where: { id: { in: [areaAId, areaBId, areaInactiveId] } },
      });
      await prisma.fridge.deleteMany({
        where: {
          id: {
            in: [fridgeOpId, fridgeOp2Id, fridgeOutOfServiceId, fridgeMaintenanceId],
          },
        },
      });
      await prisma.location.deleteMany({ where: { id: locationId } });
      await prisma.product.deleteMany({
        where: {
          id: { in: [productReagentId, productOtherId, productCalibratorId] },
        },
      });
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
  // 1. LÓGICA FEFO Y VENCIMIENTOS
  // =========================================================================
  describe('1. Lógica FEFO y Vencimientos', () => {
    it('suggest-fefo debe elegir el lote vigente más próximo a vencer y excluir vencidos, cuarentena, stock 0 e investigación', async () => {
      // Lote vencido (hace 5 días)
      await createTestUnit({
        productId: productOtherId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 30,
        assignedLabAreaId: null,
        expirationDate: new Date(Date.now() - 5 * 86_400_000),
      });

      // Lote en cuarentena que vence mañana
      await createTestUnit({
        productId: productOtherId,
        status: LabUnitStatus.INTERNAL_QUARANTINE,
        remainingUses: 30,
        assignedLabAreaId: null,
        expirationDate: new Date(Date.now() + 1 * 86_400_000),
      });

      // Lote con stock 0 que vence en 2 días
      await createTestUnit({
        productId: productOtherId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 0,
        assignedLabAreaId: null,
        expirationDate: new Date(Date.now() + 2 * 86_400_000),
      });

      // Lote de investigación que vence en 3 días
      await createTestUnit({
        productId: productOtherId,
        status: LabUnitStatus.SELLADO,
        ownershipType: StockOwnership.RESEARCH_PROJECT,
        remainingUses: 30,
        assignedLabAreaId: null,
        expirationDate: new Date(Date.now() + 3 * 86_400_000),
      });

      // Lote vigente lejano (+120 días)
      await createTestUnit({
        productId: productOtherId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 30,
        assignedLabAreaId: null,
        expirationDate: new Date(Date.now() + 120 * 86_400_000),
      });

      // Lote ganador FEFO: vigente y vence en +10 días
      const winnerUnit = await createTestUnit({
        productId: productOtherId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 30,
        assignedLabAreaId: null,
        expirationDate: new Date(Date.now() + 10 * 86_400_000),
      });

      const createRes = await request(app)
        .post('/api/lab/requests')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          labAreaId: areaAId,
          justification: 'Solicitud FEFO adversarial',
          items: [{ productId: productOtherId.toString(), requestedUsesOrUnits: 10 }],
        });

      expect(createRes.status).toBe(201);
      const reqId = createRes.body.data.id;
      createdRequestIds.push(reqId);

      const fefoRes = await request(app)
        .get(`/api/lab/requests/${reqId}/suggest-fefo`)
        .set('Authorization', `Bearer ${coordToken}`);

      expect(fefoRes.status).toBe(200);
      expect(fefoRes.body.data.suggestions).toHaveLength(1);
      expect(String(fefoRes.body.data.suggestions[0].suggestedUnit?.id)).toBe(
        winnerUnit.id.toString()
      );
    });

    it('approveInternalRequest debe bloquear asignación de frasco vencido, con stock 0, en cuarentena o de producto distinto', async () => {
      const expiredUnit = await createTestUnit({
        productId: productReagentId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 20,
        assignedLabAreaId: null,
        expirationDate: new Date(Date.now() - 3 * 86_400_000),
      });
      const zeroStockUnit = await createTestUnit({
        productId: productReagentId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 0,
        assignedLabAreaId: null,
      });
      const wrongProductUnit = await createTestUnit({
        productId: productOtherId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 20,
        assignedLabAreaId: null,
      });

      const createRes = await request(app)
        .post('/api/lab/requests')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          labAreaId: areaAId,
          justification: 'Solicitud para validar bloqueo en aprobación',
          items: [{ productId: productReagentId.toString(), requestedUsesOrUnits: 5 }],
        });
      expect(createRes.status).toBe(201);
      const reqId = createRes.body.data.id;
      const itemId = createRes.body.data.items[0].id;
      createdRequestIds.push(reqId);

      // 1. Vencido -> rechazado
      const resExpired = await request(app)
        .post(`/api/lab/requests/${reqId}/approve`)
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          reviewNotes: 'Intento asignar vencido',
          itemAssignments: [{ itemId, assignedLabUnitId: expiredUnit.id.toString() }],
        });
      expect([400, 409]).toContain(resExpired.status);

      // 2. Stock 0 -> rechazado
      const resZero = await request(app)
        .post(`/api/lab/requests/${reqId}/approve`)
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          reviewNotes: 'Intento asignar stock 0',
          itemAssignments: [{ itemId, assignedLabUnitId: zeroStockUnit.id.toString() }],
        });
      expect([400, 409]).toContain(resZero.status);

      // 3. Producto distinto -> rechazado
      const resWrongProd = await request(app)
        .post(`/api/lab/requests/${reqId}/approve`)
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          reviewNotes: 'Intento asignar otro producto',
          itemAssignments: [
            { itemId, assignedLabUnitId: wrongProductUnit.id.toString() },
          ],
        });
      expect([400, 409]).toContain(resWrongProd.status);
    });

    it('consumeLabUnit y registerReagentConsumption deben bloquear lotes vencidos y de investigación', async () => {
      const expiredUnit = await createTestUnit({
        status: LabUnitStatus.EN_USO,
        remainingUses: 10,
        assignedLabAreaId: areaAId,
        expirationDate: new Date(Date.now() - 2 * 86_400_000),
      });

      const resUnit = await request(app)
        .post(`/api/lab/units/${expiredUnit.id}/consume`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({ amountUsed: 2, reason: 'Intento consumir vencido' });
      expect([400, 409]).toContain(resUnit.status);

      const expiredBatch = await createTestBatch({
        currentQuantity: 10,
        expirationDate: new Date(Date.now() - 2 * 86_400_000),
      });

      const resBatch = await request(app)
        .post('/api/lab/consumptions')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          batchId: expiredBatch.id.toString(),
          quantity: 1,
          diagnosticProtocol: 'PROT-EXP',
          departmentSection: 'Inmunología',
        });
      expect([400, 409]).toContain(resBatch.status);
    });
  });

  // =========================================================================
  // 2. CORRIDAS SEMANALES Y AUDITORÍA 5D
  // =========================================================================
  describe('2. Corridas Semanales y Auditoría 5D', () => {
    it('debe rechazar valores negativos o fechas invertidas con 400 VALIDATION_ERROR', async () => {
      // Fechas invertidas en createWeeklyRun
      const badDatesRes = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          labAreaId: areaAId,
          labExamId: examAreaAId,
          weekStartDate: '2026-11-10T00:00:00.000Z',
          weekEndDate: '2026-11-01T00:00:00.000Z',
        });
      expect(badDatesRes.status).toBe(400);
      expect(badDatesRes.body.status).toBe('VALIDATION_ERROR');

      // Crear corrida válida para probar cierre con negativos
      const runRes = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          labAreaId: areaAId,
          labExamId: examAreaAId,
          weekStartDate: '2026-01-05T00:00:00.000Z',
          weekEndDate: '2026-01-11T00:00:00.000Z',
        });
      expect(runRes.status).toBe(201);
      const runId = runRes.body.data.id;
      createdRunIds.push(runId);

      const unit = await createTestUnit({ remainingUses: 20, assignedLabAreaId: areaAId });

      const negRes = await request(app)
        .post(`/api/lab/runs/${runId}/close`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          totalValidPatientExams: -5,
          consumptions: [
            {
              labReagentUnitId: unit.id.toString(),
              patientUses: -3,
              repeatUses: 0,
              calibratorUses: 1,
              controlUses: 1,
              wasteUses: 0,
            },
          ],
        });
      expect(negRes.status).toBe(400);
      expect(negRes.body.status).toBe('VALIDATION_ERROR');
    });

    it('debe bloquear por defecto consumos que superen el stock disponible (409) y permitirlos solo con allowOverYield: true', async () => {
      const unit = await createTestUnit({
        remainingUses: 5,
        initialTheoreticalUses: 5,
        assignedLabAreaId: areaAId,
      });

      const runRes = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          labAreaId: areaAId,
          labExamId: examAreaAId,
          weekStartDate: '2026-01-12T00:00:00.000Z',
          weekEndDate: '2026-01-18T00:00:00.000Z',
        });
      expect(runRes.status).toBe(201);
      const runId = runRes.body.data.id;
      createdRunIds.push(runId);

      // Sin allowOverYield: 4 + 2 + 2 = 8 > 5 -> debe fallar con 409 CONFLICT
      const blockedRes = await request(app)
        .post(`/api/lab/runs/${runId}/close`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          totalValidPatientExams: 4,
          consumptions: [
            {
              labReagentUnitId: unit.id.toString(),
              patientUses: 4,
              repeatUses: 0,
              calibratorUses: 2,
              controlUses: 2,
              wasteUses: 0,
            },
          ],
        });
      expect(blockedRes.status).toBe(409);

      // Verificar que el stock NO se tocó
      const unitAfterBlocked = await prisma.labReagentUnit.findUnique({
        where: { id: unit.id },
      });
      expect(unitAfterBlocked?.remainingUses).toBe(5);

      // Con allowOverYield: true -> permitido y genera YIELD_SURPLUS
      const allowedRes = await request(app)
        .post(`/api/lab/runs/${runId}/close`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          totalValidPatientExams: 4,
          allowOverYield: true,
          consumptions: [
            {
              labReagentUnitId: unit.id.toString(),
              patientUses: 4,
              repeatUses: 0,
              calibratorUses: 2,
              controlUses: 2,
              wasteUses: 0,
            },
          ],
        });
      expect(allowedRes.status).toBe(200);

      const surplusLog = await prisma.labConsumptionAuditLog.findFirst({
        where: {
          weeklyRunId: runId,
          concept: ConsumptionConcept.YIELD_SURPLUS,
        },
      });
      expect(surplusLog).not.toBeNull();
      expect(surplusLog?.usesCount).toBe(3);
    });

    it('debe impedir corridas duplicadas abiertas para la misma área/examen/semana (409) y bloquear re-cierre de corridas cerradas (409)', async () => {
      const payload = {
        labAreaId: areaAId,
        labExamId: examAreaAId,
        weekStartDate: '2026-02-02T00:00:00.000Z',
        weekEndDate: '2026-02-08T00:00:00.000Z',
      };

      const first = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send(payload);
      expect(first.status).toBe(201);
      const runId = first.body.data.id;
      createdRunIds.push(runId);

      // Duplicada para la misma semana/examen/área -> 409 CONFLICT
      const dup = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send(payload);
      expect(dup.status).toBe(409);

      // Cerrar corrida normalmente
      const unit = await createTestUnit({ remainingUses: 20, assignedLabAreaId: areaAId });
      const close1 = await request(app)
        .post(`/api/lab/runs/${runId}/close`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          totalValidPatientExams: 5,
          consumptions: [
            {
              labReagentUnitId: unit.id.toString(),
              patientUses: 5,
              calibratorUses: 1,
              controlUses: 1,
              wasteUses: 0,
            },
          ],
        });
      expect(close1.status).toBe(200);

      // Intentar volver a cerrar la corrida ya cerrada -> 409 CONFLICT
      const close2 = await request(app)
        .post(`/api/lab/runs/${runId}/close`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          totalValidPatientExams: 1,
          consumptions: [
            {
              labReagentUnitId: unit.id.toString(),
              patientUses: 1,
              calibratorUses: 0,
              controlUses: 0,
              wasteUses: 0,
            },
          ],
        });
      expect(close2.status).toBe(409);

      // Intentar fallar por calibración una corrida ya cerrada -> 409 CONFLICT
      const failClosed = await request(app)
        .post(`/api/lab/runs/${runId}/fail-calibration`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          unitId: unit.id.toString(),
          totalWellsWasted: 2,
        });
      expect(failClosed.status).toBe(409);
    });
  });

  // =========================================================================
  // 3. INTEGRIDAD DE ÁREAS Y NEVERAS
  // =========================================================================
  describe('3. Integridad de Áreas y Neveras', () => {
    it('debe rechazar operaciones sobre neveras inexistentes (404) o inactivas/fuera de servicio (409)', async () => {
      const unit = await createTestUnit({ remainingUses: 15, assignedLabAreaId: areaAId });
      const batch = await createTestBatch({ currentQuantity: 5 });

      // Nevera inexistente -> 404
      const missingFridgeContents = await request(app)
        .get('/api/lab/fridges/999999999/contents')
        .set('Authorization', `Bearer ${coordToken}`);
      expect(missingFridgeContents.status).toBe(404);

      const transferMissing = await request(app)
        .post(`/api/lab/units/${unit.id}/transfer`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({ toFridgeId: 999999999, reason: 'Nevera inexistente' });
      expect(transferMissing.status).toBe(404);

      // Nevera FUERA_DE_SERVICIO -> bloqueada (409)
      const transferOut = await request(app)
        .post(`/api/lab/units/${unit.id}/transfer`)
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({ toFridgeId: fridgeOutOfServiceId, reason: 'Nevera dañada' });
      expect(transferOut.status).toBe(409);

      // Asignar lote a nevera en MANTENIMIENTO -> bloqueada (409)
      const assignMaint = await request(app)
        .post(`/api/lab/fridges/${fridgeMaintenanceId}/assign-batch`)
        .set('Authorization', `Bearer ${coordToken}`)
        .send({ batchId: batch.id.toString(), quantityBoxes: 1 });
      expect(assignMaint.status).toBe(409);
    });

    it('debe bloquear el uso de un frasco asignado al Área B en una corrida del Área A y exámenes de otra área', async () => {
      // Crear corrida en Área A con examen del Área B -> rechazado
      const wrongExamRes = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          labAreaId: areaAId,
          labExamId: examAreaBId,
          weekStartDate: '2026-03-02T00:00:00.000Z',
          weekEndDate: '2026-03-08T00:00:00.000Z',
        });
      expect([400, 409]).toContain(wrongExamRes.status);

      // Crear corrida en área inactiva -> rechazado
      const inactiveAreaRes = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          labAreaId: areaInactiveId,
          labExamId: examAreaAId,
          weekStartDate: '2026-03-02T00:00:00.000Z',
          weekEndDate: '2026-03-08T00:00:00.000Z',
        });
      expect([400, 409]).toContain(inactiveAreaRes.status);

      // Frasco asignado al Área B usado en quick-consume del Área A -> bloqueado
      const unitAreaB = await createTestUnit({
        remainingUses: 15,
        assignedLabAreaId: areaBId,
      });

      const crossAreaConsume = await request(app)
        .post('/api/lab/runs/quick-consume')
        .set('Authorization', `Bearer ${coordToken}`)
        .send({
          examId: examAreaAId,
          labAreaId: areaAId,
          unitId: unitAreaB.id.toString(),
          validPatientsCount: 2,
        });
      expect([400, 403, 409]).toContain(crossAreaConsume.status);
    });
  });

  // =========================================================================
  // 4. CONCURRENCIA (PROMISE.ALL)
  // =========================================================================
  describe('4. Concurrencia (Promise.all)', () => {
    it('dos consumos simultáneos (consumeLabUnit) sobre los últimos 5 usos solo deben permitir 1 éxito y nunca saldo negativo', async () => {
      const unit = await createTestUnit({
        status: LabUnitStatus.EN_USO,
        remainingUses: 5,
        initialTheoreticalUses: 5,
        assignedLabAreaId: areaAId,
      });

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/lab/units/${unit.id}/consume`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({ amountUsed: 4, reason: 'Concurrente 1' }),
        request(app)
          .post(`/api/lab/units/${unit.id}/consume`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({ amountUsed: 4, reason: 'Concurrente 2' }),
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses[0]).toBe(200);
      expect([400, 409]).toContain(statuses[1]);

      const freshUnit = await prisma.labReagentUnit.findUnique({ where: { id: unit.id } });
      expect(freshUnit?.remainingUses).toBe(1);
      expect(freshUnit?.consumedUses).toBe(4);
    });

    it('dos quick-consume simultáneos disputando el último stock de un mismo frasco solo deben permitir 1 éxito', async () => {
      const unit = await createTestUnit({
        status: LabUnitStatus.EN_USO,
        remainingUses: 5,
        initialTheoreticalUses: 5,
        assignedLabAreaId: areaAId,
      });

      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/lab/runs/quick-consume')
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({
            examId: examAreaAId,
            labAreaId: areaAId,
            unitId: unit.id.toString(),
            validPatientsCount: 4,
          }),
        request(app)
          .post('/api/lab/runs/quick-consume')
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({
            examId: examAreaAId,
            labAreaId: areaAId,
            unitId: unit.id.toString(),
            validPatientsCount: 4,
          }),
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses[0]).toBe(201);
      expect(statuses[1]).toBe(409);

      const freshUnit = await prisma.labReagentUnit.findUnique({ where: { id: unit.id } });
      expect(freshUnit?.remainingUses).toBe(1);
    });

    it('dos cierres simultáneos de la misma corrida solo deben cerrarla y descontar stock una vez', async () => {
      const unit = await createTestUnit({
        status: LabUnitStatus.EN_USO,
        remainingUses: 20,
        assignedLabAreaId: areaAId,
      });

      const runRes = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${bioAToken}`)
        .send({
          labAreaId: areaAId,
          labExamId: examAreaAId,
          weekStartDate: '2026-04-06T00:00:00.000Z',
          weekEndDate: '2026-04-12T00:00:00.000Z',
        });
      expect(runRes.status).toBe(201);
      const runId = runRes.body.data.id;
      createdRunIds.push(runId);

      const closePayload = {
        totalValidPatientExams: 5,
        consumptions: [
          {
            labReagentUnitId: unit.id.toString(),
            patientUses: 5,
            calibratorUses: 0,
            controlUses: 0,
            wasteUses: 0,
          },
        ],
      };

      const [c1, c2] = await Promise.all([
        request(app)
          .post(`/api/lab/runs/${runId}/close`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send(closePayload),
        request(app)
          .post(`/api/lab/runs/${runId}/close`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send(closePayload),
      ]);

      const statuses = [c1.status, c2.status].sort();
      expect(statuses).toEqual([200, 409]);

      const freshUnit = await prisma.labReagentUnit.findUnique({ where: { id: unit.id } });
      expect(freshUnit?.remainingUses).toBe(15);
      expect(freshUnit?.consumedUses).toBe(5);
    });

    it('dos aprobaciones simultáneas de solicitudes distintas asignando el mismo frasco SELLADO solo deben permitir 1 éxito', async () => {
      const contestedUnit = await createTestUnit({
        productId: productReagentId,
        status: LabUnitStatus.SELLADO,
        remainingUses: 20,
        assignedLabAreaId: null,
      });

      const [req1Res, req2Res] = await Promise.all([
        request(app)
          .post('/api/lab/requests')
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({
            labAreaId: areaAId,
            justification: 'Solicitud concurrente A',
            items: [{ productId: productReagentId.toString(), requestedUsesOrUnits: 10 }],
          }),
        request(app)
          .post('/api/lab/requests')
          .set('Authorization', `Bearer ${bioBToken}`)
          .send({
            labAreaId: areaBId,
            justification: 'Solicitud concurrente B',
            items: [{ productId: productReagentId.toString(), requestedUsesOrUnits: 10 }],
          }),
      ]);

      expect(req1Res.status).toBe(201);
      expect(req2Res.status).toBe(201);

      const req1Id = req1Res.body.data.id;
      const item1Id = req1Res.body.data.items[0].id;
      const req2Id = req2Res.body.data.id;
      const item2Id = req2Res.body.data.items[0].id;

      const [a1, a2] = await Promise.all([
        request(app)
          .post(`/api/lab/requests/${req1Id}/approve`)
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            reviewNotes: 'Aprobación 1',
            itemAssignments: [
              { itemId: item1Id, assignedLabUnitId: contestedUnit.id.toString() },
            ],
          }),
        request(app)
          .post(`/api/lab/requests/${req2Id}/approve`)
          .set('Authorization', `Bearer ${coordToken}`)
          .send({
            reviewNotes: 'Aprobación 2',
            itemAssignments: [
              { itemId: item2Id, assignedLabUnitId: contestedUnit.id.toString() },
            ],
          }),
      ]);

      const statuses = [a1.status, a2.status].sort();
      expect(statuses).toEqual([200, 409]);
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA (.strict()) Y RBAC POR ÁREA
  // =========================================================================
  describe('5. Validación Estricta (.strict()), IDs y RBAC por Área', () => {
    it('RBAC por área: bioanalista del Área A recibe 403 FORBIDDEN al consultar u operar sobre recursos del Área B', async () => {
      const unitB = await createTestUnit({
        status: LabUnitStatus.SELLADO,
        remainingUses: 20,
        assignedLabAreaId: areaBId,
      });

      const runBRes = await request(app)
        .post('/api/lab/runs')
        .set('Authorization', `Bearer ${bioBToken}`)
        .send({
          labAreaId: areaBId,
          labExamId: examAreaBId,
          weekStartDate: '2026-05-04T00:00:00.000Z',
          weekEndDate: '2026-05-10T00:00:00.000Z',
        });
      expect(runBRes.status).toBe(201);
      const runBId = runBRes.body.data.id;

      const reqBRes = await request(app)
        .post('/api/lab/requests')
        .set('Authorization', `Bearer ${bioBToken}`)
        .send({
          labAreaId: areaBId,
          justification: 'Solicitud Área B',
          items: [{ productId: productReagentId.toString(), requestedUsesOrUnits: 5 }],
        });
      expect(reqBRes.status).toBe(201);
      const reqBId = reqBRes.body.data.id;

      // Bioanalista A intenta leer/operar sobre Área B -> todos 403 FORBIDDEN
      const checks = await Promise.all([
        request(app)
          .get(`/api/lab/units/${unitB.id}`)
          .set('Authorization', `Bearer ${bioAToken}`),
        request(app)
          .post(`/api/lab/units/${unitB.id}/open`)
          .set('Authorization', `Bearer ${bioAToken}`),
        request(app)
          .post(`/api/lab/units/${unitB.id}/consume`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({ amountUsed: 1 }),
        request(app)
          .post(`/api/lab/units/${unitB.id}/transfer`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({ toFridgeId: fridgeOp2Id }),
        request(app)
          .get(`/api/lab/areas/${areaBId}`)
          .set('Authorization', `Bearer ${bioAToken}`),
        request(app)
          .get(`/api/lab/exams/${examAreaBId}`)
          .set('Authorization', `Bearer ${bioAToken}`),
        request(app)
          .get(`/api/lab/requests/${reqBId}`)
          .set('Authorization', `Bearer ${bioAToken}`),
        request(app)
          .get(`/api/lab/runs/${runBId}`)
          .set('Authorization', `Bearer ${bioAToken}`),
        request(app)
          .post(`/api/lab/runs/${runBId}/close`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({
            totalValidPatientExams: 1,
            consumptions: [
              { labReagentUnitId: unitB.id.toString(), patientUses: 1 },
            ],
          }),
        request(app)
          .post('/api/lab/runs/quick-consume')
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({
            examId: examAreaBId,
            labAreaId: areaBId,
            unitId: unitB.id.toString(),
            validPatientsCount: 1,
          }),
      ]);

      for (const res of checks) {
        expect(res.status).toBe(403);
        expect(res.body.status).toBe('FORBIDDEN');
      }

      // Almacenista sin rol de laboratorio -> 403
      const almRes = await request(app)
        .get('/api/lab/fridges')
        .set('Authorization', `Bearer ${almacenistaToken}`);
      expect(almRes.status).toBe(403);
    });

    it('IDs malformados deben devolver 400 VALIDATION_ERROR (nunca 500)', async () => {
      const malformedCalls = await Promise.all([
        request(app)
          .get('/api/lab/units/not-a-number')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/fridges/abc/contents')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/areas/-5')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/exams/0')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/requests/1.5')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/runs/xyz')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .post('/api/lab/fridge-audits/bad-id/reconcile')
          .set('Authorization', `Bearer ${coordToken}`),
      ]);

      for (const res of malformedCalls) {
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('IDs inexistentes deben devolver 404 NOT_FOUND sin filtrar P2025/P2003 ni devolver 500', async () => {
      const notFoundCalls = await Promise.all([
        request(app)
          .get('/api/lab/units/999999999')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/areas/999999999')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .put('/api/lab/areas/999999999')
          .set('Authorization', `Bearer ${coordToken}`)
          .send({ name: 'Inexistente' }),
        request(app)
          .get('/api/lab/exams/999999999')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/requests/999999999')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .get('/api/lab/runs/999999999')
          .set('Authorization', `Bearer ${coordToken}`),
        request(app)
          .post('/api/lab/fridge-audits/999999999/reconcile')
          .set('Authorization', `Bearer ${coordToken}`),
      ]);

      for (const res of notFoundCalls) {
        expect(res.status).toBe(404);
        expect(res.body.status).toBe('NOT_FOUND');
      }
    });

    it('campos extra en payloads deben ser rechazados con 400 VALIDATION_ERROR (.strict())', async () => {
      const unit = await createTestUnit({ remainingUses: 10, assignedLabAreaId: areaAId });

      const extraFieldCalls = await Promise.all([
        request(app)
          .post('/api/lab/areas')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            code: `${RUN_TAG}-EX1`,
            name: 'Area Extra',
            hackerField: true,
          }),
        request(app)
          .post('/api/lab/fridges')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            locationId,
            code: `${RUN_TAG}-FEX`,
            name: 'Nevera Extra',
            injected: 'x',
          }),
        request(app)
          .post('/api/lab/requests')
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({
            labAreaId: areaAId,
            justification: 'Justificación válida',
            status: 'APPROVED',
            items: [{ productId: productReagentId.toString(), requestedUsesOrUnits: 2 }],
          }),
        request(app)
          .post('/api/lab/runs')
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({
            labAreaId: areaAId,
            labExamId: examAreaAId,
            weekStartDate: '2026-06-01T00:00:00.000Z',
            weekEndDate: '2026-06-07T00:00:00.000Z',
            extraProp: 123,
          }),
        request(app)
          .post(`/api/lab/units/${unit.id}/consume`)
          .set('Authorization', `Bearer ${bioAToken}`)
          .send({ amountUsed: 1, unexpected: 'boom' }),
      ]);

      for (const res of extraFieldCalls) {
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });
  });
});
