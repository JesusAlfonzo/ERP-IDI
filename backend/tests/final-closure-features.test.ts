import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/config/prisma.js';
import {
  BatchStatus,
  IncidentStatus,
  IncidentType,
  QuarantineInstanceType,
  QuarantineResolutionStatus,
  StockMovementType,
} from '@prisma/client';
import { LabService } from '../src/services/lab.service.js';
import { StockAdjustmentService } from '../src/services/stock-adjustment.service.js';
import { ReportService } from '../src/services/report.service.js';

describe('Cierre Final ERP-IDI — Cuarentena Almacén, Vencimiento Condicional y Reporte Tesorería', () => {
  const uniqueSuffix = `FC_${Date.now()}`;
  let adminUserId: number;
  let categoryId: number;
  let unitId: number;
  let locationId: number;

  const createdProductIds: bigint[] = [];
  const createdBatchIds: bigint[] = [];
  const createdIncidentIds: bigint[] = [];
  const createdMovementIds: bigint[] = [];

  beforeAll(async () => {
    const admin = await prisma.user.findFirst({
      where: { isActive: true },
      orderBy: { id: 'asc' },
    });
    if (!admin) throw new Error('No hay usuario activo en la BD para pruebas');
    adminUserId = admin.id;

    const category = await prisma.category.findFirst({ orderBy: { id: 'asc' } });
    const unit = await prisma.unit.findFirst({ orderBy: { id: 'asc' } });
    const location = await prisma.location.findFirst({ orderBy: { id: 'asc' } });
    if (!category || !unit || !location) {
      throw new Error('Faltan maestros base (category/unit/location) para pruebas');
    }
    categoryId = category.id;
    unitId = unit.id;
    locationId = location.id;
  });

  afterAll(async () => {
    if (createdIncidentIds.length > 0) {
      await prisma.batchIncident.deleteMany({
        where: { id: { in: createdIncidentIds } },
      });
    }
    if (createdBatchIds.length > 0) {
      await prisma.stockMovementItem.deleteMany({
        where: { batchId: { in: createdBatchIds } },
      });
    }
    if (createdMovementIds.length > 0) {
      await prisma.stockMovement.deleteMany({
        where: { id: { in: createdMovementIds } },
      });
    }
    if (createdProductIds.length > 0) {
      await prisma.stockMovement.deleteMany({
        where: { productId: { in: createdProductIds } },
      });
      await prisma.stockBatch.deleteMany({
        where: { productId: { in: createdProductIds } },
      });
      await prisma.product.deleteMany({
        where: { id: { in: createdProductIds } },
      });
    }
  });

  it('1. LabService.resolveQuarantine sobre un StockBatch de almacén (WRITTEN_OFF_AS_LOSS) debe descontar stock a 0 y crear DESCARTE_MERMA', async () => {
    const prod = await prisma.product.create({
      data: {
        name: `Insumo Cuarentena ${uniqueSuffix}`,
        sku: `SKU-CUAR-${uniqueSuffix}`,
        categoryId,
        baseUnitId: unitId,
        requiresExpiration: true,
      },
    });
    createdProductIds.push(prod.id);

    const batch = await prisma.stockBatch.create({
      data: {
        productId: prod.id,
        locationId,
        lotNumber: `LOT-CUAR-${uniqueSuffix}`,
        currentQuantity: 15,
        costPrice: 10,
        expirationDate: new Date('2028-12-31T00:00:00.000Z'),
        status: BatchStatus.EN_CUARENTENA,
      },
    });
    createdBatchIds.push(batch.id);

    const incident = await prisma.batchIncident.create({
      data: {
        batchId: batch.id,
        reportedById: adminUserId,
        instanceType: QuarantineInstanceType.WAREHOUSE_BATCH,
        incidentType: IncidentType.FALLA_CONTROL_CALIDAD,
        description: 'Empaque dañado en recepción',
        affectedQuantity: 15,
        status: IncidentStatus.ABIERTA,
        resolutionStatus: QuarantineResolutionStatus.PENDING,
      },
    });
    createdIncidentIds.push(incident.id);

    const res = await LabService.resolveQuarantine({
      incidentId: incident.id,
      resolutionStatus: QuarantineResolutionStatus.WRITTEN_OFF_AS_LOSS,
      resolutionNotes: 'Confirmada pérdida total de lote en almacén',
      resolvedById: adminUserId,
    });

    expect(res.incident.resolutionStatus).toBe(
      QuarantineResolutionStatus.WRITTEN_OFF_AS_LOSS
    );
    expect(res.batch).not.toBeNull();
    expect(Number(res.batch?.currentQuantity)).toBe(0);
    expect(res.batch?.status).toBe(BatchStatus.DEFECTUOSO);

    const movementItems = await prisma.stockMovementItem.findMany({
      where: { batchId: batch.id },
      include: { stockMovement: true },
    });
    expect(movementItems.length).toBe(1);
    expect(Number(movementItems[0].quantity)).toBe(-15);
    expect(movementItems[0].stockMovement.type).toBe(
      StockMovementType.DESCARTE_MERMA
    );
    createdMovementIds.push(movementItems[0].stockMovementId);
  });

  it('2. Vencimiento condicional: permite null en producto no perecedero (engrapadora) y bloquea null en perecedero, conservando reason en notes', async () => {
    const stapler = await prisma.product.create({
      data: {
        name: `Engrapadora Metálica ${uniqueSuffix}`,
        sku: `SKU-NP-${uniqueSuffix}`,
        categoryId,
        baseUnitId: unitId,
        requiresExpiration: false,
        isReagent: false,
      },
    });
    createdProductIds.push(stapler.id);

    const okResult = await StockAdjustmentService.processAdjustment({
      userId: adminUserId,
      type: StockMovementType.AJUSTE_INVENTARIO,
      notes: 'Ajuste manual de inventario',
      items: [
        {
          newBatch: {
            productId: stapler.id,
            lotNumber: `LOT-NP-${uniqueSuffix}`,
            expirationDate: null,
            locationId,
            costPrice: 5,
          },
          action: 'INCREMENTO',
          quantity: 10,
          reason: 'Ingreso inicial de engrapadoras de oficina',
        },
      ],
    });
    createdMovementIds.push(okResult.movement.id);
    createdBatchIds.push(okResult.details[0].batch.id);

    expect(okResult.details[0].batch.expirationDate).toBeNull();
    expect(Number(okResult.details[0].batch.currentQuantity)).toBe(10);
    expect(okResult.movement.notes).toContain(
      'Ingreso inicial de engrapadoras de oficina'
    );

    const perishable = await prisma.product.create({
      data: {
        name: `Reactivo Perecedero ${uniqueSuffix}`,
        sku: `SKU-PER-${uniqueSuffix}`,
        categoryId,
        baseUnitId: unitId,
        requiresExpiration: true,
        isReagent: true,
      },
    });
    createdProductIds.push(perishable.id);

    await expect(
      StockAdjustmentService.processAdjustment({
        userId: adminUserId,
        type: StockMovementType.AJUSTE_INVENTARIO,
        notes: 'Intento sin fecha',
        items: [
          {
            newBatch: {
              productId: perishable.id,
              lotNumber: `LOT-PER-${uniqueSuffix}`,
              expirationDate: null,
              locationId,
              costPrice: 20,
            },
            action: 'INCREMENTO',
            quantity: 5,
            reason: 'Prueba de rechazo perecedero',
          },
        ],
      })
    ).rejects.toThrow(/fecha de vencimiento obligatoria/i);
  });

  it('3. ReportService.generateCustomReport soporta TREASURY_PAYMENTS con las 3 subvistas y KPIs', async () => {
    const report = (await ReportService.generateCustomReport({
      reportType: 'TREASURY_PAYMENTS',
    })) as any;

    expect(report.reportType).toBe('TREASURY_PAYMENTS');
    expect(Array.isArray(report.payments)).toBe(true);
    expect(Array.isArray(report.paymentOrders)).toBe(true);
    expect(Array.isArray(report.bankMovements)).toBe(true);
    expect(report.summary).toBeDefined();
    expect(typeof report.summary.totalPaymentsCount).toBe('number');
    expect(typeof report.summary.paymentOrdersCount).toBe('number');
    expect(typeof report.summary.bankMovementsCount).toBe('number');
    expect(report.summary.totalByCurrency).toHaveProperty('USD');
    expect(report.summary.totalByCurrency).toHaveProperty('VED');
    expect(report.summary.totalByCurrency).toHaveProperty('EUR');
  });
});
