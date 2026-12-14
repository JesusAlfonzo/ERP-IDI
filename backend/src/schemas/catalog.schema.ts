import { z } from 'zod';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
} from './stock-adjustment.schema.js';

export const CatalogProductIdParamSchema = z.object({
  id: PositiveBigIntSchema,
});

export const EmptyCatalogQuerySchema = z.object({}).strict();

export const CatalogProductsQuerySchema = z
  .object({
    search: z
      .string({ message: 'El término de búsqueda debe ser texto' })
      .trim()
      .max(200, 'El término de búsqueda no puede superar 200 caracteres')
      .optional(),
    categoryId: PositiveIntSchema.optional(),
    brandId: PositiveIntSchema.optional(),
    unitId: PositiveIntSchema.optional(),
    locationId: PositiveIntSchema.optional(),
    isReagent: z.enum(['true', 'false']).optional(),
    includeInactive: z.enum(['true', 'false']).optional(),
    isActive: z.enum(['true', 'false']).optional(),
    page: PositiveIntSchema.optional(),
    limit: PositiveIntSchema.refine((v) => v <= 200, {
      message: 'El límite máximo por página es 200',
    }).optional(),
  })
  .strict();

export type CatalogProductsQueryDTO = z.infer<typeof CatalogProductsQuerySchema>;
