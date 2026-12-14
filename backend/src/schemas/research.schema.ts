import { z } from 'zod';
import {
  ResearchProjectType,
  ResearchProjectStatus,
  ResearchMemberRole,
  ResearchInvestorType,
  ResearchTransferDirection,
  ResearchTrialStatus,
  ResearchFindingType,
  RepeatReason,
} from '@prisma/client';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
} from './stock-adjustment.schema.js';

const MAX_DECIMAL_18_4 = 9_999_999_999_999.9999;

function hasAtMostDecimals(val: number, maxDecimals: number): boolean {
  if (!Number.isFinite(val)) return false;
  const factor = 10 ** maxDecimals;
  return Math.abs(Math.round(val * factor) - val * factor) < 1e-7;
}

const PositiveMoneySchema = z
  .number({ message: 'Debe ser un número válido' })
  .finite('El monto debe ser un número finito')
  .positive('El monto debe ser mayor a cero')
  .max(MAX_DECIMAL_18_4, 'El monto excede el límite permitido (Decimal 18,4)')
  .refine((v) => hasAtMostDecimals(v, 4), {
    message: 'El monto admite como máximo 4 decimales',
  });

const NonNegativeMoneySchema = z
  .number({ message: 'Debe ser un número válido' })
  .finite('El valor debe ser un número finito')
  .min(0, 'No se permiten valores negativos')
  .max(MAX_DECIMAL_18_4, 'El valor excede el límite permitido (Decimal 18,4)')
  .refine((v) => hasAtMostDecimals(v, 4), {
    message: 'El valor admite como máximo 4 decimales',
  });

const PositiveUsesIntSchema = z
  .number({ message: 'Debe ser un número entero positivo' })
  .int('Debe ser un número entero')
  .min(1, 'Debe ser al menos 1')
  .max(1_000_000, 'Valor excede el límite permitido');

const NonNegativeIntSchema = z
  .number({ message: 'Debe ser un número entero no negativo' })
  .int('Debe ser un número entero')
  .min(0, 'No se permiten valores negativos')
  .max(1_000_000, 'Valor excede el límite permitido');

const DateInputSchema = z
  .union([z.string().trim().min(1, 'La fecha no puede estar vacía'), z.date()])
  .refine((val) => !Number.isNaN(new Date(val).getTime()), {
    message: 'Fecha inválida',
  });

// ==========================================
// PARAM SCHEMAS
// ==========================================
export const ResearchIntIdParamSchema = z
  .object({
    id: PositiveIntSchema,
  })
  .strict();

export const ResearchProjectMemberParamSchema = z
  .object({
    id: PositiveIntSchema,
    memberId: PositiveIntSchema,
  })
  .strict();

// ==========================================
// 1. PROYECTOS DE INVESTIGACIÓN Y DOCENCIA
// ==========================================
export const ListProjectsQuerySchema = z
  .object({
    status: z.nativeEnum(ResearchProjectStatus).optional(),
    type: z.nativeEnum(ResearchProjectType).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const CreateProjectSchema = z
  .object({
    code: z.string().trim().min(1, 'code no puede estar vacío').max(60).optional(),
    title: z.string().trim().min(1, 'title es obligatorio').max(255),
    description: z.string().trim().max(5000).nullish(),
    researchLine: z.string().trim().max(255).nullish(),
    type: z.nativeEnum(ResearchProjectType),
    status: z.nativeEnum(ResearchProjectStatus).optional(),
    startDate: DateInputSchema.nullish(),
    endDate: DateInputSchema.nullish(),
    principalInvestigatorId: PositiveIntSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startDate && data.endDate) {
      const start = new Date(data.startDate);
      const end = new Date(data.endDate);
      if (start.getTime() > end.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endDate'],
          message: 'La fecha de finalización (endDate) no puede ser anterior a la fecha de inicio (startDate)',
        });
      }
    }
  });

export const UpdateProjectSchema = z
  .object({
    title: z.string().trim().min(1, 'title no puede estar vacío').max(255).optional(),
    description: z.string().trim().max(5000).nullish(),
    researchLine: z.string().trim().max(255).nullish(),
    type: z.nativeEnum(ResearchProjectType).optional(),
    status: z.nativeEnum(ResearchProjectStatus).optional(),
    startDate: DateInputSchema.nullish(),
    endDate: DateInputSchema.nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startDate && data.endDate) {
      const start = new Date(data.startDate);
      const end = new Date(data.endDate);
      if (start.getTime() > end.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endDate'],
          message: 'La fecha de finalización (endDate) no puede ser anterior a la fecha de inicio (startDate)',
        });
      }
    }
  });

// ==========================================
// 2. MIEMBROS DE PROYECTOS
// ==========================================
export const AddProjectMemberSchema = z
  .object({
    userId: PositiveIntSchema,
    role: z.nativeEnum(ResearchMemberRole),
    canRequestMaterials: z.boolean().optional(),
    canRecordTrials: z.boolean().optional(),
  })
  .strict();

export const UpdateProjectMemberSchema = z
  .object({
    role: z.nativeEnum(ResearchMemberRole).optional(),
    canRequestMaterials: z.boolean().optional(),
    canRecordTrials: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

// ==========================================
// 3. INVERSORES Y APORTES FINANCIEROS
// ==========================================
export const ListInvestorsQuerySchema = z
  .object({
    investorType: z.nativeEnum(ResearchInvestorType).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const CreateInvestorSchema = z
  .object({
    name: z.string().trim().min(1, 'name es obligatorio').max(200),
    taxIdOrCode: z.string().trim().min(1).max(60).nullish(),
    investorType: z.nativeEnum(ResearchInvestorType),
    contactName: z.string().trim().max(150).nullish(),
    contactEmail: z.string().trim().email('contactEmail inválido').max(150).nullish(),
  })
  .strict();

export const ListInvestmentsQuerySchema = z
  .object({
    projectId: PositiveIntSchema.optional(),
    investorId: PositiveIntSchema.optional(),
  })
  .strict();

export const RecordInvestmentSchema = z
  .object({
    projectId: PositiveIntSchema,
    investorId: PositiveIntSchema,
    amount: PositiveMoneySchema,
    currency: z.string().trim().min(1, 'currency no puede estar vacío').max(10).optional(),
    investmentDate: DateInputSchema.optional(),
    purposeNotes: z.string().trim().max(2000).nullish(),
  })
  .strict();

// ==========================================
// 4. DONACIONES EN ESPECIE
// ==========================================
export const ListDonationsQuerySchema = z
  .object({
    projectId: PositiveIntSchema.optional(),
    investorId: PositiveIntSchema.optional(),
  })
  .strict();

export const DonationItemSchema = z
  .object({
    productId: PositiveBigIntSchema,
    quantity: PositiveUsesIntSchema,
    lotNumber: z.string().trim().min(1, 'lotNumber es obligatorio').max(100),
    expirationDate: DateInputSchema.nullish(),
    estimatedUnitValue: NonNegativeMoneySchema.optional().default(0),
    unitCode: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const RecordDonationSchema = z
  .object({
    projectId: PositiveIntSchema,
    investorId: PositiveIntSchema,
    donationDate: DateInputSchema.optional(),
    locationId: PositiveIntSchema.optional(),
    fridgeId: PositiveIntSchema.nullish(),
    notes: z.string().trim().max(2000).nullish(),
    items: z.array(DonationItemSchema).min(1, 'La donación debe contener al menos un ítem'),
  })
  .strict();

// ==========================================
// 5. CESIONES Y TRASPASOS DE STOCK
// ==========================================
export const ListTransfersQuerySchema = z
  .object({
    projectId: PositiveIntSchema.optional(),
  })
  .strict();

export const TransferStockSchema = z
  .object({
    sourceUnitId: PositiveBigIntSchema,
    projectId: PositiveIntSchema,
    transferredUses: PositiveUsesIntSchema,
    direction: z.nativeEnum(ResearchTransferDirection),
    reason: z.string().trim().min(1, 'reason es obligatorio').max(1000),
  })
  .strict();

// ==========================================
// 6. ENSAYOS EXPERIMENTALES
// ==========================================
export const ListTrialsQuerySchema = z
  .object({
    projectId: PositiveIntSchema.optional(),
    status: z.nativeEnum(ResearchTrialStatus).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const CreateTrialSchema = z
  .object({
    projectId: PositiveIntSchema,
    trialDate: DateInputSchema.optional(),
    title: z.string().trim().min(1, 'title es obligatorio').max(255),
    objective: z.string().trim().max(2000).nullish(),
    notes: z.string().trim().max(2000).nullish(),
  })
  .strict();

export const TrialConsumptionItemSchema = z
  .object({
    labReagentUnitId: PositiveBigIntSchema,
    externalCalibratorUnitId: PositiveBigIntSchema.nullish(),
    sampleUses: NonNegativeIntSchema.optional().default(0),
    repeatUses: NonNegativeIntSchema.optional().default(0),
    repeatReason: z.nativeEnum(RepeatReason).nullish(),
    calibratorUses: NonNegativeIntSchema.optional().default(0),
    calibratorNotes: z.string().trim().max(500).nullish(),
    controlUses: NonNegativeIntSchema.optional().default(0),
    wasteUses: NonNegativeIntSchema.optional().default(0),
    isPrimaryKitDepleted: z.boolean().optional(),
    primaryKitPhysicalRemainingUses: NonNegativeIntSchema.nullish(),
    isExternalCalibratorDepleted: z.boolean().optional(),
    externalCalibratorPhysicalRemainingUses: NonNegativeIntSchema.nullish(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const total =
      (c.sampleUses ?? 0) +
      (c.repeatUses ?? 0) +
      (c.calibratorUses ?? 0) +
      (c.controlUses ?? 0) +
      (c.wasteUses ?? 0);
    if (total <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sampleUses'],
        message: 'Cada reactivo consumido debe descontar al menos 1 uso',
      });
    }
  });

export const RecordTrialExecutionSchema = z
  .object({
    totalSamplesTested: NonNegativeIntSchema.optional().default(0),
    notes: z.string().trim().max(2000).nullish(),
    consumptions: z
      .array(TrialConsumptionItemSchema)
      .min(1, 'consumptions debe contener al menos un reactivo consumido'),
  })
  .strict();

// ==========================================
// 7. RESULTADOS OBTENIDOS E HITOS (FINDINGS)
// ==========================================
export const ListFindingsQuerySchema = z
  .object({
    projectId: PositiveIntSchema.optional(),
    trialId: PositiveIntSchema.optional(),
    findingType: z.nativeEnum(ResearchFindingType).optional(),
    isPublished: z.enum(['true', 'false']).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const CreateFindingSchema = z
  .object({
    projectId: PositiveIntSchema,
    trialId: PositiveIntSchema.nullish(),
    title: z.string().trim().min(1, 'title es obligatorio').max(255),
    findingType: z.nativeEnum(ResearchFindingType),
    summary: z.string().trim().min(1, 'summary es obligatorio').max(5000),
    conclusion: z.string().trim().max(5000).nullish(),
    attachmentUrl: z.string().trim().max(1000).nullish(),
    isPublished: z.boolean().optional(),
  })
  .strict();

export const UpdateFindingSchema = z
  .object({
    title: z.string().trim().min(1, 'title no puede estar vacío').max(255).optional(),
    findingType: z.nativeEnum(ResearchFindingType).optional(),
    summary: z.string().trim().min(1, 'summary no puede estar vacío').max(5000).optional(),
    conclusion: z.string().trim().max(5000).nullish(),
    attachmentUrl: z.string().trim().max(1000).nullish(),
    isPublished: z.boolean().optional(),
  })
  .strict();
