import { prisma } from '../config/prisma.js';
import { DashboardService } from './dashboard.service.js';
import { RealtimeService } from './realtime.service.js';
import { PurchaseRequisitionStatus, Prisma } from '@prisma/client';
import { OrderService } from './order.service.js';

function createHttpError(
  statusCode: number,
  message: string,
  status?: string
): Error {
  const err = new Error(message) as Error & {
    statusCode?: number;
    status?: string;
  };
  err.statusCode = statusCode;
  if (status) err.status = status;
  return err;
}

const ALLOWED_STATUS_TRANSITIONS: Record<
  PurchaseRequisitionStatus,
  PurchaseRequisitionStatus[]
> = {
  [PurchaseRequisitionStatus.BORRADOR]: [
    PurchaseRequisitionStatus.EN_COTIZACION,
    PurchaseRequisitionStatus.CANCELADA,
  ],
  [PurchaseRequisitionStatus.EN_COTIZACION]: [
    PurchaseRequisitionStatus.CANCELADA,
  ],
  [PurchaseRequisitionStatus.ADJUDICADA]: [],
  [PurchaseRequisitionStatus.CANCELADA]: [],
};

export interface CreatePurchaseRequisitionItemDTO {
  productId: bigint;
  unitId: number;
  quantityRequested: number;
  estimatedPrice?: number | null;
}

export interface CreatePurchaseRequisitionDTO {
  departmentId?: number;
  departmentSection?: string;
  justification: string;
  notes?: string | null;
  createdById: number;
  items: CreatePurchaseRequisitionItemDTO[];
}

export interface ConvertRequisitionItemDTO {
  itemId?: bigint;
  productId: bigint;
  unitId: number;
  quantityOrdered: number;
  unitPrice: number;
  isExempt?: boolean;
}

export interface ConvertRequisitionToOrderDTO {
  supplierId: number;
  currencyId?: number;
  currency?: string;
  exchangeRate?: number;
  notes?: string | null;
  createdById: number;
  items: ConvertRequisitionItemDTO[];
}

export class PurchaseRequisitionService {
  static async listRequisitions(filter?: {
    status?: PurchaseRequisitionStatus;
    search?: string;
  }) {
    const whereClause: Prisma.PurchaseRequisitionWhereInput = {
      ...(filter?.status &&
      Object.values(PurchaseRequisitionStatus).includes(filter.status)
        ? { status: filter.status }
        : {}),
      ...(filter?.search
        ? {
            OR: [
              {
                requisitionNumber: {
                  contains: filter.search,
                  mode: 'insensitive',
                },
              },
              {
                departmentSection: {
                  contains: filter.search,
                  mode: 'insensitive',
                },
              },
              {
                justification: {
                  contains: filter.search,
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    return prisma.purchaseRequisition.findMany({
      where: whereClause,
      include: {
        department: true,
        createdBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
            department: true,
            userRoles: {
              include: {
                role: {
                  select: { name: true },
                },
              },
            },
          },
        },
        items: {
          include: {
            product: {
              include: {
                baseUnit: true,
                purchaseUnit: true,
              },
            },
            unit: true,
          },
        },
        orders: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalAmountUsd: true,
            createdAt: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  static async getRequisitionById(id: bigint) {
    const requisition = await prisma.purchaseRequisition.findUnique({
      where: { id },
      include: {
        department: true,
        createdBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
            department: true,
            userRoles: {
              include: {
                role: {
                  select: { name: true },
                },
              },
            },
          },
        },
        items: {
          include: {
            product: {
              include: {
                baseUnit: true,
                purchaseUnit: true,
              },
            },
            unit: true,
          },
        },
        orders: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalAmountUsd: true,
            createdAt: true,
          },
        },
      },
    });

    if (!requisition) {
      throw createHttpError(404, 'Preorden de compra no encontrada', 'NOT_FOUND');
    }

    return requisition;
  }

  static async createRequisition(data: CreatePurchaseRequisitionDTO) {
    if (!data.items || data.items.length === 0) {
      throw new Error('La preorden debe incluir al menos un ítem');
    }

    const uniqueProductIds = Array.from(
      new Set(data.items.map((it) => it.productId))
    );
    const dbProducts = await prisma.product.findMany({
      where: { id: { in: uniqueProductIds } },
      select: { id: true, name: true, isActive: true },
    });
    const productMap = new Map(dbProducts.map((p) => [p.id.toString(), p]));
    for (const item of data.items) {
      const prod = productMap.get(item.productId.toString());
      if (!prod) {
        throw createHttpError(
          404,
          `Producto con ID ${item.productId} no encontrado`,
          'NOT_FOUND'
        );
      }
      if (!prod.isActive) {
        throw createHttpError(
          409,
          `El producto "${prod.name}" está deshabilitado y no puede incluirse en nuevas preórdenes de compra.`,
          'CONFLICT'
        );
      }
    }

    const uniqueUnitIds = Array.from(new Set(data.items.map((it) => it.unitId)));
    const dbUnits = await prisma.unit.findMany({
      where: { id: { in: uniqueUnitIds } },
      select: { id: true },
    });
    const unitIdSet = new Set(dbUnits.map((u) => u.id));
    for (const unitId of uniqueUnitIds) {
      if (!unitIdSet.has(unitId)) {
        throw createHttpError(
          404,
          `La unidad de medida con ID ${unitId} no existe`,
          'NOT_FOUND'
        );
      }
    }

    return prisma.$transaction(async (tx) => {
      // Serializar la asignación de correlativo anual PRE-YYYY-XXXX
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7001002)`;

      const currentYear = new Date().getFullYear();
      const pattern = `^PRE-${currentYear}-[0-9]+$`;
      const latestRows = await tx.$queryRaw<{ requisition_number: string }[]>`
        SELECT requisition_number
        FROM purchase_requisitions
        WHERE requisition_number ~ ${pattern}
        ORDER BY LENGTH(requisition_number) DESC, requisition_number DESC
        LIMIT 1
      `;

      let nextSeq = 1;
      if (latestRows[0]) {
        const parts = latestRows[0].requisition_number.split('-');
        const seqStr = parts[2];
        const seq = seqStr ? parseInt(seqStr, 10) : NaN;
        if (!isNaN(seq)) nextSeq = seq + 1;
      }

      const requisitionNumber = `PRE-${currentYear}-${String(nextSeq).padStart(4, '0')}`;

      let departmentId = data.departmentId;
      let departmentSection = data.departmentSection?.trim() || '';

      if (departmentId) {
        const dep = await tx.department.findUnique({
          where: { id: departmentId },
        });
        if (!dep) {
          throw createHttpError(
            404,
            `Departamento con ID ${departmentId} no existe`,
            'NOT_FOUND'
          );
        }
        if (!dep.isActive) {
          throw createHttpError(
            409,
            `El departamento "${dep.name}" está inactivo y no puede recibir nuevas preórdenes de compra`,
            'CONFLICT'
          );
        }
        if (!departmentSection) {
          departmentSection = dep.name;
        }
      } else {
        if (departmentSection) {
          const found = await tx.department.findFirst({
            where: {
              OR: [
                { name: { equals: departmentSection, mode: 'insensitive' } },
                { code: { equals: departmentSection, mode: 'insensitive' } },
              ],
            },
          });
          if (found) {
            if (!found.isActive) {
              throw createHttpError(
                409,
                `El departamento "${found.name}" está inactivo y no puede recibir nuevas preórdenes de compra`,
                'CONFLICT'
              );
            }
            departmentId = found.id;
            departmentSection = found.name;
          } else {
            const defaultDep = await tx.department.findFirst({
              where: { isActive: true },
              orderBy: { id: 'asc' },
            });
            if (defaultDep) {
              departmentId = defaultDep.id;
            }
          }
        } else {
          const defaultDep = await tx.department.findFirst({
            where: { isActive: true },
            orderBy: { id: 'asc' },
          });
          if (defaultDep) {
            departmentId = defaultDep.id;
            departmentSection = defaultDep.name;
          }
        }
      }

      if (!departmentId) {
        throw createHttpError(
          409,
          'Debe especificar un departamento activo válido',
          'CONFLICT'
        );
      }

      return tx.purchaseRequisition.create({
        data: {
          requisitionNumber,
          departmentId,
          departmentSection,
          justification: data.justification.trim(),
          notes: data.notes ? data.notes.trim() : null,
          status: PurchaseRequisitionStatus.BORRADOR,
          createdById: data.createdById,
          items: {
            create: data.items.map((it) => ({
              productId: it.productId,
              unitId: it.unitId,
              quantityRequested: it.quantityRequested,
              estimatedPrice:
                it.estimatedPrice !== undefined && it.estimatedPrice !== null
                  ? it.estimatedPrice
                  : null,
            })),
          },
        },
        include: {
          department: true,
          createdBy: {
            select: {
              id: true,
              fullName: true,
              email: true,
            },
          },
          items: {
            include: {
              product: {
                include: {
                  baseUnit: true,
                  purchaseUnit: true,
                },
              },
              unit: true,
            },
          },
        },
      });
    }).then((created) => {
      if (created) {
        void DashboardService.invalidateCache();
        RealtimeService.notifyRoles(['ADMINISTRADOR', 'COORDINADOR', 'COMPRAS'], {
          type: 'INFO',
          title: `Nueva Preorden #${created.requisitionNumber}`,
          message: `Requerimiento registrado por ${created.createdBy?.fullName || 'usuario'}.`,
          link: `/purchasing/requisitions/${created.id}`,
        });
      }
      return created;
    });
  }

  static async updateStatus(id: bigint, status: PurchaseRequisitionStatus) {
    const updated = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: bigint; status: PurchaseRequisitionStatus }[]
      >`SELECT id, status FROM purchase_requisitions WHERE id = ${id} FOR UPDATE`;

      const current = rows[0];
      if (!current) {
        throw createHttpError(
          404,
          'Preorden de compra no encontrada',
          'NOT_FOUND'
        );
      }

      if (status === PurchaseRequisitionStatus.ADJUDICADA) {
        throw createHttpError(
          409,
          'La preorden solo puede pasar a ADJUDICADA mediante la conversión a orden de compra',
          'CONFLICT'
        );
      }

      const allowedNext = ALLOWED_STATUS_TRANSITIONS[current.status] ?? [];
      if (!allowedNext.includes(status)) {
        throw createHttpError(
          409,
          `Transición de estado no permitida: ${current.status} -> ${status}`,
          'CONFLICT'
        );
      }

      return tx.purchaseRequisition.update({
        where: { id },
        data: { status },
        include: {
          items: true,
          orders: true,
        },
      });
    });

    void DashboardService.invalidateCache();
    RealtimeService.notifyUser(updated.createdById, {
      type: status === PurchaseRequisitionStatus.CANCELADA ? 'ALERT' : 'INFO',
      title: `Preorden #${updated.requisitionNumber} · ${status}`,
      message: `El estado de tu preorden fue actualizado a ${status}.`,
      link: `/purchasing/requisitions/${updated.id}`,
    });

    return updated;
  }

  static async convertToOrder(
    id: bigint,
    data: ConvertRequisitionToOrderDTO
  ) {
    if (!data.items || data.items.length === 0) {
      throw createHttpError(
        400,
        'Debe proporcionar los renglones adjudicados con sus precios'
      );
    }

    const precomputedOrderCalc = await OrderService.computeOrderCalculations({
      supplierId: data.supplierId,
      currency: data.currency,
      currencyId: data.currencyId,
      exchangeRate: data.exchangeRate,
      items: data.items.map((it) => ({
        productId: it.productId,
        unitId: it.unitId,
        quantityOrdered: it.quantityOrdered,
        unitPrice: it.unitPrice,
        isExempt: it.isExempt ?? false,
      })),
    });

    const { order, requisitionMeta } = await prisma.$transaction(async (tx) => {
      const reqRows = await tx.$queryRaw<
        {
          id: bigint;
          status: PurchaseRequisitionStatus;
          requisition_number: string;
          created_by_id: number;
        }[]
      >`SELECT id, status, requisition_number, created_by_id FROM purchase_requisitions WHERE id = ${id} FOR UPDATE`;

      const requisition = reqRows[0];
      if (!requisition) {
        throw createHttpError(
          404,
          'Preorden de compra no encontrada',
          'NOT_FOUND'
        );
      }

      if (requisition.status !== PurchaseRequisitionStatus.EN_COTIZACION) {
        throw createHttpError(
          409,
          `Solo se pueden convertir preórdenes en estado EN_COTIZACION. La preorden actual se encuentra en estado ${requisition.status}.`,
          'CONFLICT'
        );
      }

      const providedItemIds = Array.from(
        new Set(
          data.items
            .map((it) => it.itemId)
            .filter((itemId): itemId is bigint => itemId !== undefined)
        )
      );
      if (providedItemIds.length > 0) {
        const ownedItems = await tx.purchaseRequisitionItem.findMany({
          where: {
            id: { in: providedItemIds },
            requisitionId: id,
          },
          select: { id: true, productId: true },
        });
        const ownedMap = new Map(
          ownedItems.map((oi) => [oi.id.toString(), oi.productId])
        );
        for (const item of data.items) {
          if (item.itemId === undefined) continue;
          const ownedProductId = ownedMap.get(item.itemId.toString());
          if (ownedProductId === undefined) {
            throw createHttpError(
              404,
              `El ítem #${item.itemId} no existe o no pertenece a la preorden #${id}`,
              'NOT_FOUND'
            );
          }
          if (ownedProductId !== item.productId) {
            throw createHttpError(
              400,
              `El ítem #${item.itemId} no corresponde al producto #${item.productId} en la preorden #${id}`,
              'BAD_REQUEST'
            );
          }
        }
      }

      // Generar la orden de compra y marcar la preorden como ADJUDICADA atómicamente en tx
      const createdOrder = await OrderService.createOrderInTx(
        tx,
        {
          supplierId: data.supplierId,
          currencyId: data.currencyId,
          currency: data.currency,
          exchangeRate: data.exchangeRate,
          requisitionId: requisition.id,
          notes:
            data.notes ??
            `Generada a partir de preorden ${requisition.requisition_number}`,
          createdById: data.createdById,
          items: data.items.map((it) => ({
            productId: it.productId,
            unitId: it.unitId,
            quantityOrdered: it.quantityOrdered,
            unitPrice: it.unitPrice,
            isExempt: it.isExempt ?? false,
          })),
        },
        precomputedOrderCalc
      );

      return {
        order: createdOrder,
        requisitionMeta: {
          id: requisition.id,
          requisitionNumber: requisition.requisition_number,
          createdById: requisition.created_by_id,
        },
      };
    });

    void DashboardService.invalidateCache();
    RealtimeService.notifyUser(requisitionMeta.createdById, {
      type: 'SUCCESS',
      title: `Preorden #${requisitionMeta.requisitionNumber} Adjudicada`,
      message: 'Tu requerimiento fue convertido en orden de compra.',
      link: `/purchasing/requisitions/${requisitionMeta.id}`,
    });

    return order;
  }
}
