import { z } from 'zod';
import { ServiceOrderStatus, SupplierType } from '@prisma/client';
import { isValidCalendarDate } from './exchange-rate.schema.js';
import {
  ALLOWED_TREASURY_PAYMENT_METHODS,
  EmptyBodySchema,
  MAX_TREASURY_AMOUNT,
  TreasuryBigIntIdSchema,
  TreasuryIntIdSchema,
} from './treasury.schema.js';

export const ALLOWED_DIRECT_PAYMENT_CURRENCIES = [
  'USD',
  'VED',
  'VES',
  'EUR',
] as const;

export const MAX_DIRECT_PAYMENT_EXCHANGE_RATE = 999_999_999_999.9999;

function hasAtMostTwoDecimals(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  return Math.abs(Math.round(val * 100) - val * 100) < 1e-7;
}

function hasAtMostFourDecimals(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  return Math.abs(Math.round(val * 10000) - val * 10000) < 1e-5;
}

const ISO_DATETIME_REGEX =
  /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export function isValidDirectPaymentDate(val: string): boolean {
  const trimmed = val.trim();
  if (isValidCalendarDate(trimmed)) {
    return true;
  }
  const isoMatch = ISO_DATETIME_REGEX.exec(trimmed);
  if (!isoMatch || !isoMatch[1]) {
    return false;
  }
  if (!isValidCalendarDate(isoMatch[1])) {
    return false;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed);
}

export function parseStartDateUtc(raw: string): Date {
  const trimmed = raw.trim();
  if (isValidCalendarDate(trimmed)) {
    return new Date(`${trimmed}T00:00:00.000Z`);
  }
  return new Date(trimmed);
}

export function parseEndDateUtc(raw: string): Date {
  const trimmed = raw.trim();
  if (isValidCalendarDate(trimmed)) {
    return new Date(`${trimmed}T23:59:59.999Z`);
  }
  return new Date(trimmed);
}

const optionalEmptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    schema.optional()
  );

const DirectPaymentDateSchema = z
  .string({ message: 'La fecha debe ser una cadena válida (YYYY-MM-DD o ISO-8601)' })
  .trim()
  .refine(isValidDirectPaymentDate, {
    message:
      'La fecha debe tener formato YYYY-MM-DD o ISO-8601 y existir en el calendario',
  });

const DirectPaymentCurrencySchema = z
  .string({ message: 'La moneda debe ser una cadena válida (USD, VED, VES o EUR)' })
  .trim()
  .transform((v) => v.toUpperCase())
  .refine(
    (v): v is (typeof ALLOWED_DIRECT_PAYMENT_CURRENCIES)[number] =>
      (ALLOWED_DIRECT_PAYMENT_CURRENCIES as readonly string[]).includes(v),
    {
      message: 'Moneda inválida. Valores permitidos: USD, VED, VES, EUR',
    }
  )
  .transform((v) => (v === 'VES' ? 'VED' : v) as 'USD' | 'VED' | 'EUR');

const DirectPaymentMethodSchema = z
  .string({ message: 'El método de pago debe ser una cadena válida' })
  .trim()
  .transform((v) => v.toUpperCase())
  .refine(
    (v): v is (typeof ALLOWED_TREASURY_PAYMENT_METHODS)[number] =>
      (ALLOWED_TREASURY_PAYMENT_METHODS as readonly string[]).includes(v),
    {
      message: `Método de pago inválido. Valores permitidos: ${ALLOWED_TREASURY_PAYMENT_METHODS.join(', ')}`,
    }
  );

const DirectPaymentAmountSchema = z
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

const DirectPaymentExchangeRateSchema = z
  .number({ message: 'La tasa de cambio debe ser un número válido' })
  .finite('La tasa de cambio debe ser un número finito')
  .gt(0, 'La tasa de cambio debe ser mayor a 0')
  .max(
    MAX_DIRECT_PAYMENT_EXCHANGE_RATE,
    `La tasa de cambio excede el máximo permitido (${MAX_DIRECT_PAYMENT_EXCHANGE_RATE})`
  )
  .refine(hasAtMostFourDecimals, {
    message: 'La tasa de cambio admite un máximo de 4 decimales',
  });

// --- Params ---
export const DirectPaymentIdParamSchema = z
  .object({
    id: TreasuryBigIntIdSchema,
  })
  .strict();

// --- Queries ---
export const ListDirectPaymentsQuerySchema = z
  .object({
    search: optionalEmptyToUndefined(z.string().trim().max(200)),
    status: optionalEmptyToUndefined(
      z.preprocess(
        (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
        z.nativeEnum(ServiceOrderStatus, {
          message: `Estado inválido. Opciones: ${Object.values(ServiceOrderStatus).join(', ')}`,
        })
      )
    ),
    departmentId: optionalEmptyToUndefined(TreasuryIntIdSchema),
    supplierId: optionalEmptyToUndefined(TreasuryIntIdSchema),
    sourceAccountId: optionalEmptyToUndefined(TreasuryIntIdSchema),
    method: optionalEmptyToUndefined(DirectPaymentMethodSchema),
    currency: optionalEmptyToUndefined(DirectPaymentCurrencySchema),
    startDate: optionalEmptyToUndefined(DirectPaymentDateSchema),
    endDate: optionalEmptyToUndefined(DirectPaymentDateSchema),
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

export const DeleteDirectPaymentQuerySchema = z
  .object({
    reason: optionalEmptyToUndefined(z.string().trim().max(1000)),
  })
  .strict();

// --- Bodies ---
const InlineNewServiceSupplierSchema = z
  .object({
    rifOrId: z
      .string({ message: 'El RIF/ID del proveedor es obligatorio' })
      .trim()
      .min(1, 'El RIF/ID del proveedor es obligatorio')
      .max(30, 'El RIF/ID del proveedor es demasiado largo'),
    name: z
      .string({ message: 'La razón social o nombre del proveedor es obligatoria' })
      .trim()
      .min(1, 'La razón social o nombre del proveedor es obligatoria')
      .max(200, 'El nombre del proveedor no puede exceder 200 caracteres'),
    contactName: z.string().trim().max(200).nullish(),
    phone: z.string().trim().max(40).nullish(),
    email: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
      z.string().trim().email('Correo electrónico del proveedor inválido').max(200).nullish()
    ),
    address: z.string().trim().max(500).nullish(),
    supplierType: z.nativeEnum(SupplierType).optional(),
    promoteIfExists: z.boolean().optional(),
  })
  .strict();

export const CreateDirectPaymentBodySchema = z
  .object({
    concept: z
      .string({ message: 'El concepto del servicio o egreso es obligatorio' })
      .max(500, 'El concepto no puede exceder 500 caracteres'),
    beneficiary: z.string().max(300).nullish(),
    supplierId: TreasuryIntIdSchema.nullish(),
    newSupplier: InlineNewServiceSupplierSchema.nullish(),
    departmentId: TreasuryIntIdSchema.nullish(),
    estimatedDate: DirectPaymentDateSchema.nullish(),
    supportUrl: z.string().trim().max(1000).nullish(),
    method: DirectPaymentMethodSchema.optional(),
    sourceAccountId: TreasuryIntIdSchema.nullish(),
    destinationAccount: z.string().trim().max(100).nullish(),
    referenceNumber: z.string().trim().max(100).nullish(),
    paymentDate: DirectPaymentDateSchema.nullish(),
    amountPaid: DirectPaymentAmountSchema,
    transactionCurrency: DirectPaymentCurrencySchema.optional(),
    exchangeRate: DirectPaymentExchangeRateSchema.nullish(),
    notes: z.string().trim().max(2000).nullish(),
    receiptImageUrl: z.string().trim().max(1000).nullish(),
    reviewedBy: z.string().trim().max(200).nullish(),
    authorizedBy: z.string().trim().max(200).nullish(),
    approvedBy: z.string().trim().max(200).nullish(),
    immediateSettlement: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const currency = data.transactionCurrency ?? 'USD';
    if (
      currency === 'USD' &&
      data.exchangeRate != null &&
      Math.abs(data.exchangeRate - 1) > 1e-6
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['exchangeRate'],
        message: 'Para transacciones en USD, la tasa de cambio debe ser 1 o omitirse',
      });
    }
  });

export const SubmitServiceOrderBodySchema = EmptyBodySchema;

export const ApproveServiceOrderBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z
    .object({
      notes: z.string().trim().max(2000).nullish(),
    })
    .strict()
);

export const RejectServiceOrderBodySchema = z
  .object({
    reason: z
      .string({ message: 'El motivo de rechazo es obligatorio' })
      .trim()
      .min(
        5,
        'El motivo de rechazo es obligatorio y debe tener al menos 5 caracteres.'
      )
      .max(1000, 'El motivo de rechazo no puede exceder 1000 caracteres'),
  })
  .strict();

export const GeneratePaymentOrderBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z
    .object({
      notes: z.string().trim().max(2000).nullish(),
    })
    .strict()
);

export const RegisterServicePaymentBodySchema = z
  .object({
    method: DirectPaymentMethodSchema.optional(),
    sourceAccountId: TreasuryIntIdSchema.nullish(),
    destinationAccount: z.string().trim().max(100).nullish(),
    referenceNumber: z
      .string({
        message: 'El número de referencia o comprobante de pago es obligatorio',
      })
      .trim()
      .min(1, 'El número de referencia o comprobante de pago es obligatorio')
      .max(100, 'El número de referencia no puede exceder 100 caracteres'),
    paymentDate: DirectPaymentDateSchema.nullish(),
    amountPaid: DirectPaymentAmountSchema.optional(),
    transactionCurrency: DirectPaymentCurrencySchema.optional(),
    exchangeRate: DirectPaymentExchangeRateSchema.nullish(),
    receiptImageUrl: z.string().trim().max(1000).nullish(),
    notes: z.string().trim().max(2000).nullish(),
    reviewedBy: z.string().trim().max(200).nullish(),
    authorizedBy: z.string().trim().max(200).nullish(),
    approvedBy: z.string().trim().max(200).nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.transactionCurrency === 'USD' &&
      data.exchangeRate != null &&
      Math.abs(data.exchangeRate - 1) > 1e-6
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['exchangeRate'],
        message: 'Para transacciones en USD, la tasa de cambio debe ser 1 o omitirse',
      });
    }
  });

export const CancelServiceOrderBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z
    .object({
      reason: z.string().trim().max(1000).nullish(),
    })
    .strict()
);

export const DeleteDirectPaymentBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z
    .object({
      reason: z.string().trim().max(1000).nullish(),
    })
    .strict()
);
