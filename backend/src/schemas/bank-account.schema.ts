import { z } from 'zod';
import {
  MAX_TREASURY_AMOUNT,
  TreasuryBigIntIdSchema,
  TreasuryIntIdSchema,
} from './treasury.schema.js';
import {
  isValidDirectPaymentDate,
  parseEndDateUtc,
  parseStartDateUtc,
} from './direct-payment.schema.js';

export const ALLOWED_BANK_ACCOUNT_TYPES = [
  'CORRIENTE',
  'AHORRO',
  'CUSTODIA',
  'EFECTIVO',
  'CAJA_CHICA',
  'ZELLE',
] as const;

export const ALLOWED_BANK_ACCOUNT_CURRENCIES = [
  'USD',
  'VED',
  'VES',
  'EUR',
] as const;

export const ALLOWED_MANUAL_MOVEMENT_TYPES = ['INGRESO', 'EGRESO'] as const;

export const ALLOWED_FILTER_MOVEMENT_TYPES = [
  'INGRESO',
  'EGRESO',
  'REVERSO',
] as const;

function hasAtMostTwoDecimals(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  return Math.abs(Math.round(val * 100) - val * 100) < 1e-7;
}

/**
 * Normaliza un número de cuenta eliminando espacios, guiones y símbolos
 * para detectar duplicados equivalentes (ej. "0134-0001" === "0134 0001" === "01340001").
 */
export function normalizeAccountNumber(raw: string): string {
  return raw.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

const optionalEmptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    schema.optional()
  );

const BankAccountTypeSchema = z
  .string({ message: 'El tipo de cuenta debe ser una cadena válida' })
  .trim()
  .transform((v) => v.toUpperCase())
  .refine(
    (v): v is (typeof ALLOWED_BANK_ACCOUNT_TYPES)[number] =>
      (ALLOWED_BANK_ACCOUNT_TYPES as readonly string[]).includes(v),
    {
      message: `Tipo de cuenta inválido. Valores permitidos: ${ALLOWED_BANK_ACCOUNT_TYPES.join(', ')}`,
    }
  );

const BankAccountCurrencySchema = z
  .string({ message: 'La moneda debe ser una cadena válida (USD, VED, VES o EUR)' })
  .trim()
  .transform((v) => v.toUpperCase())
  .refine(
    (v): v is (typeof ALLOWED_BANK_ACCOUNT_CURRENCIES)[number] =>
      (ALLOWED_BANK_ACCOUNT_CURRENCIES as readonly string[]).includes(v),
    {
      message: 'Moneda inválida. Valores permitidos: USD, VED, VES, EUR',
    }
  )
  .transform((v) => (v === 'VES' ? 'VED' : v) as 'USD' | 'VED' | 'EUR');

const BankAccountNumberValueSchema = z
  .string({ message: 'El número de cuenta debe ser una cadena válida' })
  .trim()
  .min(4, 'El número de cuenta debe tener al menos 4 caracteres')
  .max(64, 'El número de cuenta no puede exceder 64 caracteres')
  .refine((v) => normalizeAccountNumber(v).length >= 4, {
    message: 'El número de cuenta debe contener al menos 4 caracteres alfanuméricos',
  });

const BankAccountDateSchema = z
  .string({ message: 'La fecha debe ser una cadena válida (YYYY-MM-DD o ISO-8601)' })
  .trim()
  .refine(isValidDirectPaymentDate, {
    message:
      'La fecha debe tener formato YYYY-MM-DD o ISO-8601 y existir en el calendario',
  });

const BankAccountAmountSchema = z
  .number({ message: 'El monto debe ser un número válido' })
  .finite('El monto debe ser un número finito')
  .gt(0, 'El monto debe ser mayor a 0')
  .max(
    MAX_TREASURY_AMOUNT,
    `El monto excede el máximo permitido (${MAX_TREASURY_AMOUNT})`
  )
  .refine(hasAtMostTwoDecimals, {
    message: 'El monto admite un máximo de 2 decimales',
  });

// --- Params ---
export const BankAccountIdParamSchema = z
  .object({
    id: TreasuryIntIdSchema,
  })
  .strict();

export const BankAccountMovementIdParamSchema = z
  .object({
    id: TreasuryIntIdSchema,
    movementId: TreasuryBigIntIdSchema,
  })
  .strict();

// --- Queries ---
export const ListBankAccountsQuerySchema = z
  .object({
    activeOnly: optionalEmptyToUndefined(
      z.enum(['true', 'false'], {
        message: 'activeOnly debe ser "true" o "false"',
      })
    ),
    currency: optionalEmptyToUndefined(BankAccountCurrencySchema),
  })
  .strict();

export const ListBankAccountMovementsQuerySchema = z
  .object({
    startDate: optionalEmptyToUndefined(BankAccountDateSchema),
    endDate: optionalEmptyToUndefined(BankAccountDateSchema),
    type: optionalEmptyToUndefined(
      z.preprocess(
        (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
        z.enum(ALLOWED_FILTER_MOVEMENT_TYPES, {
          message: `Tipo de movimiento inválido. Valores permitidos: ${ALLOWED_FILTER_MOVEMENT_TYPES.join(', ')}`,
        })
      )
    ),
    limit: optionalEmptyToUndefined(
      TreasuryIntIdSchema.refine((n) => n >= 1 && n <= 200, {
        message: 'El límite debe estar entre 1 y 200',
      })
    ),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startDate && data.endDate) {
      const start = parseStartDateUtc(data.startDate);
      const end = parseEndDateUtc(data.endDate);
      if (start.getTime() > end.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['startDate'],
          message:
            'El rango de fechas es inválido: startDate no puede ser mayor que endDate',
        });
      }
    }
  });

// --- Bodies ---
export const CreateBankAccountBodySchema = z
  .object({
    bankName: z
      .string({ message: 'El nombre del banco es obligatorio' })
      .trim()
      .min(2, 'El nombre del banco debe tener al menos 2 caracteres')
      .max(150, 'El nombre del banco no puede exceder 150 caracteres'),
    accountNumber: z
      .preprocess(
        (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
        BankAccountNumberValueSchema.nullish()
      )
      .optional(),
    type: BankAccountTypeSchema,
    currency: BankAccountCurrencySchema,
    holderName: z
      .string({ message: 'El titular de la cuenta es obligatorio' })
      .trim()
      .min(2, 'El nombre del titular debe tener al menos 2 caracteres')
      .max(200, 'El nombre del titular no puede exceder 200 caracteres'),
    holderId: z
      .string({ message: 'La identificación del titular es obligatoria' })
      .trim()
      .min(3, 'La identificación del titular debe tener al menos 3 caracteres')
      .max(50, 'La identificación del titular no puede exceder 50 caracteres'),
    isActive: z
      .boolean({ message: 'isActive debe ser un valor booleano' })
      .optional()
      .default(true),
  })
  .strict();

export const UpdateBankAccountBodySchema = z
  .object({
    bankName: z
      .string({ message: 'El nombre del banco debe ser una cadena válida' })
      .trim()
      .min(2, 'El nombre del banco debe tener al menos 2 caracteres')
      .max(150, 'El nombre del banco no puede exceder 150 caracteres')
      .optional(),
    accountNumber: z
      .preprocess(
        (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
        BankAccountNumberValueSchema.nullable()
      )
      .optional(),
    type: BankAccountTypeSchema.optional(),
    currency: BankAccountCurrencySchema.optional(),
    holderName: z
      .string({ message: 'El titular de la cuenta debe ser una cadena válida' })
      .trim()
      .min(2, 'El nombre del titular debe tener al menos 2 caracteres')
      .max(200, 'El nombre del titular no puede exceder 200 caracteres')
      .optional(),
    holderId: z
      .string({ message: 'La identificación del titular debe ser una cadena válida' })
      .trim()
      .min(3, 'La identificación del titular debe tener al menos 3 caracteres')
      .max(50, 'La identificación del titular no puede exceder 50 caracteres')
      .optional(),
    isActive: z
      .boolean({ message: 'isActive debe ser un valor booleano' })
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe proporcionar al menos un campo para actualizar la cuenta bancaria',
  });

export const CreateBankAccountMovementBodySchema = z
  .object({
    type: z.preprocess(
      (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
      z.enum(ALLOWED_MANUAL_MOVEMENT_TYPES, {
        message: 'El tipo de movimiento debe ser INGRESO o EGRESO',
      })
    ),
    amount: BankAccountAmountSchema,
    movementDate: BankAccountDateSchema.optional(),
    referenceNumber: z
      .preprocess(
        (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
        z.string().trim().max(100).nullish()
      )
      .optional(),
    description: z
      .string({ message: 'La descripción del movimiento es obligatoria' })
      .trim()
      .min(3, 'La descripción debe tener al menos 3 caracteres')
      .max(1000, 'La descripción no puede exceder 1000 caracteres'),
  })
  .strict();

export { parseStartDateUtc, parseEndDateUtc };
