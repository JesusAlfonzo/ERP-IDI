import { prisma } from '../config/prisma.js';
import { BatchStatus, LabItemType, type Prisma } from '@prisma/client';

function createHttpError(
  message: string,
  statusCode: number,
  status?: string
): Error & { statusCode: number; status?: string } {
  const err = new Error(message) as Error & {
    statusCode: number;
    status?: string;
  };
  err.statusCode = statusCode;
  if (status) err.status = status;
  return err;
}

export interface CreateProductDTO {
  name: string;
  sku?: string;
  categoryId: number;
  baseUnitId: number;
  purchaseUnitId?: number | null;
  conversionFactor?: number;
  brandId?: number | null;
  barcode?: string | null;
  description?: string | null;
  isTaxExempt?: boolean;
  requiresExpiration?: boolean;
  minStockAlert?: number;
  isReagent?: boolean;
  isLabReagent?: boolean;
  labItemType?: LabItemType | null;
  theoreticalYield?: number | null;
  includesCalibrator?: boolean;
  calibratorsPerRun?: number | null;
  allowedLabAreaIds?: number[];
  compatibleExamIds?: number[];
}

export interface UpdateProductDTO {
  name?: string;
  sku?: string;
  categoryId?: number;
  baseUnitId?: number;
  purchaseUnitId?: number | null;
  conversionFactor?: number;
  brandId?: number | null;
  barcode?: string | null;
  description?: string | null;
  isTaxExempt?: boolean;
  requiresExpiration?: boolean;
  minStockAlert?: number;
  isReagent?: boolean;
  isLabReagent?: boolean;
  labItemType?: LabItemType | null;
  theoreticalYield?: number | null;
  includesCalibrator?: boolean;
  calibratorsPerRun?: number | null;
  allowedLabAreaIds?: number[];
  compatibleExamIds?: number[];
  isActive?: boolean;
}

export interface ProductFilterDTO {
  search?: string;
  categoryId?: number;
  isReagent?: boolean;
  isLabReagent?: boolean;
  labAreaId?: number;
  includeInactive?: boolean;
  isActive?: boolean;
}

export class ProductService {
  private static async validateReferences(
    tx: Prisma.TransactionClient,
    refs: {
      categoryId?: number;
      baseUnitId?: number;
      purchaseUnitId?: number | null;
      brandId?: number | null;
      allowedLabAreaIds?: number[];
      compatibleExamIds?: number[];
    }
  ): Promise<{
    uniqueLabAreaIds?: number[];
    uniqueExamIds?: number[];
  }> {
    if (refs.categoryId !== undefined) {
      const cat = await tx.category.findUnique({
        where: { id: refs.categoryId },
        select: { id: true },
      });
      if (!cat) {
        throw createHttpError(
          `La categoría #${refs.categoryId} no existe`,
          404,
          'NOT_FOUND'
        );
      }
    }

    if (refs.baseUnitId !== undefined) {
      const unit = await tx.unit.findUnique({
        where: { id: refs.baseUnitId },
        select: { id: true },
      });
      if (!unit) {
        throw createHttpError(
          `La unidad base #${refs.baseUnitId} no existe`,
          404,
          'NOT_FOUND'
        );
      }
    }

    if (refs.purchaseUnitId !== undefined && refs.purchaseUnitId !== null) {
      const unit = await tx.unit.findUnique({
        where: { id: refs.purchaseUnitId },
        select: { id: true },
      });
      if (!unit) {
        throw createHttpError(
          `La unidad de compra #${refs.purchaseUnitId} no existe`,
          404,
          'NOT_FOUND'
        );
      }
    }

    if (refs.brandId !== undefined && refs.brandId !== null) {
      const brand = await tx.brand.findUnique({
        where: { id: refs.brandId },
        select: { id: true },
      });
      if (!brand) {
        throw createHttpError(
          `La marca #${refs.brandId} no existe`,
          404,
          'NOT_FOUND'
        );
      }
    }

    let uniqueLabAreaIds: number[] | undefined;
    if (refs.allowedLabAreaIds !== undefined) {
      uniqueLabAreaIds = Array.from(new Set(refs.allowedLabAreaIds));
      if (uniqueLabAreaIds.length > 0) {
        const foundAreas = await tx.labArea.findMany({
          where: { id: { in: uniqueLabAreaIds } },
          select: { id: true },
        });
        if (foundAreas.length !== uniqueLabAreaIds.length) {
          throw createHttpError(
            'Una o más áreas de laboratorio especificadas no existen',
            404,
            'NOT_FOUND'
          );
        }
      }
    }

    let uniqueExamIds: number[] | undefined;
    if (refs.compatibleExamIds !== undefined) {
      uniqueExamIds = Array.from(new Set(refs.compatibleExamIds));
      if (uniqueExamIds.length > 0) {
        const foundExams = await tx.labExam.findMany({
          where: { id: { in: uniqueExamIds } },
          select: { id: true },
        });
        if (foundExams.length !== uniqueExamIds.length) {
          throw createHttpError(
            'Uno o más exámenes compatibles especificados no existen',
            404,
            'NOT_FOUND'
          );
        }
      }
    }

    return { uniqueLabAreaIds, uniqueExamIds };
  }

  // --- Catálogos Auxiliares ---
  static async listCategories() {
    return prisma.category.findMany({ orderBy: { name: 'asc' } });
  }

  static async createCategory(name: string, description?: string | null) {
    const normalizedName = name.trim();
    const existing = await prisma.category.findFirst({
      where: { name: { equals: normalizedName, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      const error: any = new Error(
        `Ya existe una categoría con el nombre "${normalizedName}"`
      );
      error.statusCode = 409;
      error.status = 'CONFLICT';
      throw error;
    }

    return prisma.category.create({
      data: {
        name: normalizedName,
        description: description ? description.trim() : null,
      },
    });
  }

  static async listBrands() {
    return prisma.brand.findMany({ orderBy: { name: 'asc' } });
  }

  static async createBrand(name: string) {
    const normalizedName = name.trim();
    const existing = await prisma.brand.findFirst({
      where: { name: { equals: normalizedName, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      const error: any = new Error(
        `Ya existe una marca con el nombre "${normalizedName}"`
      );
      error.statusCode = 409;
      error.status = 'CONFLICT';
      throw error;
    }

    return prisma.brand.create({ data: { name: normalizedName } });
  }

  static async listUnits() {
    return prisma.unit.findMany({ orderBy: { name: 'asc' } });
  }

  // --- Productos ---
  static async listProducts(filter?: ProductFilterDTO) {
    return prisma.product
      .findMany({
        where: {
          ...(filter?.isActive !== undefined
            ? { isActive: filter.isActive }
            : filter?.includeInactive
              ? {}
              : { isActive: true }),
          ...(filter?.categoryId !== undefined
            ? { categoryId: filter.categoryId }
            : {}),
          ...(filter?.isReagent !== undefined
            ? { isReagent: filter.isReagent }
            : {}),
          ...(filter?.isLabReagent !== undefined
            ? { isLabReagent: filter.isLabReagent }
            : {}),
          ...(filter?.labAreaId !== undefined
            ? {
                allowedLabAreas: {
                  some: { labAreaId: filter.labAreaId },
                },
              }
            : {}),
          ...(filter?.search
            ? {
                OR: [
                  { name: { contains: filter.search, mode: 'insensitive' } },
                  { sku: { contains: filter.search, mode: 'insensitive' } },
                  { barcode: { contains: filter.search, mode: 'insensitive' } },
                  { description: { contains: filter.search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: {
          category: true,
          brand: true,
          baseUnit: true,
          purchaseUnit: true,
          allowedLabAreas: {
            include: { labArea: true },
          },
          compatibleExams: {
            include: { labExam: true },
          },
          stockBatches: {
            include: {
              location: true,
            },
            orderBy: [{ expirationDate: 'asc' }, { createdAt: 'desc' }],
          },
        },
        orderBy: { name: 'asc' },
      })
      .then((products) =>
        products.map((product) => {
          const totalStock = product.stockBatches
            .filter((batch) => batch.status === BatchStatus.DISPONIBLE)
            .reduce(
              (total, batch) => total + Number(batch.currentQuantity),
              0
            );

          return {
            ...product,
            totalStock,
            batches: product.stockBatches,
          };
        })
      );
  }

  static async getProductById(id: bigint) {
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        brand: true,
        baseUnit: true,
        purchaseUnit: true,
        allowedLabAreas: {
          include: { labArea: true },
        },
        compatibleExams: {
          include: { labExam: true },
        },
        stockBatches: {
          include: {
            location: true,
          },
          orderBy: [{ expirationDate: 'asc' }, { createdAt: 'desc' }],
        },
      },
    });

    if (!product) {
      throw createHttpError('Producto no encontrado', 404, 'NOT_FOUND');
    }

    const totalStock = product.stockBatches
      .filter((b) => b.status === BatchStatus.DISPONIBLE)
      .reduce((acc, b) => acc + Number(b.currentQuantity), 0);

    return {
      ...product,
      totalStock,
      batches: product.stockBatches,
    };
  }

  static async createProduct(data: CreateProductDTO) {
    const normalizedSku =
      data.sku !== undefined ? data.sku.trim().toUpperCase() : undefined;
    const normalizedBarcode =
      data.barcode !== undefined && data.barcode !== null
        ? data.barcode.trim() || null
        : null;

    const isLabReagent = data.isLabReagent ?? false;
    const isReagent = data.isReagent ?? isLabReagent;

    let theoreticalYield = data.theoreticalYield ?? null;
    let conversionFactor = data.conversionFactor ?? 1.0;

    if (isLabReagent || isReagent) {
      if (
        theoreticalYield !== null &&
        theoreticalYield !== undefined &&
        !data.conversionFactor
      ) {
        conversionFactor = theoreticalYield;
      } else if (
        (theoreticalYield === null || theoreticalYield === undefined) &&
        data.conversionFactor
      ) {
        theoreticalYield = Math.floor(Number(data.conversionFactor));
      }
    }

    return prisma.$transaction(async (tx) => {
      const { uniqueLabAreaIds, uniqueExamIds } =
        await ProductService.validateReferences(tx, {
          categoryId: data.categoryId,
          baseUnitId: data.baseUnitId,
          purchaseUnitId: data.purchaseUnitId,
          brandId: data.brandId,
          allowedLabAreaIds: data.allowedLabAreaIds,
          compatibleExamIds: data.compatibleExamIds,
        });

      let finalSku: string;

      if (normalizedSku) {
        const dupSku = await tx.product.findFirst({
          where: { sku: { equals: normalizedSku, mode: 'insensitive' } },
          select: { id: true },
        });
        if (dupSku) {
          const error: any = new Error(
            `Ya existe un producto registrado con el SKU "${normalizedSku}"`
          );
          error.statusCode = 409;
          error.status = 'CONFLICT';
          throw error;
        }
        finalSku = normalizedSku;
      } else {
        // Lock transaccional para evitar race conditions al autogenerar SKU en concurrencia
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(73829104)`;
        const rows = await tx.$queryRaw<Array<{ max_num: number | null }>>`
          SELECT MAX(CAST(SUBSTRING(sku FROM 6) AS INTEGER)) AS max_num
          FROM products
          WHERE sku ~ '^PROD-[0-9]+$'
        `;
        const nextNum = Number(rows[0]?.max_num ?? 0) + 1;
        finalSku = `PROD-${String(nextNum).padStart(4, '0')}`;
      }

      if (normalizedBarcode) {
        const dupBarcode = await tx.product.findFirst({
          where: {
            barcode: { equals: normalizedBarcode, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupBarcode) {
          const error: any = new Error(
            `Ya existe un producto registrado con el código de barras "${normalizedBarcode}"`
          );
          error.statusCode = 409;
          error.status = 'CONFLICT';
          throw error;
        }
      }

      const product = await tx.product.create({
        data: {
          name: data.name.trim(),
          sku: finalSku,
          categoryId: data.categoryId,
          baseUnitId: data.baseUnitId,
          purchaseUnitId: data.purchaseUnitId ?? null,
          conversionFactor,
          brandId: data.brandId ?? null,
          barcode: normalizedBarcode,
          description: data.description ? data.description.trim() : null,
          isTaxExempt: data.isTaxExempt ?? false,
          requiresExpiration:
            isReagent || isLabReagent
              ? true
              : (data.requiresExpiration ?? true),
          minStockAlert: data.minStockAlert ?? 0,
          isReagent,
          isLabReagent,
          labItemType: data.labItemType ?? null,
          theoreticalYield,
          includesCalibrator: data.includesCalibrator ?? false,
          calibratorsPerRun: data.calibratorsPerRun ?? null,
        },
        include: {
          category: true,
          brand: true,
          baseUnit: true,
          purchaseUnit: true,
        },
      });

      if (uniqueLabAreaIds && uniqueLabAreaIds.length > 0) {
        await tx.labAreaProduct.createMany({
          data: uniqueLabAreaIds.map((areaId) => ({
            labAreaId: areaId,
            productId: product.id,
          })),
        });
      }

      if (uniqueExamIds && uniqueExamIds.length > 0) {
        await tx.labExamProduct.createMany({
          data: uniqueExamIds.map((examId) => ({
            labExamId: examId,
            productId: product.id,
          })),
        });
      }

      return tx.product.findUnique({
        where: { id: product.id },
        include: {
          category: true,
          brand: true,
          baseUnit: true,
          purchaseUnit: true,
          allowedLabAreas: { include: { labArea: true } },
          compatibleExams: { include: { labExam: true } },
        },
      });
    });
  }

  static async updateProduct(id: bigint, data: UpdateProductDTO) {
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      const error: any = new Error('Producto no encontrado');
      error.statusCode = 404;
      throw error;
    }

    return prisma.$transaction(async (tx) => {
      const { uniqueLabAreaIds, uniqueExamIds } =
        await ProductService.validateReferences(tx, {
          categoryId: data.categoryId,
          baseUnitId: data.baseUnitId,
          purchaseUnitId: data.purchaseUnitId,
          brandId: data.brandId,
          allowedLabAreaIds: data.allowedLabAreaIds,
          compatibleExamIds: data.compatibleExamIds,
        });

      const normalizedSku =
        data.sku !== undefined ? data.sku.trim().toUpperCase() : undefined;
      if (normalizedSku !== undefined) {
        const dupSku = await tx.product.findFirst({
          where: {
            sku: { equals: normalizedSku, mode: 'insensitive' },
            id: { not: id },
          },
          select: { id: true },
        });
        if (dupSku) {
          const error: any = new Error(
            `Ya existe otro producto registrado con el SKU "${normalizedSku}"`
          );
          error.statusCode = 409;
          error.status = 'CONFLICT';
          throw error;
        }
      }

      const normalizedBarcode =
        data.barcode !== undefined
          ? data.barcode
            ? data.barcode.trim()
            : null
          : undefined;
      if (normalizedBarcode) {
        const dupBarcode = await tx.product.findFirst({
          where: {
            barcode: { equals: normalizedBarcode, mode: 'insensitive' },
            id: { not: id },
          },
          select: { id: true },
        });
        if (dupBarcode) {
          const error: any = new Error(
            `Ya existe otro producto registrado con el código de barras "${normalizedBarcode}"`
          );
          error.statusCode = 409;
          error.status = 'CONFLICT';
          throw error;
        }
      }

      let isLabReagent = data.isLabReagent;
      let isReagent = data.isReagent;
      if (isLabReagent === true && isReagent === undefined) {
        isReagent = true;
      }

      let theoreticalYield = data.theoreticalYield;
      let conversionFactor = data.conversionFactor;

      if (
        theoreticalYield !== undefined &&
        theoreticalYield !== null &&
        conversionFactor === undefined
      ) {
        conversionFactor = theoreticalYield;
      } else if (
        conversionFactor !== undefined &&
        (theoreticalYield === undefined || theoreticalYield === null)
      ) {
        if (existing.isLabReagent || isLabReagent) {
          theoreticalYield = Math.floor(Number(conversionFactor));
        }
      }

      const nextIsReagent = isReagent !== undefined ? isReagent : existing.isReagent;
      const nextIsLabReagent =
        isLabReagent !== undefined ? isLabReagent : existing.isLabReagent;
      const effectiveRequiresExpiration =
        nextIsReagent || nextIsLabReagent
          ? true
          : data.requiresExpiration;

      await tx.product.update({
        where: { id },
        data: {
          ...(data.name ? { name: data.name } : {}),
          ...(normalizedSku !== undefined ? { sku: normalizedSku } : {}),
          ...(data.categoryId ? { categoryId: data.categoryId } : {}),
          ...(data.baseUnitId ? { baseUnitId: data.baseUnitId } : {}),
          ...(data.purchaseUnitId !== undefined
            ? { purchaseUnitId: data.purchaseUnitId }
            : {}),
          ...(conversionFactor !== undefined
            ? { conversionFactor }
            : {}),
          ...(data.brandId !== undefined ? { brandId: data.brandId } : {}),
          ...(normalizedBarcode !== undefined
            ? { barcode: normalizedBarcode }
            : {}),
          ...(data.description !== undefined
            ? { description: data.description }
            : {}),
          ...(data.isTaxExempt !== undefined
            ? { isTaxExempt: data.isTaxExempt }
            : {}),
          ...(effectiveRequiresExpiration !== undefined
            ? { requiresExpiration: effectiveRequiresExpiration }
            : {}),
          ...(data.minStockAlert !== undefined
            ? { minStockAlert: data.minStockAlert }
            : {}),
          ...(isReagent !== undefined ? { isReagent } : {}),
          ...(isLabReagent !== undefined ? { isLabReagent } : {}),
          ...(data.labItemType !== undefined
            ? { labItemType: data.labItemType }
            : {}),
          ...(theoreticalYield !== undefined
            ? { theoreticalYield }
            : {}),
          ...(data.includesCalibrator !== undefined
            ? { includesCalibrator: data.includesCalibrator }
            : {}),
          ...(data.calibratorsPerRun !== undefined
            ? { calibratorsPerRun: data.calibratorsPerRun }
            : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        },
      });

      if (uniqueLabAreaIds !== undefined) {
        await tx.labAreaProduct.deleteMany({ where: { productId: id } });
        if (uniqueLabAreaIds.length > 0) {
          await tx.labAreaProduct.createMany({
            data: uniqueLabAreaIds.map((areaId) => ({
              labAreaId: areaId,
              productId: id,
            })),
          });
        }
      }

      if (uniqueExamIds !== undefined) {
        await tx.labExamProduct.deleteMany({ where: { productId: id } });
        if (uniqueExamIds.length > 0) {
          await tx.labExamProduct.createMany({
            data: uniqueExamIds.map((examId) => ({
              labExamId: examId,
              productId: id,
            })),
          });
        }
      }

      const updated = await tx.product.findUnique({
        where: { id },
        include: {
          category: true,
          brand: true,
          baseUnit: true,
          purchaseUnit: true,
          allowedLabAreas: { include: { labArea: true } },
          compatibleExams: { include: { labExam: true } },
          stockBatches: {
            include: {
              location: true,
            },
            orderBy: [{ expirationDate: 'asc' }, { createdAt: 'desc' }],
          },
        },
      });

      if (!updated) {
        throw new Error('Producto no encontrado');
      }

      const totalStock = updated.stockBatches
        .filter((b) => b.status === BatchStatus.DISPONIBLE)
        .reduce((acc, b) => acc + Number(b.currentQuantity), 0);

      return {
        ...updated,
        totalStock,
        batches: updated.stockBatches,
      };
    });
  }

  static async setProductStatus(id: bigint, isActive: boolean) {
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      const error: any = new Error('Producto no encontrado');
      error.statusCode = 404;
      throw error;
    }

    const updated = await prisma.product.update({
      where: { id },
      data: { isActive },
      include: {
        category: true,
        brand: true,
        baseUnit: true,
        purchaseUnit: true,
        allowedLabAreas: { include: { labArea: true } },
        compatibleExams: { include: { labExam: true } },
        stockBatches: {
          include: {
            location: true,
          },
          orderBy: [{ expirationDate: 'asc' }, { createdAt: 'desc' }],
        },
      },
    });

    const totalStock = updated.stockBatches
      .filter((b) => b.status === BatchStatus.DISPONIBLE)
      .reduce((acc, b) => acc + Number(b.currentQuantity), 0);

    return {
      ...updated,
      totalStock,
      batches: updated.stockBatches,
    };
  }

  static async deleteProduct(id: bigint) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.product.findUnique({
        where: { id },
        select: {
          id: true,
          sku: true,
          name: true,
          _count: {
            select: {
              stockBatches: true,
              stockMovements: true,
              requestItems: true,
              orderItems: true,
              purchaseRequisitionItems: true,
              labReagentUnits: true,
              internalRequestItems: true,
            },
          },
        },
      });

      if (!existing) {
        throw createHttpError('Producto no encontrado', 404, 'NOT_FOUND');
      }

      const dependencies: string[] = [];
      if (existing._count.stockBatches > 0) dependencies.push('lotes de inventario');
      if (existing._count.stockMovements > 0) dependencies.push('movimientos Kardex');
      if (existing._count.requestItems > 0) dependencies.push('solicitudes');
      if (existing._count.orderItems > 0) dependencies.push('órdenes de compra');
      if (existing._count.purchaseRequisitionItems > 0) {
        dependencies.push('requisiciones de compra');
      }
      if (existing._count.labReagentUnits > 0) {
        dependencies.push('unidades de reactivos en laboratorio');
      }
      if (existing._count.internalRequestItems > 0) {
        dependencies.push('solicitudes internas de laboratorio');
      }

      if (dependencies.length > 0) {
        throw createHttpError(
          `No se puede eliminar el producto "${existing.name}" porque tiene registros asociados (${dependencies.join(', ')}). Deshabilítelo en su lugar.`,
          409,
          'CONFLICT'
        );
      }

      await tx.product.delete({ where: { id } });
      return { id: existing.id, sku: existing.sku };
    });
  }
}
