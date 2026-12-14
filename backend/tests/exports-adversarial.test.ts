import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { initRedis, closeRedis, isRedisReady } from '../src/config/redis.js';
import { CacheService } from '../src/services/cache.service.js';
import { ExportService } from '../src/services/export.service.js';
import { stopExportQueue } from '../src/queues/export.queue.js';
import { getAdminAuthToken, getAuthTokenForRoles } from './setup.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

async function waitForJobTerminalStatus(
  jobId: string,
  token: string,
  timeoutMs = 8000
): Promise<{ status: string; body: any }> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await request(app)
      .get(`/api/exports/jobs/${jobId}`)
      .set('Authorization', `Bearer ${token}`);
    if (
      res.status === 200 &&
      (res.body?.data?.status === 'completed' || res.body?.data?.status === 'failed')
    ) {
      return { status: res.body.data.status, body: res.body };
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timeout esperando estado terminal para job ${jobId}`);
}

describe('Adversarial Security & Hardening Suite: /api/exports', () => {
  const runId = Date.now();

  let adminToken = '';
  let adminUserId = 0;

  let userAToken = '';
  let userBToken = '';
  const createdUserIds: number[] = [];

  let testCategoryId = 0;
  let testLocationId = 0;
  let testUnitId = 0;
  let testProductId = 0n;
  let testBatchId = 0n;
  let testMovementId = 0n;

  // Fecha fija histórica para probar límite de fin de día (23:30:00.000Z)
  const targetDateStr = '2024-06-15';
  const endOfDayTimestamp = new Date(`${targetDateStr}T23:30:00.000Z`);

  function signUserToken(user: {
    id: number;
    username: string;
    email: string;
    department: string;
    roles: string[];
  }): string {
    return jwt.sign(
      {
        id: user.id,
        username: user.username,
        email: user.email,
        department: user.department,
        roles: user.roles,
        jti: `exp-adv-${runId}-${user.id}-${Math.random()}`,
        iatMs: Date.now(),
      },
      JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' }
    );
  }

  beforeAll(async () => {
    await initRedis();
    adminToken = getAdminAuthToken();
    const decodedAdmin = jwt.decode(adminToken) as { id: number };
    adminUserId = decodedAdmin.id;

    // Crear 2 usuarios distintos con rol ALMACENISTA para pruebas IDOR
    const passwordHash = await bcrypt.hash('ExportTestPass#123', 10);
    const userA = await prisma.user.create({
      data: {
        username: `exp_user_a_${runId}`,
        email: `exp_user_a_${runId}@idi.org`,
        passwordHash,
        fullName: 'Almacenista A',
        department: 'Almacen',
        isActive: true,
      },
    });
    const userB = await prisma.user.create({
      data: {
        username: `exp_user_b_${runId}`,
        email: `exp_user_b_${runId}@idi.org`,
        passwordHash,
        fullName: 'Almacenista B',
        department: 'Almacen',
        isActive: true,
      },
    });
    createdUserIds.push(userA.id, userB.id);

    userAToken = signUserToken({
      id: userA.id,
      username: userA.username,
      email: userA.email,
      department: userA.department,
      roles: ['ALMACENISTA'],
    });
    userBToken = signUserToken({
      id: userB.id,
      username: userB.username,
      email: userB.email,
      department: userB.department,
      roles: ['ALMACENISTA'],
    });

    // Crear catálogo mínimo con payloads de CSV Formula Injection
    const existingUnit = await prisma.unit.findFirst();
    if (!existingUnit) {
      throw new Error('No hay Unit en PostgreSQL');
    }
    testUnitId = existingUnit.id;

    const category = await prisma.category.create({
      data: {
        code: `EXPCAT-${runId}`,
        name: `+FormulaCat_${runId}`,
      },
    });
    testCategoryId = category.id;

    const location = await prisma.location.create({
      data: {
        name: `@LocInject_${runId}`,
        type: 'ALMACEN_GENERAL',
      },
    });
    testLocationId = location.id;

    const product = await prisma.product.create({
      data: {
        sku: `=SKU_${runId}`,
        name: `=CMD|' /C calc'!A0 "Quoted" ${runId}`,
        categoryId: testCategoryId,
        baseUnitId: testUnitId,
      },
    });
    testProductId = product.id;

    const batch = await prisma.stockBatch.create({
      data: {
        productId: testProductId,
        locationId: testLocationId,
        lotNumber: `-LOT_${runId}`,
        currentQuantity: 15,
        costPrice: 12.5,
        status: 'DISPONIBLE',
      },
    });
    testBatchId = batch.id;

    const movement = await prisma.stockMovement.create({
      data: {
        referenceNumber: `=REF_${runId}`,
        type: 'ENTRADA_COMPRA',
        destinationLocationId: testLocationId,
        notes: `@SUM(1+1)*cmd|' /C calc'!A0\r\nLinea2`,
        createdById: adminUserId,
        createdAt: endOfDayTimestamp,
        productId: testProductId,
        items: {
          create: {
            batchId: testBatchId,
            quantity: 15,
            unitCost: 12.5,
          },
        },
      },
    });
    testMovementId = movement.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await stopExportQueue();
    if (testMovementId) {
      await prisma.stockMovementItem.deleteMany({
        where: { stockMovementId: testMovementId },
      });
      await prisma.stockMovement.deleteMany({ where: { id: testMovementId } });
    }
    if (testBatchId) {
      await prisma.stockBatch.deleteMany({ where: { id: testBatchId } });
    }
    if (testProductId) {
      await prisma.product.deleteMany({ where: { id: testProductId } });
    }
    if (testLocationId) {
      await prisma.location.deleteMany({ where: { id: testLocationId } });
    }
    if (testCategoryId) {
      await prisma.category.deleteMany({ where: { id: testCategoryId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await closeRedis();
  });

  // =========================================================================
  // 1. EXPORTACIONES SÍNCRONAS (/inventory-valuation, /kardex)
  // =========================================================================
  describe('1. Exportaciones síncronas (/inventory-valuation, /kardex)', () => {
    it('debe rechazar con 400 VALIDATION_ERROR rangos de fechas invertidos o fechas inválidas en /kardex', async () => {
      const inverted = await request(app)
        .get('/api/exports/kardex?startDate=2026-05-10&endDate=2026-05-01')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(inverted.status).toBe(400);
      expect(inverted.body.status).toBe('VALIDATION_ERROR');

      const badDate = await request(app)
        .get('/api/exports/kardex?startDate=not-a-date')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badDate.status).toBe(400);
      expect(badDate.body.status).toBe('VALIDATION_ERROR');
    });

    it('debe incluir movimientos al final del día (endDate inclusive hasta 23:59:59.999Z) en /kardex', async () => {
      const res = await request(app)
        .get(
          `/api/exports/kardex?startDate=${targetDateStr}&endDate=${targetDateStr}&productId=${testProductId.toString()}`
        )
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.text).toContain(`REF_${runId}`);
    });

    it('debe rechazar filtros malformados con 400 VALIDATION_ERROR en /inventory-valuation y /kardex', async () => {
      const badValuation = await Promise.all([
        request(app)
          .get('/api/exports/inventory-valuation?productId=abc')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/exports/inventory-valuation?categoryId=-1')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/exports/inventory-valuation?locationId=0')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);
      for (const r of badValuation) {
        expect(r.status).toBe(400);
        expect(r.body.status).toBe('VALIDATION_ERROR');
      }

      const badKardex = await Promise.all([
        request(app)
          .get('/api/exports/kardex?productId=abc')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/exports/kardex?locationId=-5')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);
      for (const r of badKardex) {
        expect(r.status).toBe(400);
        expect(r.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('debe devolver CSV válido solo con encabezados cuando los filtros no producen resultados', async () => {
      const emptyVal = await request(app)
        .get('/api/exports/inventory-valuation?productId=999999999')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(emptyVal.status).toBe(200);
      expect(emptyVal.headers['content-type']).toContain('text/csv');
      const valLines = emptyVal.text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
      expect(valLines.length).toBe(1);
      expect(valLines[0]).toContain('SKU;Producto;Categoria');

      const emptyKardex = await request(app)
        .get('/api/exports/kardex?startDate=2099-01-01&endDate=2099-01-02')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(emptyKardex.status).toBe(200);
      expect(emptyKardex.headers['content-type']).toContain('text/csv');
      const kardexLines = emptyKardex.text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
      expect(kardexLines.length).toBe(1);
      expect(kardexLines[0]).toContain('Referencia;Tipo de Movimiento;Fecha');
    });

    it('debe neutralizar payloads de CSV Formula Injection (=, +, -, @) y escapar comillas/saltos de línea', async () => {
      const valRes = await request(app)
        .get(`/api/exports/inventory-valuation?productId=${testProductId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(valRes.status).toBe(200);

      const valLines = valRes.text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
      expect(valLines.length).toBe(2);
      const valRow = valLines[1];
      // Cada celda peligrosa debe estar prefijada con apóstrofe ' dentro de comillas
      expect(valRow).toContain(`"'=SKU_${runId}"`);
      expect(valRow).toContain(`"'=CMD|' /C calc'!A0 ""Quoted"" ${runId}"`);
      expect(valRow).toContain(`"'+FormulaCat_${runId}"`);
      expect(valRow).toContain(`"'-LOT_${runId}"`);
      expect(valRow).toContain(`"'@LocInject_${runId}"`);

      const kardexRes = await request(app)
        .get(`/api/exports/kardex?productId=${testProductId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(kardexRes.status).toBe(200);

      const kardexLines = kardexRes.text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
      expect(kardexLines.length).toBe(2);
      const kardexRow = kardexLines[1];
      expect(kardexRow).toContain(`"'=REF_${runId}"`);
      expect(kardexRow).toContain(`"'=SKU_${runId}"`);
      expect(kardexRow).toContain(`"'@SUM(1+1)*cmd|' /C calc'!A0`);
      // No debe romper la fila en múltiples líneas por el \r\n en notes
      expect(kardexLines.length).toBe(2);
    });
  });

  // =========================================================================
  // 2. CICLO DE VIDA DE JOBS BULLMQ (/jobs, /jobs/:jobId, /jobs/:jobId/download)
  // =========================================================================
  describe('2. Ciclo de vida de Jobs BullMQ', () => {
    it('debe rechazar con 409 CONFLICT la descarga de un job aún en estado waiting/active', async () => {
      let releaseExport!: () => void;
      const blocker = new Promise<void>((resolve) => {
        releaseExport = resolve;
      });

      const original = ExportService.exportInventoryValuationCSV.bind(ExportService);
      vi.spyOn(ExportService, 'exportInventoryValuationCSV').mockImplementation(
        async (filters) => {
          await blocker;
          return original(filters);
        }
      );

      try {
        const createRes = await request(app)
          .post('/api/exports/jobs')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ type: 'inventory-valuation' });
        expect(createRes.status).toBe(202);
        const jobId = createRes.body.data.jobId as string;

        const prematureDownload = await request(app)
          .get(`/api/exports/jobs/${jobId}/download`)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(prematureDownload.status).toBe(409);
        expect(prematureDownload.body.status).toBe('CONFLICT');
      } finally {
        releaseExport();
      }
    });

    it('debe manejar jobs en estado failed sin filtrar stack traces ni errores crudos de Prisma/Redis', async () => {
      vi.spyOn(ExportService, 'exportKardexCSV').mockRejectedValue(
        new Error(
          'PrismaClientKnownRequestError: SELECT * FROM users WHERE password_hash = "super_secret_leak"'
        )
      );

      const createRes = await request(app)
        .post('/api/exports/jobs')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'kardex' });
      expect(createRes.status).toBe(202);
      const jobId = createRes.body.data.jobId as string;

      const terminal = await waitForJobTerminalStatus(jobId, adminToken);
      expect(terminal.status).toBe('failed');
      const errorMsg = String(terminal.body?.data?.error ?? '');
      expect(errorMsg.length).toBeGreaterThan(0);
      expect(errorMsg).not.toContain('PrismaClient');
      expect(errorMsg).not.toContain('SELECT *');
      expect(errorMsg).not.toContain('super_secret_leak');

      const downloadFailed = await request(app)
        .get(`/api/exports/jobs/${jobId}/download`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(downloadFailed.status).toBe(409);
      expect(JSON.stringify(downloadFailed.body)).not.toContain('super_secret_leak');
    });

    it('debe devolver 404 NOT_FOUND para un job inexistente o cuyo resultado ya expiró/fue eliminado', async () => {
      const missingStatus = await request(app)
        .get('/api/exports/jobs/999999999')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(missingStatus.status).toBe(404);
      expect(missingStatus.body.status).toBe('NOT_FOUND');

      const missingDownload = await request(app)
        .get('/api/exports/jobs/999999999/download')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(missingDownload.status).toBe(404);
      expect(missingDownload.body.status).toBe('NOT_FOUND');

      // Crear un job válido, esperar a que complete y borrar su resultado en Redis
      const createRes = await request(app)
        .post('/api/exports/jobs')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'inventory-valuation' });
      expect(createRes.status).toBe(202);
      const jobId = createRes.body.data.jobId as string;

      const terminal = await waitForJobTerminalStatus(jobId, adminToken);
      expect(terminal.status).toBe('completed');

      if (isRedisReady() && !jobId.startsWith('fallback-')) {
        await CacheService.del(`export:result:${jobId}`);
        const expiredDownload = await request(app)
          .get(`/api/exports/jobs/${jobId}/download`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(expiredDownload.status).toBe(404);
        expect(expiredDownload.body.status).toBe('NOT_FOUND');
      }
    });
  });

  // =========================================================================
  // 3. AISLAMIENTO ENTRE USUARIOS (IDOR) Y RBAC
  // =========================================================================
  describe('3. Aislamiento entre usuarios (IDOR) y RBAC', () => {
    it('debe rechazar con 401 todos los endpoints de /api/exports sin autenticación', async () => {
      const responses = await Promise.all([
        request(app).get('/api/exports/inventory-valuation'),
        request(app).get('/api/exports/kardex'),
        request(app).post('/api/exports/jobs').send({ type: 'inventory-valuation' }),
        request(app).get('/api/exports/jobs/123'),
        request(app).get('/api/exports/jobs/123/download'),
      ]);
      for (const r of responses) {
        expect(r.status).toBe(401);
      }
    });

    it('debe bloquear con 403 a roles no autorizados (BIOANALISTA) y bloquear Kardex a COMPRAS', async () => {
      const bioToken = getAuthTokenForRoles(['BIOANALISTA']);
      const bioResponses = await Promise.all([
        request(app)
          .get('/api/exports/inventory-valuation')
          .set('Authorization', `Bearer ${bioToken}`),
        request(app)
          .get('/api/exports/kardex')
          .set('Authorization', `Bearer ${bioToken}`),
        request(app)
          .post('/api/exports/jobs')
          .set('Authorization', `Bearer ${bioToken}`)
          .send({ type: 'inventory-valuation' }),
        request(app)
          .get('/api/exports/jobs/123')
          .set('Authorization', `Bearer ${bioToken}`),
        request(app)
          .get('/api/exports/jobs/123/download')
          .set('Authorization', `Bearer ${bioToken}`),
      ]);
      for (const r of bioResponses) {
        expect(r.status).toBe(403);
        expect(r.body.status).toBe('FORBIDDEN');
      }

      const comprasToken = getAuthTokenForRoles(['COMPRAS']);
      const comprasKardexSync = await request(app)
        .get('/api/exports/kardex')
        .set('Authorization', `Bearer ${comprasToken}`);
      expect(comprasKardexSync.status).toBe(403);

      const comprasKardexJob = await request(app)
        .post('/api/exports/jobs')
        .set('Authorization', `Bearer ${comprasToken}`)
        .send({ type: 'kardex' });
      expect(comprasKardexJob.status).toBe(403);
    });

    it('debe impedir IDOR: usuario B no puede consultar ni descargar un job creado por usuario A', async () => {
      const createRes = await request(app)
        .post('/api/exports/jobs')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ type: 'inventory-valuation' });
      expect(createRes.status).toBe(202);
      const jobId = createRes.body.data.jobId as string;

      const terminal = await waitForJobTerminalStatus(jobId, userAToken);
      expect(terminal.status).toBe('completed');

      // Usuario B intenta consultar y descargar -> 403 FORBIDDEN
      const idorStatus = await request(app)
        .get(`/api/exports/jobs/${jobId}`)
        .set('Authorization', `Bearer ${userBToken}`);
      expect(idorStatus.status).toBe(403);
      expect(idorStatus.body.status).toBe('FORBIDDEN');

      const idorDownload = await request(app)
        .get(`/api/exports/jobs/${jobId}/download`)
        .set('Authorization', `Bearer ${userBToken}`);
      expect(idorDownload.status).toBe(403);
      expect(idorDownload.body.status).toBe('FORBIDDEN');

      // Usuario A (propietario) sí puede descargar -> 200
      const ownerDownload = await request(app)
        .get(`/api/exports/jobs/${jobId}/download`)
        .set('Authorization', `Bearer ${userAToken}`);
      expect(ownerDownload.status).toBe(200);
      expect(ownerDownload.headers['content-type']).toContain('text/csv');
    });
  });

  // =========================================================================
  // 4. CONCURRENCIA Y SATURACIÓN DE COLA
  // =========================================================================
  describe('4. Concurrencia y saturación de cola', () => {
    it('debe procesar 6 jobs simultáneos (Promise.all) sin colisiones de ID ni corrupción de resultados', async () => {
      const payloads = [
        { type: 'inventory-valuation' },
        { type: 'inventory-valuation' },
        { type: 'kardex' },
        { type: 'inventory-valuation' },
        { type: 'kardex' },
        { type: 'inventory-valuation' },
      ];

      const createResponses = await Promise.all(
        payloads.map((body) =>
          request(app)
            .post('/api/exports/jobs')
            .set('Authorization', `Bearer ${adminToken}`)
            .send(body)
        )
      );

      for (const r of createResponses) {
        expect(r.status).toBe(202);
      }

      const jobIds = createResponses.map((r) => r.body.data.jobId as string);
      expect(new Set(jobIds).size).toBe(payloads.length);

      const terminals = await Promise.all(
        jobIds.map((id) => waitForJobTerminalStatus(id, adminToken, 12000))
      );
      for (const t of terminals) {
        expect(t.status).toBe('completed');
      }

      const downloads = await Promise.all(
        jobIds.map((id) =>
          request(app)
            .get(`/api/exports/jobs/${id}/download`)
            .set('Authorization', `Bearer ${adminToken}`)
        )
      );
      downloads.forEach((d, idx) => {
        expect(d.status).toBe(200);
        expect(d.headers['content-type']).toContain('text/csv');
        if (payloads[idx].type === 'inventory-valuation') {
          expect(d.text).toContain('SKU;Producto;Categoria');
        } else {
          expect(d.text).toContain('Referencia;Tipo de Movimiento;Fecha');
        }
      });
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA
  // =========================================================================
  describe('5. Validación estricta (Zod .strict())', () => {
    it('debe rechazar jobIds malformados con 400 VALIDATION_ERROR en GET /jobs/:jobId y /download', async () => {
      const badIds = ['job with spaces', 'job;DROP', 'job$invalid', 'a'.repeat(129)];

      for (const badId of badIds) {
        const encoded = encodeURIComponent(badId);
        const statusRes = await request(app)
          .get(`/api/exports/jobs/${encoded}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(statusRes.status, `GET /jobs/${badId}`).toBe(400);
        expect(statusRes.body.status).toBe('VALIDATION_ERROR');

        const dlRes = await request(app)
          .get(`/api/exports/jobs/${encoded}/download`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(dlRes.status, `GET /jobs/${badId}/download`).toBe(400);
        expect(dlRes.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('debe rechazar tipos inválidos y campos extra en POST /api/exports/jobs y query params extra en endpoints síncronos', async () => {
      const invalidType = await request(app)
        .post('/api/exports/jobs')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'invalid-export-type' });
      expect(invalidType.status).toBe(400);
      expect(invalidType.body.status).toBe('VALIDATION_ERROR');

      const extraBody = await request(app)
        .post('/api/exports/jobs')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: 'inventory-valuation',
          requestedById: 1,
          extraField: 'hack',
        });
      expect(extraBody.status).toBe(400);
      expect(extraBody.body.status).toBe('VALIDATION_ERROR');

      const extraQueryVal = await request(app)
        .get('/api/exports/inventory-valuation?unknownParam=123')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(extraQueryVal.status).toBe(400);
      expect(extraQueryVal.body.status).toBe('VALIDATION_ERROR');

      const extraQueryKardex = await request(app)
        .get('/api/exports/kardex?unknownParam=123')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(extraQueryKardex.status).toBe(400);
      expect(extraQueryKardex.body.status).toBe('VALIDATION_ERROR');
    });
  });
});
