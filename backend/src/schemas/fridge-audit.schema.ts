import { z } from 'zod';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
} from './stock-adjustment.schema.js';

const MAX_PHYSICAL_USES = 1_000_000;

const DateInputSchema = z
  .string()
  .trim()
  .min(1, 'Fecha inválida')
  .refine((val) => !Number.isNaN(new Date(val).getTime()), {
    message: 'Fecha inválida',
  });

export const FridgeAuditIdParamSchema = z
  .object({
    id: PositiveIntSchema,
  })
  .strict();

const CreateFridgeAuditItemSchema = z
  .object({
    labReagentUnitId: PositiveBigIntSchema,
    physicalRemainingUses: z
      .number({ message: 'physicalRemainingUses debe ser un número entero válido' })
      .int('physicalRemainingUses debe ser un número entero')
      .min(0, 'Los usos físicos no pueden ser negativos')
      .max(
        MAX_PHYSICAL_USES,
        `physicalRemainingUses excede el límite máximo permitido (${MAX_PHYSICAL_USES})`
      ),
    notes: z.string().trim().max(1000).nullish(),
  })
  .strict();

export const CreateFridgeAuditSchema = z
  .object({
    fridgeId: PositiveIntSchema.optional(),
    notes: z.string().trim().max(1000).nullish(),
    autoReconcile: z.boolean().optional(),
    items: z
      .array(CreateFridgeAuditItemSchema)
      .min(1, 'Debe enviar al menos un ítem para auditar')
      .max(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.items.forEach((item, idx) => {
      const key = item.labReagentUnitId.toString();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unidad de reactivo duplicada en items (${key})`,
          path: ['items', idx, 'labReagentUnitId'],
        });
      }
      seen.add(key);
    });
  });

export const ListFridgeAuditsQuerySchema = z
  .object({
    performedById: PositiveIntSchema.optional(),
    fridgeId: PositiveIntSchema.optional(),
    labAreaId: PositiveIntSchema.optional(),
    startDate: DateInputSchema.optional(),
    endDate: DateInputSchema.optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startDate && data.endDate) {
      const start = new Date(data.startDate);
      const end = new Date(data.endDate);
      if (end < start) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'endDate no puede ser anterior a startDate',
          path: ['endDate'],
        });
      }
    }
  });
