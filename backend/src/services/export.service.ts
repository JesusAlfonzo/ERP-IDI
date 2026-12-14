import { prisma } from '../config/prisma.js';
import type { Prisma } from '@prisma/client';
import {
  parseExportDate,
  type ExportFiltersDTO,
} from '../schemas/export.schema.js';

const FORMULA_INJECTION_REGEX = /^[=+\-@\t\r]/;

/**
 * Escapa y neutraliza una celda de texto para CSV:
 * - Reemplaza saltos de línea para mantener 1 registro = 1 fila
 * - Prefija con apóstrofe simple (') valores que inicien con =, +, -, @, \t o \r (OWASP CSV Formula Injection)
 * - Escapa comillas dobles (" -> "")
 */
export function escapeCsvCell(value: string | null | undefined): string {
  const singleLine = String(value ?? '').replace(/\r\n|\r|\n/g, ' ');
  const neutralized = FORMULA_INJECTION_REGEX.test(singleLine)
    ? `'${singleLine}`
    : singleLine;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export class ExportService {
  /**
   * Genera el CSV de valorización de inventario actual por lote
   */
  static async exportInventoryValuationCSV(
    filters?: Pick<ExportFiltersDTO, 'productId' | 'categoryId' | 'locationId'>
  ): Promise<string> {
    const where: Prisma.StockBatchWhereInput = {
      currentQuantity: { gt: 0 },
    };

    if (filters?.productId) {
      where.productId = BigInt(filters.productId);
    }
    if (filters?.locationId !== undefined) {
      where.locationId = filters.locationId;
    }
    if (filters?.categoryId !== undefined) {
      where.product = { categoryId: filters.categoryId };
    }

    const batches = await prisma.stockBatch.findMany({
      where,
      include: {
        product: {
          include: {
            category: true,
            baseUnit: true,
          },
        },
        location: true,
      },
      orderBy: { product: { name: 'asc' } },
    });

    const headers = [
      'SKU',
      'Producto',
      'Categoria',
      'Lote',
      'Ubicacion',
      'Cantidad Actual',
      'Unidad',
      'Costo Unitario (USD)',
      'Valor Total (USD)',
      'Estado',
      'Fecha Vencimiento',
    ];

    const rows = batches.map((b) => {
      const qty = Number(b.currentQuantity);
      const cost = Number(b.costPrice);
      const total = qty * cost;
      const expDate = b.expirationDate
        ? new Date(b.expirationDate).toISOString().split('T')[0]
        : 'N/A';

      return [
        escapeCsvCell(b.product.sku),
        escapeCsvCell(b.product.name),
        escapeCsvCell(b.product.category.name),
        escapeCsvCell(b.lotNumber),
        escapeCsvCell(b.location?.name ?? 'Sin asignar'),
        qty,
        escapeCsvCell(b.product.baseUnit.abbreviation),
        cost.toFixed(4),
        total.toFixed(2),
        escapeCsvCell(b.status),
        escapeCsvCell(expDate),
      ].join(';');
    });

    return '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
  }

  /**
   * Genera el CSV del Kardex / Historial de movimientos
   */
  static async exportKardexCSV(
    filters?: Pick<
      ExportFiltersDTO,
      'startDate' | 'endDate' | 'productId' | 'locationId'
    >
  ): Promise<string> {
    const where: Prisma.StockMovementWhereInput = {};

    if (filters?.startDate || filters?.endDate) {
      const createdAtFilter: Prisma.DateTimeFilter = {};
      if (filters.startDate) {
        const start = parseExportDate(filters.startDate, false);
        if (start) createdAtFilter.gte = start;
      }
      if (filters.endDate) {
        const end = parseExportDate(filters.endDate, true);
        if (end) createdAtFilter.lte = end;
      }
      where.createdAt = createdAtFilter;
    }

    const andConditions: Prisma.StockMovementWhereInput[] = [];

    if (filters?.locationId !== undefined) {
      andConditions.push({
        OR: [
          { originLocationId: filters.locationId },
          { destinationLocationId: filters.locationId },
        ],
      });
    }

    if (filters?.productId) {
      const pid = BigInt(filters.productId);
      andConditions.push({
        OR: [
          { productId: pid },
          { items: { some: { batch: { productId: pid } } } },
        ],
      });
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const movements = await prisma.stockMovement.findMany({
      where,
      include: {
        createdBy: { select: { fullName: true, username: true } },
        items: {
          include: {
            batch: {
              include: {
                product: { select: { sku: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const headers = [
      'Referencia',
      'Tipo de Movimiento',
      'Fecha',
      'Responsable',
      'SKU',
      'Producto',
      'Lote',
      'Cantidad',
      'Costo Unitario (USD)',
      'Notas',
    ];

    const rows: string[] = [];
    const filterProductId = filters?.productId ? BigInt(filters.productId) : null;

    for (const mov of movements) {
      const date = new Date(mov.createdAt)
        .toISOString()
        .replace('T', ' ')
        .substring(0, 19);
      const user = mov.createdBy
        ? `${mov.createdBy.fullName} (${mov.createdBy.username})`
        : 'Sistema';

      for (const item of mov.items) {
        if (
          filterProductId !== null &&
          item.batch &&
          item.batch.productId !== filterProductId
        ) {
          continue;
        }
        rows.push(
          [
            escapeCsvCell(mov.referenceNumber),
            escapeCsvCell(mov.type),
            escapeCsvCell(date),
            escapeCsvCell(user),
            escapeCsvCell(item.batch?.product?.sku ?? 'N/A'),
            escapeCsvCell(item.batch?.product?.name ?? 'Registro Financiero'),
            escapeCsvCell(item.batch?.lotNumber ?? 'N/A'),
            Number(item.quantity),
            Number(item.unitCost ?? 0).toFixed(4),
            escapeCsvCell(mov.notes ?? ''),
          ].join(';')
        );
      }
    }

    return '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
  }
}
