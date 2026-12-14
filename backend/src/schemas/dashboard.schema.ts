import { z } from 'zod';
import { parseReportDate } from './report.schema.js';

const validDateStringSchema = z
  .string({ message: 'La fecha debe ser una cadena de texto' })
  .trim()
  .min(1, 'La fecha no puede estar vacía')
  .refine((val) => parseReportDate(val) !== null, {
    message: 'Formato de fecha inválido (use YYYY-MM-DD o ISO-8601 válido)',
  });

const positiveIntQuerySchema = (min: number, max: number, label: string) =>
  z
    .string({ message: `${label} debe ser un número entero` })
    .trim()
    .regex(/^\d+$/, `${label} debe ser un entero positivo válido`)
    .transform((val) => Number(val))
    .refine((val) => Number.isSafeInteger(val) && val >= min && val <= max, {
      message: `${label} debe estar entre ${min} y ${max}`,
    });

export const dashboardMetricsQuerySchema = z
  .object({
    startDate: validDateStringSchema.optional(),
    endDate: validDateStringSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startDate && data.endDate) {
      const start = parseReportDate(data.startDate, false);
      const end = parseReportDate(data.endDate, true);
      if (start && end && start.getTime() > end.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['startDate'],
          message: 'startDate no puede ser mayor que endDate',
        });
      }
    }
  });

const MAX_EXCLUDE_IDS = 200;

export const dashboardNotificationsQuerySchema = z
  .object({
    excludeIds: z
      .string({ message: 'excludeIds debe ser una cadena separada por comas' })
      .max(4000, 'excludeIds excede la longitud máxima permitida')
      .refine(
        (val) => {
          if (val.trim() === '') return true;
          const items = val
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          return items.length <= MAX_EXCLUDE_IDS;
        },
        {
          message: `excludeIds no puede superar ${MAX_EXCLUDE_IDS} identificadores`,
        }
      )
      .optional(),
    limit: positiveIntQuerySchema(1, 100, 'limit').optional(),
    page: positiveIntQuerySchema(1, 10000, 'page').optional(),
  })
  .strict();

export const runAlertChecksSchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z
    .object({
      daysThreshold: z
        .number({ message: 'daysThreshold debe ser un número entero' })
        .int('daysThreshold debe ser un número entero')
        .min(1, 'daysThreshold debe ser al menos 1')
        .max(365, 'daysThreshold no puede exceder 365 días')
        .optional()
        .default(30),
    })
    .strict()
);

export type DashboardMetricsQuery = z.infer<typeof dashboardMetricsQuerySchema>;
export type DashboardNotificationsQuery = z.infer<
  typeof dashboardNotificationsQuerySchema
>;
export type RunAlertChecksInput = z.infer<typeof runAlertChecksSchema>;
