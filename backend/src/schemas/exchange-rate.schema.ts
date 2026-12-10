import { z } from 'zod';

/**
 * Límite máximo seguro compatible con PostgreSQL Decimal(18, 4) y precisión IEEE-754.
 */
export const MAX_EXCHANGE_RATE = 999_999_999_999.9999;
export const MIN_EXCHANGE_RATE = 0.0001;

const YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valida que una cadena YYYY-MM-DD corresponda a una fecha real del calendario gregoriano
 * (rechaza 2026-02-30, 2026-02-29 en año no bisiesto, 2026-13-01, etc.).
 */
export function isValidCalendarDate(dateStr: string): boolean {
  if (!YYYY_MM_DD_REGEX.test(dateStr)) {
    return false;
  }

  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

const calendarDateSchema = z
  .string({ message: 'La fecha debe ser una cadena en formato YYYY-MM-DD' })
  .trim()
  .refine(isValidCalendarDate, {
    message: 'La fecha debe tener formato YYYY-MM-DD y existir en el calendario',
  });

const positiveRateSchema = z
  .number({ message: 'La tasa de cambio debe ser un número válido' })
  .finite('La tasa de cambio debe ser un número finito')
  .gt(0, 'La tasa de cambio debe ser mayor que 0')
  .min(
    MIN_EXCHANGE_RATE,
    `La tasa de cambio mínima permitida es ${MIN_EXCHANGE_RATE}`
  )
  .max(
    MAX_EXCHANGE_RATE,
    `La tasa de cambio excede el máximo permitido (${MAX_EXCHANGE_RATE})`
  )
  .refine((val) => Number(val.toFixed(4)) === val, {
    message: 'La tasa de cambio admite un máximo de 4 decimales (Decimal 18,4)',
  });

const currencyIdSchema = z
  .number({ message: 'currencyId debe ser un número entero positivo' })
  .int('currencyId debe ser un número entero')
  .positive('currencyId debe ser mayor que 0');

const currencyCodeSchema = z
  .string({ message: 'code debe ser una cadena válida' })
  .trim()
  .min(2, 'El código de moneda debe tener al menos 2 caracteres')
  .max(10, 'El código de moneda no puede exceder 10 caracteres')
  .transform((val) => val.toUpperCase());

const rateArrayItemSchema = z
  .object({
    currencyId: currencyIdSchema.optional(),
    code: currencyCodeSchema.optional(),
    rate: positiveRateSchema,
  })
  .strict()
  .refine((item) => item.currencyId !== undefined || item.code !== undefined, {
    message: 'Cada elemento en rates debe especificar currencyId o code',
  });

const ratesRecordSchema = z
  .record(z.string().trim().min(1), positiveRateSchema)
  .refine((rec) => Object.keys(rec).length > 0, {
    message: 'El objeto rates debe contener al menos una moneda',
  });

/**
 * Validación de query para GET /api/exchange-rates/by-date?date=YYYY-MM-DD
 * Permite `_t` opcional como cache-buster del frontend.
 */
export const getExchangeRatesByDateQuerySchema = z
  .object({
    date: calendarDateSchema.optional(),
    _t: z.string().optional(),
  })
  .strict();

/**
 * Validación estricta del body para POST/PUT /api/exchange-rates y /api/exchange-rates/current
 */
export const updateExchangeRatesBodySchema = z
  .object({
    currencyId: currencyIdSchema.optional(),
    code: currencyCodeSchema.optional(),
    rate: positiveRateSchema.optional(),
    usdRate: positiveRateSchema.optional(),
    eurRate: positiveRateSchema.optional(),
    rates: z.union([z.array(rateArrayItemSchema).min(1), ratesRecordSchema]).optional(),
    effectiveDate: calendarDateSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasCurrencyTarget =
      data.currencyId !== undefined || data.code !== undefined;
    const hasRate = data.rate !== undefined;

    if (hasCurrencyTarget && !hasRate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rate'],
        message: 'Debe especificar rate cuando envía currencyId o code',
      });
    }

    if (hasRate && !hasCurrencyTarget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['currencyId'],
        message: 'Debe especificar currencyId o code cuando envía rate',
      });
    }

    const hasAnyUpdate =
      (hasCurrencyTarget && hasRate) ||
      data.usdRate !== undefined ||
      data.eurRate !== undefined ||
      data.rates !== undefined;

    if (!hasAnyUpdate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message:
          'Debe especificar al menos una tasa de cambio válida a actualizar (currencyId + rate, code + rate, usdRate, eurRate o rates)',
      });
    }
  });

export type UpdateExchangeRatesBody = z.infer<
  typeof updateExchangeRatesBodySchema
>;
export type GetExchangeRatesByDateQuery = z.infer<
  typeof getExchangeRatesByDateQuerySchema
>;
