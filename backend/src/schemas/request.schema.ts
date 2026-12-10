import { z } from 'zod';
import { RequestPriority } from '@prisma/client';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
  StockQuantitySchema,
} from './stock-adjustment.schema.js';

export const RequestIdParamSchema = z.object({
  id: PositiveBigIntSchema,
});

const RequestItemInputSchema = z
  .object({
    productId: PositiveBigIntSchema,
    requestedQuantity: StockQuantitySchema.optional(),
    quantityRequested: StockQuantitySchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.requestedQuantity === undefined &&
      data.quantityRequested === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cada ítem requiere requestedQuantity o quantityRequested mayor que 0',
        path: ['requestedQuantity'],
      });
    }
  });

export const CreateRequestSchema = z
  .object({
    departmentId: PositiveIntSchema.optional(),
    departmentSection: z.string().trim().max(200).optional(),
    priority: z.nativeEnum(RequestPriority).optional(),
    justification: z
      .string()
      .trim()
      .min(5, 'justification es obligatorio y debe tener al menos 5 caracteres')
      .max(1000),
    notes: z.string().trim().max(1000).nullish(),
    items: z
      .array(RequestItemInputSchema)
      .min(1, 'Debe incluir al menos un producto a solicitar')
      .max(200),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      !data.departmentId &&
      (!data.departmentSection || data.departmentSection.trim().length < 2)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'departmentId o departmentSection es obligatorio',
        path: ['departmentId'],
      });
    }
  });

export const UpdateRequestSchema = z
  .object({
    departmentId: PositiveIntSchema.optional(),
    departmentSection: z.string().trim().min(2).max(200).optional(),
    priority: z.nativeEnum(RequestPriority).optional(),
    justification: z.string().trim().min(5).max(1000).optional(),
    notes: z.string().trim().max(1000).nullish(),
    items: z.array(RequestItemInputSchema).min(1).max(200).optional(),
  })
  .strict();

export const RejectRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(5, 'El motivo de rechazo debe tener al menos 5 caracteres')
      .max(1000)
      .optional(),
    notes: z
      .string()
      .trim()
      .min(5, 'El motivo de rechazo debe tener al menos 5 caracteres')
      .max(1000)
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const text = (data.reason ?? data.notes ?? '').trim();
    if (text.length < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El motivo de rechazo debe tener al menos 5 caracteres',
        path: ['reason'],
      });
    }
  });

const NonNegativeStockQuantitySchema = z
  .number({ message: 'La cantidad aprobada debe ser un número válido' })
  .finite('La cantidad aprobada debe ser un número finito')
  .min(0, 'La cantidad aprobada no puede ser negativa')
  .max(9_999_999_999.99, 'La cantidad aprobada excede el límite permitido')
  .refine((val) => Math.abs(Math.round(val * 100) - val * 100) < 1e-9, {
    message: 'La cantidad aprobada admite como máximo 2 decimales',
  });

export const ApproveRequestSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            itemId: PositiveBigIntSchema,
            quantityApproved: NonNegativeStockQuantitySchema,
          })
          .strict()
      )
      .min(1, 'Debe especificar las cantidades aprobadas para los ítems')
      .max(200),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    let totalApproved = 0;

    data.items.forEach((it, idx) => {
      const key = it.itemId.toString();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ítem #${key} está duplicado en la aprobación`,
          path: ['items', idx, 'itemId'],
        });
      }
      seen.add(key);
      totalApproved += it.quantityApproved;
    });

    if (totalApproved <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe aprobar al menos un ítem con cantidad mayor a 0',
        path: ['items'],
      });
    }
  });

const DispatchAllocationSchema = z
  .object({
    batchId: PositiveBigIntSchema,
    quantity: StockQuantitySchema.optional(),
    dispatchedQuantity: StockQuantitySchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.quantity === undefined && data.dispatchedQuantity === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cada asignación de lote requiere quantity o dispatchedQuantity mayor que 0',
        path: ['quantity'],
      });
    }
  });

const DispatchItemSchema = z
  .object({
    itemId: PositiveBigIntSchema,
    allocations: z.array(DispatchAllocationSchema).min(1).max(100).optional(),
    batchId: PositiveBigIntSchema.optional(),
    dispatchedQuantity: StockQuantitySchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasAllocations = Array.isArray(data.allocations) && data.allocations.length > 0;
    const hasLegacySingle = data.batchId !== undefined && data.dispatchedQuantity !== undefined;

    if (!hasAllocations && !hasLegacySingle) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe especificar allocations o (batchId y dispatchedQuantity) para el ítem',
        path: ['allocations'],
      });
      return;
    }

    if (hasAllocations && data.allocations) {
      const seenBatches = new Set<string>();
      data.allocations.forEach((alloc, idx) => {
        const bKey = alloc.batchId.toString();
        if (seenBatches.has(bKey)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `El lote #${bKey} está repetido dentro del mismo ítem`,
            path: ['allocations', idx, 'batchId'],
          });
        }
        seenBatches.add(bKey);
      });
    }
  });

export const DispatchRequestSchema = z
  .object({
    notes: z.string().trim().max(1000).nullish(),
    dispatchNotes: z.string().trim().max(1000).nullish(),
    items: z
      .array(DispatchItemSchema)
      .min(1, 'Debe proporcionar la distribución de lotes por ítem')
      .max(200),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seenItems = new Set<string>();
    data.items.forEach((it, idx) => {
      const iKey = it.itemId.toString();
      if (seenItems.has(iKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ítem #${iKey} está repetido en el despacho`,
          path: ['items', idx, 'itemId'],
        });
      }
      seenItems.add(iKey);
    });
  });

export const UpdateWindowConfigSchema = z
  .object({
    startDay: z.number().int().min(0).max(6).optional(),
    startHour: z.number().int().min(0).max(23).optional(),
    startMinute: z.number().int().min(0).max(59).optional(),
    endDay: z.number().int().min(0).max(6).optional(),
    endHour: z.number().int().min(0).max(23).optional(),
    endMinute: z.number().int().min(0).max(59).optional(),
    isSuspended: z.boolean().optional(),
    maxWeeklyRequestsPerUser: z.number().int().min(1).max(100).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(
        (tz) => {
          try {
            Intl.DateTimeFormat(undefined, { timeZone: tz });
            return true;
          } catch {
            return false;
          }
        },
        { message: 'Zona horaria IANA inválida' }
      )
      .optional(),
  })
  .strict();
