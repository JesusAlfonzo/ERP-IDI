import { z } from 'zod';

const PG_INT4_MAX = 2_147_483_647;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseExportDate(
  value: string,
  isEndOfDay = false
): Date | null {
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

const positiveIntQuerySchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Debe ser un entero positivo válido')
  .transform((val) => Number(val))
  .refine(
    (val) => Number.isSafeInteger(val) && val > 0 && val <= PG_INT4_MAX,
    { message: 'Debe ser un entero positivo dentro del rango permitido' }
  );

const positiveBigIntQuerySchema = z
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

const positiveIntBodySchema = z
  .number({ message: 'Debe ser un entero positivo' })
  .int('Debe ser un número entero')
  .positive('Debe ser mayor que cero')
  .max(PG_INT4_MAX, 'Excede el rango permitido');

const positiveProductIdBodySchema = z
  .union([
    z.number().int().positive(),
    z
      .string()
      .trim()
      .regex(/^\d+$/, 'productId debe ser un entero positivo')
      .refine((v) => BigInt(v) > 0n, 'productId debe ser mayor que cero'),
  ])
  .transform((v) => String(v));

const validDateStringSchema = z
  .string({ message: 'La fecha debe ser una cadena de texto' })
  .trim()
  .refine((val) => parseExportDate(val, false) !== null, {
    message: 'Formato de fecha inválido (use YYYY-MM-DD o ISO-8601)',
  });

export const inventoryValuationQuerySchema = z
  .object({
    productId: positiveBigIntQuerySchema.optional(),
    categoryId: positiveIntQuerySchema.optional(),
    locationId: positiveIntQuerySchema.optional(),
  })
  .strict();

export const kardexQuerySchema = z
  .object({
    startDate: validDateStringSchema.optional(),
    endDate: validDateStringSchema.optional(),
    productId: positiveBigIntQuerySchema.optional(),
    locationId: positiveIntQuerySchema.optional(),
  })
  .strict()
  .refine(
    (data) => {
      if (!data.startDate || !data.endDate) return true;
      const start = parseExportDate(data.startDate, false);
      const end = parseExportDate(data.endDate, true);
      if (!start || !end) return false;
      return start.getTime() <= end.getTime();
    },
    {
      message: 'startDate no puede ser mayor que endDate',
      path: ['startDate'],
    }
  );

export const exportJobIdParamSchema = z
  .object({
    jobId: z
      .string({ message: 'El ID del trabajo es obligatorio' })
      .regex(
        /^[a-zA-Z0-9_-]{1,128}$/,
        'El ID del trabajo tiene un formato inválido'
      ),
  })
  .strict();

const exportJobFiltersSchema = z
  .object({
    startDate: validDateStringSchema.optional(),
    endDate: validDateStringSchema.optional(),
    productId: positiveProductIdBodySchema.optional(),
    categoryId: positiveIntBodySchema.optional(),
    locationId: positiveIntBodySchema.optional(),
  })
  .strict()
  .refine(
    (data) => {
      if (!data.startDate || !data.endDate) return true;
      const start = parseExportDate(data.startDate, false);
      const end = parseExportDate(data.endDate, true);
      if (!start || !end) return false;
      return start.getTime() <= end.getTime();
    },
    {
      message: 'startDate no puede ser mayor que endDate',
      path: ['startDate'],
    }
  );

export const createExportJobSchema = z
  .object({
    type: z.enum(['inventory-valuation', 'kardex'], {
      message:
        'Tipo de exportación inválido. Valores permitidos: inventory-valuation, kardex',
    }),
    filters: exportJobFiltersSchema.optional(),
  })
  .strict();

export type ExportFiltersDTO = {
  startDate?: string;
  endDate?: string;
  productId?: string;
  categoryId?: number;
  locationId?: number;
};
