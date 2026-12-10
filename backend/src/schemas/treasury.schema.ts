import { z } from 'zod';
import { PaymentOrderSourceType, PaymentOrderStatus } from '@prisma/client';
import { isValidCalendarDate } from './exchange-rate.schema.js';

const MAX_PG_BIGINT = 9_223_372_036_854_775_807n;
const MAX_PG_INT = 2_147_483_647;
// Máximo seguro con precisión exacta de 2 decimales en IEEE-754 y Decimal(18, 2)
export const MAX_TREASURY_AMOUNT = 99_999_999_999_999.99;

export const ALLOWED_TREASURY_PAYMENT_METHODS = [
  'TRANSFERENCIA',
  'PAGO_MOVIL',
  'EFECTIVO',
  'CAJA_CHICA',
  'ZELLE',
  'DEPOSITO',
  'CHEQUE',
] as const;

function hasAtMostTwoDecimals(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  return Math.abs(Math.round(val * 100) - val * 100) < 1e-7;
}

export const TreasuryBigIntIdSchema = z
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
    if (!/^[1-9]\d{0,18}$/.test(trimmed)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El identificador debe ser un entero positivo válido',
      });
      return;
    }
    if (BigInt(trimmed) > MAX_PG_BIGINT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El identificador excede el rango máximo permitido',
      });
    }
  })
  .transform((val) => BigInt(typeof val === 'string' ? val.trim() : val));

export const TreasuryIntIdSchema = z
  .union([z.number(), z.string()])
  .superRefine((val, ctx) => {
    if (typeof val === 'number') {
      if (!Number.isInteger(val) || val <= 0 || val > MAX_PG_INT) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'El identificador debe ser un entero positivo válido',
        });
      }
      return;
    }
    const trimmed = val.trim();
    if (!/^[1-9]\d{0,9}$/.test(trimmed)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El identificador debe ser un entero positivo válido',
      });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_PG_INT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El identificador excede el rango máximo permitido',
      });
    }
  })
  .transform((val) => (typeof val === 'string' ? Number(val.trim()) : val));

const TreasuryCalendarDateSchema = z
  .string({ message: 'La fecha de pago debe ser una cadena YYYY-MM-DD' })
  .trim()
  .refine(isValidCalendarDate, {
    message:
      'La fecha de pago debe tener formato YYYY-MM-DD y existir en el calendario',
  });

const TreasuryAmountSchema = z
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

const TreasuryPaymentMethodSchema = z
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

// --- Params ---
export const PaymentOrderIdParamSchema = z
  .object({
    id: TreasuryBigIntIdSchema,
  })
  .strict();

export const TreasuryPaymentIdParamSchema = z
  .object({
    paymentId: TreasuryBigIntIdSchema,
  })
  .strict();

export const BankAccountIdParamSchema = z
  .object({
    id: TreasuryIntIdSchema,
  })
  .strict();

// --- Queries ---
const optionalEmptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    schema.optional()
  );

export const ListPaymentOrdersQuerySchema = z
  .object({
    search: optionalEmptyToUndefined(z.string().trim().max(200)),
    status: optionalEmptyToUndefined(
      z.preprocess(
        (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
        z.nativeEnum(PaymentOrderStatus, {
          message: `Estado inválido. Opciones: ${Object.values(PaymentOrderStatus).join(', ')}`,
        })
      )
    ),
    sourceType: optionalEmptyToUndefined(
      z.preprocess(
        (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
        z.nativeEnum(PaymentOrderSourceType, {
          message: `Tipo de origen inválido. Opciones: ${Object.values(PaymentOrderSourceType).join(', ')}`,
        })
      )
    ),
    supplierId: optionalEmptyToUndefined(TreasuryIntIdSchema),
  })
  .strict();

export const ListAccountMovementsQuerySchema = z
  .object({
    limit: optionalEmptyToUndefined(
      TreasuryIntIdSchema.refine((n) => n >= 1 && n <= 200, {
        message: 'El límite debe estar entre 1 y 200',
      })
    ),
  })
  .strict();

// --- Bodies ---
export const CreatePaymentOrderBodySchema = z
  .object({
    sourceType: z.preprocess(
      (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
      z.nativeEnum(PaymentOrderSourceType, {
        message:
          'El campo sourceType es obligatorio (PURCHASE_ORDER o SERVICE_ORDER)',
      })
    ),
    purchaseOrderId: TreasuryBigIntIdSchema.nullish(),
    serviceOrderId: TreasuryBigIntIdSchema.nullish(),
    notes: z.string().trim().max(2000).nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.sourceType === PaymentOrderSourceType.PURCHASE_ORDER) {
      if (!data.purchaseOrderId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['purchaseOrderId'],
          message: 'Debe indicar el ID de la Orden de Compra',
        });
      }
      if (data.serviceOrderId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serviceOrderId'],
          message:
            'No debe enviar serviceOrderId cuando sourceType es PURCHASE_ORDER',
        });
      }
    } else if (data.sourceType === PaymentOrderSourceType.SERVICE_ORDER) {
      if (!data.serviceOrderId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serviceOrderId'],
          message: 'Debe indicar el ID de la Orden de Servicio',
        });
      }
      if (data.purchaseOrderId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['purchaseOrderId'],
          message:
            'No debe enviar purchaseOrderId cuando sourceType es SERVICE_ORDER',
        });
      }
    }
  });

export const ApprovePaymentOrderBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z
    .object({
      notes: z.string().trim().max(2000).nullish(),
    })
    .strict()
);

export const RejectPaymentOrderBodySchema = z
  .object({
    reason: z
      .string({ message: 'El motivo de rechazo es obligatorio' })
      .trim()
      .min(
        5,
        'El motivo de rechazo es obligatorio y debe tener al menos 5 caracteres'
      )
      .max(1000, 'El motivo de rechazo no puede exceder 1000 caracteres'),
  })
  .strict();

export const CancelPaymentOrderBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z
    .object({
      reason: z.string().trim().max(1000).nullish(),
    })
    .strict()
);

export const EmptyBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z.object({}).strict()
);

export const TreasuryPaymentLineBodySchema = z
  .object({
    sourceAccountId: TreasuryIntIdSchema,
    paymentMethod: TreasuryPaymentMethodSchema.optional(),
    amountPaid: TreasuryAmountSchema,
    referenceNumber: z.string().trim().max(100).nullish(),
    receiptUrl: z.string().trim().max(1000).nullish(),
  })
  .strict();

export const CreateTreasuryPaymentBodySchema = z
  .object({
    paymentDate: TreasuryCalendarDateSchema,
    notes: z.string().trim().max(2000).nullish(),
    confirmImmediately: z.boolean().optional().default(false),
    lines: z
      .array(TreasuryPaymentLineBodySchema, {
        message: 'Debe incluir al menos una línea de pago',
      })
      .min(1, 'Debe incluir al menos una línea de pago')
      .max(50, 'No se permiten más de 50 líneas por pago'),
  })
  .strict();
