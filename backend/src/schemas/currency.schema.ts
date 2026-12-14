import { z } from 'zod';
import {
  isValidCalendarDate,
  MAX_EXCHANGE_RATE,
  MIN_EXCHANGE_RATE,
} from './exchange-rate.schema.js';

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

/**
 * Validación estricta de query para GET /api/currencies.
 * Permite `_t` como cache-buster del frontend.
 */
export const getCurrenciesQuerySchema = z
  .object({
    _t: z.string().optional(),
  })
  .strict();

/**
 * Validación estricta del body para POST y PUT /api/currencies/rate.
 */
export const registerCurrencyRateBodySchema = z
  .object({
    currencyId: currencyIdSchema.optional(),
    code: currencyCodeSchema.optional(),
    rate: positiveRateSchema.optional(),
    usdRate: positiveRateSchema.optional(),
    eurRate: positiveRateSchema.optional(),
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
      data.eurRate !== undefined;

    if (!hasAnyUpdate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message:
          'Debe especificar una moneda y tasa válida (currencyId + rate, code + rate, usdRate o eurRate)',
      });
    }
  });

export type RegisterCurrencyRateBody = z.infer<
  typeof registerCurrencyRateBodySchema
>;
export type GetCurrenciesQuery = z.infer<typeof getCurrenciesQuerySchema>;
