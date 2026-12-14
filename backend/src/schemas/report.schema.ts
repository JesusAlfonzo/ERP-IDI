import { z } from 'zod';

const PG_INT4_MAX = 2_147_483_647;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseReportDate(
  value: string | Date,
  isEndOfDay = false
): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const trimmed = value.trim();
  if (DATE_ONLY_REGEX.test(trimmed)) {
    const parts = trimmed.split('-').map(Number);
    const year = parts[0];
    const month = parts[1];
    const day = parts[2];
    if (year === undefined || month === undefined || day === undefined) {
      return null;
    }
    const date = new Date(
      Date.UTC(
        year,
        month - 1,
        day,
        isEndOfDay ? 23 : 0,
        isEndOfDay ? 59 : 0,
        isEndOfDay ? 59 : 0,
        isEndOfDay ? 999 : 0
      )
    );
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date;
  }

  if (ISO_DATETIME_REGEX.test(trimmed)) {
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  return null;
}

const positiveIntStringSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Debe ser un entero positivo válido')
  .transform((val) => Number(val))
  .refine(
    (val) => Number.isSafeInteger(val) && val > 0 && val <= PG_INT4_MAX,
    { message: 'Debe ser un entero positivo dentro del rango permitido' }
  );

const positiveBigIntStringSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Debe ser un identificador numérico positivo')
  .refine(
    (val) => {
      try {
        return BigInt(val) > 0n;
      } catch {
        return false;
      }
    },
    { message: 'Debe ser un identificador mayor que cero' }
  );

const validDateStringSchema = z
  .string({ message: 'La fecha debe ser una cadena de texto' })
  .trim()
  .refine((val) => parseReportDate(val, false) !== null, {
    message: 'Formato de fecha inválido (use YYYY-MM-DD o ISO-8601)',
  });

export const dashboardQuerySchema = z.object({}).strict();

export const financialByExamQuerySchema = z
  .object({
    examId: positiveIntStringSchema.optional(),
    labExamId: positiveIntStringSchema.optional(),
    labAreaId: positiveIntStringSchema.optional(),
    startDate: validDateStringSchema.optional(),
    endDate: validDateStringSchema.optional(),
  })
  .strict()
  .refine(
    (data) => {
      if (!data.startDate || !data.endDate) return true;
      const start = parseReportDate(data.startDate, false);
      const end = parseReportDate(data.endDate, true);
      if (!start || !end) return false;
      return start.getTime() <= end.getTime();
    },
    {
      message: 'startDate no puede ser mayor que endDate',
      path: ['startDate'],
    }
  );

export const financialByAreaQuerySchema = z
  .object({
    labAreaId: positiveIntStringSchema.optional(),
    startDate: validDateStringSchema.optional(),
    endDate: validDateStringSchema.optional(),
  })
  .strict()
  .refine(
    (data) => {
      if (!data.startDate || !data.endDate) return true;
      const start = parseReportDate(data.startDate, false);
      const end = parseReportDate(data.endDate, true);
      if (!start || !end) return false;
      return start.getTime() <= end.getTime();
    },
    {
      message: 'startDate no puede ser mayor que endDate',
      path: ['startDate'],
    }
  );

export const traceabilityQuerySchema = z
  .object({
    batchId: positiveBigIntStringSchema.optional(),
    productId: positiveBigIntStringSchema.optional(),
    lotNumber: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .refine(
    (data) => Boolean(data.batchId || data.productId || data.lotNumber),
    {
      message:
        'Debe proporcionar batchId, productId o lotNumber para la trazabilidad',
      path: ['batchId'],
    }
  );

export const traceabilityOptionalQuerySchema = z
  .object({
    batchId: positiveBigIntStringSchema.optional(),
    productId: positiveBigIntStringSchema.optional(),
    lotNumber: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const traceabilityItemParamSchema = z
  .object({
    id: positiveBigIntStringSchema,
  })
  .strict();

export const traceabilityBatchParamSchema = z
  .object({
    batchId: positiveBigIntStringSchema,
  })
  .strict();

export const traceabilityProductParamSchema = z
  .object({
    productId: positiveBigIntStringSchema,
  })
  .strict();
