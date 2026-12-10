import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import { TokenRevocationService } from '../src/services/token-revocation.service.js';
import { RequestService } from '../src/services/request.service.js';
import { getOrCreateTestDepartment } from './setup.js';
import { BatchStatus, RequestStatus, RequestPriority } from '@prisma/client';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signToken(
  userId: number,
  roles: string[],
  options?: jwt.SignOptions & { jti?: string }
): string {
  const { jti, ...signOpts } = options ?? {};
  return jwt.sign(
    {
      id: userId,
      username: `adv_${userId}`,
      email: `adv_${userId}@idi.ucv.ve`,
      department: 'Almacen',
      roles,
      ...(jti ? { jti } : {}),
    },
    JWT_SECRET,
    { expiresIn: '1h', ...signOpts }
  );
}

describe('Adversarial Hardening Suite: /api/inventory', () => {
  let adminUserId: number;
  let adminToken: string;
  let coordLabToken: string;
  let productId: bigint;
  let locationId: number;
  let departmentId: number;

  const createdBatchIds: bigint[] = [];
  const createdMovementIds: bigint[] = [];
  const createdRequestIds: bigint[] = [];

  async function createTestBatch(
    overrides: Partial<{
      lotNumber: string;
      currentQuantity: number;
      status: BatchStatus;
      costPrice: number;
    }> = {}
  ) {
    const uniqueLot =
      overrides.lotNumber ??
      `ADV-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const batch = await prisma.stockBatch.create({
      data: {
        productId,
        locationId,
        lotNumber: uniqueLot,
        currentQuantity: overrides.currentQuantity ?? 10,
        costPrice: overrides.costPrice ?? 5,
        status: overrides.status ?? BatchStatus.DISPONIBLE,
        origin: 'TEST_ADVERSARIAL',
      },
    });
    createdBatchIds.push(batch.id);
    return batch;
  }

  beforeAll(async () => {
    const user = await prisma.user.findFirst({ select: { id: true } });
    const product = await prisma.product.findFirst({
      where: { isActive: true },
      select: { id: true },
    });
    const location = await prisma.location.findFirst({ select: { id: true } });
    const dept = await getOrCreateTestDepartment();

    expect(user).not.toBeNull();
    expect(product).not.toBeNull();
    expect(location).not.toBeNull();

    adminUserId = user!.id;
    productId = product!.id;
    locationId = location!.id;
    departmentId = dept.id;

    adminToken = signToken(adminUserId, ['ADMINISTRADOR']);
    coordLabToken = signToken(adminUserId, ['COORDINADOR_LABORATORIO']);
  });

  afterAll(async () => {
    try {
      if (createdRequestIds.length > 0) {
        await prisma.request.deleteMany({
          where: { id: { in: createdRequestIds } },
        });
      }
      if (createdBatchIds.length > 0) {
        await prisma.batchIncident.deleteMany({
          where: { batchId: { in: createdBatchIds } },
        });
        await prisma.stockMovementItem.deleteMany({
          where: { batchId: { in: createdBatchIds } },
        });
        await prisma.stockBatch.deleteMany({
          where: { id: { in: createdBatchIds } },
        });
      }
      if (createdMovementIds.length > 0) {
        await prisma.stockMovement.deleteMany({
          where: { id: { in: createdMovementIds } },
        });
      }
    } finally {
      TokenRevocationService.clearLocalRevocationsForUser(adminUserId);
      await closeRedis();
    }
  });

  // =========================================================================
  // 1. LÍMITES Y VALIDACIÓN ZOD
  // =========================================================================
  describe('1. Límites y Validación Zod (400 VALIDATION_ERROR)', () => {
    it('rechaza cantidad 0, negativa, sub-centésimos (0.001), >2 decimales y overflow Decimal(12,2)', async () => {
      const batch = await createTestBatch({ currentQuantity: 100 });
      const badQuantities = [0, -1, -0.01, 0.001, 0.004, 1.234, 10_000_000_000, 1e15];

      for (const qty of badQuantities) {
        const res = await request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: `Cantidad inválida ${qty}`,
            items: [{ batchId: Number(batch.id), action: 'DECREMENTO', quantity: qty }],
          });

        expect(res.status, `quantity=${qty} debe ser 400`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('rechaza campos extra (mass assignment) con .strict() en adjustments, wastes y status', async () => {
      const batch = await createTestBatch({ currentQuantity: 10 });

      const adjRes = await request(app)
        .post('/api/inventory/adjustments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          notes: 'Intento mass assignment',
          executedById: 9999,
          items: [
            {
              batchId: Number(batch.id),
              action: 'INCREMENTO',
              quantity: 1,
              status: 'DISPONIBLE',
            },
          ],
        });
      expect(adjRes.status).toBe(400);
      expect(adjRes.body.status).toBe('VALIDATION_ERROR');

      const wasteRes = await request(app)
        .post('/api/inventory/wastes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          extraField: true,
          wastes: [
            {
              batchId: Number(batch.id),
              quantity: 1,
              reason: 'Frasco roto en prueba',
            },
          ],
        });
      expect(wasteRes.status).toBe(400);
      expect(wasteRes.body.status).toBe('VALIDATION_ERROR');

      const statusRes = await request(app)
        .patch(`/api/inventory/batches/${batch.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'EN_CUARENTENA',
          incidentType: 'DANO_FISICO',
          reason: 'Empaque dañado durante traslado',
          currentQuantity: 999,
        });
      expect(statusRes.status).toBe(400);
      expect(statusRes.body.status).toBe('VALIDATION_ERROR');
    });

    it('rechaza batchId malformado, batchId + newBatch simultáneos y fecha inválida', async () => {
      const batch = await createTestBatch({ currentQuantity: 10 });

      for (const badId of ['abc', 1.5, 0, -5, '']) {
        const res = await request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'ID inválido',
            items: [{ batchId: badId, action: 'INCREMENTO', quantity: 1 }],
          });
        expect(res.status, `batchId=${String(badId)} debe ser 400`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      const bothRes = await request(app)
        .post('/api/inventory/adjustments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          notes: 'Ambos campos',
          items: [
            {
              batchId: Number(batch.id),
              newBatch: {
                productId: Number(productId),
                lotNumber: `BOTH-${Date.now()}`,
                locationId,
              },
              action: 'INCREMENTO',
              quantity: 1,
            },
          ],
        });
      expect(bothRes.status).toBe(400);
      expect(bothRes.body.status).toBe('VALIDATION_ERROR');

      const badDateRes = await request(app)
        .post('/api/inventory/adjustments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          notes: 'Fecha inválida',
          items: [
            {
              newBatch: {
                productId: Number(productId),
                lotNumber: `BADDATE-${Date.now()}`,
                locationId,
                expirationDate: 'no-es-una-fecha',
              },
              action: 'INCREMENTO',
              quantity: 2,
            },
          ],
        });
      expect(badDateRes.status).toBe(400);
      expect(badDateRes.body.status).toBe('VALIDATION_ERROR');
    });

    it('valida query y path params en GET /movements, /movements/:id, /batches y /alerts', async () => {
      const badMovementId = await request(app)
        .get('/api/inventory/movements/abc')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badMovementId.status).toBe(400);
      expect(badMovementId.body.status).toBe('VALIDATION_ERROR');

      const missingMovement = await request(app)
        .get('/api/inventory/movements/999999999')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(missingMovement.status).toBe(404);
      expect(missingMovement.body.status).toBe('NOT_FOUND');

      const badBatchParam = await request(app)
        .patch('/api/inventory/batches/not-a-number/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'DISPONIBLE' });
      expect(badBatchParam.status).toBe(400);
      expect(badBatchParam.body.status).toBe('VALIDATION_ERROR');

      const badBatchesQuery = await request(app)
        .get('/api/inventory/batches?productId=abc')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badBatchesQuery.status).toBe(400);
      expect(badBatchesQuery.body.status).toBe('VALIDATION_ERROR');

      const badMovDate = await request(app)
        .get('/api/inventory/movements?startDate=fecha-rota')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badMovDate.status).toBe(400);
      expect(badMovDate.body.status).toBe('VALIDATION_ERROR');

      const badAlertsDays = await request(app)
        .get('/api/inventory/alerts?days=-10')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badAlertsDays.status).toBe(400);
      expect(badAlertsDays.body.status).toBe('VALIDATION_ERROR');
    });

    it('mantiene exactitud decimal (0.30 - 0.10 - 0.20 === 0 -> AGOTADO sin deriva flotante)', async () => {
      const batch = await createTestBatch({ currentQuantity: 0.3 });

      const r1 = await request(app)
        .post('/api/inventory/adjustments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          notes: 'Descuento 0.10',
          items: [{ batchId: Number(batch.id), action: 'DECREMENTO', quantity: 0.1 }],
        });
      expect(r1.status).toBe(201);
      if (r1.body.data?.movement?.id) createdMovementIds.push(BigInt(r1.body.data.movement.id));

      const r2 = await request(app)
        .post('/api/inventory/adjustments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          notes: 'Descuento 0.20',
          items: [{ batchId: Number(batch.id), action: 'DECREMENTO', quantity: 0.2 }],
        });
      expect(r2.status).toBe(201);
      if (r2.body.data?.movement?.id) createdMovementIds.push(BigInt(r2.body.data.movement.id));

      const finalBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
      expect(Number(finalBatch?.currentQuantity)).toBe(0);
      expect(finalBatch?.status).toBe(BatchStatus.AGOTADO);
    });
  });

  // =========================================================================
  // 2. CONCURRENCIA (RACE CONDITIONS REALES)
  // =========================================================================
  describe('2. Concurrencia (SELECT ... FOR UPDATE y unicidad bajo carga simultánea)', () => {
    it('serializa dos DECREMENTO simultáneos (6 + 6 sobre saldo 10): exactamente 1 éxito y saldo final 4', async () => {
      const batch = await createTestBatch({ currentQuantity: 10 });

      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'Concurrente A',
            items: [{ batchId: Number(batch.id), action: 'DECREMENTO', quantity: 6 }],
          }),
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'Concurrente B',
            items: [{ batchId: Number(batch.id), action: 'DECREMENTO', quantity: 6 }],
          }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      expect(statuses).toEqual([201, 400]);

      for (const r of [resA, resB]) {
        if (r.status === 201 && r.body.data?.movement?.id) {
          createdMovementIds.push(BigInt(r.body.data.movement.id));
        }
      }

      const finalBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
      expect(Number(finalBatch?.currentQuantity)).toBe(4);

      const movItems = await prisma.stockMovementItem.findMany({
        where: { batchId: batch.id },
      });
      expect(movItems).toHaveLength(1);
      expect(Number(movItems[0].quantity)).toBe(-6);
    });

    it('serializa ajuste DECREMENTO (7) y merma directa (5) simultáneos sobre saldo 10', async () => {
      const batch = await createTestBatch({ currentQuantity: 10 });

      const [adjRes, wasteRes] = await Promise.all([
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'Ajuste paralelo',
            items: [{ batchId: Number(batch.id), action: 'DECREMENTO', quantity: 7 }],
          }),
        request(app)
          .post('/api/inventory/wastes')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            wastes: [
              {
                batchId: Number(batch.id),
                quantity: 5,
                reason: 'Rotura simultánea en estantería',
              },
            ],
          }),
      ]);

      const statuses = [adjRes.status, wasteRes.status].sort();
      expect(statuses).toEqual([201, 400]);

      for (const r of [adjRes, wasteRes]) {
        if (r.status === 201 && r.body.data?.movement?.id) {
          createdMovementIds.push(BigInt(r.body.data.movement.id));
        }
      }

      const finalBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
      const movItems = await prisma.stockMovementItem.findMany({
        where: { batchId: batch.id },
      });
      expect(movItems).toHaveLength(1);
      const expectedRemaining = 10 + Number(movItems[0].quantity);
      expect(Number(finalBatch?.currentQuantity)).toBe(expectedRemaining);
      expect(Number(finalBatch?.currentQuantity)).toBeGreaterThanOrEqual(0);
    });

    it('no colisiona referenceNumber cuando dos ajustes ocurren en paralelo sobre lotes distintos', async () => {
      const batchA = await createTestBatch({ currentQuantity: 20 });
      const batchB = await createTestBatch({ currentQuantity: 20 });

      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'Paralelo lote A',
            items: [{ batchId: Number(batchA.id), action: 'INCREMENTO', quantity: 2 }],
          }),
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'Paralelo lote B',
            items: [{ batchId: Number(batchB.id), action: 'INCREMENTO', quantity: 3 }],
          }),
      ]);

      expect(resA.status).toBe(201);
      expect(resB.status).toBe(201);
      expect(resA.body.data.movement.referenceNumber).not.toBe(
        resB.body.data.movement.referenceNumber
      );

      createdMovementIds.push(
        BigInt(resA.body.data.movement.id),
        BigInt(resB.body.data.movement.id)
      );
    });

    it('impide crear lotes duplicados bajo doble POST /adjustments simultáneo con el mismo newBatch', async () => {
      const raceLot = `RACE-LOT-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const payload = {
        notes: 'Creación concurrente de lote',
        items: [
          {
            newBatch: {
              productId: Number(productId),
              lotNumber: raceLot,
              locationId,
              costPrice: 10,
              origin: 'Ajuste',
            },
            action: 'INCREMENTO',
            quantity: 5,
          },
        ],
      };

      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
      ]);

      const successResponses = [resA, resB].filter((r) => r.status === 201);
      const errorResponses = [resA, resB].filter((r) => r.status === 400 || r.status === 409);
      expect(successResponses).toHaveLength(1);
      expect(errorResponses).toHaveLength(1);

      for (const r of successResponses) {
        if (r.body.data?.movement?.id) {
          createdMovementIds.push(BigInt(r.body.data.movement.id));
        }
      }

      const batches = await prisma.stockBatch.findMany({
        where: { productId, lotNumber: raceLot, locationId },
      });
      expect(batches).toHaveLength(1);
      createdBatchIds.push(batches[0].id);
    });

    it('serializa despacho (RequestService.dispatchRequest) y ajuste simultáneos sobre el mismo lote', async () => {
      const batch = await createTestBatch({ currentQuantity: 10 });

      const reqRecord = await prisma.request.create({
        data: {
          requestNumber: `REQ-ADV-${Date.now()}`,
          userId: adminUserId,
          departmentId,
          departmentSection: 'Sección Pruebas',
          justification: 'Prueba concurrencia despacho vs ajuste',
          weeklyTokenCycle: `W-${Date.now()}`,
          status: RequestStatus.APROBADA,
          priority: RequestPriority.RUTINA,
          items: {
            create: [
              {
                productId,
                quantityRequested: 8,
                quantityApproved: 8,
                quantityDispatched: 0,
              },
            ],
          },
        },
        include: { items: true },
      });
      createdRequestIds.push(reqRecord.id);

      const [dispatchOutcome, adjustOutcome] = await Promise.allSettled([
        RequestService.dispatchRequest({
          requestId: reqRecord.id,
          dispatchedById: adminUserId,
          items: [
            {
              itemId: reqRecord.items[0].id,
              allocations: [{ batchId: batch.id, quantity: 8 }],
            },
          ],
        }),
        request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'Ajuste compitiendo con despacho',
            items: [{ batchId: Number(batch.id), action: 'DECREMENTO', quantity: 5 }],
          }),
      ]);

      const dispatchSucceeded = dispatchOutcome.status === 'fulfilled';
      const adjustSucceeded =
        adjustOutcome.status === 'fulfilled' && adjustOutcome.value.status === 201;

      if (adjustOutcome.status === 'fulfilled' && adjustOutcome.value.status === 201) {
        createdMovementIds.push(BigInt(adjustOutcome.value.body.data.movement.id));
      }

      // Exactamente uno de los dos debe ganar (8 + 5 = 13 > 10)
      expect(Number(dispatchSucceeded) + Number(adjustSucceeded)).toBe(1);

      const finalBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
      expect(Number(finalBatch?.currentQuantity)).toBeGreaterThanOrEqual(0);
      expect([2, 5]).toContain(Number(finalBatch?.currentQuantity));
    });
  });

  // =========================================================================
  // 3. INTEGRIDAD DE ESTADOS Y SALDOS
  // =========================================================================
  describe('3. Integridad de Estados (Cuarentena, Defectuoso, Vencido y Saldos)', () => {
    it('bloquea ajustes (INCREMENTO y DECREMENTO) sobre lotes EN_CUARENTENA, DEFECTUOSO y VENCIDO', async () => {
      for (const blockedStatus of [
        BatchStatus.EN_CUARENTENA,
        BatchStatus.DEFECTUOSO,
        BatchStatus.VENCIDO,
      ]) {
        const batch = await createTestBatch({
          currentQuantity: 10,
          status: blockedStatus,
        });

        for (const action of ['DECREMENTO', 'INCREMENTO'] as const) {
          const res = await request(app)
            .post('/api/inventory/adjustments')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              notes: `Intento ${action} en ${blockedStatus}`,
              items: [{ batchId: Number(batch.id), action, quantity: 2 }],
            });
          expect(res.status, `${action} en ${blockedStatus} debe ser 409`).toBe(409);
        }
      }
    });

    it('bloquea /wastes sobre EN_CUARENTENA y AGOTADO, pero permite /wastes sobre DEFECTUOSO y VENCIDO sin resucitarlos', async () => {
      const quarantined = await createTestBatch({
        currentQuantity: 5,
        status: BatchStatus.EN_CUARENTENA,
      });
      const qRes = await request(app)
        .post('/api/inventory/wastes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          wastes: [
            {
              batchId: Number(quarantined.id),
              quantity: 2,
              reason: 'Intento de descarte antes de dictamen',
            },
          ],
        });
      expect(qRes.status).toBe(409);

      const exhausted = await createTestBatch({
        currentQuantity: 0,
        status: BatchStatus.AGOTADO,
      });
      const exRes = await request(app)
        .post('/api/inventory/wastes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          wastes: [
            {
              batchId: Number(exhausted.id),
              quantity: 1,
              reason: 'Intento de merma en lote agotado',
            },
          ],
        });
      expect(exRes.status).toBe(409);

      // DEFECTUOSO y VENCIDO SÍ permiten merma, y al llegar a 0 conservan su estado terminal
      for (const terminalStatus of [BatchStatus.DEFECTUOSO, BatchStatus.VENCIDO]) {
        const batch = await createTestBatch({
          currentQuantity: 4,
          status: terminalStatus,
        });

        const wasteRes = await request(app)
          .post('/api/inventory/wastes')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            wastes: [
              {
                batchId: Number(batch.id),
                quantity: 4,
                reason: `Disposición final de lote ${terminalStatus}`,
              },
            ],
          });
        expect(wasteRes.status).toBe(201);
        createdMovementIds.push(BigInt(wasteRes.body.data.movement.id));

        const afterWaste = await prisma.stockBatch.findUnique({
          where: { id: batch.id },
        });
        expect(Number(afterWaste?.currentQuantity)).toBe(0);
        expect(afterWaste?.status).toBe(terminalStatus);

        // No se puede reactivar por INCREMENTO después de llegar a 0
        const reviveRes = await request(app)
          .post('/api/inventory/adjustments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            notes: 'Intento de reactivar lote terminal',
            items: [{ batchId: Number(batch.id), action: 'INCREMENTO', quantity: 1 }],
          });
        expect(reviveRes.status).toBe(409);
      }
    });

    it('impide despachar un lote EN_CUARENTENA mediante RequestService.dispatchRequest', async () => {
      const quarantined = await createTestBatch({
        currentQuantity: 10,
        status: BatchStatus.EN_CUARENTENA,
      });

      const reqRecord = await prisma.request.create({
        data: {
          requestNumber: `REQ-QUAR-${Date.now()}`,
          userId: adminUserId,
          departmentId,
          departmentSection: 'Sección Cuarentena',
          justification: 'Intento de despacho de lote en cuarentena',
          weeklyTokenCycle: `WQ-${Date.now()}`,
          status: RequestStatus.APROBADA,
          priority: RequestPriority.RUTINA,
          items: {
            create: [
              {
                productId,
                quantityRequested: 2,
                quantityApproved: 2,
                quantityDispatched: 0,
              },
            ],
          },
        },
        include: { items: true },
      });
      createdRequestIds.push(reqRecord.id);

      await expect(
        RequestService.dispatchRequest({
          requestId: reqRecord.id,
          dispatchedById: adminUserId,
          items: [
            {
              itemId: reqRecord.items[0].id,
              allocations: [{ batchId: quarantined.id, quantity: 2 }],
            },
          ],
        })
      ).rejects.toThrow(/no está disponible para despacho/i);

      const unchanged = await prisma.stockBatch.findUnique({
        where: { id: quarantined.id },
      });
      expect(Number(unchanged?.currentQuantity)).toBe(10);
    });

    it('hace rollback atómico cuando un mismo request repite batchId y excede el saldo acumulado', async () => {
      const batch = await createTestBatch({ currentQuantity: 10 });

      const res = await request(app)
        .post('/api/inventory/adjustments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          notes: 'Doble ítem mismo lote que excede saldo',
          items: [
            { batchId: Number(batch.id), action: 'DECREMENTO', quantity: 6 },
            { batchId: Number(batch.id), action: 'DECREMENTO', quantity: 6 },
          ],
        });

      expect(res.status).toBe(400);
      const after = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
      expect(Number(after?.currentQuantity)).toBe(10);

      const movs = await prisma.stockMovementItem.findMany({
        where: { batchId: batch.id },
      });
      expect(movs).toHaveLength(0);
    });

    it('aplica la máquina de estados en PATCH /batches/:id/status y permite liberación a COORDINADOR_LABORATORIO', async () => {
      const available = await createTestBatch({
        currentQuantity: 10,
        status: BatchStatus.DISPONIBLE,
      });

      // DISPONIBLE -> AGOTADO con stock > 0 -> 409
      const toExhausted = await request(app)
        .patch(`/api/inventory/batches/${available.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'AGOTADO' });
      expect(toExhausted.status).toBe(409);

      // DISPONIBLE -> DEFECTUOSO sin cuarentena -> 409
      const toDefectiveDirect = await request(app)
        .patch(`/api/inventory/batches/${available.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'DEFECTUOSO',
          incidentType: 'FALLA_CONTROL_CALIDAD',
          reason: 'Rechazo directo sin cuarentena',
        });
      expect(toDefectiveDirect.status).toBe(409);

      // VENCIDO -> DISPONIBLE -> 409
      const expired = await createTestBatch({
        currentQuantity: 5,
        status: BatchStatus.VENCIDO,
      });
      const reviveExpired = await request(app)
        .patch(`/api/inventory/batches/${expired.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'DISPONIBLE' });
      expect(reviveExpired.status).toBe(409);

      // EN_CUARENTENA -> DISPONIBLE por COORDINADOR_LABORATORIO -> 200
      const quarantined = await createTestBatch({
        currentQuantity: 5,
        status: BatchStatus.EN_CUARENTENA,
      });
      const releaseRes = await request(app)
        .patch(`/api/inventory/batches/${quarantined.id}/status`)
        .set('Authorization', `Bearer ${coordLabToken}`)
        .send({
          status: 'DISPONIBLE',
          reason: 'Control de calidad aprobado satisfactoriamente',
        });
      expect(releaseRes.status).toBe(200);
      expect(releaseRes.body.data.status).toBe(BatchStatus.DISPONIBLE);
    });

    it('rechaza a nivel PostgreSQL (CHECK constraint) cualquier intento de saldo negativo directo', async () => {
      const batch = await createTestBatch({ currentQuantity: 5 });

      await expect(
        prisma.$executeRaw`UPDATE stock_batches SET current_quantity = -1 WHERE id = ${batch.id}`
      ).rejects.toThrow(/stock_batches_current_quantity_non_negative|check constraint/i);
    });
  });

  // =========================================================================
  // 4. AUTORIZACIÓN (401 / 403 / TOKEN REVOCADO)
  // =========================================================================
  describe('4. Autorización (401 Unauthenticated/Revoked y 403 Forbidden)', () => {
    it('rechaza con 401 sin token, token inválido y token expirado', async () => {
      const noToken = await request(app).get('/api/inventory/batches');
      expect(noToken.status).toBe(401);

      const badSig = await request(app)
        .get('/api/inventory/movements')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(badSig.status).toBe(401);

      const expiredToken = jwt.sign(
        {
          id: adminUserId,
          username: 'expired',
          email: 'expired@idi.ucv.ve',
          department: 'Sistemas',
          roles: ['ADMINISTRADOR'],
        },
        JWT_SECRET,
        { expiresIn: -10 }
      );
      const expRes = await request(app)
        .get('/api/inventory/batches')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(expRes.status).toBe(401);
    });

    it('rechaza con 401 un token revocado individualmente en endpoints de lectura y escritura', async () => {
      const revocableToken = signToken(adminUserId, ['ADMINISTRADOR'], {
        jti: `adv-jti-${Date.now()}`,
      });
      const decoded = jwt.decode(revocableToken) as any;

      await TokenRevocationService.revokeToken(revocableToken, decoded);

      const getRes = await request(app)
        .get('/api/inventory/movements')
        .set('Authorization', `Bearer ${revocableToken}`);
      expect(getRes.status).toBe(401);

      const postRes = await request(app)
        .post('/api/inventory/adjustments')
        .set('Authorization', `Bearer ${revocableToken}`)
        .send({ notes: 'Token revocado', items: [] });
      expect(postRes.status).toBe(401);
    });

    it('rechaza con 401 tokens previos tras revokeAllUserTokens', async () => {
      const isolatedUserId = 999_888;
      const oldToken = signToken(isolatedUserId, ['ADMINISTRADOR']);

      await TokenRevocationService.revokeAllUserTokens(isolatedUserId);

      const res = await request(app)
        .get('/api/inventory/batches')
        .set('Authorization', `Bearer ${oldToken}`);
      expect(res.status).toBe(401);

      TokenRevocationService.clearLocalRevocationsForUser(isolatedUserId);
    });

    it('aplica la matriz RBAC estricta (403 Forbidden para roles insuficientes)', async () => {
      const solicitante = signToken(adminUserId, ['SOLICITANTE']);
      const compras = signToken(adminUserId, ['COMPRAS']);
      const laboratorio = signToken(adminUserId, ['LABORATORIO']);
      const almacenista = signToken(adminUserId, ['ALMACENISTA']);

      // SOLICITANTE bloqueado en movements, adjustments, wastes, status
      expect(
        (
          await request(app)
            .get('/api/inventory/movements')
            .set('Authorization', `Bearer ${solicitante}`)
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .post('/api/inventory/adjustments')
            .set('Authorization', `Bearer ${solicitante}`)
            .send({ notes: 'No permitido', items: [] })
        ).status
      ).toBe(403);

      // COMPRAS bloqueado en wastes y status
      expect(
        (
          await request(app)
            .post('/api/inventory/wastes')
            .set('Authorization', `Bearer ${compras}`)
            .send({ wastes: [] })
        ).status
      ).toBe(403);

      // LABORATORIO bloqueado en PATCH /batches/:id/status
      expect(
        (
          await request(app)
            .patch('/api/inventory/batches/1/status')
            .set('Authorization', `Bearer ${laboratorio}`)
            .send({ status: 'DISPONIBLE' })
        ).status
      ).toBe(403);

      // COORDINADOR_LABORATORIO bloqueado en adjustments y wastes (solo tiene permiso en status/movements)
      expect(
        (
          await request(app)
            .post('/api/inventory/adjustments')
            .set('Authorization', `Bearer ${coordLabToken}`)
            .send({ notes: 'No permitido para coord lab', items: [] })
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .post('/api/inventory/wastes')
            .set('Authorization', `Bearer ${coordLabToken}`)
            .send({ wastes: [] })
        ).status
      ).toBe(403);

      // ALMACENISTA bloqueado en creación de categorías (solo ADMINISTRADOR)
      expect(
        (
          await request(app)
            .post('/api/inventory/categories')
            .set('Authorization', `Bearer ${almacenista}`)
            .send({ name: 'Cat No Autorizada' })
        ).status
      ).toBe(403);
    });
  });
});
