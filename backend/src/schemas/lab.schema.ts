import { z } from 'zod';
import {
  ConsumptionConcept,
  FridgeStatus,
  LabInternalRequestStatus,
  LabUnitStatus,
  LabWeeklyRunStatus,
  QuarantineInstanceType,
  QuarantineReason,
  QuarantineResolutionStatus,
  RepeatReason,
  StockOwnership,
} from '@prisma/client';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
  StockQuantitySchema,
} from './stock-adjustment.schema.js';

const NonNegativeIntSchema = z
  .number({ message: 'Debe ser un número entero no negativo' })
  .int('Debe ser un número entero')
  .min(0, 'No se permiten valores negativos')
  .max(1_000_000, 'Valor excede el límite permitido');

const PositiveUsesIntSchema = z
  .number({ message: 'Debe ser un número entero positivo' })
  .int('Debe ser un número entero')
  .min(1, 'Debe ser al menos 1')
  .max(1_000_000, 'Valor excede el límite permitido');

const DateInputSchema = z
  .union([z.string().trim().min(1), z.date()])
  .refine((val) => !Number.isNaN(new Date(val).getTime()), {
    message: 'Fecha inválida',
  });

// ==========================================
// PARAM SCHEMAS
// ==========================================
export const LabIntIdParamSchema = z
  .object({
    id: PositiveIntSchema,
  })
  .strict();

export const LabBigIntIdParamSchema = z
  .object({
    id: PositiveBigIntSchema,
  })
  .strict();

// ==========================================
// 1. NEVERAS / FRIDGES
// ==========================================
export const ListFridgesQuerySchema = z
  .object({
    locationId: PositiveIntSchema.optional(),
  })
  .strict();

export const CreateFridgeSchema = z
  .object({
    locationId: PositiveIntSchema,
    code: z.string().trim().min(1, 'code es obligatorio').max(50),
    name: z.string().trim().min(1, 'name es obligatorio').max(150),
    targetTempCelsius: z.number().finite().min(-200).max(100).nullish(),
    status: z.nativeEnum(FridgeStatus).optional(),
    description: z.string().trim().max(500).nullish(),
  })
  .strict();

export const AssignUnitToFridgeSchema = z
  .object({
    unitId: PositiveBigIntSchema,
    fridgeId: PositiveIntSchema.optional(),
    reason: z.string().trim().max(500).nullish(),
  })
  .strict();

export const AssignBatchToFridgeSchema = z
  .object({
    batchId: PositiveBigIntSchema,
    quantityBoxes: StockQuantitySchema.optional(),
    ownershipType: z.nativeEnum(StockOwnership).optional(),
    researchProjectId: PositiveIntSchema.nullish(),
    status: z.nativeEnum(LabUnitStatus).optional(),
    isDonation: z.boolean().optional(),
    notes: z.string().trim().max(500).nullish(),
  })
  .strict();

// ==========================================
// 2. UNIDADES / FRASCOS Y CONSUMOS DIRECTOS
// ==========================================
export const ListLabUnitsQuerySchema = z
  .object({
    status: z.nativeEnum(LabUnitStatus).optional(),
    fridgeId: PositiveIntSchema.optional(),
    productId: PositiveBigIntSchema.optional(),
    labAreaId: PositiveIntSchema.optional(),
    ownershipType: z.nativeEnum(StockOwnership).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const ListAvailableReagentsQuerySchema = z
  .object({
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const ListRecentConsumptionsQuerySchema = z
  .object({
    limit: PositiveIntSchema.optional(),
  })
  .strict();

export const RegisterReagentConsumptionSchema = z
  .object({
    batchId: PositiveBigIntSchema,
    quantity: StockQuantitySchema,
    diagnosticProtocol: z
      .string()
      .trim()
      .min(1, 'diagnosticProtocol es obligatorio')
      .max(200),
    departmentSection: z
      .string()
      .trim()
      .min(1, 'departmentSection es obligatorio')
      .max(200),
    notes: z.string().trim().max(1000).nullish(),
  })
  .strict();

export const ConsumeLabUnitSchema = z
  .object({
    amountUsed: PositiveUsesIntSchema,
    reason: z.string().trim().max(500).nullish(),
  })
  .strict();

export const TransferFridgeSchema = z
  .object({
    toFridgeId: PositiveIntSchema,
    reason: z.string().trim().max(500).nullish(),
  })
  .strict();

export const DiscardLabUnitSchema = z
  .object({
    reason: z.string().trim().min(1, 'Debe justificar el motivo del descarte').max(500),
  })
  .strict();

// ==========================================
// 3. CUARENTENA TÉCNICA
// ==========================================
export const PutUnitInQuarantineSchema = z
  .object({
    quarantineReason: z.nativeEnum(QuarantineReason),
    description: z.string().trim().min(1, 'description es obligatorio').max(1000),
    evidenceUrl: z.string().trim().max(500).nullish(),
    labAreaId: PositiveIntSchema.nullish(),
  })
  .strict();

export const ResolveQuarantineSchema = z
  .object({
    resolutionStatus: z.nativeEnum(QuarantineResolutionStatus),
    resolutionNotes: z
      .string()
      .trim()
      .min(1, 'resolutionNotes es obligatorio')
      .max(1000),
  })
  .strict();

export const ListQuarantineQuerySchema = z
  .object({
    instanceType: z.nativeEnum(QuarantineInstanceType).optional(),
    resolutionStatus: z.nativeEnum(QuarantineResolutionStatus).optional(),
    labAreaId: PositiveIntSchema.optional(),
  })
  .strict();

// ==========================================
// 4. ÁREAS DE LABORATORIO
// ==========================================
export const ListLabAreasQuerySchema = z
  .object({
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const CreateLabAreaSchema = z
  .object({
    code: z.string().trim().min(1, 'code es obligatorio').max(50),
    name: z.string().trim().min(1, 'name es obligatorio').max(150),
    description: z.string().trim().max(1000).nullish(),
  })
  .strict();

export const UpdateLabAreaSchema = z
  .object({
    name: z.string().trim().min(1).max(150).optional(),
    description: z.string().trim().max(1000).nullish(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const AssignUsersToLabAreaSchema = z
  .object({
    userIds: z.array(PositiveIntSchema).max(500),
  })
  .strict();

// ==========================================
// 5. EXÁMENES CLÍNICOS
// ==========================================
export const ListLabExamsQuerySchema = z
  .object({
    areaId: PositiveIntSchema.optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const CreateLabExamSchema = z
  .object({
    code: z.string().trim().min(1, 'code es obligatorio').max(50),
    name: z.string().trim().min(1, 'name es obligatorio').max(200),
    description: z.string().trim().max(1000).nullish(),
    areaId: PositiveIntSchema.nullish(),
    defaultCalibratorUses: NonNegativeIntSchema.optional(),
    defaultControlUses: NonNegativeIntSchema.optional(),
    compatibleProductIds: z.array(PositiveBigIntSchema).max(200).optional(),
  })
  .strict();

export const UpdateLabExamSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(1000).nullish(),
    areaId: PositiveIntSchema.nullish(),
    isActive: z.boolean().optional(),
    defaultCalibratorUses: NonNegativeIntSchema.optional(),
    defaultControlUses: NonNegativeIntSchema.optional(),
    compatibleProductIds: z.array(PositiveBigIntSchema).max(200).optional(),
  })
  .strict();

// ==========================================
// 6. SOLICITUDES INTERNAS Y FEFO
// ==========================================
export const ListInternalRequestsQuerySchema = z
  .object({
    labAreaId: PositiveIntSchema.optional(),
    status: z.nativeEnum(LabInternalRequestStatus).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

const CreateInternalRequestItemSchema = z
  .object({
    productId: PositiveBigIntSchema,
    requestedUsesOrUnits: PositiveUsesIntSchema,
  })
  .strict();

export const CreateInternalRequestSchema = z
  .object({
    labAreaId: PositiveIntSchema,
    justification: z.string().trim().min(1, 'justification es obligatorio').max(1000),
    items: z
      .array(CreateInternalRequestItemSchema)
      .min(1, 'La solicitud debe contener al menos un ítem')
      .max(200),
  })
  .strict();

const ItemAssignmentSchema = z
  .object({
    itemId: PositiveIntSchema,
    assignedLabUnitId: PositiveBigIntSchema,
  })
  .strict();

export const ApproveInternalRequestSchema = z
  .object({
    reviewNotes: z.string().trim().max(1000).nullish(),
    preserveSealed: z.boolean().optional(),
    itemAssignments: z.array(ItemAssignmentSchema).max(200).optional(),
  })
  .strict();

export const RejectInternalRequestSchema = z
  .object({
    reviewNotes: z
      .string()
      .trim()
      .min(1, 'reviewNotes es obligatorio para rechazar la solicitud')
      .max(1000),
  })
  .strict();

// ==========================================
// 7. CORRIDAS SEMANALES Y ACCIONES RÁPIDAS
// ==========================================
export const ListWeeklyRunsQuerySchema = z
  .object({
    labAreaId: PositiveIntSchema.optional(),
    labExamId: PositiveIntSchema.optional(),
    status: z.nativeEnum(LabWeeklyRunStatus).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const CreateWeeklyRunSchema = z
  .object({
    labAreaId: PositiveIntSchema,
    labExamId: PositiveIntSchema,
    weekStartDate: DateInputSchema,
    weekEndDate: DateInputSchema,
    notes: z.string().trim().max(1000).nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const start = new Date(data.weekStartDate);
    const end = new Date(data.weekEndDate);
    if (end < start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'weekEndDate no puede ser anterior a weekStartDate',
        path: ['weekEndDate'],
      });
    }
  });

const CloseWeeklyRunConsumptionItemSchema = z
  .object({
    labReagentUnitId: PositiveBigIntSchema,
    rolloverUnitId: PositiveBigIntSchema.nullish(),
    allowExpiredOverride: z.boolean().optional(),
    allowOverYield: z.boolean().optional(),
    externalCalibratorUnitId: PositiveBigIntSchema.nullish(),
    patientUses: NonNegativeIntSchema.optional().default(0),
    repeatUses: NonNegativeIntSchema.optional().default(0),
    repeatReason: z.nativeEnum(RepeatReason).nullish(),
    repeatNotes: z.string().trim().max(1000).nullish(),
    calibratorUses: NonNegativeIntSchema.nullish(),
    calibratorNotes: z.string().trim().max(1000).nullish(),
    controlUses: NonNegativeIntSchema.nullish(),
    wasteUses: NonNegativeIntSchema.optional().default(0),
    isPhysicallyExhausted: z.boolean().optional(),
    reportedRemainingUses: NonNegativeIntSchema.nullish(),
    isPrimaryKitDepleted: z.boolean().optional(),
    primaryKitPhysicalRemainingUses: NonNegativeIntSchema.nullish(),
    isExternalCalibratorDepleted: z.boolean().optional(),
    externalCalibratorPhysicalRemainingUses: NonNegativeIntSchema.nullish(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (
      item.externalCalibratorUnitId &&
      item.externalCalibratorUnitId === item.labReagentUnitId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'externalCalibratorUnitId no puede ser la misma unidad que labReagentUnitId',
        path: ['externalCalibratorUnitId'],
      });
    }
    if (item.rolloverUnitId && item.rolloverUnitId === item.labReagentUnitId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'rolloverUnitId no puede ser la misma unidad que labReagentUnitId',
        path: ['rolloverUnitId'],
      });
    }
  });

export const CloseWeeklyRunSchema = z
  .object({
    totalValidPatientExams: NonNegativeIntSchema.optional().default(0),
    notes: z.string().trim().max(1000).nullish(),
    allowExpiredOverride: z.boolean().optional(),
    allowOverYield: z.boolean().optional(),
    consumptions: z
      .array(CloseWeeklyRunConsumptionItemSchema)
      .min(1, 'consumptions debe ser una lista no vacía de consumos de reactivos')
      .max(100),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.consumptions.forEach((c, idx) => {
      const key = c.labReagentUnitId.toString();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unidad de reactivo duplicada en consumptions (${key})`,
          path: ['consumptions', idx, 'labReagentUnitId'],
        });
      }
      seen.add(key);
    });
  });

export const QuickConsumeReagentSchema = z
  .object({
    examId: PositiveIntSchema,
    labAreaId: PositiveIntSchema,
    unitId: PositiveBigIntSchema,
    validPatientsCount: PositiveUsesIntSchema,
    repeatUses: NonNegativeIntSchema.optional(),
    repeatReason: z.nativeEnum(RepeatReason).nullish(),
    repeatNotes: z.string().trim().max(1000).nullish(),
    calibratorUses: NonNegativeIntSchema.optional(),
    controlUses: NonNegativeIntSchema.optional(),
    wasteUses: NonNegativeIntSchema.optional(),
    isPhysicallyExhausted: z.boolean().optional(),
    reportedRemainingUses: NonNegativeIntSchema.nullish(),
    allowExpiredOverride: z.boolean().optional(),
    allowOverYield: z.boolean().optional(),
    notes: z.string().trim().max(1000).nullish(),
  })
  .strict();

export const FailRunByCalibrationSchema = z
  .object({
    unitId: PositiveBigIntSchema,
    totalWellsWasted: PositiveUsesIntSchema,
    calibratorUses: NonNegativeIntSchema.optional(),
    controlUses: NonNegativeIntSchema.optional(),
    isPhysicallyExhausted: z.boolean().optional(),
    reportedRemainingUses: NonNegativeIntSchema.nullish(),
    notes: z.string().trim().max(1000).nullish(),
    autoCloneNewRun: z.boolean().optional(),
    allowExpiredOverride: z.boolean().optional(),
    allowOverYield: z.boolean().optional(),
  })
  .strict();

// ==========================================
// 8. AUDITORÍA 5D
// ==========================================
export const ListConsumptionAuditLogsQuerySchema = z
  .object({
    labAreaId: PositiveIntSchema.optional(),
    labExamId: PositiveIntSchema.optional(),
    weeklyRunId: PositiveIntSchema.optional(),
    concept: z.nativeEnum(ConsumptionConcept).optional(),
    labReagentUnitId: PositiveBigIntSchema.optional(),
    startDate: DateInputSchema.optional(),
    endDate: DateInputSchema.optional(),
  })
  .strict();
