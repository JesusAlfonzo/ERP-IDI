import { z } from 'zod';
import { OrderStatus, PaymentMethod } from '@prisma/client';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
  StockQuantitySchema,
} from './stock-adjustment.schema.js';

const MAX_MONETARY_AMOUNT = 999_999_999_999_999.99;
const MAX_DECIMAL_18_4 = 99_999_999_999_999.9999;

const PositiveMoneySchema = z
  .union([z.number(), z.string()])
  .transform((val) => (typeof val === 'string' ? Number(val.trim()) : val))
  .refine((val) => Number.isFinite(val) && val > 0 && val <= MAX_MONETARY_AMOUNT, {
    message: 'El monto debe ser un número finito mayor a 0 y dentro del rango permitido',
  });

const NonNegativeMoneySchema = z
  .union([z.number(), z.string()])
  .transform((val) => (typeof val === 'string' ? Number(val.trim()) : val))
  .refine((val) => Number.isFinite(val) && val >= 0 && val <= MAX_MONETARY_AMOUNT, {
    message: 'El monto debe ser un número finito mayor o igual a 0',
  });

const PositiveRateSchema = z
  .union([z.number(), z.string()])
  .transform((val) => (typeof val === 'string' ? Number(val.trim()) : val))
  .refine((val) => Number.isFinite(val) && val > 0 && val <= MAX_DECIMAL_18_4, {
    message: 'La tasa de cambio debe ser un número finito mayor a 0',
  });

const ValidDateSchema = z
  .string()
  .trim()
  .min(1, 'La fecha es obligatoria')
  .refine((val) => !Number.isNaN(new Date(val).getTime()), {
    message: 'La fecha proporcionada no tiene un formato válido',
  });

const FutureOrTodayDateSchema = ValidDateSchema.refine(
  (val) => {
    const parsed = new Date(val);
    const now = new Date();
    const todayUtc = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate()
    );
    const expUtc = Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate()
    );
    return expUtc >= todayUtc;
  },
  {
    message: 'La fecha de vencimiento no puede ser anterior al día de hoy',
  }
);

export const OrderIdParamSchema = z
  .object({
    id: PositiveBigIntSchema,
  })
  .strict();

export const OrderFinanceIdParamSchema = z
  .object({
    orderId: PositiveBigIntSchema,
  })
  .strict();

export const ListOrdersQuerySchema = z
  .object({
    status: z.nativeEnum(OrderStatus, {
      message: `Estado de orden inválido. Opciones: ${Object.values(OrderStatus).join(', ')}`,
    }).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

const OrderItemInputSchema = z
  .object({
    productId: PositiveBigIntSchema,
    unitId: PositiveIntSchema,
    quantityOrdered: StockQuantitySchema,
    unitPrice: PositiveRateSchema,
    isExempt: z.boolean().optional(),
  })
  .strict();

export const CreateOrderSchema = z
  .object({
    supplierId: PositiveIntSchema,
    currencyId: PositiveIntSchema.optional(),
    currency: z.string().trim().min(1).max(10).optional(),
    exchangeRate: PositiveRateSchema.nullish(),
    requisitionId: PositiveBigIntSchema.nullish(),
    notes: z.string().trim().max(2000).nullish(),
    items: z
      .array(OrderItemInputSchema)
      .min(1, 'La orden debe incluir al menos un ítem')
      .max(200),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.currencyId && !data.currency) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe especificar currencyId o currency',
        path: ['currency'],
      });
    }
  });

export const UpdateOrderSchema = z
  .object({
    supplierId: PositiveIntSchema,
    currencyId: PositiveIntSchema.optional(),
    currency: z.string().trim().min(1).max(10).optional(),
    exchangeRate: PositiveRateSchema.nullish(),
    requisitionId: PositiveBigIntSchema.nullish(),
    notes: z.string().trim().max(2000).nullish(),
    items: z
      .array(OrderItemInputSchema)
      .min(1, 'La orden debe incluir al menos un ítem')
      .max(200),
  })
  .strict();

const OptionalFutureOrTodayDateSchema = z
  .union([FutureOrTodayDateSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === '' || val === undefined ? null : val));

const ReceiveOrderItemSchema = z
  .object({
    orderItemId: PositiveBigIntSchema,
    quantityReceived: StockQuantitySchema,
    lotNumber: z
      .string()
      .trim()
      .min(1, 'El número de lote (lotNumber) es obligatorio')
      .max(100, 'El número de lote no puede superar 100 caracteres'),
    expirationDate: OptionalFutureOrTodayDateSchema,
    locationId: PositiveIntSchema.optional(),
    requiresQuarantine: z.boolean().optional(),
  })
  .strict();

export const ReceiveOrderSchema = z
  .object({
    notes: z.string().trim().max(2000).nullish(),
    items: z
      .array(ReceiveOrderItemSchema)
      .min(1, 'Debe proporcionar al menos un ítem a recibir')
      .max(200),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.items.forEach((it, idx) => {
      const key = it.orderItemId.toString();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ítem de orden #${key} está duplicado en la recepción`,
          path: ['items', idx, 'orderItemId'],
        });
      }
      seen.add(key);
    });
  });

export const RegisterInvoiceSchema = z
  .object({
    invoiceNumber: z
      .string()
      .trim()
      .min(1, 'El número de factura es obligatorio')
      .max(100),
    controlNumber: z.string().trim().max(100).nullish(),
    invoiceDate: ValidDateSchema,
    taxAmount: NonNegativeMoneySchema.optional().default(0),
    totalAmount: PositiveMoneySchema,
    fileUrl: z.string().trim().max(2000).nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.taxAmount > data.totalAmount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El impuesto (taxAmount) no puede superar el monto total (totalAmount)',
        path: ['taxAmount'],
      });
    }
  });

export const RegisterPaymentSchema = z
  .object({
    method: z.string().trim().min(1).max(50).optional(),
    paymentMethod: z.nativeEnum(PaymentMethod).optional(),
    sourceAccountId: PositiveIntSchema.nullish(),
    destinationAccount: z.string().trim().max(200).nullish(),
    currencyId: PositiveIntSchema.optional(),
    transactionCurrency: z.string().trim().min(1).max(10).optional(),
    amount: PositiveMoneySchema.optional(),
    amountPaid: PositiveMoneySchema.optional(),
    exchangeRate: PositiveRateSchema.nullish(),
    bankName: z.string().trim().max(200).nullish(),
    referenceNumber: z.string().trim().max(150).nullish(),
    paymentDate: ValidDateSchema.nullish(),
    receiptImageUrl: z.string().trim().max(2000).nullish(),
    reviewedBy: z.string().trim().max(200).nullish(),
    authorizedBy: z.string().trim().max(200).nullish(),
    approvedBy: z.string().trim().max(200).nullish(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.amount === undefined && data.amountPaid === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe especificar un monto a pagar (amount o amountPaid) mayor a 0',
        path: ['amountPaid'],
      });
    }
  });
