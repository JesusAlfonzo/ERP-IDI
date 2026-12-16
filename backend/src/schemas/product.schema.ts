import { z } from 'zod';
import { LabItemType } from '@prisma/client';
import {
  PositiveBigIntSchema,
  PositiveIntSchema,
} from './stock-adjustment.schema.js';

const MAX_PG_INT = 2_147_483_647;
const MAX_CONVERSION_FACTOR = 99_999_999.99;

function hasAtMostTwoDecimals(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  return Math.abs(Math.round(val * 100) - val * 100) < 1e-9;
}

const MinStockAlertSchema = z
  .number({ message: 'minStockAlert debe ser un número entero válido' })
  .int('minStockAlert debe ser un número entero')
  .min(0, 'minStockAlert no puede ser negativo')
  .max(MAX_PG_INT, `minStockAlert no puede exceder ${MAX_PG_INT}`);

const ConversionFactorSchema = z
  .number({ message: 'conversionFactor debe ser un número válido' })
  .finite('conversionFactor debe ser un número finito')
  .gt(0, 'conversionFactor debe ser mayor que 0')
  .max(
    MAX_CONVERSION_FACTOR,
    `conversionFactor no puede exceder ${MAX_CONVERSION_FACTOR}`
  )
  .refine(hasAtMostTwoDecimals, {
    message: 'conversionFactor admite como máximo 2 decimales',
  });

const PositiveIntNumberSchema = z
  .number({ message: 'Debe ser un número entero positivo' })
  .int('Debe ser un número entero')
  .min(1, 'Debe ser mayor que 0')
  .max(MAX_PG_INT, `No puede exceder ${MAX_PG_INT}`);

const NullablePositiveIntSchema = z
  .union([PositiveIntSchema, z.null()])
  .optional();

export const ProductIdParamSchema = z.object({
  id: PositiveBigIntSchema,
});

const CategoryQueryFilterSchema = z
  .string()
  .trim()
  .optional()
  .superRefine((val, ctx) => {
    if (
      val === undefined ||
      val === '' ||
      val === 'all' ||
      val === 'todas' ||
      val === '0'
    ) {
      return;
    }
    if (!/^[1-9]\d{0,9}$/.test(val) || Number(val) > MAX_PG_INT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'categoryId debe ser un entero positivo válido',
      });
    }
  });

const LabAreaQueryFilterSchema = z
  .string()
  .trim()
  .optional()
  .superRefine((val, ctx) => {
    if (val === undefined || val === '') {
      return;
    }
    if (!/^[1-9]\d{0,9}$/.test(val) || Number(val) > MAX_PG_INT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'labAreaId debe ser un entero positivo válido',
      });
    }
  });

export const ListProductsQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(200, 'El término de búsqueda no puede superar 200 caracteres')
    .optional(),
  q: z
    .string()
    .trim()
    .max(200, 'El término de búsqueda no puede superar 200 caracteres')
    .optional(),
  categoryId: CategoryQueryFilterSchema,
  labAreaId: LabAreaQueryFilterSchema,
  isReagent: z.enum(['true', 'false']).optional(),
  isLabReagent: z.enum(['true', 'false']).optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
  isActive: z.enum(['true', 'false']).optional(),
});

export const CreateCategorySchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la categoría es requerido' })
      .trim()
      .min(1, 'El nombre de la categoría no puede estar vacío')
      .max(100, 'El nombre de la categoría no puede superar 100 caracteres'),
    description: z
      .string()
      .trim()
      .max(500, 'La descripción no puede superar 500 caracteres')
      .nullish(),
  })
  .strict();

export const CreateBrandSchema = z
  .object({
    name: z
      .string({ message: 'El nombre de la marca es requerido' })
      .trim()
      .min(1, 'El nombre de la marca no puede estar vacío')
      .max(100, 'El nombre de la marca no puede superar 100 caracteres'),
  })
  .strict();

export const UpdateProductStatusSchema = z
  .object({
    isActive: z.boolean({
      message: 'El campo isActive (booleano) es obligatorio',
    }),
  })
  .strict();

export const CreateProductSchema = z
  .object({
    name: z
      .string({ message: 'El nombre del producto es obligatorio' })
      .trim()
      .min(1, 'El nombre del producto no puede estar vacío')
      .max(200, 'El nombre del producto no puede superar 200 caracteres'),
    sku: z
      .string()
      .trim()
      .min(1, 'El SKU no puede estar vacío')
      .max(60, 'El SKU no puede superar 60 caracteres')
      .optional(),
    categoryId: PositiveIntSchema,
    baseUnitId: PositiveIntSchema,
    purchaseUnitId: NullablePositiveIntSchema,
    conversionFactor: ConversionFactorSchema.optional(),
    brandId: NullablePositiveIntSchema,
    barcode: z
      .string()
      .trim()
      .min(1, 'El código de barras no puede estar vacío')
      .max(100, 'El código de barras no puede superar 100 caracteres')
      .nullish(),
    description: z
      .string()
      .trim()
      .max(2000, 'La descripción no puede superar 2000 caracteres')
      .nullish(),
    isTaxExempt: z.boolean().optional(),
    requiresExpiration: z.boolean().optional(),
    minStockAlert: MinStockAlertSchema.optional(),
    isReagent: z.boolean().optional(),
    isLabReagent: z.boolean().optional(),
    labItemType: z
      .nativeEnum(LabItemType, {
        message: `labItemType inválido. Opciones: ${Object.values(LabItemType).join(', ')}`,
      })
      .nullish(),
    theoreticalYield: PositiveIntNumberSchema.nullish(),
    includesCalibrator: z.boolean().optional(),
    calibratorsPerRun: PositiveIntNumberSchema.nullish(),
    allowedLabAreaIds: z.array(PositiveIntSchema).max(100).optional(),
    compatibleExamIds: z.array(PositiveIntSchema).max(200).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.isLabReagent === true && data.isReagent === false) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Un reactivo de laboratorio (isLabReagent) debe tener isReagent en true',
        path: ['isReagent'],
      });
    }

    const effectiveReagent = Boolean(
      data.isReagent ?? data.isLabReagent ?? false
    );

    if (!effectiveReagent) {
      if (data.labItemType !== undefined && data.labItemType !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'labItemType solo aplica para productos marcados como reactivo',
          path: ['labItemType'],
        });
      }
      if (
        data.theoreticalYield !== undefined &&
        data.theoreticalYield !== null
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'theoreticalYield solo aplica para productos marcados como reactivo',
          path: ['theoreticalYield'],
        });
      }
      if (data.includesCalibrator === true) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'includesCalibrator solo aplica para productos marcados como reactivo',
          path: ['includesCalibrator'],
        });
      }
      if (
        data.calibratorsPerRun !== undefined &&
        data.calibratorsPerRun !== null
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'calibratorsPerRun solo aplica para productos marcados como reactivo',
          path: ['calibratorsPerRun'],
        });
      }
    }

    if (
      data.calibratorsPerRun !== undefined &&
      data.calibratorsPerRun !== null
    ) {
      if (!data.includesCalibrator) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'No puede especificar calibratorsPerRun cuando includesCalibrator es false',
          path: ['calibratorsPerRun'],
        });
      }
      if (
        data.theoreticalYield !== undefined &&
        data.theoreticalYield !== null &&
        data.calibratorsPerRun >= data.theoreticalYield
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'calibratorsPerRun debe ser menor que el rendimiento teórico (theoreticalYield)',
          path: ['calibratorsPerRun'],
        });
      }
    }
  });

export const UpdateProductSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'El nombre del producto no puede estar vacío')
      .max(200, 'El nombre del producto no puede superar 200 caracteres')
      .optional(),
    sku: z
      .string()
      .trim()
      .min(1, 'El SKU no puede estar vacío')
      .max(60, 'El SKU no puede superar 60 caracteres')
      .optional(),
    categoryId: PositiveIntSchema.optional(),
    baseUnitId: PositiveIntSchema.optional(),
    purchaseUnitId: NullablePositiveIntSchema,
    conversionFactor: ConversionFactorSchema.optional(),
    brandId: NullablePositiveIntSchema,
    barcode: z
      .string()
      .trim()
      .min(1, 'El código de barras no puede estar vacío')
      .max(100, 'El código de barras no puede superar 100 caracteres')
      .nullish(),
    description: z
      .string()
      .trim()
      .max(2000, 'La descripción no puede superar 2000 caracteres')
      .nullish(),
    isTaxExempt: z.boolean().optional(),
    requiresExpiration: z.boolean().optional(),
    minStockAlert: MinStockAlertSchema.optional(),
    isReagent: z.boolean().optional(),
    isLabReagent: z.boolean().optional(),
    labItemType: z
      .nativeEnum(LabItemType, {
        message: `labItemType inválido. Opciones: ${Object.values(LabItemType).join(', ')}`,
      })
      .nullish(),
    theoreticalYield: PositiveIntNumberSchema.nullish(),
    includesCalibrator: z.boolean().optional(),
    calibratorsPerRun: PositiveIntNumberSchema.nullish(),
    allowedLabAreaIds: z.array(PositiveIntSchema).max(100).optional(),
    compatibleExamIds: z.array(PositiveIntSchema).max(200).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (Object.keys(data).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe proporcionar al menos un campo para actualizar el producto',
      });
      return;
    }

    if (data.isLabReagent === true && data.isReagent === false) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Un reactivo de laboratorio (isLabReagent) debe tener isReagent en true',
        path: ['isReagent'],
      });
    }

    if (
      data.calibratorsPerRun !== undefined &&
      data.calibratorsPerRun !== null &&
      data.includesCalibrator === false
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'No puede especificar calibratorsPerRun cuando includesCalibrator es false',
        path: ['calibratorsPerRun'],
      });
    }

    if (
      data.calibratorsPerRun !== undefined &&
      data.calibratorsPerRun !== null &&
      data.theoreticalYield !== undefined &&
      data.theoreticalYield !== null &&
      data.calibratorsPerRun >= data.theoreticalYield
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'calibratorsPerRun debe ser menor que el rendimiento teórico (theoreticalYield)',
        path: ['calibratorsPerRun'],
      });
    }
  });
