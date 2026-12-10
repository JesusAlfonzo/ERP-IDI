import { z } from 'zod';
import { LocationType } from '@prisma/client';
import { PositiveIntSchema } from './stock-adjustment.schema.js';

export const MasterIdParamSchema = z.object({
  id: PositiveIntSchema,
});

const DescriptionSchema = z
  .string({ message: 'La descripción debe ser una cadena de texto' })
  .trim()
  .max(500, 'La descripción no puede superar 500 caracteres')
  .nullish();

const requireAtLeastOneField = (data: Record<string, unknown>) =>
  Object.keys(data).length > 0;

const AT_LEAST_ONE_FIELD_MSG = {
  message: 'Debe proporcionar al menos un campo para actualizar',
};

// ==================== 1. CATEGORÍAS ====================
export const CreateMasterCategorySchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la categoría es requerido' })
      .trim()
      .min(2, 'El nombre de la categoría debe tener al menos 2 caracteres')
      .max(100, 'El nombre de la categoría no puede superar 100 caracteres'),
    code: z
      .string({ message: 'El código de la categoría debe ser texto' })
      .trim()
      .min(2, 'El código de la categoría debe tener al menos 2 caracteres')
      .max(50, 'El código de la categoría no puede superar 50 caracteres')
      .nullish(),
    description: DescriptionSchema,
  })
  .strict();

export const UpdateMasterCategorySchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la categoría debe ser texto' })
      .trim()
      .min(2, 'El nombre de la categoría debe tener al menos 2 caracteres')
      .max(100, 'El nombre de la categoría no puede superar 100 caracteres')
      .optional(),
    code: z
      .string({ message: 'El código de la categoría debe ser texto' })
      .trim()
      .min(2, 'El código de la categoría debe tener al menos 2 caracteres')
      .max(50, 'El código de la categoría no puede superar 50 caracteres')
      .nullish(),
    description: DescriptionSchema,
  })
  .strict()
  .refine(requireAtLeastOneField, AT_LEAST_ONE_FIELD_MSG);

// ==================== 2. MARCAS ====================
export const CreateMasterBrandSchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la marca es requerido' })
      .trim()
      .min(2, 'El nombre de la marca debe tener al menos 2 caracteres')
      .max(100, 'El nombre de la marca no puede superar 100 caracteres'),
    description: DescriptionSchema,
  })
  .strict();

export const UpdateMasterBrandSchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la marca debe ser texto' })
      .trim()
      .min(2, 'El nombre de la marca debe tener al menos 2 caracteres')
      .max(100, 'El nombre de la marca no puede superar 100 caracteres')
      .optional(),
    description: DescriptionSchema,
  })
  .strict()
  .refine(requireAtLeastOneField, AT_LEAST_ONE_FIELD_MSG);

// ==================== 3. UNIDADES ====================
export const CreateMasterUnitSchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la unidad es requerido' })
      .trim()
      .min(2, 'El nombre de la unidad debe tener al menos 2 caracteres')
      .max(100, 'El nombre de la unidad no puede superar 100 caracteres'),
    abbreviation: z
      .string({ message: 'La abreviatura es requerida' })
      .trim()
      .min(1, 'La abreviatura no puede estar vacía')
      .max(20, 'La abreviatura no puede superar 20 caracteres'),
  })
  .strict();

export const UpdateMasterUnitSchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la unidad debe ser texto' })
      .trim()
      .min(2, 'El nombre de la unidad debe tener al menos 2 caracteres')
      .max(100, 'El nombre de la unidad no puede superar 100 caracteres')
      .optional(),
    abbreviation: z
      .string({ message: 'La abreviatura debe ser texto' })
      .trim()
      .min(1, 'La abreviatura no puede estar vacía')
      .max(20, 'La abreviatura no puede superar 20 caracteres')
      .optional(),
  })
  .strict()
  .refine(requireAtLeastOneField, AT_LEAST_ONE_FIELD_MSG);

// ==================== 4. UBICACIONES ====================
export const CreateMasterLocationSchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la ubicación es requerido' })
      .trim()
      .min(2, 'El nombre de la ubicación debe tener al menos 2 caracteres')
      .max(120, 'El nombre de la ubicación no puede superar 120 caracteres'),
    type: z.nativeEnum(LocationType, {
      message: `Tipo de ubicación inválido. Opciones: ${Object.values(LocationType).join(', ')}`,
    }),
    description: DescriptionSchema,
  })
  .strict();

export const UpdateMasterLocationSchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la ubicación debe ser texto' })
      .trim()
      .min(2, 'El nombre de la ubicación debe tener al menos 2 caracteres')
      .max(120, 'El nombre de la ubicación no puede superar 120 caracteres')
      .optional(),
    type: z
      .nativeEnum(LocationType, {
        message: `Tipo de ubicación inválido. Opciones: ${Object.values(LocationType).join(', ')}`,
      })
      .optional(),
    description: DescriptionSchema,
  })
  .strict()
  .refine(requireAtLeastOneField, AT_LEAST_ONE_FIELD_MSG);

// ==================== 5. MÉTODOS DE PAGO ====================
export const ListPaymentMethodsQuerySchema = z
  .object({
    activeOnly: z.enum(['true', 'false']).optional(),
  })
  .strict();

export const CreatePaymentMethodSchema = z
  .object({
    code: z
      .string({ message: 'El código del método de pago es requerido' })
      .trim()
      .min(2, 'El código del método de pago debe tener al menos 2 caracteres')
      .max(50, 'El código del método de pago no puede superar 50 caracteres'),
    name: z
      .string({ message: 'El nombre del método de pago es requerido' })
      .trim()
      .min(2, 'El nombre del método de pago debe tener al menos 2 caracteres')
      .max(120, 'El nombre del método de pago no puede superar 120 caracteres'),
    description: DescriptionSchema,
    isActive: z.boolean().optional(),
  })
  .strict();

export const UpdatePaymentMethodSchema = z
  .object({
    code: z
      .string({ message: 'El código del método de pago debe ser texto' })
      .trim()
      .min(2, 'El código del método de pago debe tener al menos 2 caracteres')
      .max(50, 'El código del método de pago no puede superar 50 caracteres')
      .optional(),
    name: z
      .string({ message: 'El nombre del método de pago debe ser texto' })
      .trim()
      .min(2, 'El nombre del método de pago debe tener al menos 2 caracteres')
      .max(120, 'El nombre del método de pago no puede superar 120 caracteres')
      .optional(),
    description: DescriptionSchema,
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(requireAtLeastOneField, AT_LEAST_ONE_FIELD_MSG);

// ==================== 6. CONCEPTOS DE JUSTIFICACIÓN ====================
const JUSTIFICATION_CATEGORIES = [
  'COMPRA',
  'SOLICITUD',
  'AJUSTE',
  'GENERAL',
] as const;

const JustificationCategorySchema = z
  .string({ message: 'La categoría del concepto debe ser texto' })
  .trim()
  .transform((val) => val.toUpperCase())
  .pipe(
    z.enum(JUSTIFICATION_CATEGORIES, {
      message: `Categoría inválida. Opciones: ${JUSTIFICATION_CATEGORIES.join(', ')}`,
    })
  );

export const ListJustificationConceptsQuerySchema = z
  .object({
    activeOnly: z.enum(['true', 'false']).optional(),
    category: JustificationCategorySchema.optional(),
  })
  .strict();

export const CreateJustificationConceptSchema = z
  .object({
    code: z
      .string({ message: 'El código del concepto es requerido' })
      .trim()
      .min(2, 'El código identificador debe tener al menos 2 caracteres')
      .max(50, 'El código identificador no puede superar 50 caracteres'),
    title: z
      .string({ message: 'El título del concepto es requerido' })
      .trim()
      .min(2, 'El título del concepto o protocolo debe tener al menos 2 caracteres')
      .max(150, 'El título del concepto no puede superar 150 caracteres'),
    description: DescriptionSchema,
    category: JustificationCategorySchema.optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const UpdateJustificationConceptSchema = z
  .object({
    code: z
      .string({ message: 'El código del concepto debe ser texto' })
      .trim()
      .min(2, 'El código identificador debe tener al menos 2 caracteres')
      .max(50, 'El código identificador no puede superar 50 caracteres')
      .optional(),
    title: z
      .string({ message: 'El título del concepto debe ser texto' })
      .trim()
      .min(2, 'El título del concepto o protocolo debe tener al menos 2 caracteres')
      .max(150, 'El título del concepto no puede superar 150 caracteres')
      .optional(),
    description: DescriptionSchema,
    category: JustificationCategorySchema.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(requireAtLeastOneField, AT_LEAST_ONE_FIELD_MSG);
