import { z } from 'zod';
import { PurchaseRequisitionStatus } from '@prisma/client';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
  StockQuantitySchema,
} from './stock-adjustment.schema.js';

const MAX_DECIMAL_18_4_EXCLUSIVE = 100_000_000_000_000; // 10^14 exacto en IEEE-754

function hasAtMostDecimals(val: number, maxDecimals: number): boolean {
  if (!Number.isFinite(val)) return false;
  const factor = 10 ** maxDecimals;
  return Math.abs(Math.round(val * factor) - val * factor) < 1e-9;
}

const PositiveDecimal18_4Schema = z
  .union([z.number(), z.string()])
  .superRefine((val, ctx) => {
    let num: number;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!/^\d+(\.\d{1,4})?$/.test(trimmed)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Debe ser un número positivo con máximo 4 decimales',
        });
        return;
      }
      num = Number(trimmed);
    } else {
      num = val;
    }

    if (
      !Number.isFinite(num) ||
      num <= 0 ||
      num >= MAX_DECIMAL_18_4_EXCLUSIVE ||
      !hasAtMostDecimals(num, 4)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe ser un número finito mayor a 0, menor a 10^14 y con máximo 4 decimales',
      });
    }
  })
  .transform((val) => (typeof val === 'string' ? Number(val.trim()) : val));

export const RequisitionIdParamSchema = z
  .object({
    id: PositiveBigIntSchema,
  })
  .strict();

export const ListRequisitionsQuerySchema = z
  .object({
    status: z
      .nativeEnum(PurchaseRequisitionStatus, {
        message: `Estado de preorden inválido. Opciones: ${Object.values(PurchaseRequisitionStatus).join(', ')}`,
      })
      .optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

const CreateRequisitionItemSchema = z
  .object({
    productId: PositiveBigIntSchema,
    unitId: PositiveIntSchema,
    quantityRequested: StockQuantitySchema,
    estimatedPrice: PositiveDecimal18_4Schema.nullish(),
  })
  .strict();

export const CreateRequisitionSchema = z
  .object({
    departmentId: PositiveIntSchema.optional(),
    departmentSection: z.string().trim().min(1, 'La sección o área del departamento no puede estar vacía').max(150).optional(),
    justification: z
      .string()
      .trim()
      .min(1, 'La justificación es obligatoria y no puede estar vacía')
      .max(2000, 'La justificación no puede superar 2000 caracteres'),
    notes: z.string().trim().max(2000).nullish(),
    items: z
      .array(CreateRequisitionItemSchema)
      .min(1, 'Debe incluir al menos un ítem o insumo a cotizar')
      .max(200, 'No se permiten más de 200 ítems por preorden'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.departmentId && !data.departmentSection) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe especificar departmentId o departmentSection',
        path: ['departmentId'],
      });
    }

    const seenProducts = new Set<string>();
    data.items.forEach((item, idx) => {
      const key = item.productId.toString();
      if (seenProducts.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El producto #${key} está duplicado en la preorden`,
          path: ['items', idx, 'productId'],
        });
      }
      seenProducts.add(key);
    });
  });

export const UpdateRequisitionStatusSchema = z
  .object({
    status: z.nativeEnum(PurchaseRequisitionStatus, {
      message: `Estado de preorden inválido. Opciones: ${Object.values(PurchaseRequisitionStatus).join(', ')}`,
    }),
  })
  .strict();

const ConvertRequisitionItemSchema = z
  .object({
    itemId: PositiveBigIntSchema.optional(),
    productId: PositiveBigIntSchema,
    unitId: PositiveIntSchema,
    quantityOrdered: StockQuantitySchema,
    unitPrice: PositiveDecimal18_4Schema,
    isExempt: z.boolean().optional(),
  })
  .strict();

export const ConvertRequisitionToOrderSchema = z
  .object({
    supplierId: PositiveIntSchema,
    currencyId: PositiveIntSchema.optional(),
    currency: z.string().trim().min(1).max(10).optional(),
    exchangeRate: PositiveDecimal18_4Schema.nullish(),
    notes: z.string().trim().max(2000).nullish(),
    items: z
      .array(ConvertRequisitionItemSchema)
      .min(1, 'Debe proporcionar al menos un ítem adjudicado')
      .max(200, 'No se permiten más de 200 ítems por orden'),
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

    const seenProducts = new Set<string>();
    const seenItemIds = new Set<string>();
    data.items.forEach((item, idx) => {
      const key = item.productId.toString();
      if (seenProducts.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El producto #${key} está duplicado en la conversión`,
          path: ['items', idx, 'productId'],
        });
      }
      seenProducts.add(key);

      if (item.itemId !== undefined) {
        const itemKey = item.itemId.toString();
        if (seenItemIds.has(itemKey)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `El ítem de preorden #${itemKey} está duplicado en la conversión`,
            path: ['items', idx, 'itemId'],
          });
        }
        seenItemIds.add(itemKey);
      }
    });
  });
