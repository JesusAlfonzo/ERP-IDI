import { z } from 'zod';
import { BatchStatus, IncidentType, StockMovementType } from '@prisma/client';

const MAX_DECIMAL_12_2 = 9_999_999_999.99;
const MIN_STOCK_QTY = 0.01;
const MAX_DECIMAL_18_4 = 99_999_999_999_999.9999;
const MAX_PG_INT = 2_147_483_647;

function hasAtMostDecimals(val: number, maxDecimals: number): boolean {
  if (!Number.isFinite(val)) return false;
  const factor = 10 ** maxDecimals;
  return Math.abs(Math.round(val * factor) - val * factor) < 1e-9;
}

const MAX_PG_BIGINT = 9_223_372_036_854_775_807n;

export const PositiveBigIntSchema = z
  .union([z.number(), z.string()])
  .superRefine((val, ctx) => {
    if (typeof val === 'number') {
      if (!Number.isSafeInteger(val) || val <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'El identificador debe ser un número entero positivo',
        });
      }
      return;
    }
    const trimmed = val.trim();
    if (!/^[1-9]\d{0,18}$/.test(trimmed) || BigInt(trimmed) > MAX_PG_BIGINT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El identificador debe ser un entero positivo válido dentro del rango BIGINT',
      });
    }
  })
  .transform((val) => BigInt(typeof val === 'string' ? val.trim() : val));

export const PositiveIntSchema = z
  .union([z.number(), z.string()])
  .superRefine((val, ctx) => {
    if (typeof val === 'number') {
      if (!Number.isInteger(val) || val <= 0 || val > MAX_PG_INT) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Debe ser un entero positivo válido',
        });
      }
      return;
    }
    const trimmed = val.trim();
    if (!/^[1-9]\d{0,9}$/.test(trimmed) || Number(trimmed) > MAX_PG_INT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe ser un entero positivo válido',
      });
    }
  })
  .transform((val) => Number(typeof val === 'string' ? val.trim() : val));

export const StockQuantitySchema = z
  .number({
    message: 'La cantidad debe ser un número válido',
  })
  .finite('La cantidad debe ser un número finito')
  .min(
    MIN_STOCK_QTY,
    `La cantidad debe ser al menos ${MIN_STOCK_QTY} (no se permiten valores 0, negativos ni sub-centésimos)`
  )
  .max(
    MAX_DECIMAL_12_2,
    `La cantidad excede el límite máximo permitido (${MAX_DECIMAL_12_2})`
  )
  .refine((val) => hasAtMostDecimals(val, 2), {
    message: 'La cantidad admite como máximo 2 decimales',
  });

export const CostPriceSchema = z
  .union([z.number(), z.string()])
  .superRefine((val, ctx) => {
    let num: number;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!/^\d+(\.\d{1,4})?$/.test(trimmed)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'El costo debe ser un número no negativo con máximo 4 decimales',
        });
        return;
      }
      num = Number(trimmed);
    } else {
      num = val;
    }

    if (
      !Number.isFinite(num) ||
      num < 0 ||
      num > MAX_DECIMAL_18_4 ||
      !hasAtMostDecimals(num, 4)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'El costo debe ser un número no negativo dentro del rango permitido y con máximo 4 decimales',
      });
    }
  })
  .transform((val) => Number(typeof val === 'string' ? val.trim() : val));

export const OptionalDateSchema = z
  .string()
  .trim()
  .nullish()
  .superRefine((val, ctx) => {
    if (!val) return;
    const parsed = new Date(val);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La fecha proporcionada no tiene un formato válido',
      });
      return;
    }
    const year = parsed.getUTCFullYear();
    if (year < 1900 || year > 2100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La fecha está fuera del rango permitido (1900-2100)',
      });
    }
  })
  .transform((val) => (val ? new Date(val) : null));

export const AdjustmentNewBatchSchema = z
  .object({
    productId: PositiveBigIntSchema,
    lotNumber: z
      .string()
      .trim()
      .min(1, 'El número de lote es obligatorio')
      .max(100, 'El número de lote no puede superar 100 caracteres'),
    expirationDate: OptionalDateSchema,
    locationId: PositiveIntSchema,
    costPrice: CostPriceSchema.optional().default(0),
    origin: z
      .string()
      .trim()
      .min(1, 'El origen no puede estar vacío')
      .max(100, 'El origen no puede superar 100 caracteres')
      .optional()
      .default('Ajuste'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.expirationDate instanceof Date &&
      !Number.isNaN(data.expirationDate.getTime())
    ) {
      const now = new Date();
      const todayUtc = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate()
      );
      const expUtc = Date.UTC(
        data.expirationDate.getUTCFullYear(),
        data.expirationDate.getUTCMonth(),
        data.expirationDate.getUTCDate()
      );
      if (expUtc < todayUtc) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'No se puede registrar un lote nuevo con fecha de vencimiento anterior al día de hoy',
          path: ['expirationDate'],
        });
      }
    }
  });

export const StockAdjustmentItemSchema = z
  .object({
    batchId: PositiveBigIntSchema.optional(),
    newBatch: AdjustmentNewBatchSchema.optional(),
    action: z.enum(['INCREMENTO', 'DECREMENTO'], {
      message: 'La acción debe ser INCREMENTO o DECREMENTO',
    }),
    quantity: StockQuantitySchema,
    reason: z
      .string()
      .trim()
      .max(500, 'El motivo no puede superar 500 caracteres')
      .nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.batchId && !data.newBatch) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Debe indicar un lote existente o los datos para crear un nuevo lote',
        path: ['batchId'],
      });
    }
    if (data.batchId && data.newBatch) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'No puede especificar batchId y newBatch simultáneamente en el mismo ítem',
        path: ['newBatch'],
      });
    }
    if (data.newBatch && data.action !== 'INCREMENTO') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'La creación de un lote nuevo solo está permitida en ajustes de INCREMENTO (entrada)',
        path: ['action'],
      });
    }
  });

export const StockAdjustmentSchema = z
  .object({
    notes: z
      .string()
      .trim()
      .min(3, 'El motivo o nota debe tener al menos 3 caracteres')
      .max(1000, 'Las notas no pueden superar 1000 caracteres')
      .optional(),
    items: z
      .array(StockAdjustmentItemSchema)
      .min(1, 'Debe incluir al menos un ítem a ajustar')
      .max(200, 'No se pueden procesar más de 200 ítems en un solo ajuste'),
  })
  .strict();

export const DirectWasteSchema = z
  .object({
    wastes: z
      .array(
        z
          .object({
            batchId: PositiveBigIntSchema,
            quantity: StockQuantitySchema,
            reason: z
              .string()
              .trim()
              .min(
                5,
                'El motivo del descarte debe ser explícito (mín. 5 caracteres)'
              )
              .max(500, 'El motivo no puede superar 500 caracteres'),
          })
          .strict()
      )
      .min(1, 'Debe incluir al menos una merma')
      .max(200, 'No se pueden procesar más de 200 mermas en una sola solicitud'),
  })
  .strict();

export const BatchStatusUpdateSchema = z
  .object({
    status: z.nativeEnum(BatchStatus, {
      message: `Estado inválido. Opciones: ${Object.values(BatchStatus).join(', ')}`,
    }),
    incidentType: z.nativeEnum(IncidentType).optional(),
    reason: z
      .string()
      .trim()
      .min(5, 'El motivo del cambio debe tener al menos 5 caracteres')
      .max(1000, 'El motivo no puede superar 1000 caracteres')
      .nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const requiresIncident =
      data.status === BatchStatus.EN_CUARENTENA ||
      data.status === BatchStatus.DEFECTUOSO;

    if (requiresIncident) {
      if (!data.incidentType) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Debe especificar el tipo de incidente al bloquear o enviar a cuarentena',
          path: ['incidentType'],
        });
      }
      if (!data.reason || data.reason.trim().length < 5) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Debe justificar el motivo del bloqueo (mín. 5 caracteres)',
          path: ['reason'],
        });
      }
    }

    if (
      data.status === BatchStatus.VENCIDO &&
      (!data.reason || data.reason.trim().length < 5)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Debe justificar el motivo al declarar un lote vencido (mín. 5 caracteres)',
        path: ['reason'],
      });
    }
  });

export const InventoryIdParamSchema = z.object({
  id: PositiveBigIntSchema,
});

const ValidDateQueryString = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(new Date(val).getTime()), {
    message: 'Fecha de filtro inválida',
  });

export const InventorySummaryQuerySchema = z.object({
  categoryId: PositiveIntSchema.optional(),
  locationId: PositiveIntSchema.optional(),
  search: z.string().trim().max(200).optional(),
  lowStockOnly: z.enum(['true', 'false']).optional(),
});

export const InventoryCatalogQuerySchema = z
  .object({
    categoryId: PositiveIntSchema.optional(),
    brandId: PositiveIntSchema.optional(),
    unitId: PositiveIntSchema.optional(),
    locationId: PositiveIntSchema.optional(),
    search: z.string().trim().max(200).optional(),
    isReagent: z.enum(['true', 'false']).optional(),
    includeInactive: z.enum(['true', 'false']).optional(),
    isActive: z.enum(['true', 'false']).optional(),
    page: PositiveIntSchema.optional(),
    limit: PositiveIntSchema.refine((v) => v <= 200, {
      message: 'El límite máximo por página es 200',
    }).optional(),
  })
  .strict();

export const InventoryBatchesQuerySchema = z.object({
  productId: PositiveBigIntSchema.optional(),
  locationId: PositiveIntSchema.optional(),
  status: z.nativeEnum(BatchStatus).optional(),
  search: z.string().trim().max(200).optional(),
  page: PositiveIntSchema.optional(),
  limit: PositiveIntSchema.optional(),
});

export const InventoryAlertsQuerySchema = z.object({
  days: PositiveIntSchema.refine((v) => v <= 3650, {
    message: 'El umbral de días debe estar entre 1 y 3650',
  }).optional(),
});

export const InventoryMovementsQuerySchema = z.object({
  page: PositiveIntSchema.optional(),
  limit: PositiveIntSchema.optional(),
  batchId: PositiveBigIntSchema.optional(),
  productId: PositiveBigIntSchema.optional(),
  orderId: PositiveBigIntSchema.optional(),
  search: z.string().trim().max(200).optional(),
  type: z.nativeEnum(StockMovementType).optional(),
  types: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .refine(
      (val) => {
        if (!val) return true;
        const list = Array.isArray(val) ? val : val.split(',');
        return list.every((t) =>
          Object.values(StockMovementType).includes(
            t.trim() as StockMovementType
          )
        );
      },
      { message: 'Uno o más tipos de movimiento en types son inválidos' }
    ),
  startDate: ValidDateQueryString.optional(),
  endDate: ValidDateQueryString.optional(),
}).superRefine((data, ctx) => {
  if (data.startDate && data.endDate) {
    const start = new Date(data.startDate);
    const end = new Date(data.endDate);
    if (start.getTime() > end.getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La fecha de inicio (startDate) no puede ser posterior a la fecha de fin (endDate)',
        path: ['endDate'],
      });
    }
  }
});

export type StockAdjustmentDTO = z.infer<typeof StockAdjustmentSchema>;
export type DirectWasteDTO = z.infer<typeof DirectWasteSchema>;
export type BatchStatusUpdateDTO = z.infer<typeof BatchStatusUpdateSchema>;
