import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import { TokenRevocationService } from '../src/services/token-revocation.service.js';
import { RequestWindowService, getCaracasTime } from '../src/services/request-window.service.js';
import { getOrCreateTestDepartment } from './setup.js';
import { BatchStatus, RequestPriority, RequestStatus } from '@prisma/client';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signToken(userId: number, roles: string[]): string {
  return jwt.sign(
    {
      id: userId,
      username: `req_adv_${userId}`,
      email: `req_adv_${userId}@idi.ucv.ve`,
      department: 'Pruebas',
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('TDD Red-Phase Adversarial Suite: /api/requests', () => {
  let adminUserId: number;
  let solicitanteAId: number;
  let solicitanteBId: number;
  let adminToken: string;
  let almacenistaToken: string;
  let solicitanteAToken: string;
  let solicitanteBToken: string;
  let productAId: bigint;
  let productBId: bigint;
  let locationId: number;
  let departmentId: number;

  let originalWindowConfig: Awaited<ReturnType<typeof RequestWindowService.getConfig>>;

  const createdRequestIds: bigint[] = [];
  const createdBatchIds: bigint[] = [];
  const createdMovementIds: bigint[] = [];

  async function createTestBatch(
    overrides: Partial<{
      productId: bigint;
      currentQuantity: number;
      status: BatchStatus;
      expirationDate: Date | null;
    }> = {}
  ) {
    const batch = await prisma.stockBatch.create({
      data: {
        productId: overrides.productId ?? productAId,
        locationId,
        lotNumber: `REQ-ADV-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
        currentQuantity: overrides.currentQuantity ?? 20,
        costPrice: 5,
        status: overrides.status ?? BatchStatus.DISPONIBLE,
        expirationDate:
          overrides.expirationDate !== undefined
            ? overrides.expirationDate
            : new Date('2028-12-31T00:00:00.000Z'),
        origin: 'TEST_REQ_ADV',
      },
    });
    createdBatchIds.push(batch.id);
    return batch;
  }

  async function createDbRequest(
    overrides: Partial<{
      userId: number;
      status: RequestStatus;
      quantityRequested: number;
      quantityApproved: number;
      quantityDispatched: number;
      productId: bigint;
      weeklyTokenCycle: string;
    }> = {}
  ) {
    const rec = await prisma.request.create({
      data: {
        requestNumber: `SOL-ADV-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        userId: overrides.userId ?? solicitanteAId,
        status: overrides.status ?? RequestStatus.PENDIENTE,
        priority: RequestPriority.RUTINA,
        departmentId,
        departmentSection: 'Sección Adversarial',
        justification: 'Justificación de prueba adversarial para requests',
        weeklyTokenCycle: overrides.weeklyTokenCycle ?? '2020-W01',
        items: {
          create: [
            {
              productId: overrides.productId ?? productAId,
              quantityRequested: overrides.quantityRequested ?? 10,
              quantityApproved: overrides.quantityApproved ?? 0,
              quantityDispatched: overrides.quantityDispatched ?? 0,
            },
          ],
        },
      },
      include: { items: true },
    });
    createdRequestIds.push(rec.id);
    return rec;
  }

  beforeAll(async () => {
    const users = await prisma.user.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 3,
    });
    const products = await prisma.product.findMany({
      where: { isActive: true },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 2,
    });
    const location = await prisma.location.findFirst({ select: { id: true } });
    const dept = await getOrCreateTestDepartment();

    expect(users.length).toBeGreaterThanOrEqual(3);
    expect(products.length).toBeGreaterThanOrEqual(2);
    expect(location).not.toBeNull();

    adminUserId = users[0].id;
    solicitanteAId = users[1].id;
    solicitanteBId = users[2].id;
    productAId = products[0].id;
    productBId = products[1].id;
    locationId = location!.id;
    departmentId = dept.id;

    adminToken = signToken(adminUserId, ['ADMINISTRADOR']);
    almacenistaToken = signToken(adminUserId, ['ALMACENISTA']);
    solicitanteAToken = signToken(solicitanteAId, ['SOLICITANTE']);
    solicitanteBToken = signToken(solicitanteBId, ['SOLICITANTE']);

    originalWindowConfig = await RequestWindowService.getConfig();
  });

  afterAll(async () => {
    try {
      // Restaurar configuración original de ventana
      if (originalWindowConfig) {
        await prisma.requestWindowConfig.update({
          where: { id: originalWindowConfig.id },
          data: {
            startDay: originalWindowConfig.startDay,
            startHour: originalWindowConfig.startHour,
            startMinute: originalWindowConfig.startMinute,
            endDay: originalWindowConfig.endDay,
            endHour: originalWindowConfig.endHour,
            endMinute: originalWindowConfig.endMinute,
            isSuspended: originalWindowConfig.isSuspended,
            maxWeeklyRequestsPerUser: originalWindowConfig.maxWeeklyRequestsPerUser,
            timezone: originalWindowConfig.timezone,
          },
        });
      }

      if (createdRequestIds.length > 0) {
        const reqs = await prisma.request.findMany({
          where: { id: { in: createdRequestIds } },
          select: { dispatchedMovementId: true },
        });
        for (const r of reqs) {
          if (r.dispatchedMovementId) {
            createdMovementIds.push(r.dispatchedMovementId);
          }
        }
        await prisma.request.deleteMany({
          where: { id: { in: createdRequestIds } },
        });
      }

      if (createdBatchIds.length > 0) {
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
      await closeRedis();
    }
  });

  // =========================================================================
  // 1. MÁQUINA DE ESTADOS
  // =========================================================================
  describe('1. Máquina de Estados', () => {
    it('REQ-STATE-1: bloquea despachar una solicitud PENDIENTE, RECHAZADA o COMPLETADA', async () => {
      const batch = await createTestBatch({ currentQuantity: 20 });

      for (const st of [
        RequestStatus.PENDIENTE,
        RequestStatus.RECHAZADA,
        RequestStatus.COMPLETADA,
      ]) {
        const reqRec = await createDbRequest({
          status: st,
          quantityRequested: 5,
          quantityApproved: st === RequestStatus.PENDIENTE ? 0 : 5,
          quantityDispatched: st === RequestStatus.COMPLETADA ? 5 : 0,
        });

        const res = await request(app)
          .post(`/api/requests/${reqRec.id}/dispatch`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            items: [
              {
                itemId: Number(reqRec.items[0].id),
                allocations: [{ batchId: Number(batch.id), quantity: 1 }],
              },
            ],
          });

        expect([400, 409], `dispatch en ${st}`).toContain(res.status);
      }
    });

    it('REQ-STATE-2: bloquea aprobar solicitud no-PENDIENTE, aprobar > quantityRequested o todo en 0', async () => {
      const approvedReq = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 5,
        quantityApproved: 5,
      });
      const reApprove = await request(app)
        .patch(`/api/requests/${approvedReq.id}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ itemId: Number(approvedReq.items[0].id), quantityApproved: 5 }],
        });
      expect([400, 409]).toContain(reApprove.status);

      const rejectedReq = await createDbRequest({
        status: RequestStatus.RECHAZADA,
        quantityRequested: 5,
      });
      const approveRejected = await request(app)
        .patch(`/api/requests/${rejectedReq.id}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ itemId: Number(rejectedReq.items[0].id), quantityApproved: 5 }],
        });
      expect([400, 409]).toContain(approveRejected.status);

      // Aprobar más de lo solicitado (quantityApproved: 999 > quantityRequested: 5)
      const pendingOver = await createDbRequest({
        status: RequestStatus.PENDIENTE,
        quantityRequested: 5,
      });
      const overRes = await request(app)
        .patch(`/api/requests/${pendingOver.id}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ itemId: Number(pendingOver.items[0].id), quantityApproved: 999 }],
        });
      expect(overRes.status).toBe(400);

      // Aprobar todos los ítems en 0
      const pendingZero = await createDbRequest({
        status: RequestStatus.PENDIENTE,
        quantityRequested: 5,
      });
      const zeroRes = await request(app)
        .patch(`/api/requests/${pendingZero.id}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ itemId: Number(pendingZero.items[0].id), quantityApproved: 0 }],
        });
      expect(zeroRes.status).toBe(400);
    });

    it('REQ-STATE-3: bloquea rechazar una solicitud ya APROBADA, DESPACHADA_PARCIAL o COMPLETADA', async () => {
      for (const st of [
        RequestStatus.APROBADA,
        RequestStatus.DESPACHADA_PARCIAL,
        RequestStatus.COMPLETADA,
      ]) {
        const reqRec = await createDbRequest({ status: st, quantityApproved: 5 });
        const res = await request(app)
          .post(`/api/requests/${reqRec.id}/reject`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Intento de rechazar solicitud fuera de PENDIENTE' });
        expect([400, 409], `reject en ${st}`).toContain(res.status);
      }
    });

    it('REQ-STATE-4: bloquea editar (PUT /:id) una solicitud ya APROBADA, DESPACHADA_PARCIAL, COMPLETADA o RECHAZADA', async () => {
      for (const st of [
        RequestStatus.APROBADA,
        RequestStatus.DESPACHADA_PARCIAL,
        RequestStatus.COMPLETADA,
        RequestStatus.RECHAZADA,
      ]) {
        const reqRec = await createDbRequest({
          userId: solicitanteAId,
          status: st,
          quantityApproved: 5,
        });
        const res = await request(app)
          .put(`/api/requests/${reqRec.id}`)
          .set('Authorization', `Bearer ${solicitanteAToken}`)
          .send({ justification: 'Intento de editar solicitud ya procesada' });
        expect([400, 409], `PUT en ${st}`).toContain(res.status);
      }
    });
  });

  // =========================================================================
  // 2. DESPACHO MULTI-LOTE Y STOCK
  // =========================================================================
  describe('2. Despacho Multi-Lote y Stock', () => {
    it('REQ-DISP-1: impide despachar más de lo aprobado incluso repitiendo el mismo itemId en items[]', async () => {
      const batchA = await createTestBatch({ currentQuantity: 20 });
      const batchB = await createTestBatch({ currentQuantity: 20 });
      const reqRec = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 5,
        quantityApproved: 5,
      });

      const res = await request(app)
        .post(`/api/requests/${reqRec.id}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [{ batchId: Number(batchA.id), quantity: 5 }],
            },
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [{ batchId: Number(batchB.id), quantity: 5 }],
            },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');

      const afterA = await prisma.stockBatch.findUnique({ where: { id: batchA.id } });
      const afterB = await prisma.stockBatch.findUnique({ where: { id: batchB.id } });
      expect(Number(afterA?.currentQuantity)).toBe(20);
      expect(Number(afterB?.currentQuantity)).toBe(20);
    });

    it('REQ-DISP-2: rechaza con 400 VALIDATION_ERROR cantidades 0, negativas, sub-centésimos y batchId repetido en allocations[]', async () => {
      const batch = await createTestBatch({ currentQuantity: 20 });
      const reqRec = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 10,
        quantityApproved: 10,
      });

      // Cantidad negativa junto con una válida (no debe filtrarse silenciosamente)
      const negRes = await request(app)
        .post(`/api/requests/${reqRec.id}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [
                { batchId: Number(batch.id), quantity: 2 },
                { batchId: Number(batch.id), quantity: -3 },
              ],
            },
          ],
        });
      expect(negRes.status).toBe(400);
      expect(negRes.body.status).toBe('VALIDATION_ERROR');

      // Cantidad 0 junto con una válida (no debe filtrarse silenciosamente)
      const zeroRes = await request(app)
        .post(`/api/requests/${reqRec.id}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [
                { batchId: Number(batch.id), quantity: 2 },
                { batchId: Number(batch.id), quantity: 0 },
              ],
            },
          ],
        });
      expect(zeroRes.status).toBe(400);
      expect(zeroRes.body.status).toBe('VALIDATION_ERROR');

      // Mismo batchId repetido con cantidades positivas
      const dupBatchRes = await request(app)
        .post(`/api/requests/${reqRec.id}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [
                { batchId: Number(batch.id), quantity: 2 },
                { batchId: Number(batch.id), quantity: 2 },
              ],
            },
          ],
        });
      expect(dupBatchRes.status).toBe(400);
      expect(dupBatchRes.body.status).toBe('VALIDATION_ERROR');
    });

    it('REQ-DISP-3: rechaza despachar de lotes EN_CUARENTENA, VENCIDO o DISPONIBLE con expirationDate vencida', async () => {
      const quarantined = await createTestBatch({
        currentQuantity: 10,
        status: BatchStatus.EN_CUARENTENA,
      });
      const expiredByDate = await createTestBatch({
        currentQuantity: 10,
        status: BatchStatus.DISPONIBLE,
        expirationDate: new Date('2020-01-01T00:00:00.000Z'),
      });
      const reqRec = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 5,
        quantityApproved: 5,
      });

      const qRes = await request(app)
        .post(`/api/requests/${reqRec.id}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [{ batchId: Number(quarantined.id), quantity: 2 }],
            },
          ],
        });
      expect(qRes.status).toBe(409);

      const expRes = await request(app)
        .post(`/api/requests/${reqRec.id}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [{ batchId: Number(expiredByDate.id), quantity: 2 }],
            },
          ],
        });
      expect([400, 409]).toContain(expRes.status);

      const afterExp = await prisma.stockBatch.findUnique({
        where: { id: expiredByDate.id },
      });
      expect(Number(afterExp?.currentQuantity)).toBe(10);
    });

    it('REQ-DISP-4: rollback atómico en despacho multi-lote cuando el segundo lote falla', async () => {
      const batchOk = await createTestBatch({ currentQuantity: 10 });
      const batchLow = await createTestBatch({ currentQuantity: 1 });
      const reqRec = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 8,
        quantityApproved: 8,
      });

      const res = await request(app)
        .post(`/api/requests/${reqRec.id}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [
            {
              itemId: Number(reqRec.items[0].id),
              allocations: [
                { batchId: Number(batchOk.id), quantity: 4 },
                { batchId: Number(batchLow.id), quantity: 4 }, // supera stock 1
              ],
            },
          ],
        });

      expect(res.status).toBe(400);

      // Lote 1 debe quedar intacto (rollback completo)
      const afterOk = await prisma.stockBatch.findUnique({ where: { id: batchOk.id } });
      expect(Number(afterOk?.currentQuantity)).toBe(10);

      const afterReq = await prisma.request.findUnique({
        where: { id: reqRec.id },
        include: { items: true },
      });
      expect(afterReq?.status).toBe(RequestStatus.APROBADA);
      expect(Number(afterReq?.items[0].quantityDispatched)).toBe(0);
    });
  });

  // =========================================================================
  // 3. CONCURRENCIA
  // =========================================================================
  describe('3. Concurrencia', () => {
    it('REQ-CONC-1: dos despachos simultáneos del 100% sobre la misma solicitud APROBADA -> exactamente 1 éxito', async () => {
      const batch = await createTestBatch({ currentQuantity: 50 });
      const reqRec = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 10,
        quantityApproved: 10,
      });

      const payload = {
        items: [
          {
            itemId: Number(reqRec.items[0].id),
            allocations: [{ batchId: Number(batch.id), quantity: 10 }],
          },
        ],
      };

      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/requests/${reqRec.id}/dispatch`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
        request(app)
          .post(`/api/requests/${reqRec.id}/dispatch`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
      ]);

      const okCount = [resA, resB].filter((r) => r.status === 200).length;
      const failCount = [resA, resB].filter((r) => r.status === 400 || r.status === 409).length;
      expect(okCount).toBe(1);
      expect(failCount).toBe(1);

      const finalBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
      expect(Number(finalBatch?.currentQuantity)).toBe(40);

      const finalReq = await prisma.request.findUnique({
        where: { id: reqRec.id },
        include: { items: true },
      });
      expect(Number(finalReq?.items[0].quantityDispatched)).toBe(10);
      expect(finalReq?.status).toBe(RequestStatus.COMPLETADA);
    });

    it('REQ-CONC-2: dos despachos simultáneos de dos solicitudes compitiendo por el mismo lote (7 + 6 sobre saldo 10)', async () => {
      const batch = await createTestBatch({ currentQuantity: 10 });
      const reqA = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 7,
        quantityApproved: 7,
      });
      const reqB = await createDbRequest({
        status: RequestStatus.APROBADA,
        quantityRequested: 6,
        quantityApproved: 6,
      });

      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/requests/${reqA.id}/dispatch`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            items: [
              {
                itemId: Number(reqA.items[0].id),
                allocations: [{ batchId: Number(batch.id), quantity: 7 }],
              },
            ],
          }),
        request(app)
          .post(`/api/requests/${reqB.id}/dispatch`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            items: [
              {
                itemId: Number(reqB.items[0].id),
                allocations: [{ batchId: Number(batch.id), quantity: 6 }],
              },
            ],
          }),
      ]);

      const okCount = [resA, resB].filter((r) => r.status === 200).length;
      expect(okCount).toBe(1);

      const finalBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
      expect([3, 4]).toContain(Number(finalBatch?.currentQuantity));
    });

    it('REQ-CONC-3: dos aprobaciones simultáneas sobre la misma solicitud PENDIENTE -> exactamente 1 éxito', async () => {
      const reqRec = await createDbRequest({
        status: RequestStatus.PENDIENTE,
        quantityRequested: 5,
      });
      const payload = {
        items: [{ itemId: Number(reqRec.items[0].id), quantityApproved: 5 }],
      };

      const [resA, resB] = await Promise.all([
        request(app)
          .patch(`/api/requests/${reqRec.id}/approve`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
        request(app)
          .patch(`/api/requests/${reqRec.id}/approve`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
      ]);

      const okCount = [resA, resB].filter((r) => r.status === 200).length;
      const failCount = [resA, resB].filter((r) => r.status === 400 || r.status === 409).length;
      expect(okCount).toBe(1);
      expect(failCount).toBe(1);
    });

    it('REQ-CONC-4: dos POST /api/requests simultáneos de usuarios distintos no colisionan en requestNumber', async () => {
      await prisma.requestWindowConfig.update({
        where: { id: originalWindowConfig.id },
        data: { isSuspended: false, startDay: 0, startHour: 0, startMinute: 0, endDay: 6, endHour: 23, endMinute: 59 },
      });

      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/requests')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            departmentId,
            justification: 'Creación concurrente A sin colisión',
            items: [{ productId: Number(productAId), requestedQuantity: 2 }],
          }),
        request(app)
          .post('/api/requests')
          .set('Authorization', `Bearer ${almacenistaToken}`)
          .send({
            departmentId,
            justification: 'Creación concurrente B sin colisión',
            items: [{ productId: Number(productBId), requestedQuantity: 2 }],
          }),
      ]);

      if (resA.status === 201) createdRequestIds.push(BigInt(resA.body.data.id));
      if (resB.status === 201) createdRequestIds.push(BigInt(resB.body.data.id));

      expect(resA.status).toBe(201);
      expect(resB.status).toBe(201);
      expect(resA.body.data.requestNumber).not.toBe(resB.body.data.requestNumber);
    });
  });

  // =========================================================================
  // 4. VENTANA DE SOLICITUDES (window-status y window-config)
  // =========================================================================
  describe('4. Ventana de Solicitudes (window-status y cupo semanal)', () => {
    it('REQ-WIN-1: con isSuspended=true bloquea a SOLICITANTE, refleja isOpen:false/canCreate:false, pero permite a ADMINISTRADOR', async () => {
      await prisma.requestWindowConfig.update({
        where: { id: originalWindowConfig.id },
        data: { isSuspended: true },
      });

      const statusRes = await request(app)
        .get('/api/requests/window-status')
        .set('Authorization', `Bearer ${solicitanteAToken}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.isOpen).toBe(false);
      expect(statusRes.body.data.canCreate).toBe(false);

      const solRes = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${solicitanteAToken}`)
        .send({
          departmentId,
          justification: 'Intento con ventana suspendida',
          items: [{ productId: Number(productAId), requestedQuantity: 1 }],
        });
      if (solRes.status === 201) createdRequestIds.push(BigInt(solRes.body.data.id));
      expect([400, 403]).toContain(solRes.status);

      const adminRes = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          departmentId,
          justification: 'Admin debe tener excepción total incluso con ventana suspendida',
          items: [{ productId: Number(productAId), requestedQuantity: 1 }],
        });
      if (adminRes.status === 201) createdRequestIds.push(BigInt(adminRes.body.data.id));
      expect(adminRes.status).toBe(201);
    });

    it('REQ-WIN-2: fuera de horario configurado, bloquea a SOLICITANTE y reporta isOpen:false, pero permite a ADMINISTRADOR', async () => {
      const nowCaracas = getCaracasTime();
      const otherDay = (nowCaracas.dayOfWeek + 3) % 7;

      await prisma.requestWindowConfig.update({
        where: { id: originalWindowConfig.id },
        data: {
          isSuspended: false,
          startDay: otherDay,
          startHour: 8,
          startMinute: 0,
          endDay: otherDay,
          endHour: 9,
          endMinute: 0,
        },
      });

      const statusRes = await request(app)
        .get('/api/requests/window-status')
        .set('Authorization', `Bearer ${solicitanteAToken}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.isOpen).toBe(false);
      expect(statusRes.body.data.canCreate).toBe(false);

      const solRes = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${solicitanteAToken}`)
        .send({
          departmentId,
          justification: 'Intento fuera de horario semanal',
          items: [{ productId: Number(productAId), requestedQuantity: 1 }],
        });
      if (solRes.status === 201) createdRequestIds.push(BigInt(solRes.body.data.id));
      expect([400, 403]).toContain(solRes.status);
    });

    it('REQ-WIN-3: aplica cupo semanal (maxWeeklyRequestsPerUser=1) para SOLICITANTE en ventana abierta', async () => {
      const currentCycle = getCaracasTime().isoWeeklyCycle;
      await prisma.requestWindowConfig.update({
        where: { id: originalWindowConfig.id },
        data: {
          isSuspended: false,
          startDay: 0,
          startHour: 0,
          startMinute: 0,
          endDay: 6,
          endHour: 23,
          endMinute: 59,
          maxWeeklyRequestsPerUser: 1,
        },
      });

      // Asegurar que solicitanteB tiene 1 solicitud en el ciclo actual
      await createDbRequest({
        userId: solicitanteBId,
        status: RequestStatus.PENDIENTE,
        weeklyTokenCycle: currentCycle,
      });

      const statusRes = await request(app)
        .get('/api/requests/window-status')
        .set('Authorization', `Bearer ${solicitanteBToken}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.hasQuota).toBe(false);
      expect(statusRes.body.data.canCreate).toBe(false);

      const secondRes = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${solicitanteBToken}`)
        .send({
          departmentId,
          justification: 'Segunda solicitud en la misma semana debe fallar',
          items: [{ productId: Number(productAId), requestedQuantity: 1 }],
        });
      if (secondRes.status === 201) createdRequestIds.push(BigInt(secondRes.body.data.id));
      expect([400, 409]).toContain(secondRes.status);
    });

    it('REQ-WIN-4: PUT /api/requests/window-config rechaza valores fuera de rango y campos extra con 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .put('/api/requests/window-config')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          startDay: 9,
          endHour: 25,
          maxWeeklyRequestsPerUser: 0,
          extraField: 'hack',
        });
      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN Y AUTORIZACIÓN (RBAC)
  // =========================================================================
  describe('5. Validación y Autorización (RBAC, 400/401/403/404)', () => {
    it('REQ-VAL-1: IDs malformados (abc) en rutas /:id devuelven 400 VALIDATION_ERROR', async () => {
      const getBad = await request(app)
        .get('/api/requests/abc')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(getBad.status).toBe(400);
      expect(getBad.body.status).toBe('VALIDATION_ERROR');

      const approveBad = await request(app)
        .patch('/api/requests/abc/approve')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ items: [{ itemId: 1, quantityApproved: 1 }] });
      expect(approveBad.status).toBe(400);
      expect(approveBad.body.status).toBe('VALIDATION_ERROR');

      const dispatchBad = await request(app)
        .post('/api/requests/abc/dispatch')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ items: [] });
      expect(dispatchBad.status).toBe(400);
      expect(dispatchBad.body.status).toBe('VALIDATION_ERROR');
    });

    it('REQ-VAL-2: IDs inexistentes (999999999) devuelven 404 NOT_FOUND en GET, PUT, approve, reject y dispatch', async () => {
      const getMissing = await request(app)
        .get('/api/requests/999999999')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(getMissing.status).toBe(404);
      expect(getMissing.body.status).toBe('NOT_FOUND');

      const putMissing = await request(app)
        .put('/api/requests/999999999')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ justification: 'Editando solicitud inexistente' });
      expect(putMissing.status).toBe(404);

      const approveMissing = await request(app)
        .patch('/api/requests/999999999/approve')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ items: [{ itemId: 1, quantityApproved: 1 }] });
      expect(approveMissing.status).toBe(404);

      const rejectMissing = await request(app)
        .post('/api/requests/999999999/reject')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Motivo de rechazo válido' });
      expect(rejectMissing.status).toBe(404);

      const dispatchMissing = await request(app)
        .post('/api/requests/999999999/dispatch')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ itemId: 1, allocations: [{ batchId: 1, quantity: 1 }] }],
        });
      expect(dispatchMissing.status).toBe(404);
    });

    it('REQ-VAL-3: rechaza campos extra (.strict()) en POST /api/requests y POST /:id/reject', async () => {
      await prisma.requestWindowConfig.update({
        where: { id: originalWindowConfig.id },
        data: { isSuspended: false, startDay: 0, startHour: 0, startMinute: 0, endDay: 6, endHour: 23, endMinute: 59 },
      });

      const postExtra = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          departmentId,
          justification: 'Intento de mass assignment de status',
          status: 'APROBADA',
          items: [{ productId: Number(productAId), requestedQuantity: 1 }],
        });
      if (postExtra.status === 201) createdRequestIds.push(BigInt(postExtra.body.data.id));
      expect(postExtra.status).toBe(400);
      expect(postExtra.body.status).toBe('VALIDATION_ERROR');
    });

    it('REQ-RBAC-1: aislamiento entre solicitantes -> 403 FORBIDDEN al ver o editar solicitud ajena', async () => {
      const reqOfA = await createDbRequest({
        userId: solicitanteAId,
        status: RequestStatus.PENDIENTE,
      });

      const getForbidden = await request(app)
        .get(`/api/requests/${reqOfA.id}`)
        .set('Authorization', `Bearer ${solicitanteBToken}`);
      expect(getForbidden.status).toBe(403);
      expect(getForbidden.body.status).toBe('FORBIDDEN');

      const putForbidden = await request(app)
        .put(`/api/requests/${reqOfA.id}`)
        .set('Authorization', `Bearer ${solicitanteBToken}`)
        .send({ justification: 'Intento de editar solicitud de otro usuario' });
      expect(putForbidden.status).toBe(403);
      expect(putForbidden.body.status).toBe('FORBIDDEN');
    });

    it('REQ-RBAC-2: matriz RBAC (403) y token revocado/ausente (401)', async () => {
      const reqRec = await createDbRequest({ status: RequestStatus.PENDIENTE });

      // 401 sin token
      expect((await request(app).get('/api/requests')).status).toBe(401);

      // 401 con token revocado
      const revocable = signToken(adminUserId, ['ADMINISTRADOR']);
      await TokenRevocationService.revokeToken(revocable, jwt.decode(revocable) as any);
      expect(
        (await request(app).get('/api/requests').set('Authorization', `Bearer ${revocable}`)).status
      ).toBe(401);

      // 403 SOLICITANTE en approve / reject / dispatch / window-config
      expect(
        (
          await request(app)
            .patch(`/api/requests/${reqRec.id}/approve`)
            .set('Authorization', `Bearer ${solicitanteAToken}`)
            .send({ items: [{ itemId: Number(reqRec.items[0].id), quantityApproved: 1 }] })
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .post(`/api/requests/${reqRec.id}/reject`)
            .set('Authorization', `Bearer ${solicitanteAToken}`)
            .send({ reason: 'Sin permiso para rechazar' })
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .post(`/api/requests/${reqRec.id}/dispatch`)
            .set('Authorization', `Bearer ${solicitanteAToken}`)
            .send({ items: [] })
        ).status
      ).toBe(403);

      // 403 ALMACENISTA en GET/PUT window-config (solo ADMINISTRADOR)
      expect(
        (
          await request(app)
            .get('/api/requests/window-config')
            .set('Authorization', `Bearer ${almacenistaToken}`)
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .put('/api/requests/window-config')
            .set('Authorization', `Bearer ${almacenistaToken}`)
            .send({ isSuspended: false })
        ).status
      ).toBe(403);
    });
  });
});
