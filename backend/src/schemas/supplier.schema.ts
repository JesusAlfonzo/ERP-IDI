import { z } from 'zod';
import { PaymentMethod, SupplierType } from '@prisma/client';
import { PositiveIntSchema } from './stock-adjustment.schema.js';
import {
  normalizeAndValidatePhone,
  normalizeAndValidateRif,
} from '../utils/venezuela-formatters.js';

const MAX_MONETARY_AMOUNT = 999_999_999_999_999.99;
const MAX_DECIMAL_18_4 = 99_999_999_999_999.9999;

export function normalizeSupplierName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

const SupplierTypeInputSchema = z
  .string({
    message: `Tipo de proveedor inválido. Opciones: ${Object.values(SupplierType).join(', ')}`,
  })
  .trim()
  .transform((val) => val.toUpperCase())
  .pipe(
    z.nativeEnum(SupplierType, {
      message: `Tipo de proveedor inválido. Opciones: ${Object.values(SupplierType).join(', ')}`,
    })
  );

const RifInputSchema = z
  .string({ message: 'El RIF/ID debe ser una cadena de texto válida' })
  .trim()
  .min(1, 'El RIF/ID es obligatorio')
  .max(50, 'El RIF/ID no puede superar 50 caracteres')
  .superRefine((val, ctx) => {
    try {
      normalizeAndValidateRif(val);
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          err instanceof Error ? err.message : 'Formato de RIF/ID inválido',
      });
    }
  });

const SupplierNameSchema = z
  .string({ message: 'La razón social debe ser una cadena de texto válida' })
  .transform(normalizeSupplierName)
  .refine((val) => val.length >= 1, {
    message: 'La razón social (nombre) es obligatoria y no puede estar vacía',
  })
  .refine((val) => val.length <= 200, {
    message: 'La razón social no puede superar 200 caracteres',
  });

const emailFormatSchema = z.string().email('El correo electrónico no tiene un formato válido');

const OptionalEmailSchema = z
  .union([
    z.string({ message: 'El correo electrónico debe ser una cadena de texto' }),
    z.null(),
  ])
  .optional()
  .superRefine((val, ctx) => {
    if (val === undefined || val === null) return;
    const trimmed = val.trim();
    if (!trimmed) return;
    if (trimmed.length > 254) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El correo electrónico no puede superar 254 caracteres',
      });
      return;
    }
    const parsed = emailFormatSchema.safeParse(trimmed);
    if (!parsed.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El correo electrónico no tiene un formato válido',
      });
    }
  })
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed ? trimmed.toLowerCase() : null;
  });

const OptionalPhoneSchema = z
  .union([
    z.string({ message: 'El teléfono debe ser una cadena de texto' }),
    z.null(),
  ])
  .optional()
  .superRefine((val, ctx) => {
    if (val === undefined || val === null) return;
    const trimmed = val.trim();
    if (!trimmed) return;
    if (trimmed.length > 40) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El teléfono no puede superar 40 caracteres',
      });
      return;
    }
    try {
      normalizeAndValidatePhone(trimmed);
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          err instanceof Error ? err.message : 'Formato de teléfono inválido',
      });
    }
  })
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed ? normalizeAndValidatePhone(trimmed) : null;
  });

function createOptionalTrimmedTextSchema(maxLen: number, label: string) {
  return z
    .union([
      z.string({ message: `${label} debe ser una cadena de texto` }),
      z.null(),
    ])
    .optional()
    .superRefine((val, ctx) => {
      if (val === undefined || val === null) return;
      if (val.trim().length > maxLen) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} no puede superar ${maxLen} caracteres`,
        });
      }
    })
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      const trimmed = val.trim();
      return trimmed ? trimmed : null;
    });
}

const PositiveMoneySchema = z
  .union([z.number(), z.string()])
  .transform((val) => (typeof val === 'string' ? Number(val.trim()) : val))
  .refine(
    (val) => Number.isFinite(val) && val > 0 && val <= MAX_MONETARY_AMOUNT,
    {
      message: 'El monto debe ser un número finito mayor a 0',
    }
  );

const PositiveRateSchema = z
  .union([z.number(), z.string()])
  .transform((val) => (typeof val === 'string' ? Number(val.trim()) : val))
  .refine(
    (val) => Number.isFinite(val) && val > 0 && val <= MAX_DECIMAL_18_4,
    {
      message: 'La tasa de cambio debe ser un número finito mayor a 0',
    }
  );

const OptionalValidDateSchema = z
  .union([z.string(), z.date(), z.null()])
  .optional()
  .superRefine((val, ctx) => {
    if (val === undefined || val === null) return;
    if (typeof val === 'string' && !val.trim()) return;
    const d = val instanceof Date ? val : new Date(val);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La fecha de pago proporcionada no es válida',
      });
    }
  });

export const SupplierIdParamSchema = z
  .object({
    id: PositiveIntSchema,
  })
  .strict();

export const EmptySupplierQuerySchema = z.object({}).strict();

export const ListSuppliersQuerySchema = z
  .object({
    search: z
      .string({ message: 'search debe ser una cadena de texto' })
      .trim()
      .max(200, 'El término de búsqueda no puede superar 200 caracteres')
      .optional(),
    includeInactive: z
      .enum(['true', 'false', '1', '0'], {
        message: 'includeInactive debe ser true, false, 1 o 0',
      })
      .optional(),
    type: SupplierTypeInputSchema.optional(),
    exactType: SupplierTypeInputSchema.optional(),
  })
  .strict();

export const CreateSupplierBodySchema = z
  .object({
    rifOrId: RifInputSchema.optional(),
    rif: RifInputSchema.optional(),
    name: SupplierNameSchema,
    supplierType: SupplierTypeInputSchema.optional(),
    contactName: createOptionalTrimmedTextSchema(150, 'El nombre de contacto'),
    phone: OptionalPhoneSchema,
    email: OptionalEmailSchema,
    address: createOptionalTrimmedTextSchema(500, 'La dirección'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.rifOrId && !data.rif) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rifOrId'],
        message: 'El RIF/ID y la Razón Social (nombre) son obligatorios',
      });
    }
  });

export const UpdateSupplierBodySchema = z
  .object({
    rifOrId: RifInputSchema.optional(),
    rif: RifInputSchema.optional(),
    name: SupplierNameSchema.optional(),
    supplierType: SupplierTypeInputSchema.optional(),
    contactName: createOptionalTrimmedTextSchema(150, 'El nombre de contacto'),
    phone: OptionalPhoneSchema,
    email: OptionalEmailSchema,
    address: createOptionalTrimmedTextSchema(500, 'La dirección'),
    isActive: z
      .boolean({ message: 'isActive debe ser un valor booleano (true o false)' })
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasAtLeastOneField = Object.values(data).some((v) => v !== undefined);
    if (!hasAtLeastOneField) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message: 'Debe proporcionar al menos un campo para actualizar el proveedor',
      });
    }
  });

const BaseSupplierPaymentFields = {
  amount: PositiveMoneySchema.optional(),
  amountPaid: PositiveMoneySchema.optional(),
  amountUsd: PositiveMoneySchema.optional(),
  method: z.string().trim().min(1).max(50).optional(),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  sourceAccountId: z.union([PositiveIntSchema, z.null()]).optional(),
  currencyId: z.union([PositiveIntSchema, z.null()]).optional(),
  transactionCurrency: z.string().trim().min(2).max(10).optional(),
  exchangeRate: z.union([PositiveRateSchema, z.null()]).optional(),
  bankName: createOptionalTrimmedTextSchema(150, 'El nombre del banco'),
  referenceNumber: createOptionalTrimmedTextSchema(120, 'El número de referencia'),
  paymentDate: OptionalValidDateSchema,
  notes: createOptionalTrimmedTextSchema(1000, 'Las notas'),
  receiptImageUrl: createOptionalTrimmedTextSchema(1000, 'La URL del comprobante'),
  reviewedBy: createOptionalTrimmedTextSchema(150, 'reviewedBy'),
  authorizedBy: createOptionalTrimmedTextSchema(150, 'authorizedBy'),
  approvedBy: createOptionalTrimmedTextSchema(150, 'approvedBy'),
};

function refinePaymentAmount(
  data: { amount?: number; amountPaid?: number; amountUsd?: number },
  ctx: z.RefinementCtx
) {
  if (
    data.amountPaid === undefined &&
    data.amount === undefined &&
    data.amountUsd === undefined
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['amountPaid'],
      message: 'Debe especificar un monto a pagar (amountPaid, amount o amountUsd) mayor a 0',
    });
  }
}

export const RegisterSupplierPaymentParamBodySchema = z
  .object({
    supplierId: PositiveIntSchema.optional(),
    ...BaseSupplierPaymentFields,
  })
  .strict()
  .superRefine(refinePaymentAmount);

export const RegisterSupplierPaymentBodySchema = z
  .object({
    supplierId: PositiveIntSchema,
    ...BaseSupplierPaymentFields,
  })
  .strict()
  .superRefine(refinePaymentAmount);
