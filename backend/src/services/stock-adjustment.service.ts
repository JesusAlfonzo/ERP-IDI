import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import {
  StockMovementType,
  BatchStatus,
  IncidentType,
  IncidentStatus,
  OrderStatus,
  ReceptionStatus,
  Prisma,
} from '@prisma/client';
import {
  type PaginationParams,
  createPaginatedResponse,
} from '../utils/pagination.js';
import { DashboardService } from './dashboard.service.js';
import { RealtimeService } from './realtime.service.js';

export type AdjustmentAction = 'INCREMENTO' | 'DECREMENTO';

export interface MovementFilterOptions {
  batchId?: bigint | undefined;
  productId?: bigint | undefined;
  orderId?: bigint | undefined;
  search?: string | undefined;
  type?: StockMovementType | undefined;
  types?: StockMovementType[] | undefined;
  startDate?: Date | undefined;
  endDate?: Date | undefined;
}

export interface StockAdjustmentItemDTO {
  batchId?: bigint | undefined;
  newBatch?:
    | {
        productId: bigint;
        lotNumber: string;
        expirationDate?: Date | null | undefined;
        locationId: number;
        costPrice?: number | undefined;
        origin?: string | undefined;
      }
    | undefined;
  action: AdjustmentAction;
  quantity: number;
  reason?: string | null;
}

export interface DirectWasteDTO {
  batchId: bigint;
  quantity: number;
  reason: string;
}

export interface ProcessAdjustmentDTO {
  userId: number;
  type: StockMovementType; // AJUSTE_INVENTARIO o DESCARTE_MERMA
  notes: string;
  items: StockAdjustmentItemDTO[];
}

const MAX_STOCK_DECIMAL = new Prisma.Decimal('9999999999.99');
const MIN_STOCK_DECIMAL = new Prisma.Decimal('0.01');

function createHttpError(message: string, statusCode: number): Error {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

function generateMovementReference(prefix: string): string {
  const currentYear = new Date().getFullYear();
  const ts = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `MOV-${prefix}-${currentYear}-${ts}-${rand}`;
}

export class StockAdjustmentService {
  /**
   * Procesa un ajuste manual de inventario (cuadre de conteo físico, corrección, donación o inventario inicial)
   */
  static async processAdjustment(data: ProcessAdjustmentDTO) {
    if (!data.items || data.items.length === 0) {
      throw createHttpError('Debe especificar al menos un ítem a ajustar', 400);
    }

    const isWaste = data.type === StockMovementType.DESCARTE_MERMA;

    return prisma.$transaction(async (tx) => {
      // 1. Bloqueo pesimista ordenado (SELECT ... FOR UPDATE) sobre todos los lotes existentes involucrados
      //    Previene condiciones de carrera (TOCTOU / lost update) y deadlocks entre transacciones concurrentes.
      const uniqueBatchIds = Array.from(
        new Set(
          data.items
            .map((it) => it.batchId)
            .filter((id): id is bigint => id !== undefined)
        )
      ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

      if (uniqueBatchIds.length > 0) {
        await tx.$queryRaw`SELECT id FROM stock_batches WHERE id IN (${Prisma.join(uniqueBatchIds)}) ORDER BY id ASC FOR UPDATE`;
      }

      const prefix = isWaste ? 'MERMA' : 'AJUSTE';
      const refNumber = generateMovementReference(prefix);

      const itemReasons = Array.from(
        new Set(
          data.items
            .map((it) => (typeof it.reason === 'string' ? it.reason.trim() : ''))
            .filter(Boolean)
        )
      );
      const baseNote = (data.notes || '').trim();
      let composedNotes = baseNote;
      if (itemReasons.length > 0) {
        const joinedReasons = itemReasons.join(' | ');
        if (!baseNote || baseNote === 'Ajuste manual de inventario') {
          composedNotes = joinedReasons;
        } else if (!baseNote.includes(joinedReasons)) {
          composedNotes = `${baseNote} — ${joinedReasons}`;
        }
      }

      const movement = await tx.stockMovement.create({
        data: {
          referenceNumber: refNumber,
          type: data.type,
          notes: composedNotes || (isWaste ? 'Baja formal de almacén por descarte / merma' : 'Ajuste manual de inventario'),
          createdById: data.userId,
        },
      });

      const processedItems = [];

      for (const item of data.items) {
        if (!Number.isFinite(item.quantity)) {
          throw createHttpError('La cantidad ajustada debe ser un número válido', 400);
        }

        const qtyDecimal = new Prisma.Decimal(item.quantity.toFixed(2));
        if (qtyDecimal.lt(MIN_STOCK_DECIMAL) || qtyDecimal.gt(MAX_STOCK_DECIMAL)) {
          throw createHttpError(
            'La cantidad ajustada debe estar entre 0.01 y 9999999999.99',
            400
          );
        }

        let updatedBatch;
        let currentQty = new Prisma.Decimal(0);
        let newQty = new Prisma.Decimal(0);

        if (item.newBatch) {
          if (item.batchId !== undefined) {
            throw createHttpError(
              'No puede especificar batchId y newBatch simultáneamente en el mismo ítem',
              400
            );
          }

          if (item.action !== 'INCREMENTO' || isWaste) {
            throw createHttpError(
              'La creación de un nuevo lote solo está permitida en ajustes de INCREMENTO (entrada)',
              400
            );
          }

          const trimmedLot = item.newBatch.lotNumber.trim().toUpperCase();

          const existingBatch = await tx.stockBatch.findFirst({
            where: {
              productId: item.newBatch.productId,
              lotNumber: trimmedLot,
              locationId: item.newBatch.locationId,
            },
          });

          if (existingBatch) {
            throw createHttpError(
              `El lote #${trimmedLot} ya existe para este producto en la ubicación seleccionada. Seleccione el lote existente para incrementar existencias.`,
              400
            );
          }

          const product = await tx.product.findUnique({
            where: { id: item.newBatch.productId },
          });

          if (!product) {
            throw createHttpError(
              `Producto con ID ${item.newBatch.productId} no existe`,
              404
            );
          }

          if (!product.isActive) {
            throw createHttpError(
              `El producto "${product.name}" está deshabilitado y no admite ingresos de nuevos lotes.`,
              400
            );
          }

          const mustHaveExpiration =
            product.requiresExpiration || product.isReagent || product.isLabReagent;

          if (mustHaveExpiration && !item.newBatch.expirationDate) {
            throw createHttpError(
              `El producto "${product.name}" es perecedero y requiere fecha de vencimiento obligatoria para ingresar un nuevo lote.`,
              400
            );
          }

          if (item.newBatch.expirationDate) {
            const now = new Date();
            const todayUtc = Date.UTC(
              now.getUTCFullYear(),
              now.getUTCMonth(),
              now.getUTCDate()
            );
            const expUtc = Date.UTC(
              item.newBatch.expirationDate.getUTCFullYear(),
              item.newBatch.expirationDate.getUTCMonth(),
              item.newBatch.expirationDate.getUTCDate()
            );
            if (expUtc < todayUtc) {
              throw createHttpError(
                'No se puede ingresar un lote nuevo con fecha de vencimiento vencida como DISPONIBLE.',
                400
              );
            }
          }

          updatedBatch = await tx.stockBatch.create({
            data: {
              productId: item.newBatch.productId,
              locationId: item.newBatch.locationId,
              lotNumber: trimmedLot,
              currentQuantity: qtyDecimal,
              costPrice: item.newBatch.costPrice ?? 0,
              expirationDate: item.newBatch.expirationDate ?? null,
              status: BatchStatus.DISPONIBLE,
              origin: item.newBatch.origin || 'Ajuste',
            },
            include: { product: true },
          });

          currentQty = new Prisma.Decimal(0);
          newQty = qtyDecimal;
        } else {
          if (!item.batchId) {
            throw createHttpError(
              'Debe especificar un batchId o los datos de un newBatch',
              400
            );
          }

          const batch = await tx.stockBatch.findUnique({
            where: { id: item.batchId },
            include: { product: true },
          });

          if (!batch) {
            throw createHttpError(`Lote con ID ${item.batchId} no existe`, 404);
          }

          // Integridad de estados:
          // - En AJUSTE_INVENTARIO: prohibido operar sobre EN_CUARENTENA, DEFECTUOSO o VENCIDO.
          // - En DESCARTE_MERMA: prohibido operar sobre EN_CUARENTENA (requiere dictamen) o AGOTADO;
          //   permitido sobre DISPONIBLE, DEFECTUOSO y VENCIDO.
          if (isWaste) {
            if (batch.status === BatchStatus.EN_CUARENTENA) {
              throw createHttpError(
                `El lote ${batch.lotNumber} está EN_CUARENTENA y no puede descartarse como merma hasta emitir un dictamen de calidad.`,
                409
              );
            }
            if (batch.status === BatchStatus.AGOTADO) {
              throw createHttpError(
                `El lote ${batch.lotNumber} ya está AGOTADO y no admite mermas adicionales.`,
                409
              );
            }
          } else {
            if (
              batch.status === BatchStatus.EN_CUARENTENA ||
              batch.status === BatchStatus.DEFECTUOSO ||
              batch.status === BatchStatus.VENCIDO
            ) {
              throw createHttpError(
                `No se permiten ajustes sobre el lote ${batch.lotNumber} porque su estado actual es ${batch.status}.`,
                409
              );
            }
            if (
              batch.status === BatchStatus.AGOTADO &&
              item.action === 'DECREMENTO'
            ) {
              throw createHttpError(
                `El lote ${batch.lotNumber} está AGOTADO y no permite decrementos.`,
                400
              );
            }
          }

          currentQty = new Prisma.Decimal(batch.currentQuantity);

          if (item.action === 'DECREMENTO') {
            if (qtyDecimal.gt(currentQty)) {
              throw createHttpError(
                `Cantidad a descontar (${qtyDecimal.toNumber()}) excede el stock actual (${currentQty.toNumber()}) en el lote ${batch.lotNumber}`,
                400
              );
            }
            newQty = currentQty.sub(qtyDecimal);
          } else if (item.action === 'INCREMENTO') {
            newQty = currentQty.add(qtyDecimal);
            if (newQty.gt(MAX_STOCK_DECIMAL)) {
              throw createHttpError(
                `El saldo resultante (${newQty.toString()}) excede el máximo permitido para el lote ${batch.lotNumber}`,
                400
              );
            }
          }

          // Solo los lotes DISPONIBLE pasan a AGOTADO al llegar a 0;
          // los lotes DEFECTUOSO o VENCIDO conservan su estado terminal para impedir su reactivación.
          let nextStatus = batch.status;
          if (newQty.isZero()) {
            if (batch.status === BatchStatus.DISPONIBLE) {
              nextStatus = BatchStatus.AGOTADO;
            }
          } else if (batch.status === BatchStatus.AGOTADO && newQty.gt(0)) {
            nextStatus = BatchStatus.DISPONIBLE;
          }

          updatedBatch = await tx.stockBatch.update({
            where: { id: batch.id },
            data: {
              currentQuantity: newQty,
              status: nextStatus,
            },
            include: { product: true },
          });
        }

        const signedDelta =
          item.action === 'INCREMENTO' ? qtyDecimal : qtyDecimal.neg();

        const movementItem = await tx.stockMovementItem.create({
          data: {
            stockMovementId: movement.id,
            batchId: updatedBatch.id,
            quantity: signedDelta,
            unitCost: updatedBatch.costPrice,
          },
        });

        processedItems.push({
          batch: updatedBatch,
          previousQuantity: currentQty.toNumber(),
          newQuantity: newQty.toNumber(),
          delta: signedDelta.toNumber(),
          movementItem,
        });
      }

      return {
        movement,
        details: processedItems,
      };
    }).then(async (result) => {
      await DashboardService.invalidateCache();
      RealtimeService.emitToAll('dashboard:refresh', { ts: Date.now() });
      return result;
    });
  }

  /**
   * Registro directo de descarte o merma (rotura, vencimiento, contaminación en almacén)
   */
  static async registerDirectWaste(userId: number, wastes: DirectWasteDTO[]) {
    const wasteReasons = wastes
      .map((w) => w.reason.trim())
      .filter(Boolean)
      .join(' | ');

    return this.processAdjustment({
      userId,
      type: StockMovementType.DESCARTE_MERMA,
      notes: wasteReasons
        ? `Baja formal de almacén por descarte / merma: ${wasteReasons}`
        : 'Baja formal de almacén por descarte / merma',
      items: wastes.map((w) => ({
        batchId: w.batchId,
        action: 'DECREMENTO',
        quantity: w.quantity,
        reason: w.reason,
      })),
    });
  }

  static async updateBatchStatus(
    batchId: bigint,
    newStatus: BatchStatus,
    reason?: string | null,
    reportedById?: number,
    incidentType?: IncidentType
  ) {
    return prisma.$transaction(async (tx) => {
      // Bloqueo pesimista sobre el lote antes de evaluar transiciones
      await tx.$queryRaw`SELECT id FROM stock_batches WHERE id = ${batchId} FOR UPDATE`;

      const batch = await tx.stockBatch.findUnique({
        where: { id: batchId },
        include: {
          product: true,
          movementItems: {
            include: {
              stockMovement: true,
              orderItem: true,
            },
          },
        },
      });

      if (!batch) {
        throw createHttpError(`Lote con ID ${batchId} no encontrado`, 404);
      }

      if (batch.status === newStatus) {
        throw createHttpError(`El lote ya se encuentra en estado ${newStatus}`, 400);
      }

      if (
        batch.status === BatchStatus.DEFECTUOSO &&
        newStatus !== BatchStatus.DEFECTUOSO
      ) {
        throw createHttpError(
          'Un lote defectuoso es inmutable; el reemplazo debe registrarse como un lote nuevo',
          409
        );
      }

      if (
        batch.status === BatchStatus.VENCIDO &&
        (newStatus === BatchStatus.DISPONIBLE ||
          newStatus === BatchStatus.EN_CUARENTENA)
      ) {
        throw createHttpError(
          'Un lote vencido no puede volver a estado DISPONIBLE ni EN_CUARENTENA',
          409
        );
      }

      if (
        newStatus === BatchStatus.DEFECTUOSO &&
        batch.status !== BatchStatus.EN_CUARENTENA
      ) {
        throw createHttpError(
          'Solo se pueden rechazar lotes que se encuentren en cuarentena',
          409
        );
      }

      const currentQty = new Prisma.Decimal(batch.currentQuantity);

      if (currentQty.isZero() && newStatus !== BatchStatus.AGOTADO) {
        throw createHttpError(
          'No se puede cambiar el estado de un lote sin existencias (AGOTADO)',
          409
        );
      }

      if (newStatus === BatchStatus.AGOTADO && currentQty.gt(0)) {
        throw createHttpError(
          'No se puede marcar como AGOTADO un lote que aún posee existencias disponibles',
          409
        );
      }

      if (newStatus === BatchStatus.DEFECTUOSO) {
        const movementItem = batch.movementItems.find(
          (item) => item.stockMovement.orderId !== null
        );
        const orderItem = movementItem?.orderItem;

        if (!movementItem || !orderItem) {
          throw createHttpError(
            'No se puede rechazar el lote porque no está vinculado a un renglón de compra',
            400
          );
        }

        const rejectedQuantity =
          Number(movementItem.quantity) / Number(orderItem.multiplier);
        const orderId = movementItem.stockMovement.orderId;

        if (orderId === null) {
          throw createHttpError(
            'El movimiento del lote no pertenece a una orden de compra',
            400
          );
        }

        await tx.orderItem.update({
          where: { id: orderItem.id },
          data: {
            quantityRejected:
              Number(orderItem.quantityRejected) + rejectedQuantity,
          },
        });

        await tx.order.update({
          where: { id: orderId },
          data: {
            status: OrderStatus.PARCIAL,
            receptionStatus: ReceptionStatus.PARCIAL,
          },
        });
      }

      // Si se pasa a un estado de alerta o bloqueo (CUARENTENA, DEFECTUOSO, VENCIDO) y hay usuario
      const requiresIncidentLog =
        newStatus === BatchStatus.EN_CUARENTENA ||
        newStatus === BatchStatus.DEFECTUOSO ||
        newStatus === BatchStatus.VENCIDO;

      if (requiresIncidentLog && reportedById) {
        await tx.batchIncident.create({
          data: {
            batchId: batch.id,
            reportedById,
            incidentType: incidentType ?? IncidentType.FALLA_CONTROL_CALIDAD,
            description:
              reason ??
              `Cambio de estado forzado de ${batch.status} a ${newStatus}`,
            affectedQuantity: batch.currentQuantity,
            status: IncidentStatus.ABIERTA,
          },
        });
      }

      return tx.stockBatch.update({
        where: { id: batchId },
        data: {
          status: newStatus,
        },
        include: {
          product: true,
          location: true,
          incidents: {
            include: {
              reportedBy: {
                select: { id: true, fullName: true, username: true },
              },
            },
            orderBy: { createdAt: 'desc' },
          },
        },
      });
    }).then(async (result) => {
      await DashboardService.invalidateCache();
      RealtimeService.emitToAll('dashboard:refresh', { ts: Date.now() });
      return result;
    });
  }

  /**
   * Consulta paginada del historial de movimientos (Kardex general)
   */
  static async getPaginatedMovements(
    pagination: PaginationParams,
    filters?: MovementFilterOptions
  ) {
    const whereClause: any = {};

    if (filters?.orderId !== undefined) {
      whereClause.orderId = filters.orderId;
    }

    if (filters?.type) {
      whereClause.type = filters.type;
    } else if (filters?.types && filters.types.length > 0) {
      whereClause.type = { in: filters.types };
    }

    if (filters?.startDate || filters?.endDate) {
      whereClause.createdAt = {};
      if (filters.startDate) whereClause.createdAt.gte = filters.startDate;
      if (filters.endDate) whereClause.createdAt.lte = filters.endDate;
    }

    if (filters?.search) {
      const searchTerms = {
        contains: filters.search,
        mode: 'insensitive' as const,
      };
      whereClause.OR = [
        { referenceNumber: searchTerms },
        { notes: searchTerms },
        {
          items: {
            some: {
              ...(filters.batchId ? { batchId: filters.batchId } : {}),
              ...(filters.productId
                ? { batch: { productId: filters.productId } }
                : {}),
              batch: {
                OR: [
                  { lotNumber: searchTerms },
                  { product: { name: searchTerms } },
                  { product: { sku: searchTerms } },
                ],
              },
            },
          },
        },
      ];
    } else {
      if (filters?.batchId) {
        whereClause.items = {
          some: {
            batchId: filters.batchId,
            ...(filters.productId
              ? { batch: { productId: filters.productId } }
              : {}),
          },
        };
      } else if (filters?.productId) {
        whereClause.items = {
          some: {
            batch: { productId: filters.productId },
          },
        };
      }
    }

    const [totalItems, movements] = await prisma.$transaction([
      prisma.stockMovement.count({ where: whereClause }),
      prisma.stockMovement.findMany({
        where: whereClause,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { createdAt: 'desc' },
        include: {
          createdBy: {
            select: { id: true, fullName: true, username: true },
          },
          items: {
            include: {
              batch: {
                include: {
                  location: {
                    select: { id: true, name: true, type: true },
                  },
                  product: {
                    select: {
                      id: true,
                      name: true,
                      sku: true,
                      baseUnit: { select: { abbreviation: true } },
                      category: { select: { id: true, name: true } },
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    return createPaginatedResponse(movements, totalItems, pagination);
  }

  /**
   * Obtiene el detalle completo de un movimiento individual de Kardex
   */
  static async getMovementById(id: bigint) {
    const movement = await prisma.stockMovement.findUnique({
      where: { id },
      include: {
        createdBy: {
          select: {
            id: true,
            fullName: true,
            username: true,
            department: true,
          },
        },
        originLocation: true,
        destinationLocation: true,
        order: {
          select: {
            id: true,
            orderNumber: true,
            supplier: { select: { name: true } },
          },
        },
        items: {
          include: {
            batch: {
              include: {
                product: {
                  include: {
                    baseUnit: true,
                    purchaseUnit: true,
                    category: true,
                  },
                },
                location: true,
              },
            },
          },
        },
      },
    });

    if (!movement) {
      throw createHttpError('Movimiento de inventario no encontrado', 404);
    }

    return movement;
  }
}
