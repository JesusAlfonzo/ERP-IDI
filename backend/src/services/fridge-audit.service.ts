import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { LabService } from './lab.service.js';
import {
  FridgeAuditAdjustmentStatus,
  FridgeStatus,
  ConsumptionConcept,
  LabMovementType,
  LabUnitStatus,
  Prisma,
} from '@prisma/client';

export interface CreateFridgeAuditItemDTO {
  labReagentUnitId: bigint | number | string;
  physicalRemainingUses: number;
  notes?: string | null;
}

export interface CreateFridgeAuditDTO {
  performedById: number;
  fridgeId?: number;
  notes?: string | null;
  autoReconcile?: boolean;
  items: CreateFridgeAuditItemDTO[];
}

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

function isExpiredDate(expirationDate: Date | null | undefined): boolean {
  if (!expirationDate) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expDay = new Date(expirationDate);
  expDay.setHours(0, 0, 0, 0);
  return expDay < today;
}

function generateUniqueAuditCode(): string {
  const year = new Date().getFullYear();
  const digits = crypto.randomInt(100000, 999999);
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `AUD-FRIDGE-${year}-${digits}${suffix}`;
}

function parseStartDate(input: Date | string): Date {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return new Date(`${input.trim()}T00:00:00.000Z`);
  }
  return new Date(input);
}

function parseEndDate(input: Date | string): Date {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return new Date(`${input.trim()}T23:59:59.999Z`);
  }
  return new Date(input);
}

const BLOCKED_AUDIT_UNIT_STATUSES: LabUnitStatus[] = [
  LabUnitStatus.DISCARDED,
  LabUnitStatus.DESCARTADO,
  LabUnitStatus.INTERNAL_QUARANTINE,
  LabUnitStatus.IN_TRANSIT_TO_LAB,
];

export class FridgeAuditService {
  static async createFridgeAudit(data: CreateFridgeAuditDTO) {
    if (!data.items || data.items.length === 0) {
      throw createHttpError(
        400,
        'Debe proporcionar al menos un ítem para la auditoría de nevera',
        'BAD_REQUEST'
      );
    }

    return prisma.$transaction(async (tx) => {
      // 1. Verificar usuario auditor
      const user = await tx.user.findUnique({
        where: { id: data.performedById },
      });
      if (!user) {
        throw createHttpError(
          404,
          'El usuario auditor especificado no existe',
          'NOT_FOUND'
        );
      }

      // 2. Si se especificó fridgeId, validar existencia y estado OPERATIVO
      if (data.fridgeId !== undefined) {
        const fridge = await tx.fridge.findUnique({
          where: { id: data.fridgeId },
        });
        if (!fridge) {
          throw createHttpError(404, 'Nevera no encontrada', 'NOT_FOUND');
        }
        if (fridge.status !== FridgeStatus.OPERATIVO) {
          throw createHttpError(
            409,
            `La nevera ${fridge.code} no está operativa (estado: ${fridge.status})`,
            'CONFLICT'
          );
        }
      }

      // 3. Bloqueo pesimista determinista sobre las unidades involucradas
      const sortedUnitIds = Array.from(
        new Set(data.items.map((it) => BigInt(it.labReagentUnitId)))
      ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

      for (const uid of sortedUnitIds) {
        await tx.$queryRaw`SELECT id FROM lab_reagent_units WHERE id = ${uid} FOR UPDATE`;
      }

      // 4. Crear cabecera de la auditoría con código único libre de colisiones
      const audit = await tx.fridgePhysicalAudit.create({
        data: {
          code: generateUniqueAuditCode(),
          performedById: data.performedById,
          notes: data.notes?.trim() || null,
        },
      });

      // 5. Procesar cada ítem validando integridad de nevera, estado y vencimiento
      for (const item of data.items) {
        const unitId = BigInt(item.labReagentUnitId);
        const unit = await tx.labReagentUnit.findUnique({
          where: { id: unitId },
          include: { fridge: true },
        });

        if (!unit) {
          throw createHttpError(
            404,
            `La unidad de reactivo ID ${unitId} no existe`,
            'NOT_FOUND'
          );
        }

        if (data.fridgeId !== undefined && unit.fridgeId !== data.fridgeId) {
          throw createHttpError(
            409,
            `La unidad ${unit.unitCode} no pertenece a la nevera auditada`,
            'CONFLICT'
          );
        }

        if (unit.fridge && unit.fridge.status !== FridgeStatus.OPERATIVO) {
          throw createHttpError(
            409,
            `La nevera ${unit.fridge.code} de la unidad ${unit.unitCode} no está operativa (estado: ${unit.fridge.status})`,
            'CONFLICT'
          );
        }

        if (BLOCKED_AUDIT_UNIT_STATUSES.includes(unit.status)) {
          throw createHttpError(
            409,
            `La unidad ${unit.unitCode} no puede ser auditada en estado ${unit.status}`,
            'CONFLICT'
          );
        }

        if (isExpiredDate(unit.expirationDate)) {
          throw createHttpError(
            409,
            `La unidad ${unit.unitCode} se encuentra VENCIDA y no puede ser auditada como stock operativo`,
            'CONFLICT'
          );
        }

        const physicalRemainingUses = Number(item.physicalRemainingUses);
        if (!Number.isInteger(physicalRemainingUses) || physicalRemainingUses < 0) {
          throw createHttpError(
            400,
            `Los usos físicos deben ser un entero no negativo para la unidad ${unit.unitCode}`,
            'BAD_REQUEST'
          );
        }

        const systemRemainingUses = unit.remainingUses;
        const variance = physicalRemainingUses - systemRemainingUses;
        const shouldReconcile = data.autoReconcile !== false;

        if (shouldReconcile) {
          let newStatus = unit.status;
          if (physicalRemainingUses === 0) {
            newStatus = LabUnitStatus.AGOTADO;
          } else if (
            unit.status === LabUnitStatus.AGOTADO &&
            physicalRemainingUses > 0
          ) {
            newStatus = LabUnitStatus.EN_USO;
          } else if (
            unit.status === LabUnitStatus.SELLADO &&
            physicalRemainingUses < unit.initialTheoreticalUses
          ) {
            newStatus = LabUnitStatus.EN_USO;
          }

          await tx.labReagentUnit.update({
            where: { id: unit.id },
            data: {
              remainingUses: physicalRemainingUses,
              currentVolume: physicalRemainingUses,
              yieldVariance: { increment: variance },
              status: newStatus,
            },
          });

          if (variance !== 0) {
            await tx.labStockMovement.create({
              data: {
                labReagentUnitId: unit.id,
                movementType:
                  variance < 0
                    ? LabMovementType.DESCARTE
                    : LabMovementType.CONSUMO_PRUEBAS,
                amountUsed: Math.abs(variance),
                fromFridgeId: unit.fridgeId,
                reason: `Arqueo físico ${audit.code}: ajuste por ${
                  variance < 0 ? 'merma' : 'sobrante'
                } de ${Math.abs(variance)} usos`,
                executedById: data.performedById,
              },
            });
          }
        }

        await tx.fridgePhysicalAuditItem.create({
          data: {
            auditId: audit.id,
            labReagentUnitId: unit.id,
            systemRemainingUses,
            physicalRemainingUses,
            variance,
            adjustmentStatus: shouldReconcile
              ? FridgeAuditAdjustmentStatus.ADJUSTED_AND_RECONCILED
              : FridgeAuditAdjustmentStatus.PENDING_ADJUSTMENT,
            notes: item.notes?.trim() || null,
          },
        });

        if (shouldReconcile) {
          const costImpact =
            Math.abs(variance) * Number(unit.unitCostPerUse || 0);

          await tx.labConsumptionAuditLog.create({
            data: {
              userId: data.performedById,
              concept: ConsumptionConcept.PHYSICAL_AUDIT_ADJUSTMENT,
              labReagentUnitId: unit.id,
              labAreaId: unit.assignedLabAreaId ?? null,
              usesCount: Math.abs(variance),
              costImpact: new Prisma.Decimal(costImpact.toFixed(4)),
              notes:
                item.notes?.trim() ||
                (variance === 0
                  ? 'Recuento físico conforme sin varianza'
                  : variance > 0
                  ? `Sobrante de +${variance} usos detectado en recuento físico de nevera`
                  : `Merma de ${variance} usos detectada en recuento físico de nevera`),
            },
          });
        }
      }

      return tx.fridgePhysicalAudit.findUnique({
        where: { id: audit.id },
        include: {
          performedBy: {
            select: { id: true, fullName: true, username: true, department: true },
          },
          items: {
            include: {
              labReagentUnit: {
                include: {
                  product: {
                    select: { id: true, name: true, sku: true, theoreticalYield: true },
                  },
                  batch: {
                    select: { id: true, lotNumber: true, expirationDate: true },
                  },
                  fridge: true,
                  assignedLabArea: true,
                },
              },
            },
          },
        },
      });
    });
  }

  static async listFridgeAudits(filter?: {
    performedById?: number;
    fridgeId?: number;
    labAreaId?: number;
    startDate?: Date | string;
    endDate?: Date | string;
    search?: string;
    userAreaIds?: number[] | null;
  }) {
    const isAreaRestricted =
      filter?.userAreaIds !== undefined && filter?.userAreaIds !== null;

    if (
      isAreaRestricted &&
      filter?.labAreaId !== undefined &&
      !filter.userAreaIds!.includes(filter.labAreaId)
    ) {
      throw createHttpError(
        403,
        'Acceso denegado: no puede consultar auditorías de un área no asignada',
        'FORBIDDEN'
      );
    }

    if (isAreaRestricted && filter!.userAreaIds!.length === 0) {
      return [];
    }

    const andConditions: Prisma.FridgePhysicalAuditWhereInput[] = [];

    if (filter?.performedById) {
      andConditions.push({ performedById: Number(filter.performedById) });
    }

    if (filter?.startDate || filter?.endDate) {
      const gte = filter.startDate ? parseStartDate(filter.startDate) : undefined;
      const lte = filter.endDate ? parseEndDate(filter.endDate) : undefined;
      if (gte && lte && lte < gte) {
        throw createHttpError(
          400,
          'Rango de fechas inválido: endDate no puede ser anterior a startDate',
          'BAD_REQUEST'
        );
      }
      andConditions.push({
        auditDate: {
          ...(gte ? { gte } : {}),
          ...(lte ? { lte } : {}),
        },
      });
    }

    if (filter?.fridgeId) {
      andConditions.push({
        items: {
          some: {
            labReagentUnit: { fridgeId: filter.fridgeId },
          },
        },
      });
    }

    if (isAreaRestricted) {
      andConditions.push({
        items: {
          some: {
            labReagentUnit: {
              assignedLabAreaId: filter?.labAreaId
                ? filter.labAreaId
                : { in: filter!.userAreaIds! },
            },
          },
        },
      });
    } else if (filter?.labAreaId) {
      andConditions.push({
        items: {
          some: {
            labReagentUnit: { assignedLabAreaId: filter.labAreaId },
          },
        },
      });
    }

    if (filter?.search) {
      andConditions.push({
        OR: [
          { code: { contains: filter.search, mode: 'insensitive' } },
          { notes: { contains: filter.search, mode: 'insensitive' } },
        ],
      });
    }

    return prisma.fridgePhysicalAudit.findMany({
      where: andConditions.length > 0 ? { AND: andConditions } : {},
      include: {
        performedBy: {
          select: { id: true, fullName: true, username: true, department: true },
        },
        items: {
          include: {
            labReagentUnit: {
              include: {
                product: {
                  select: { id: true, name: true, sku: true },
                },
                batch: {
                  select: { id: true, lotNumber: true },
                },
                fridge: true,
                assignedLabArea: true,
              },
            },
          },
        },
      },
      orderBy: { auditDate: 'desc' },
    });
  }

  static async getFridgeAuditById(
    id: number,
    userAreaIds?: number[] | null
  ) {
    const audit = await prisma.fridgePhysicalAudit.findUnique({
      where: { id },
      include: {
        performedBy: {
          select: { id: true, fullName: true, username: true, department: true },
        },
        items: {
          include: {
            labReagentUnit: {
              include: {
                product: {
                  select: { id: true, name: true, sku: true, theoreticalYield: true },
                },
                batch: {
                  select: { id: true, lotNumber: true, expirationDate: true },
                },
                fridge: true,
                assignedLabArea: true,
              },
            },
          },
        },
      },
    });

    if (!audit) {
      throw createHttpError(
        404,
        `Auditoría de nevera con ID ${id} no encontrada`,
        'NOT_FOUND'
      );
    }

    if (userAreaIds !== undefined && userAreaIds !== null) {
      const areaIdsInAudit = audit.items
        .map((it) => it.labReagentUnit.assignedLabAreaId)
        .filter((aid): aid is number => aid !== null);

      const hasForbiddenArea = areaIdsInAudit.some(
        (aid) => !userAreaIds.includes(aid)
      );
      const hasAnyAuthorizedArea =
        areaIdsInAudit.length === 0
          ? userAreaIds.length > 0
          : areaIdsInAudit.every((aid) => userAreaIds.includes(aid));

      if (hasForbiddenArea || !hasAnyAuthorizedArea) {
        throw createHttpError(
          403,
          'Acceso denegado: esta auditoría contiene unidades de otra área de laboratorio',
          'FORBIDDEN'
        );
      }
    }

    return audit;
  }

  static async reconcileFridgeAudit(auditId: number, userId: number) {
    return LabService.reconcileFridgeAudit(auditId, userId);
  }
}
