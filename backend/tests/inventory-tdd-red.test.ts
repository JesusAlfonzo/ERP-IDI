import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import { BatchStatus } from '@prisma/client';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function signAdminToken(userId: number): string {
  return jwt.sign(
    {
      id: userId,
      username: `tdd_${userId}`,
      email: `tdd_${userId}@idi.ucv.ve`,
      department: 'Almacen',
      roles: ['ADMINISTRADOR'],
      jti: `tdd-${Date.now()}-${Math.random()}`,
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('TDD Red-Phase Adversarial Probes: /api/inventory (Edge Cases & Real Bugs)', () => {
  let adminUserId: number;
  let adminToken: string;
  let productId: bigint;
  let locationId: number;

  const createdBatchIds: bigint[] = [];
  const createdMovementIds: bigint[] = [];

  beforeAll(async () => {
    const user = await prisma.user.findFirst({ select: { id: true } });
    const product = await prisma.product.findFirst({
      where: { isActive: true },
      select: { id: true },
    });
    const location = await prisma.location.findFirst({ select: { id: true } });

    expect(user).not.toBeNull();
    expect(product).not.toBeNull();
    expect(location).not.toBeNull();

    adminUserId = user!.id;
    productId = product!.id;
    locationId = location!.id;
    adminToken = signAdminToken(adminUserId);
  });

  afterAll(async () => {
    try {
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
      await closeRedis();
    }
  });

  it('BUG-1: GET /api/inventory/movements con startDate=hoy&endDate=hoy debe incluir movimientos creados hoy', async () => {
    const batch = await prisma.stockBatch.create({
      data: {
        productId,
        locationId,
        lotNumber: `TDD-DATE-${Date.now()}`,
        currentQuantity: 10,
        costPrice: 5,
        status: BatchStatus.DISPONIBLE,
        origin: 'TDD',
      },
    });
    createdBatchIds.push(batch.id);

    const adjRes = await request(app)
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        notes: 'Movimiento para filtro de fecha mismo día',
        items: [{ batchId: Number(batch.id), action: 'INCREMENTO', quantity: 1 }],
      });
    expect(adjRes.status).toBe(201);
    const movementId = String(adjRes.body.data.movement.id);
    createdMovementIds.push(BigInt(movementId));

    const today = new Date().toISOString().slice(0, 10);
    const listRes = await request(app)
      .get(`/api/inventory/movements?startDate=${today}&endDate=${today}&limit=50`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(listRes.status).toBe(200);
    const ids = (listRes.body.data as any[]).map((m) => String(m.id));
    expect(ids).toContain(movementId);
  });

  it('BUG-2: GET /api/inventory/movements debe rechazar con 400 VALIDATION_ERROR cuando startDate > endDate', async () => {
    const res = await request(app)
      .get('/api/inventory/movements?startDate=2026-12-31&endDate=2026-01-01')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(400);
    expect(res.body.status).toBe('VALIDATION_ERROR');
  });

  it('BUG-3: GET /api/inventory/movements?orderId=999999999 debe filtrar por orderId y devolver lista vacía (no ignorar el filtro)', async () => {
    const res = await request(app)
      .get('/api/inventory/movements?orderId=999999999')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('BUG-4: POST /api/inventory/wastes debe conservar el motivo (reason) de la merma en el movimiento del Kardex', async () => {
    const batch = await prisma.stockBatch.create({
      data: {
        productId,
        locationId,
        lotNumber: `TDD-WASTE-${Date.now()}`,
        currentQuantity: 10,
        costPrice: 5,
        status: BatchStatus.DISPONIBLE,
        origin: 'TDD',
      },
    });
    createdBatchIds.push(batch.id);

    const uniqueReason = 'Rotura de frasco por caída en anaquel B-4';
    const wasteRes = await request(app)
      .post('/api/inventory/wastes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        wastes: [
          {
            batchId: Number(batch.id),
            quantity: 2,
            reason: uniqueReason,
          },
        ],
      });

    expect(wasteRes.status).toBe(201);
    const movementId = BigInt(wasteRes.body.data.movement.id);
    createdMovementIds.push(movementId);

    const kardexRes = await request(app)
      .get(`/api/inventory/movements/${movementId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(kardexRes.status).toBe(200);
    expect(String(kardexRes.body.data.notes)).toContain(uniqueReason);
  });

  it('BUG-5: GET /api/inventory/catalog/:id con ID no numérico debe devolver 400 VALIDATION_ERROR (no SyntaxError crudo)', async () => {
    const res = await request(app)
      .get('/api/inventory/catalog/abc')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(400);
    expect(res.body.status).toBe('VALIDATION_ERROR');
  });

  it('BUG-6: GET /api/inventory/catalog?categoryId=abc debe devolver 400 VALIDATION_ERROR (no error crudo de Prisma con NaN)', async () => {
    const res = await request(app)
      .get('/api/inventory/catalog?categoryId=abc')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(400);
    expect(res.body.status).toBe('VALIDATION_ERROR');
  });

  it('BUG-7: PATCH y DELETE /api/inventory/categories/999999 inexistente deben devolver 404 NOT_FOUND (no 500 filtrando objeto Prisma)', async () => {
    const patchRes = await request(app)
      .patch('/api/inventory/categories/999999')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Categoria Inexistente' });

    expect(patchRes.status).toBe(404);
    expect(patchRes.body.status).toBe('NOT_FOUND');

    const delRes = await request(app)
      .delete('/api/inventory/categories/999999')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(delRes.status).toBe(404);
    expect(delRes.body.status).toBe('NOT_FOUND');
  });

  it('BUG-8: POST /api/inventory/adjustments no debe crear un lote DISPONIBLE con expirationDate ya vencida', async () => {
    const res = await request(app)
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        notes: 'Intento de ingresar lote vencido como DISPONIBLE',
        items: [
          {
            newBatch: {
              productId: Number(productId),
              lotNumber: `TDD-EXP-${Date.now()}`,
              locationId,
              expirationDate: '2020-01-01',
              costPrice: 1,
            },
            action: 'INCREMENTO',
            quantity: 5,
          },
        ],
      });

    if (res.status === 201 && res.body.data?.movement?.id) {
      createdMovementIds.push(BigInt(res.body.data.movement.id));
      const bId = res.body.data.details?.[0]?.batch?.id;
      if (bId) createdBatchIds.push(BigInt(bId));
    }

    expect(res.status).toBe(400);
  });
});
