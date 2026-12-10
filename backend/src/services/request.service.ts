import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { DashboardService } from './dashboard.service.js';
import { RealtimeService } from './realtime.service.js';
import {
  RequestStatus,
  RequestPriority,
  StockMovementType,
  BatchStatus,
  Prisma,
} from '@prisma/client';
import { getCaracasTime } from './request-window.service.js';

function createHttpError(message: string, statusCode: number): Error {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

export interface DispatchBatchAllocationDTO {
  batchId: bigint;
  quantity: number;
}

export interface DispatchItemDTO {
  itemId: bigint;
  allocations: DispatchBatchAllocationDTO[];
}

export interface DispatchRequestDTO {
  requestId: bigint;
  dispatchedById: number;
  notes?: string | null;
  items: DispatchItemDTO[];
}

export interface CreateRequestItemDTO {
  productId: bigint;
  quantityRequested: number;
}

export interface CreateRequestDTO {
  userId: number;
  priority?: RequestPriority;
  departmentId?: number;
  departmentSection?: string;
  justification: string;
  notes?: string | null;
  items: CreateRequestItemDTO[];
}

export interface UpdateRequestItemDTO {
  productId: number;
  quantityRequested: number;
}

export interface UpdateRequestDTO {
  departmentId?: number;
  departmentSection?: string;
  priority?: RequestPriority;
  justification?: string;
  notes?: string | null;
  items?: UpdateRequestItemDTO[];
}

export interface ApproveRequestItemDTO {
  itemId: bigint;
  quantityApproved: number;
}

export interface ApproveRequestDTO {
  requestId: bigint;
  approvedById: number;
  items: ApproveRequestItemDTO[];
}

export interface ListRequestsFilter {
  status?: RequestStatus;
  userId?: number;
  cycle?: string;
  search?: string;
}

export function formatRequestItem(it: any) {
  const parseNum = (val: any) => {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  };

  const qtyRequested = parseNum(it.quantityRequested ?? it.requestedQuantity);
  const qtyApproved = parseNum(it.quantityApproved);
  const qtyDispatched = parseNum(it.quantityDispatched ?? it.dispatchedQuantity);

  return {
    ...it,
    quantityRequested: qtyRequested,
    requestedQuantity: qtyRequested,
    quantityApproved: qtyApproved,
    quantityDispatched: qtyDispatched,
    dispatchedQuantity: qtyDispatched,
    product: it.product
      ? {
          ...it.product,
          unitOfMeasure:
            it.product.unitOfMeasure ||
            it.product.baseUnit?.abbreviation ||
            'UND',
        }
      : undefined,
  };
}

export class RequestService {
  static async listRequests(filter?: ListRequestsFilter) {
    const list = await prisma.request.findMany({
      where: {
        ...(filter?.status ? { status: filter.status } : {}),
        ...(filter?.userId ? { userId: filter.userId } : {}),
        ...(filter?.cycle ? { weeklyTokenCycle: filter.cycle } : {}),
        ...(filter?.search && filter.search.trim() !== ''
          ? {
              OR: [
                {
                  requestNumber: {
                    contains: filter.search.trim(),
                    mode: 'insensitive',
                  },
                },
                {
                  departmentSection: {
                    contains: filter.search.trim(),
                    mode: 'insensitive',
                  },
                },
                {
                  user: {
                    OR: [
                      {
                        fullName: {
                          contains: filter.search.trim(),
                          mode: 'insensitive',
                        },
                      },
                      {
                        username: {
                          contains: filter.search.trim(),
                          mode: 'insensitive',
                        },
                      },
                    ],
                  },
                },
                {
                  items: {
                    some: {
                      product: {
                        OR: [
                          {
                            name: {
                              contains: filter.search.trim(),
                              mode: 'insensitive',
                            },
                          },
                          {
                            sku: {
                              contains: filter.search.trim(),
                              mode: 'insensitive',
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        department: true,
        user: {
          select: {
            id: true,
            fullName: true,
            username: true,
            department: true,
          },
        },
        approvedBy: {
          select: { id: true, fullName: true, username: true },
        },
        items: {
          include: {
            product: {
              include: { baseUnit: true },
            },
          },
        },
        dispatchedMovement: {
          include: {
            createdBy: {
              select: { id: true, fullName: true, username: true },
            },
            items: {
              include: {
                batch: {
                  include: {
                    product: {
                      include: { baseUnit: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return list.map((r) => ({
      ...r,
      applicant: r.user,
      items: r.items.map(formatRequestItem),
    }));
  }

  static async getRequestById(id: bigint) {
    const req = await prisma.request.findUnique({
      where: { id },
      include: {
        department: true,
        user: {
          select: {
            id: true,
            fullName: true,
            username: true,
            department: true,
          },
        },
        approvedBy: {
          select: { id: true, fullName: true, username: true },
        },
        items: {
          include: {
            product: {
              include: { baseUnit: true },
            },
          },
        },
        dispatchedMovement: {
          include: {
            createdBy: {
              select: { id: true, fullName: true, username: true },
            },
            items: {
              include: {
                batch: {
                  include: {
                    product: {
                      include: { baseUnit: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!req) {
      throw createHttpError('Solicitud no encontrada', 404);
    }

    return {
      ...req,
      applicant: req.user,
      items: req.items.map(formatRequestItem),
    };
  }

  static async createRequest(data: CreateRequestDTO) {
    if (!data.items || data.items.length === 0) {
      throw new Error('Debe solicitar al menos un producto');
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
        throw new Error(`Producto con ID ${item.productId} no encontrado`);
      }
      if (!prod.isActive) {
        throw new Error(
          `El producto "${prod.name}" está deshabilitado y no puede solicitarse.`
        );
      }
    }

    const currentYear = new Date().getFullYear();
    const ts = Date.now().toString(36).toUpperCase();
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    const requestNumber = `SOL-${currentYear}-${ts}-${rand}`;
    const weeklyTokenCycle = getCaracasTime().isoWeeklyCycle;

    let departmentId = data.departmentId;
    let departmentSection = data.departmentSection?.trim() || '';

    if (departmentId) {
      const dep = await prisma.department.findUnique({
        where: { id: departmentId },
      });
      if (!dep) {
        throw new Error(`Departamento con ID ${departmentId} no existe`);
      }
      if (!departmentSection) {
        departmentSection = dep.name;
      }
    } else {
      if (departmentSection) {
        const found = await prisma.department.findFirst({
          where: {
            OR: [
              { name: { equals: departmentSection, mode: 'insensitive' } },
              { code: { equals: departmentSection, mode: 'insensitive' } },
            ],
          },
        });
        if (found) {
          departmentId = found.id;
          departmentSection = found.name;
        } else {
          const defaultDep = await prisma.department.findFirst({
            where: { isActive: true },
            orderBy: { id: 'asc' },
          });
          if (defaultDep) {
            departmentId = defaultDep.id;
          }
        }
      } else {
        const defaultDep = await prisma.department.findFirst({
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
      throw new Error('Debe especificar un departamento válido');
    }

    const created = await prisma.request.create({
      data: {
        requestNumber,
        userId: data.userId,
        status: RequestStatus.PENDIENTE,
        priority: data.priority ?? RequestPriority.RUTINA,
        departmentId,
        departmentSection,
        justification: data.justification,
        weeklyTokenCycle,
        notes: data.notes ?? null,
        items: {
          create: data.items.map((it) => ({
            productId: it.productId,
            quantityRequested: it.quantityRequested,
            quantityApproved: 0,
            quantityDispatched: 0,
          })),
        },
      },
      include: {
        department: true,
        items: {
          include: {
            product: {
              include: { baseUnit: true },
            },
          },
        },
        user: {
          select: {
            id: true,
            fullName: true,
            username: true,
            department: true,
          },
        },
      },
    });

    void DashboardService.invalidateCache();
    RealtimeService.notifyRoles(
      ['ADMINISTRADOR', 'COORDINADOR', 'ALMACENISTA'],
      {
        type: 'INFO',
        title: `Nueva Solicitud #${created.requestNumber}`,
        message: `${created.user.fullName} registró una solicitud de insumos.`,
        link: `/requests/${created.id}`,
      }
    );

    return {
      ...created,
      applicant: created.user,
      items: created.items.map(formatRequestItem),
    };
  }

  static async updateRequest(
    requestId: bigint,
    userId: number,
    userRoles: string[],
    data: UpdateRequestDTO
  ) {
    return prisma.$transaction(async (tx) => {
      const request = await tx.request.findUnique({
        where: { id: requestId },
        include: { items: true },
      });

      if (!request) {
        throw createHttpError('Solicitud no encontrada', 404);
      }

      if (request.status !== RequestStatus.PENDIENTE) {
        throw createHttpError(
          'Solo se pueden modificar solicitudes en estado PENDIENTE antes de ser aprobadas',
          409
        );
      }

      const isWarehouse =
        userRoles.includes('ADMINISTRADOR') || userRoles.includes('ALMACENISTA');
      if (!isWarehouse && Number(request.userId) !== userId) {
        throw createHttpError(
          'No tienes autorización para editar una solicitud creada por otro usuario',
          403
        );
      }

      const updateData: Record<string, any> = {};
      if (data.departmentId !== undefined) {
        updateData.departmentId = Number(data.departmentId);
      }
      if (data.departmentSection !== undefined) {
        updateData.departmentSection = data.departmentSection?.trim() || null;
      }
      if (data.priority !== undefined) {
        updateData.priority = data.priority;
      }
      if (data.justification !== undefined) {
        updateData.justification = data.justification.trim();
      }
      if (data.notes !== undefined) {
        updateData.notes = data.notes?.trim() || null;
      }

      if (data.items && data.items.length > 0) {
        const hasInvalidItem = data.items.some(
          (it) => !it.productId || Number(it.quantityRequested) <= 0
        );
        if (hasInvalidItem) {
          throw new Error('Todos los renglones deben tener un insumo válido y cantidad mayor a cero');
        }

        const uniqueIds = Array.from(
          new Set(data.items.map((it) => BigInt(it.productId)))
        );
        const foundProducts = await tx.product.findMany({
          where: { id: { in: uniqueIds } },
          select: { id: true, name: true, isActive: true },
        });
        const prodMap = new Map(foundProducts.map((p) => [p.id.toString(), p]));
        for (const it of data.items) {
          const prod = prodMap.get(BigInt(it.productId).toString());
          if (!prod) {
            throw new Error(`Producto con ID ${it.productId} no encontrado`);
          }
          if (!prod.isActive) {
            throw new Error(
              `El producto "${prod.name}" está deshabilitado y no puede incluirse en solicitudes.`
            );
          }
        }

        await tx.requestItem.deleteMany({
          where: { requestId },
        });

        await tx.requestItem.createMany({
          data: data.items.map((it) => ({
            requestId,
            productId: BigInt(it.productId),
            quantityRequested: Number(it.quantityRequested),
            quantityApproved: 0,
            quantityDispatched: 0,
          })),
        });
      }

      const updated = await tx.request.update({
        where: { id: requestId },
        data: updateData,
        include: {
          department: true,
          items: {
            include: {
              product: {
                include: { baseUnit: true },
              },
            },
          },
          user: {
            select: {
              id: true,
              fullName: true,
              username: true,
              department: true,
            },
          },
        },
      });

      return {
        ...updated,
        applicant: updated.user,
        items: updated.items.map(formatRequestItem),
      };
    }).then((updatedRequest) => {
      void DashboardService.invalidateCache();
      return updatedRequest;
    });
  }

  static async approveRequest(data: ApproveRequestDTO) {
    return prisma.$transaction(async (tx) => {
      // Bloqueo pesimista sobre la solicitud para serializar aprobaciones/rechazos concurrentes
      await tx.$queryRaw`SELECT id FROM requests WHERE id = ${data.requestId} FOR UPDATE`;

      const request = await tx.request.findUnique({
        where: { id: data.requestId },
        include: { items: true },
      });

      if (!request) {
        throw createHttpError('Solicitud no encontrada', 404);
      }

      if (request.status !== RequestStatus.PENDIENTE) {
        throw createHttpError(
          'Solo se pueden aprobar solicitudes en estado PENDIENTE',
          409
        );
      }

      let totalApproved = new Prisma.Decimal(0);

      for (const itemApproval of data.items) {
        const item = request.items.find((i) => i.id === itemApproval.itemId);
        if (!item) {
          throw createHttpError(
            `Ítem con ID ${itemApproval.itemId} no existe en la solicitud`,
            400
          );
        }

        const approvedQtyNum = Number(itemApproval.quantityApproved);
        if (!Number.isFinite(approvedQtyNum) || approvedQtyNum < 0) {
          throw createHttpError(
            'La cantidad aprobada debe ser un número mayor o igual a 0',
            400
          );
        }

        const approvedQty = new Prisma.Decimal(approvedQtyNum.toFixed(2));
        const requestedQty = new Prisma.Decimal(item.quantityRequested);

        if (approvedQty.gt(requestedQty)) {
          throw createHttpError(
            `La cantidad aprobada (${approvedQty.toNumber()}) no puede superar la cantidad solicitada (${requestedQty.toNumber()})`,
            400
          );
        }

        totalApproved = totalApproved.add(approvedQty);

        await tx.requestItem.update({
          where: { id: item.id },
          data: {
            quantityApproved: approvedQty,
          },
        });
      }

      if (totalApproved.lte(0)) {
        throw createHttpError(
          'Debe aprobar al menos un ítem con cantidad mayor a 0',
          400
        );
      }

      const updated = await tx.request.update({
        where: { id: data.requestId },
        data: {
          status: RequestStatus.APROBADA,
          approvedById: data.approvedById,
          approvedAt: new Date(),
        },
        include: {
          items: {
            include: {
              product: {
                include: { baseUnit: true },
              },
            },
          },
          user: {
            select: {
              id: true,
              fullName: true,
              username: true,
              department: true,
            },
          },
          approvedBy: {
            select: { id: true, fullName: true, username: true },
          },
        },
      });

      return {
        ...updated,
        applicant: updated.user,
        items: updated.items.map(formatRequestItem),
      };
    }).then((approved) => {
      void DashboardService.invalidateCache();
      RealtimeService.notifyUser(approved.userId, {
        type: 'SUCCESS',
        title: `Solicitud #${approved.requestNumber} Aprobada`,
        message:
          'Tu solicitud fue autorizada y está lista para despacho en almacén.',
        link: `/requests/${approved.id}`,
      });
      return approved;
    });
  }

  static async rejectRequest(id: bigint, rejectedById: number, notes?: string) {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM requests WHERE id = ${id} FOR UPDATE`;

      const request = await tx.request.findUnique({ where: { id } });

      if (!request) {
        throw createHttpError('Solicitud no encontrada', 404);
      }

      if (request.status !== RequestStatus.PENDIENTE) {
        throw createHttpError(
          'Solo se pueden rechazar solicitudes en estado PENDIENTE',
          409
        );
      }

      return tx.request.update({
        where: { id },
        data: {
          status: RequestStatus.RECHAZADA,
          approvedById: rejectedById,
          approvedAt: new Date(),
          notes: notes
            ? `${request.notes ? request.notes + ' | ' : ''}Rechazo: ${notes}`
            : request.notes,
        },
        include: {
          items: {
            include: {
              product: {
                include: { baseUnit: true },
              },
            },
          },
          user: {
            select: {
              id: true,
              fullName: true,
              username: true,
              department: true,
            },
          },
          approvedBy: {
            select: { id: true, fullName: true, username: true },
          },
        },
      });
    });

    void DashboardService.invalidateCache();
    RealtimeService.notifyUser(updated.userId, {
      type: 'ALERT',
      title: `Solicitud #${updated.requestNumber} Rechazada`,
      message:
        updated.notes || 'La solicitud no fue aprobada por almacén o dirección.',
      link: `/requests/${updated.id}`,
    });

    return {
      ...updated,
      applicant: updated.user,
      items: updated.items.map(formatRequestItem),
    };
  }

  static async dispatchRequest(data: DispatchRequestDTO) {
    if (!data.items || data.items.length === 0) {
      throw new Error('Debe especificar los ítems y lotes a despachar');
    }

    return prisma.$transaction(async (tx) => {
      // 1. Bloqueo pesimista sobre la solicitud para evitar doble despacho concurrente
      await tx.$queryRaw`SELECT id FROM requests WHERE id = ${data.requestId} FOR UPDATE`;

      // Validar la solicitud
      const request = await tx.request.findUnique({
        where: { id: data.requestId },
        include: {
          items: {
            include: {
              product: {
                include: { baseUnit: true },
              },
            },
          },
        },
      });

      if (!request) {
        throw createHttpError('Solicitud no encontrada', 404);
      }

      // VALIDACIÓN ESTRICTA: Solo APROBADA o DESPACHADA_PARCIAL. PENDIENTE está PROHIBIDA.
      if (request.status === RequestStatus.PENDIENTE) {
        throw new Error(
          'La solicitud debe ser aprobada antes de proceder al despacho'
        );
      }

      if (
        request.status !== RequestStatus.APROBADA &&
        request.status !== RequestStatus.DESPACHADA_PARCIAL
      ) {
        throw new Error(
          'Solo se pueden despachar solicitudes APROBADAS o con despacho PARCIAL'
        );
      }

      // Filtrar ítems que realmente tengan lotes y cantidad > 0 asignada
      const validItemsToDispatch = data.items
        .map((it) => ({
          itemId: it.itemId,
          allocations: it.allocations.filter((a) => a.quantity > 0),
        }))
        .filter((it) => it.allocations.length > 0);

      if (validItemsToDispatch.length === 0) {
        throw new Error(
          'Indique al menos una cantidad mayor a 0 para despachar, o cierre el modal para mantener la solicitud en espera.'
        );
      }

      // 2. Bloqueo pesimista ordenado (SELECT ... FOR UPDATE) sobre todos los lotes asignados
      const uniqueBatchIds = Array.from(
        new Set(
          validItemsToDispatch.flatMap((it) =>
            it.allocations.map((a) => a.batchId)
          )
        )
      ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

      if (uniqueBatchIds.length > 0) {
        await tx.$queryRaw`SELECT id FROM stock_batches WHERE id IN (${Prisma.join(uniqueBatchIds)}) ORDER BY id ASC FOR UPDATE`;
      }

      // 3. Generar correlativo único del movimiento de salida para Kardex (sin colisión bajo concurrencia)
      const currentYear = new Date().getFullYear();
      const ts = Date.now().toString(36).toUpperCase();
      const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
      const refNumber = `MOV-DESP-${currentYear}-${ts}-${rand}`;

      const movement = await tx.stockMovement.create({
        data: {
          referenceNumber: refNumber,
          type: StockMovementType.DESPACHO_SOLICITUD,
          notes:
            data.notes ??
            `Despacho de solicitud ${request.requestNumber} a ${request.departmentSection}`,
          createdById: data.dispatchedById,
        },
      });

      const newlyDispatchedMap = new Map<bigint, number>();

      // 3. Procesar asignaciones por ítem
      for (const itemDispatch of validItemsToDispatch) {
        const reqItem = request.items.find((i) => i.id === itemDispatch.itemId);
        if (!reqItem) {
          throw new Error(`Ítem de solicitud ${itemDispatch.itemId} no existe`);
        }

        const totalToDispatch = itemDispatch.allocations.reduce(
          (sum, a) => sum + a.quantity,
          0
        );

        const approvedQuantity = Number(reqItem.quantityApproved);
        const alreadyDispatched = Number(reqItem.quantityDispatched);
        const pendingQuantity = Math.max(
          0,
          approvedQuantity - alreadyDispatched
        );

        if (totalToDispatch > pendingQuantity) {
          throw new Error(
            `La cantidad asignada (${totalToDispatch}) excede el saldo pendiente (${pendingQuantity}) para el producto ${reqItem.product.name}`
          );
        }

        for (const alloc of itemDispatch.allocations) {
          const batch = await tx.stockBatch.findUnique({
            where: { id: alloc.batchId },
          });

          if (!batch) {
            throw new Error(`Lote con ID ${alloc.batchId} no encontrado`);
          }

          if (batch.productId !== reqItem.productId) {
            throw new Error(
              `El lote ${batch.lotNumber} no corresponde al producto solicitado`
            );
          }

          if (batch.status !== BatchStatus.DISPONIBLE) {
            throw createHttpError(
              `El lote ${batch.lotNumber} no está disponible para despacho (estado actual: ${batch.status})`,
              409
            );
          }

          if (batch.expirationDate) {
            const now = new Date();
            const todayUtc = Date.UTC(
              now.getUTCFullYear(),
              now.getUTCMonth(),
              now.getUTCDate()
            );
            const expUtc = Date.UTC(
              batch.expirationDate.getUTCFullYear(),
              batch.expirationDate.getUTCMonth(),
              batch.expirationDate.getUTCDate()
            );
            if (expUtc < todayUtc) {
              throw createHttpError(
                `El lote ${batch.lotNumber} está vencido y no puede ser despachado`,
                409
              );
            }
          }

          const currentQty = new Prisma.Decimal(batch.currentQuantity);
          const allocQty = new Prisma.Decimal(alloc.quantity.toFixed(2));

          if (currentQty.lt(allocQty)) {
            throw new Error(
              `Stock insuficiente en lote ${batch.lotNumber}. Disponible: ${currentQty.toNumber()}, requerido: ${allocQty.toNumber()}`
            );
          }

          // Descontar del lote físico con aritmética Decimal exacta
          const remainingStock = currentQty.sub(allocQty);
          await tx.stockBatch.update({
            where: { id: batch.id },
            data: {
              currentQuantity: remainingStock,
              status: remainingStock.isZero() ? BatchStatus.AGOTADO : batch.status,
            },
          });

          // Registrar en el Kardex institucional
          await tx.stockMovementItem.create({
            data: {
              stockMovementId: movement.id,
              batchId: batch.id,
              quantity: allocQty.neg(),
              unitCost: batch.costPrice,
            },
          });
        }

        const updatedDispatched = alreadyDispatched + totalToDispatch;
        await tx.requestItem.update({
          where: { id: reqItem.id },
          data: { quantityDispatched: updatedDispatched },
        });

        newlyDispatchedMap.set(reqItem.id, totalToDispatch);
      }

      // 4. Evaluar si todos los renglones han sido satisfechos al 100%
      const fullyDispatched = request.items.every((item) => {
        const newlyDispatched = newlyDispatchedMap.get(item.id) ?? 0;
        const totalDispatched =
          Number(item.quantityDispatched) + newlyDispatched;
        return totalDispatched >= Number(item.quantityApproved);
      });

      // Actualizar estado de la solicitud y enlazar con el movimiento generado
      const updated = await tx.request.update({
        where: { id: request.id },
        data: {
          status: fullyDispatched
            ? RequestStatus.COMPLETADA
            : RequestStatus.DESPACHADA_PARCIAL,
          dispatchedMovementId: movement.id,
        },
        include: {
          items: {
            include: {
              product: {
                include: { baseUnit: true },
              },
            },
          },
          dispatchedMovement: {
            include: {
              createdBy: {
                select: { id: true, fullName: true, username: true },
              },
              items: {
                include: {
                  batch: {
                    include: {
                      product: {
                        include: { baseUnit: true },
                      },
                    },
                  },
                },
              },
            },
          },
          user: {
            select: {
              id: true,
              fullName: true,
              username: true,
              department: true,
            },
          },
          approvedBy: {
            select: { id: true, fullName: true, username: true },
          },
        },
      });

      return {
        ...updated,
        applicant: updated.user,
        items: updated.items.map(formatRequestItem),
      };
    }).then((dispatched) => {
      void DashboardService.invalidateCache();
      const isComplete = dispatched.status === RequestStatus.COMPLETADA;
      RealtimeService.notifyUser(dispatched.userId, {
        type: isComplete ? 'SUCCESS' : 'INFO',
        title: isComplete
          ? `Solicitud #${dispatched.requestNumber} Entregada`
          : `Despacho Parcial · #${dispatched.requestNumber}`,
        message: isComplete
          ? 'Los insumos solicitados ya fueron despachados.'
          : 'Se realizó una entrega parcial de los insumos solicitados.',
        link: `/requests/${dispatched.id}`,
      });
      return dispatched;
    });
  }
}
