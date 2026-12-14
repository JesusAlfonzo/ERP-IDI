import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { initRedis, closeRedis } from '../src/config/redis.js';
import { getAdminAuthToken, getAuthTokenForRoles } from './setup.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

describe('Adversarial Security & Financial Accuracy Suite: /api/reports', () => {
  const runId = Date.now();

  let adminToken = '';
  let adminUserId = 0;

  let areaAUserToken = '';
  let areaAUserId = 0;

  let areaAId = 0;
  let areaBId = 0;
  let examA1Id = 0;
  let examA2Id = 0;
  let examB1Id = 0;

  let runZeroPatientsId = 0;
  let runDecimal1Id = 0;
  let runDecimal2Id = 0;
  let runAreaBId = 0;

  let categoryId = 0;
  let locationId = 0;
  let productId = 0n;
  let batchManualId = 0n;
  let batchPartialOrderId = 0n;
  let unitForAuditId = 0n;

  let orderId = 0n;
  let movPartial1Id = 0n;
  let movPartial2Id = 0n;

  let researchProjectId = 0;
  let researchTrialId = 0;
  let researchAuditLogId = 0n;

  // Fechas históricas aisladas para pruebas de precisión y fin de día
  const windowDate = '2024-03-15';
  const windowStart = new Date('2024-03-15T08:00:00.000Z');
  const windowEndLate = new Date('2024-03-15T23:30:00.000Z');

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
        jti: `rep-adv-${runId}-${user.id}-${Math.random()}`,
        iatMs: Date.now(),
      },
      JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' }
    );
  }

  beforeAll(async () => {
    await initRedis();
    adminToken = getAdminAuthToken();
    const decoded = jwt.decode(adminToken) as { id: number };
    adminUserId = decoded.id;

    // 1. Áreas A y B
    const areaA = await prisma.labArea.create({
      data: {
        code: `REP-ADV-A-${runId}`,
        name: `Área Reporte A ${runId}`,
        isActive: true,
      },
    });
    areaAId = areaA.id;

    const areaB = await prisma.labArea.create({
      data: {
        code: `REP-ADV-B-${runId}`,
        name: `Área Reporte B ${runId}`,
        isActive: true,
      },
    });
    areaBId = areaB.id;

    // 2. Usuario de laboratorio restringido exclusivamente al Área A
    const passwordHash = await bcrypt.hash('ReportAdvPass#123', 10);
    const areaAUser = await prisma.user.create({
      data: {
        username: `rep_area_a_${runId}`,
        email: `rep_area_a_${runId}@idi.org`,
        passwordHash,
        fullName: 'Operador Área A',
        department: 'Laboratorio',
        isActive: true,
      },
    });
    areaAUserId = areaAUser.id;
    await prisma.userLabArea.create({
      data: { userId: areaAUserId, labAreaId: areaAId },
    });
    areaAUserToken = signUserToken({
      id: areaAUser.id,
      username: areaAUser.username,
      email: areaAUser.email,
      department: areaAUser.department,
      roles: ['LABORATORIO'],
    });

    // 3. Exámenes en Área A y Área B
    const examA1 = await prisma.labExam.create({
      data: {
        code: `EX-A1-${runId}`,
        name: `Examen Cero Pacientes ${runId}`,
        areaId: areaAId,
      },
    });
    examA1Id = examA1.id;

    const examA2 = await prisma.labExam.create({
      data: {
        code: `EX-A2-${runId}`,
        name: `Examen Decimal A2 ${runId}`,
        areaId: areaAId,
      },
    });
    examA2Id = examA2.id;

    const examB1 = await prisma.labExam.create({
      data: {
        code: `EX-B1-${runId}`,
        name: `Examen Área B ${runId}`,
        areaId: areaBId,
      },
    });
    examB1Id = examB1.id;

    // 4. Corridas cerradas en 2024-03-15 (incluyendo 23:30:00.000Z para probar endDate inclusive)
    // 4a. Corrida con 0 pacientes pero costo > 0 (división por cero)
    const runZero = await prisma.labWeeklyRun.create({
      data: {
        code: `RUN-ZERO-${runId}`,
        labAreaId: areaAId,
        labExamId: examA1Id,
        bioanalystId: adminUserId,
        weekStartDate: windowStart,
        weekEndDate: windowEndLate,
        status: 'CLOSED_RECONCILED',
        totalValidPatientExams: 0,
        totalRunCost: 25.5,
        effectiveCostPerExam: 0,
      },
    });
    runZeroPatientsId = runZero.id;

    // 4b. Dos corridas en Área A con decimales extremos (33.3333 + 16.6667 = 50.0000)
    const runDec1 = await prisma.labWeeklyRun.create({
      data: {
        code: `RUN-DEC1-${runId}`,
        labAreaId: areaAId,
        labExamId: examA2Id,
        bioanalystId: adminUserId,
        weekStartDate: windowStart,
        weekEndDate: windowEndLate,
        status: 'CLOSED_RECONCILED',
        totalValidPatientExams: 3,
        totalRunCost: 33.3333,
        effectiveCostPerExam: 11.1111,
      },
    });
    runDecimal1Id = runDec1.id;

    const runDec2 = await prisma.labWeeklyRun.create({
      data: {
        code: `RUN-DEC2-${runId}`,
        labAreaId: areaAId,
        labExamId: examA2Id,
        bioanalystId: adminUserId,
        weekStartDate: windowStart,
        weekEndDate: windowEndLate,
        status: 'CLOSED_RECONCILED',
        totalValidPatientExams: 2,
        totalRunCost: 16.6667,
        effectiveCostPerExam: 8.3334,
      },
    });
    runDecimal2Id = runDec2.id;

    // 4c. Corrida en Área B (costo 100.0000)
    const runB = await prisma.labWeeklyRun.create({
      data: {
        code: `RUN-B-${runId}`,
        labAreaId: areaBId,
        labExamId: examB1Id,
        bioanalystId: adminUserId,
        weekStartDate: windowStart,
        weekEndDate: windowEndLate,
        status: 'CLOSED_RECONCILED',
        totalValidPatientExams: 10,
        totalRunCost: 100.0,
        effectiveCostPerExam: 10.0,
      },
    });
    runAreaBId = runB.id;

    // 5. Catálogo, lotes y orden con recepciones parciales para trazabilidad 4 fases
    const existingUnit = await prisma.unit.findFirst();
    if (!existingUnit) throw new Error('No hay Unit en PostgreSQL');

    const cat = await prisma.category.create({
      data: { code: `REPCAT-${runId}`, name: `Cat Reporte ${runId}` },
    });
    categoryId = cat.id;

    const loc = await prisma.location.create({
      data: { name: `Loc Reporte ${runId}`, type: 'ALMACEN_GENERAL' },
    });
    locationId = loc.id;

    const prod = await prisma.product.create({
      data: {
        sku: `REP-SKU-${runId}`,
        name: `Reactivo Trazabilidad ${runId}`,
        categoryId,
        baseUnitId: existingUnit.id,
      },
    });
    productId = prod.id;

    // 5a. Lote manual sin orden de compra ni despacho a laboratorio (cadena incompleta)
    const batchManual = await prisma.stockBatch.create({
      data: {
        productId,
        locationId,
        lotNumber: `LOT-MANUAL-${runId}`,
        currentQuantity: 10,
        costPrice: 5.0,
        status: 'DISPONIBLE',
        origin: 'AJUSTE_MANUAL',
      },
    });
    batchManualId = batchManual.id;

    // 5b. Lote con 1 orden de compra recibida en 2 entregas parciales + 1 factura + 1 pago
    const batchPartial = await prisma.stockBatch.create({
      data: {
        productId,
        locationId,
        lotNumber: `LOT-PARTIAL-${runId}`,
        currentQuantity: 20,
        costPrice: 12.5,
        status: 'DISPONIBLE',
      },
    });
    batchPartialOrderId = batchPartial.id;

    const existingCurrency = await prisma.currency.findFirst();
    if (!existingCurrency) throw new Error('No hay Currency en PostgreSQL');

    const order = await prisma.order.create({
      data: {
        orderNumber: `OC-REP-${runId}`,
        currency: existingCurrency.code,
        currencyId: existingCurrency.id,
        exchangeRate: 1,
        status: 'COMPLETADA',
        subtotal: 250,
        taxTotal: 0,
        total: 250,
        createdById: adminUserId,
        invoices: {
          create: {
            invoiceNumber: `FAC-REP-${runId}`,
            invoiceDate: windowStart,
            taxAmount: 0,
            totalAmount: 250,
          },
        },
        payments: {
          create: {
            method: 'TRANSFERENCIA',
            currencyId: existingCurrency.id,
            transactionCurrency: existingCurrency.code,
            amount: 250,
            amountPaid: 250,
            paymentDate: windowStart,
            registeredById: adminUserId,
          },
        },
      },
    });
    orderId = order.id;

    const mov1 = await prisma.stockMovement.create({
      data: {
        referenceNumber: `MOV-P1-${runId}`,
        type: 'ENTRADA_COMPRA',
        orderId,
        destinationLocationId: locationId,
        createdById: adminUserId,
        productId,
        items: {
          create: {
            batchId: batchPartialOrderId,
            quantity: 8,
            unitCost: 12.5,
          },
        },
      },
    });
    movPartial1Id = mov1.id;

    const mov2 = await prisma.stockMovement.create({
      data: {
        referenceNumber: `MOV-P2-${runId}`,
        type: 'ENTRADA_COMPRA',
        orderId,
        destinationLocationId: locationId,
        createdById: adminUserId,
        productId,
        items: {
          create: {
            batchId: batchPartialOrderId,
            quantity: 12,
            unitCost: 12.5,
          },
        },
      },
    });
    movPartial2Id = mov2.id;

    // 6. Consumo de investigación atribuido EXCLUSIVAMENTE al Área A (a las 23:30:00.000Z)
    const labUnit = await prisma.labReagentUnit.create({
      data: {
        unitCode: `UNIT-REP-${runId}`,
        productId,
        batchId: batchPartialOrderId,
        assignedLabAreaId: areaAId,
        initialVolume: 100,
        currentVolume: 80,
        initialTheoreticalUses: 100,
        remainingUses: 80,
        consumedUses: 20,
        unitCostPerUse: 1.5,
        status: 'EN_USO',
      },
    });
    unitForAuditId = labUnit.id;

    const rProject = await prisma.researchProject.create({
      data: {
        code: `PROJ-REP-${runId}`,
        title: `Proyecto Reporte ${runId}`,
        type: 'INSTITUTIONAL',
        status: 'ACTIVE',
      },
    });
    researchProjectId = rProject.id;

    const rTrial = await prisma.researchTrial.create({
      data: {
        code: `TRIAL-REP-${runId}`,
        projectId: researchProjectId,
        executedById: adminUserId,
        trialDate: windowEndLate,
        title: `Ensayo Reporte ${runId}`,
        status: 'COMPLETED',
      },
    });
    researchTrialId = rTrial.id;

    const rLog = await prisma.labConsumptionAuditLog.create({
      data: {
        userId: adminUserId,
        labAreaId: areaAId,
        researchTrialId,
        labReagentUnitId: unitForAuditId,
        concept: 'PATIENT',
        usesCount: 10,
        costImpact: 42.125,
        createdAt: windowEndLate,
      },
    });
    researchAuditLogId = rLog.id;
  });

  afterAll(async () => {
    if (researchAuditLogId) {
      await prisma.labConsumptionAuditLog.deleteMany({
        where: { id: researchAuditLogId },
      });
    }
    if (researchTrialId) {
      await prisma.researchTrial.deleteMany({ where: { id: researchTrialId } });
    }
    if (researchProjectId) {
      await prisma.researchProject.deleteMany({ where: { id: researchProjectId } });
    }
    if (unitForAuditId) {
      await prisma.labReagentUnit.deleteMany({ where: { id: unitForAuditId } });
    }
    const movIds = [movPartial1Id, movPartial2Id].filter(Boolean);
    if (movIds.length > 0) {
      await prisma.stockMovementItem.deleteMany({
        where: { stockMovementId: { in: movIds } },
      });
      await prisma.stockMovement.deleteMany({ where: { id: { in: movIds } } });
    }
    if (orderId) {
      await prisma.orderPayment.deleteMany({ where: { orderId } });
      await prisma.orderInvoice.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    const batchIds = [batchManualId, batchPartialOrderId].filter(Boolean);
    if (batchIds.length > 0) {
      await prisma.stockBatch.deleteMany({ where: { id: { in: batchIds } } });
    }
    if (productId) {
      await prisma.product.deleteMany({ where: { id: productId } });
    }
    if (locationId) {
      await prisma.location.deleteMany({ where: { id: locationId } });
    }
    if (categoryId) {
      await prisma.category.deleteMany({ where: { id: categoryId } });
    }
    const runIds = [
      runZeroPatientsId,
      runDecimal1Id,
      runDecimal2Id,
      runAreaBId,
    ].filter(Boolean);
    if (runIds.length > 0) {
      await prisma.labWeeklyRun.deleteMany({ where: { id: { in: runIds } } });
    }
    const examIds = [examA1Id, examA2Id, examB1Id].filter(Boolean);
    if (examIds.length > 0) {
      await prisma.labExam.deleteMany({ where: { id: { in: examIds } } });
    }
    if (areaAUserId) {
      await prisma.userLabArea.deleteMany({ where: { userId: areaAUserId } });
      await prisma.user.deleteMany({ where: { id: areaAUserId } });
    }
    const areaIds = [areaAId, areaBId].filter(Boolean);
    if (areaIds.length > 0) {
      await prisma.labArea.deleteMany({ where: { id: { in: areaIds } } });
    }
    await closeRedis();
  });

  // =========================================================================
  // 1. CÁLCULOS FINANCIEROS, DECIMALES Y DIVISIÓN POR CERO
  // =========================================================================
  describe('1. Cálculos financieros, decimales y división por cero', () => {
    it('debe evitar división por cero (sin NaN/Infinity) cuando una corrida cerrada tiene 0 pacientes válidos', async () => {
      const res = await request(app)
        .get(
          `/api/reports/financial/by-exam?examId=${examA1Id}&startDate=${windowDate}&endDate=${windowDate}`
        )
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(data.exams.length).toBe(1);
      expect(data.exams[0].examId).toBe(examA1Id);
      expect(data.exams[0].totalValidPatientExams).toBe(0);
      expect(data.exams[0].totalRunCost).toBe(25.5);
      expect(Number.isFinite(data.exams[0].effectiveCostPerExam)).toBe(true);
      expect(data.exams[0].effectiveCostPerExam).toBe(0);
      expect(Number.isFinite(data.summary.overallAverageCostPerExam)).toBe(true);
      expect(data.summary.overallAverageCostPerExam).toBe(0);
    });

    it('debe cuadrar el detalle por examen con el consolidado por área sin duplicar gasto de investigación entre áreas', async () => {
      const byExamAreaA = await request(app)
        .get(
          `/api/reports/financial/by-exam?labAreaId=${areaAId}&startDate=${windowDate}&endDate=${windowDate}`
        )
        .set('Authorization', `Bearer ${adminToken}`);
      expect(byExamAreaA.status).toBe(200);
      // Área A tiene examA1 (25.5) + examA2 (33.3333 + 16.6667 = 50.0) = 75.5 exactos
      expect(byExamAreaA.body.data.exams.length).toBe(2);
      expect(byExamAreaA.body.data.summary.grandTotalCost).toBe(75.5);

      const byAreaAll = await request(app)
        .get(
          `/api/reports/financial/by-area?startDate=${windowDate}&endDate=${windowDate}`
        )
        .set('Authorization', `Bearer ${adminToken}`);
      expect(byAreaAll.status).toBe(200);

      const areaAEntry = byAreaAll.body.data.areas.find(
        (a: any) => a.areaId === areaAId
      );
      const areaBEntry = byAreaAll.body.data.areas.find(
        (a: any) => a.areaId === areaBId
      );

      expect(areaAEntry).toBeDefined();
      expect(areaBEntry).toBeDefined();

      // Cuadre exacto detalle vs consolidado en Área A
      expect(areaAEntry.clinical.totalCost).toBe(75.5);
      // Gasto de investigación (42.125) pertenece SOLO al Área A, nunca debe aparecer en Área B
      expect(areaAEntry.research.consumedMaterialsValueUsd).toBe(42.125);
      expect(areaBEntry.research.consumedMaterialsValueUsd).toBe(0);
      expect(areaAEntry.totalOperatingCost).toBe(117.625);
      expect(areaBEntry.clinical.totalCost).toBe(100);
      expect(areaBEntry.totalOperatingCost).toBe(100);
    });

    it('debe devolver estructura limpia con totales en 0 para periodos sin actividad', async () => {
      const emptyExam = await request(app)
        .get('/api/reports/financial/by-exam?startDate=2099-01-01&endDate=2099-01-31')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(emptyExam.status).toBe(200);
      expect(emptyExam.body.data.exams).toEqual([]);
      expect(emptyExam.body.data.summary.grandTotalCost).toBe(0);
      expect(emptyExam.body.data.summary.overallAverageCostPerExam).toBe(0);

      const emptyArea = await request(app)
        .get(
          `/api/reports/financial/by-area?labAreaId=${areaAId}&startDate=2099-01-01&endDate=2099-01-31`
        )
        .set('Authorization', `Bearer ${adminToken}`);
      expect(emptyArea.status).toBe(200);
      expect(emptyArea.body.data.totals.clinicalExpenditure).toBe(0);
      expect(emptyArea.body.data.totals.researchExpenditure).toBe(0);
      expect(emptyArea.body.data.totals.grandTotalExpenditure).toBe(0);
    });
  });

  // =========================================================================
  // 2. INTEGRIDAD DE LA TRAZABILIDAD 4 FASES
  // =========================================================================
  describe('2. Integridad de la trazabilidad 4 fases', () => {
    it('debe manejar cadenas incompletas (lote sin orden ni despacho a laboratorio) sin errores por null', async () => {
      const res = await request(app)
        .get(`/api/reports/traceability/batch/${batchManualId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const lc = res.body.data.lifecycle;
      expect(lc.phase1_procurement).toEqual([]);
      expect(lc.phase2_warehouseReception.lotNumber).toBe(`LOT-MANUAL-${runId}`);
      expect(lc.phase3_internalRequests).toEqual([]);
      expect(lc.phase4_consumptionAndExecution.units).toEqual([]);
    });

    it('debe consolidar recepciones parciales de una misma orden sin duplicar facturas ni pagos', async () => {
      const res = await request(app)
        .get(`/api/reports/traceability/batch/${batchPartialOrderId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const procurement = res.body.data.lifecycle.phase1_procurement;
      // 1 sola orden consolidada (no 2 filas duplicadas por las 2 recepciones parciales)
      expect(procurement.length).toBe(1);
      expect(procurement[0].orderNumber).toBe(`OC-REP-${runId}`);
      expect(Number(procurement[0].quantityOrdered)).toBe(20); // 8 + 12
      expect(procurement[0].invoices.length).toBe(1);
      expect(procurement[0].payments.length).toBe(1);
    });

    it('debe devolver 404 NOT_FOUND para lote/producto inexistente y 400 VALIDATION_ERROR si faltan criterios', async () => {
      const missingBatch = await request(app)
        .get('/api/reports/traceability/batch/999999999')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(missingBatch.status).toBe(404);
      expect(missingBatch.body.status).toBe('NOT_FOUND');

      const missingLot = await request(app)
        .get('/api/reports/traceability?lotNumber=LOT-INEXISTENTE-99999')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(missingLot.status).toBe(404);
      expect(missingLot.body.status).toBe('NOT_FOUND');

      const noParams = await request(app)
        .get('/api/reports/traceability')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(noParams.status).toBe(400);
      expect(noParams.body.status).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 3. RANGOS DE FECHAS Y FILTROS DE CONSULTA
  // =========================================================================
  describe('3. Rangos de fechas y filtros de consulta', () => {
    it('debe rechazar con 400 VALIDATION_ERROR rangos invertidos, fechas inválidas y parámetros malformados', async () => {
      const badRequests = await Promise.all([
        request(app)
          .get('/api/reports/financial/by-exam?startDate=2026-06-20&endDate=2026-06-10')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/financial/by-area?startDate=2026-06-20&endDate=2026-06-10')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/financial/by-exam?startDate=not-a-date')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/financial/by-exam?examId=-1')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/financial/by-area?labAreaId=abc')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/traceability/batch/abc')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/traceability/product/0')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      for (const r of badRequests) {
        expect(r.status).toBe(400);
        expect(r.body.status).toBe('VALIDATION_ERROR');
      }
    });
  });

  // =========================================================================
  // 4. CONTROL DE ACCESO (RBAC Y AISLAMIENTO POR ÁREA)
  // =========================================================================
  describe('4. Control de acceso (RBAC y aislamiento por área)', () => {
    it('debe rechazar con 401 sin token y con 403 a roles sin privilegios financieros', async () => {
      const noAuth = await Promise.all([
        request(app).get('/api/reports/financial/by-exam'),
        request(app).get('/api/reports/financial/by-area'),
        request(app).get('/api/reports/traceability?lotNumber=X'),
      ]);
      for (const r of noAuth) expect(r.status).toBe(401);

      const solicitanteToken = getAuthTokenForRoles(['SOLICITANTE']);
      const bioToken = getAuthTokenForRoles(['BIOANALISTA']);

      const forbiddenSolicitante = await Promise.all([
        request(app)
          .get('/api/reports/financial/by-exam')
          .set('Authorization', `Bearer ${solicitanteToken}`),
        request(app)
          .get('/api/reports/financial/by-area')
          .set('Authorization', `Bearer ${solicitanteToken}`),
        request(app)
          .get(`/api/reports/traceability/batch/${batchManualId.toString()}`)
          .set('Authorization', `Bearer ${solicitanteToken}`),
      ]);
      for (const r of forbiddenSolicitante) {
        expect(r.status).toBe(403);
        expect(r.body.status).toBe('FORBIDDEN');
      }

      // BIOANALISTA no puede consultar consolidado por área
      const bioArea = await request(app)
        .get('/api/reports/financial/by-area')
        .set('Authorization', `Bearer ${bioToken}`);
      expect(bioArea.status).toBe(403);
    });

    it('debe aislar por área (UserLabArea): usuario restringido al Área A recibe 403 al consultar Área B y solo ve Área A si omite filtro', async () => {
      const forbiddenByArea = await request(app)
        .get(
          `/api/reports/financial/by-area?labAreaId=${areaBId}&startDate=${windowDate}&endDate=${windowDate}`
        )
        .set('Authorization', `Bearer ${areaAUserToken}`);
      expect(forbiddenByArea.status).toBe(403);
      expect(forbiddenByArea.body.status).toBe('FORBIDDEN');

      const forbiddenByExam = await request(app)
        .get(
          `/api/reports/financial/by-exam?labAreaId=${areaBId}&startDate=${windowDate}&endDate=${windowDate}`
        )
        .set('Authorization', `Bearer ${areaAUserToken}`);
      expect(forbiddenByExam.status).toBe(403);
      expect(forbiddenByExam.body.status).toBe('FORBIDDEN');

      // Sin labAreaId: solo devuelve datos del Área A (no Área B)
      const ownAreas = await request(app)
        .get(
          `/api/reports/financial/by-area?startDate=${windowDate}&endDate=${windowDate}`
        )
        .set('Authorization', `Bearer ${areaAUserToken}`);
      expect(ownAreas.status).toBe(200);
      const returnedAreaIds = ownAreas.body.data.areas.map((a: any) => a.areaId);
      expect(returnedAreaIds).toEqual([areaAId]);
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA (.strict()) Y SOLO LECTURA
  // =========================================================================
  describe('5. Validación estricta (.strict()) y solo lectura', () => {
    it('debe rechazar query params desconocidos con 400 VALIDATION_ERROR y bloquear métodos de escritura', async () => {
      const extraQueries = await Promise.all([
        request(app)
          .get('/api/reports/financial/by-exam?unknownParam=1')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/financial/by-area?unknownParam=1')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get(`/api/reports/traceability?lotNumber=LOT-MANUAL-${runId}&extra=1`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .get('/api/reports/dashboard?extra=1')
          .set('Authorization', `Bearer ${adminToken}`),
      ]);
      for (const r of extraQueries) {
        expect(r.status).toBe(400);
        expect(r.body.status).toBe('VALIDATION_ERROR');
      }

      // Solo lectura: POST/PATCH/DELETE no deben existir
      const writeAttempts = await Promise.all([
        request(app)
          .post('/api/reports/financial/by-exam')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .patch('/api/reports/financial/by-area')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({}),
        request(app)
          .delete(`/api/reports/traceability/batch/${batchManualId.toString()}`)
          .set('Authorization', `Bearer ${adminToken}`),
      ]);
      for (const r of writeAttempts) {
        expect(r.status).toBe(404);
      }
    });
  });
});
