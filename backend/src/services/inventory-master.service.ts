import { prisma } from '../config/prisma.js';
import { PaymentMethod, type LocationType, type Prisma } from '@prisma/client';
import { CacheService } from './cache.service.js';

const MASTER_TTL_SECONDS = 300;
const MASTER_CACHE_KEYS = {
  categories: 'catalog:categories',
  brands: 'catalog:brands',
  units: 'catalog:units',
  locationsWithFridges: 'catalog:locations:with-fridges',
  locationsMasters: 'catalog:locations:masters',
} as const;

export const SYSTEM_PAYMENT_METHOD_CODES = new Set<string>([
  'TRANSFERENCIA_NACIONAL',
  'TRANSFERENCIA_USD',
  'PAGO_MOVIL',
  'EFECTIVO_USD',
  'EFECTIVO_BS',
  'ZELLE',
]);

export const SYSTEM_JUSTIFICATION_CONCEPT_CODES = new Set<string>([
  'REP_STOCK',
  'URG_CLINICA',
  'INV_PROTOCOLO',
  'MANT_CALIBRA',
  'DOT_PERIODICA',
]);

const PAYMENT_METHOD_ENUM_VALUES = new Set<string>(Object.values(PaymentMethod));

function createHttpError(
  statusCode: number,
  message: string,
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

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function normalizeCode(value: string): string {
  return value.trim().toUpperCase();
}

async function acquireAdvisoryLock(
  tx: Prisma.TransactionClient,
  key: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

export class InventoryMasterService {
  // ==================== 1. CATEGORÍAS ====================
  static async listCategories() {
    return CacheService.getOrSet(
      MASTER_CACHE_KEYS.categories,
      MASTER_TTL_SECONDS,
      () =>
        prisma.category.findMany({
          orderBy: { name: 'asc' },
          include: {
            _count: { select: { products: true } },
          },
        })
    );
  }

  static async getCategoryById(id: number) {
    const category = await prisma.category.findUnique({
      where: { id },
      include: {
        _count: { select: { products: true } },
      },
    });
    if (!category) {
      throw createHttpError(404, 'Categoría no encontrada', 'NOT_FOUND');
    }
    return category;
  }

  static async createCategory(data: {
    name: string;
    description?: string | null;
    code?: string | null;
  }) {
    const normalizedName = normalizeText(data.name);
    const normalizedCode =
      data.code !== undefined && data.code !== null
        ? normalizeCode(data.code)
        : null;
    const normalizedDesc =
      data.description !== undefined && data.description !== null
        ? data.description.trim() || null
        : null;

    const created = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(
        tx,
        `master:category:name:${normalizedName.toLowerCase()}`
      );
      if (normalizedCode) {
        await acquireAdvisoryLock(
          tx,
          `master:category:code:${normalizedCode.toLowerCase()}`
        );
      }

      const dupName = await tx.category.findFirst({
        where: { name: { equals: normalizedName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dupName) {
        throw createHttpError(
          409,
          'Ya existe una categoría con este nombre',
          'CONFLICT'
        );
      }

      if (normalizedCode) {
        const dupCode = await tx.category.findFirst({
          where: { code: { equals: normalizedCode, mode: 'insensitive' } },
          select: { id: true },
        });
        if (dupCode) {
          throw createHttpError(
            409,
            'Ya existe una categoría con este código',
            'CONFLICT'
          );
        }
      }

      return tx.category.create({
        data: {
          name: normalizedName,
          description: normalizedDesc,
          code: normalizedCode,
        },
        include: {
          _count: { select: { products: true } },
        },
      });
    });

    await CacheService.del(MASTER_CACHE_KEYS.categories);
    return created;
  }

  static async updateCategory(
    id: number,
    data: {
      name?: string;
      description?: string | null;
      code?: string | null;
    }
  ) {
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.category.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Categoría no encontrada', 'NOT_FOUND');
      }

      const updateData: Prisma.CategoryUpdateInput = {};

      if (data.name !== undefined) {
        const normalizedName = normalizeText(data.name);
        await acquireAdvisoryLock(
          tx,
          `master:category:name:${normalizedName.toLowerCase()}`
        );
        const dupName = await tx.category.findFirst({
          where: {
            id: { not: id },
            name: { equals: normalizedName, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupName) {
          throw createHttpError(
            409,
            'Ya existe una categoría con este nombre',
            'CONFLICT'
          );
        }
        updateData.name = normalizedName;
      }

      if (data.code !== undefined) {
        const normalizedCode =
          data.code !== null ? normalizeCode(data.code) : null;
        if (normalizedCode) {
          await acquireAdvisoryLock(
            tx,
            `master:category:code:${normalizedCode.toLowerCase()}`
          );
          const dupCode = await tx.category.findFirst({
            where: {
              id: { not: id },
              code: { equals: normalizedCode, mode: 'insensitive' },
            },
            select: { id: true },
          });
          if (dupCode) {
            throw createHttpError(
              409,
              'Ya existe una categoría con este código',
              'CONFLICT'
            );
          }
        }
        updateData.code = normalizedCode;
      }

      if (data.description !== undefined) {
        updateData.description =
          data.description !== null ? data.description.trim() || null : null;
      }

      return tx.category.update({
        where: { id },
        data: updateData,
        include: {
          _count: { select: { products: true } },
        },
      });
    });

    await CacheService.del(MASTER_CACHE_KEYS.categories);
    return updated;
  }

  static async deleteCategory(id: number) {
    const existing = await prisma.category.findUnique({ where: { id } });
    if (!existing) {
      throw createHttpError(404, 'Categoría no encontrada', 'NOT_FOUND');
    }

    const productsCount = await prisma.product.count({
      where: { categoryId: id },
    });
    if (productsCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la categoría: tiene ${productsCount} producto(s) vinculado(s)`,
        'BAD_REQUEST'
      );
    }

    const deleted = await prisma.category.delete({ where: { id } });
    await CacheService.del(MASTER_CACHE_KEYS.categories);
    return deleted;
  }

  // ==================== 2. MARCAS ====================
  static async listBrands() {
    return CacheService.getOrSet(
      MASTER_CACHE_KEYS.brands,
      MASTER_TTL_SECONDS,
      () =>
        prisma.brand.findMany({
          orderBy: { name: 'asc' },
          include: {
            _count: { select: { products: true } },
          },
        })
    );
  }

  static async getBrandById(id: number) {
    const brand = await prisma.brand.findUnique({
      where: { id },
      include: {
        _count: { select: { products: true } },
      },
    });
    if (!brand) {
      throw createHttpError(404, 'Marca no encontrada', 'NOT_FOUND');
    }
    return brand;
  }

  static async createBrand(data: {
    name: string;
    description?: string | null;
  }) {
    const normalizedName = normalizeText(data.name);
    const normalizedDesc =
      data.description !== undefined && data.description !== null
        ? data.description.trim() || null
        : null;

    const created = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(
        tx,
        `master:brand:name:${normalizedName.toLowerCase()}`
      );

      const dup = await tx.brand.findFirst({
        where: { name: { equals: normalizedName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dup) {
        throw createHttpError(
          409,
          'Ya existe una marca con este nombre',
          'CONFLICT'
        );
      }

      return tx.brand.create({
        data: {
          name: normalizedName,
          description: normalizedDesc,
        },
        include: {
          _count: { select: { products: true } },
        },
      });
    });

    await CacheService.del(MASTER_CACHE_KEYS.brands);
    return created;
  }

  static async updateBrand(
    id: number,
    data: { name?: string; description?: string | null }
  ) {
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.brand.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Marca no encontrada', 'NOT_FOUND');
      }

      const updateData: Prisma.BrandUpdateInput = {};

      if (data.name !== undefined) {
        const normalizedName = normalizeText(data.name);
        await acquireAdvisoryLock(
          tx,
          `master:brand:name:${normalizedName.toLowerCase()}`
        );
        const dup = await tx.brand.findFirst({
          where: {
            id: { not: id },
            name: { equals: normalizedName, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dup) {
          throw createHttpError(
            409,
            'Ya existe una marca con este nombre',
            'CONFLICT'
          );
        }
        updateData.name = normalizedName;
      }

      if (data.description !== undefined) {
        updateData.description =
          data.description !== null ? data.description.trim() || null : null;
      }

      return tx.brand.update({
        where: { id },
        data: updateData,
        include: {
          _count: { select: { products: true } },
        },
      });
    });

    await CacheService.del(MASTER_CACHE_KEYS.brands);
    return updated;
  }

  static async deleteBrand(id: number) {
    const existing = await prisma.brand.findUnique({ where: { id } });
    if (!existing) {
      throw createHttpError(404, 'Marca no encontrada', 'NOT_FOUND');
    }

    const productsCount = await prisma.product.count({
      where: { brandId: id },
    });
    if (productsCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la marca: tiene ${productsCount} producto(s) vinculado(s)`,
        'BAD_REQUEST'
      );
    }

    const deleted = await prisma.brand.delete({ where: { id } });
    await CacheService.del(MASTER_CACHE_KEYS.brands);
    return deleted;
  }

  // ==================== 3. UNIDADES ====================
  static async listUnits() {
    return CacheService.getOrSet(
      MASTER_CACHE_KEYS.units,
      MASTER_TTL_SECONDS,
      () =>
        prisma.unit.findMany({
          orderBy: { name: 'asc' },
          include: {
            _count: { select: { baseProducts: true, purchProducts: true } },
          },
        })
    );
  }

  static async getUnitById(id: number) {
    const unit = await prisma.unit.findUnique({
      where: { id },
      include: {
        _count: { select: { baseProducts: true, purchProducts: true } },
      },
    });
    if (!unit) {
      throw createHttpError(404, 'Unidad de medida no encontrada', 'NOT_FOUND');
    }
    return unit;
  }

  static async createUnit(data: { name: string; abbreviation: string }) {
    const normalizedName = normalizeText(data.name);
    const normalizedAbbr = data.abbreviation.trim();

    const created = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(
        tx,
        `master:unit:name:${normalizedName.toLowerCase()}`
      );
      await acquireAdvisoryLock(
        tx,
        `master:unit:abbr:${normalizedAbbr.toLowerCase()}`
      );

      const dupName = await tx.unit.findFirst({
        where: { name: { equals: normalizedName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dupName) {
        throw createHttpError(
          409,
          'Ya existe una unidad de medida con este nombre',
          'CONFLICT'
        );
      }

      const dupAbbr = await tx.unit.findFirst({
        where: {
          abbreviation: { equals: normalizedAbbr, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (dupAbbr) {
        throw createHttpError(
          409,
          'Ya existe una unidad de medida con esta abreviatura',
          'CONFLICT'
        );
      }

      return tx.unit.create({
        data: {
          name: normalizedName,
          abbreviation: normalizedAbbr,
        },
        include: {
          _count: { select: { baseProducts: true, purchProducts: true } },
        },
      });
    });

    await CacheService.del(MASTER_CACHE_KEYS.units);
    return created;
  }

  static async updateUnit(
    id: number,
    data: { name?: string; abbreviation?: string }
  ) {
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.unit.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(
          404,
          'Unidad de medida no encontrada',
          'NOT_FOUND'
        );
      }

      const updateData: Prisma.UnitUpdateInput = {};

      if (data.name !== undefined) {
        const normalizedName = normalizeText(data.name);
        await acquireAdvisoryLock(
          tx,
          `master:unit:name:${normalizedName.toLowerCase()}`
        );
        const dupName = await tx.unit.findFirst({
          where: {
            id: { not: id },
            name: { equals: normalizedName, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupName) {
          throw createHttpError(
            409,
            'Ya existe una unidad de medida con este nombre',
            'CONFLICT'
          );
        }
        updateData.name = normalizedName;
      }

      if (data.abbreviation !== undefined) {
        const normalizedAbbr = data.abbreviation.trim();
        await acquireAdvisoryLock(
          tx,
          `master:unit:abbr:${normalizedAbbr.toLowerCase()}`
        );
        const dupAbbr = await tx.unit.findFirst({
          where: {
            id: { not: id },
            abbreviation: { equals: normalizedAbbr, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupAbbr) {
          throw createHttpError(
            409,
            'Ya existe una unidad de medida con esta abreviatura',
            'CONFLICT'
          );
        }
        updateData.abbreviation = normalizedAbbr;
      }

      return tx.unit.update({
        where: { id },
        data: updateData,
        include: {
          _count: { select: { baseProducts: true, purchProducts: true } },
        },
      });
    });

    await CacheService.del(MASTER_CACHE_KEYS.units);
    return updated;
  }

  static async deleteUnit(id: number) {
    const existing = await prisma.unit.findUnique({ where: { id } });
    if (!existing) {
      throw createHttpError(404, 'Unidad de medida no encontrada', 'NOT_FOUND');
    }

    const [productsCount, orderItemsCount, requisitionItemsCount] =
      await Promise.all([
        prisma.product.count({
          where: { OR: [{ baseUnitId: id }, { purchaseUnitId: id }] },
        }),
        prisma.orderItem.count({ where: { unitId: id } }),
        prisma.purchaseRequisitionItem.count({ where: { unitId: id } }),
      ]);

    if (productsCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la unidad de medida: tiene ${productsCount} producto(s) vinculado(s)`,
        'BAD_REQUEST'
      );
    }
    if (orderItemsCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la unidad de medida: tiene ${orderItemsCount} ítem(s) de orden de compra vinculado(s)`,
        'BAD_REQUEST'
      );
    }
    if (requisitionItemsCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la unidad de medida: tiene ${requisitionItemsCount} ítem(s) de requisición de compra vinculado(s)`,
        'BAD_REQUEST'
      );
    }

    const deleted = await prisma.unit.delete({ where: { id } });
    await CacheService.del(MASTER_CACHE_KEYS.units);
    return deleted;
  }

  // ==================== 4. UBICACIONES ====================
  static async listLocations() {
    return CacheService.getOrSet(
      MASTER_CACHE_KEYS.locationsMasters,
      MASTER_TTL_SECONDS,
      () =>
        prisma.location.findMany({
          orderBy: { name: 'asc' },
          include: {
            _count: { select: { stockBatches: true, fridges: true } },
          },
        })
    );
  }

  static async getLocationById(id: number) {
    const location = await prisma.location.findUnique({
      where: { id },
      include: {
        _count: { select: { stockBatches: true, fridges: true } },
      },
    });
    if (!location) {
      throw createHttpError(404, 'Ubicación física no encontrada', 'NOT_FOUND');
    }
    return location;
  }

  static async createLocation(data: {
    name: string;
    type: LocationType;
    description?: string | null;
  }) {
    const normalizedName = normalizeText(data.name);
    const normalizedDesc =
      data.description !== undefined && data.description !== null
        ? data.description.trim() || null
        : null;

    const created = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(
        tx,
        `master:location:name:${normalizedName.toLowerCase()}`
      );

      const dup = await tx.location.findFirst({
        where: { name: { equals: normalizedName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dup) {
        throw createHttpError(
          409,
          'Ya existe una ubicación física con este nombre',
          'CONFLICT'
        );
      }

      return tx.location.create({
        data: {
          name: normalizedName,
          type: data.type,
          description: normalizedDesc,
        },
        include: {
          _count: { select: { stockBatches: true, fridges: true } },
        },
      });
    });

    await CacheService.del(
      MASTER_CACHE_KEYS.locationsWithFridges,
      MASTER_CACHE_KEYS.locationsMasters
    );
    return created;
  }

  static async updateLocation(
    id: number,
    data: { name?: string; type?: LocationType; description?: string | null }
  ) {
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.location.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(
          404,
          'Ubicación física no encontrada',
          'NOT_FOUND'
        );
      }

      const updateData: Prisma.LocationUpdateInput = {};

      if (data.name !== undefined) {
        const normalizedName = normalizeText(data.name);
        await acquireAdvisoryLock(
          tx,
          `master:location:name:${normalizedName.toLowerCase()}`
        );
        const dup = await tx.location.findFirst({
          where: {
            id: { not: id },
            name: { equals: normalizedName, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dup) {
          throw createHttpError(
            409,
            'Ya existe una ubicación física con este nombre',
            'CONFLICT'
          );
        }
        updateData.name = normalizedName;
      }

      if (data.type !== undefined) {
        updateData.type = data.type;
      }

      if (data.description !== undefined) {
        updateData.description =
          data.description !== null ? data.description.trim() || null : null;
      }

      return tx.location.update({
        where: { id },
        data: updateData,
        include: {
          _count: { select: { stockBatches: true, fridges: true } },
        },
      });
    });

    await CacheService.del(
      MASTER_CACHE_KEYS.locationsWithFridges,
      MASTER_CACHE_KEYS.locationsMasters
    );
    return updated;
  }

  static async deleteLocation(id: number) {
    const existing = await prisma.location.findUnique({ where: { id } });
    if (!existing) {
      throw createHttpError(404, 'Ubicación física no encontrada', 'NOT_FOUND');
    }

    const [batchesCount, fridgesCount, movementsCount] = await Promise.all([
      prisma.stockBatch.count({ where: { locationId: id } }),
      prisma.fridge.count({ where: { locationId: id } }),
      prisma.stockMovement.count({
        where: {
          OR: [{ originLocationId: id }, { destinationLocationId: id }],
        },
      }),
    ]);

    if (batchesCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la ubicación: tiene ${batchesCount} lote(s) de inventario asociado(s)`,
        'BAD_REQUEST'
      );
    }
    if (fridgesCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la ubicación: tiene ${fridgesCount} equipo(s) de frío vinculado(s)`,
        'BAD_REQUEST'
      );
    }
    if (movementsCount > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar la ubicación: tiene ${movementsCount} movimiento(s) histórico(s) registrado(s)`,
        'BAD_REQUEST'
      );
    }

    const deleted = await prisma.location.delete({ where: { id } });
    await CacheService.del(
      MASTER_CACHE_KEYS.locationsWithFridges,
      MASTER_CACHE_KEYS.locationsMasters
    );
    return deleted;
  }

  // ==================== 5. MÉTODOS DE PAGO ====================
  static async listPaymentMethods(activeOnly = false) {
    const count = await prisma.paymentMethodCatalog.count();
    if (count === 0) {
      const defaults = [
        {
          code: 'TRANSFERENCIA_NACIONAL',
          name: 'Transferencia Bancaria Nacional (Bs.)',
          description:
            'Transferencia electrónica bancaria en moneda de curso legal (Bs.)',
        },
        {
          code: 'TRANSFERENCIA_USD',
          name: 'Transferencia Internacional / Divisas',
          description:
            'Transferencia bancaria internacional o en cuentas en moneda extranjera',
        },
        {
          code: 'PAGO_MOVIL',
          name: 'Pago Móvil Interbancario (Bs.)',
          description: 'Liquidación inmediata P2P / C2P en bolívares',
        },
        {
          code: 'EFECTIVO_USD',
          name: 'Efectivo Dólares (USD)',
          description:
            'Pago directo en efectivo físico en divisas (Caja / Custodia)',
        },
        {
          code: 'EFECTIVO_BS',
          name: 'Efectivo Bolívares (Bs.)',
          description: 'Pago de caja chica en efectivo nacional',
        },
        {
          code: 'ZELLE',
          name: 'Zelle Directo',
          description:
            'Transferencia directa vía Zelle / ACH estadounidense',
        },
      ];
      await prisma.paymentMethodCatalog.createMany({
        data: defaults,
        skipDuplicates: true,
      });
    }

    return prisma.paymentMethodCatalog.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      orderBy: { name: 'asc' },
    });
  }

  static async getPaymentMethodById(id: number) {
    const item = await prisma.paymentMethodCatalog.findUnique({
      where: { id },
    });
    if (!item) {
      throw createHttpError(404, 'Método de pago no encontrado', 'NOT_FOUND');
    }
    return item;
  }

  static async createPaymentMethod(data: {
    code: string;
    name: string;
    description?: string | null;
    isActive?: boolean;
  }) {
    const normalizedCode = normalizeCode(data.code);
    const normalizedName = normalizeText(data.name);
    const normalizedDesc =
      data.description !== undefined && data.description !== null
        ? data.description.trim() || null
        : null;

    return prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(
        tx,
        `master:pm:code:${normalizedCode.toLowerCase()}`
      );
      await acquireAdvisoryLock(
        tx,
        `master:pm:name:${normalizedName.toLowerCase()}`
      );

      const dupCode = await tx.paymentMethodCatalog.findFirst({
        where: { code: { equals: normalizedCode, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dupCode) {
        throw createHttpError(
          409,
          'Ya existe un método de pago con este código',
          'CONFLICT'
        );
      }

      const dupName = await tx.paymentMethodCatalog.findFirst({
        where: { name: { equals: normalizedName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dupName) {
        throw createHttpError(
          409,
          'Ya existe un método de pago con este nombre',
          'CONFLICT'
        );
      }

      return tx.paymentMethodCatalog.create({
        data: {
          code: normalizedCode,
          name: normalizedName,
          description: normalizedDesc,
          isActive: data.isActive !== undefined ? data.isActive : true,
        },
      });
    });
  }

  static async updatePaymentMethod(
    id: number,
    data: {
      code?: string;
      name?: string;
      description?: string | null;
      isActive?: boolean;
    }
  ) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.paymentMethodCatalog.findUnique({
        where: { id },
      });
      if (!existing) {
        throw createHttpError(
          404,
          'Método de pago no encontrado',
          'NOT_FOUND'
        );
      }

      const updateData: Prisma.PaymentMethodCatalogUpdateInput = {};

      if (data.code !== undefined) {
        const normalizedCode = normalizeCode(data.code);
        if (
          SYSTEM_PAYMENT_METHOD_CODES.has(existing.code) &&
          normalizedCode !== existing.code
        ) {
          throw createHttpError(
            409,
            `No se puede modificar el código de un método de pago base del sistema (${existing.code})`,
            'CONFLICT'
          );
        }
        await acquireAdvisoryLock(
          tx,
          `master:pm:code:${normalizedCode.toLowerCase()}`
        );
        const dupCode = await tx.paymentMethodCatalog.findFirst({
          where: {
            id: { not: id },
            code: { equals: normalizedCode, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupCode) {
          throw createHttpError(
            409,
            'Ya existe un método de pago con este código',
            'CONFLICT'
          );
        }
        updateData.code = normalizedCode;
      }

      if (data.name !== undefined) {
        const normalizedName = normalizeText(data.name);
        await acquireAdvisoryLock(
          tx,
          `master:pm:name:${normalizedName.toLowerCase()}`
        );
        const dupName = await tx.paymentMethodCatalog.findFirst({
          where: {
            id: { not: id },
            name: { equals: normalizedName, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupName) {
          throw createHttpError(
            409,
            'Ya existe un método de pago con este nombre',
            'CONFLICT'
          );
        }
        updateData.name = normalizedName;
      }

      if (data.description !== undefined) {
        updateData.description =
          data.description !== null ? data.description.trim() || null : null;
      }

      if (data.isActive !== undefined) {
        updateData.isActive = data.isActive;
      }

      return tx.paymentMethodCatalog.update({
        where: { id },
        data: updateData,
      });
    });
  }

  static async deletePaymentMethod(id: number) {
    const existing = await prisma.paymentMethodCatalog.findUnique({
      where: { id },
    });
    if (!existing) {
      throw createHttpError(404, 'Método de pago no encontrado', 'NOT_FOUND');
    }

    if (SYSTEM_PAYMENT_METHOD_CODES.has(existing.code)) {
      throw createHttpError(
        409,
        `No se puede eliminar un método de pago base del sistema (${existing.code})`,
        'CONFLICT'
      );
    }

    const orderPaymentWhere: Prisma.OrderPaymentWhereInput = {
      OR: [
        { method: { equals: existing.code, mode: 'insensitive' } },
        { method: { equals: existing.name, mode: 'insensitive' } },
        ...(PAYMENT_METHOD_ENUM_VALUES.has(existing.code)
          ? [{ paymentMethod: existing.code as PaymentMethod }]
          : []),
      ],
    };

    const [orderPaymentsCount, directPaymentsCount, treasuryLinesCount] =
      await Promise.all([
        prisma.orderPayment.count({ where: orderPaymentWhere }),
        prisma.directPayment.count({
          where: {
            OR: [
              { method: { equals: existing.code, mode: 'insensitive' } },
              { method: { equals: existing.name, mode: 'insensitive' } },
            ],
          },
        }),
        prisma.treasuryPaymentLine.count({
          where: {
            OR: [
              { paymentMethod: { equals: existing.code, mode: 'insensitive' } },
              { paymentMethod: { equals: existing.name, mode: 'insensitive' } },
            ],
          },
        }),
      ]);

    const totalRefs =
      orderPaymentsCount + directPaymentsCount + treasuryLinesCount;
    if (totalRefs > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar el método de pago: tiene ${totalRefs} pago(s) u orden(es) vinculado(s)`,
        'BAD_REQUEST'
      );
    }

    return prisma.paymentMethodCatalog.delete({ where: { id } });
  }

  // ==================== 6. CONCEPTOS DE JUSTIFICACIÓN ====================
  static async listJustificationConcepts(
    category?: string,
    activeOnly = false
  ) {
    const count = await prisma.justificationConcept.count();
    if (count === 0) {
      const defaults = [
        {
          code: 'REP_STOCK',
          title: 'Reposición de Stock Operativo',
          description:
            'Reposición rutinaria de insumos y reactivos por alcanzar punto de reorden en almacén',
          category: 'COMPRA',
        },
        {
          code: 'URG_CLINICA',
          title: 'Urgencia Clínica / Diagnóstica',
          description:
            'Requerimiento prioritario para pruebas diagnósticas y atención inmediata de pacientes',
          category: 'SOLICITUD',
        },
        {
          code: 'INV_PROTOCOLO',
          title: 'Proyecto de Investigación o Protocolo Clínico',
          description:
            'Materiales requeridos para ejecución de protocolos y líneas de investigación aprobadas',
          category: 'GENERAL',
        },
        {
          code: 'MANT_CALIBRA',
          title: 'Mantenimiento y Calibración de Equipos',
          description:
            'Consumibles, kits de calibración y limpieza de instrumentos de laboratorio',
          category: 'GENERAL',
        },
        {
          code: 'DOT_PERIODICA',
          title: 'Dotación Regular Departamental',
          description:
            'Suministro regular programado de consumibles, papelería o descartables a secciones',
          category: 'SOLICITUD',
        },
      ];
      await prisma.justificationConcept.createMany({
        data: defaults,
        skipDuplicates: true,
      });
    }

    return prisma.justificationConcept.findMany({
      where: {
        ...(activeOnly ? { isActive: true } : {}),
        ...(category ? { category: category.trim().toUpperCase() } : {}),
      },
      orderBy: { title: 'asc' },
    });
  }

  static async getJustificationConceptById(id: number) {
    const item = await prisma.justificationConcept.findUnique({
      where: { id },
    });
    if (!item) {
      throw createHttpError(
        404,
        'Concepto de justificación no encontrado',
        'NOT_FOUND'
      );
    }
    return item;
  }

  static async createJustificationConcept(data: {
    code: string;
    title: string;
    description?: string | null;
    category?: string;
    isActive?: boolean;
  }) {
    const normalizedCode = normalizeCode(data.code);
    const normalizedTitle = normalizeText(data.title);
    const normalizedDesc =
      data.description !== undefined && data.description !== null
        ? data.description.trim() || null
        : null;
    const normalizedCategory = data.category
      ? normalizeCode(data.category)
      : 'COMPRA';

    return prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(
        tx,
        `master:jc:code:${normalizedCode.toLowerCase()}`
      );
      await acquireAdvisoryLock(
        tx,
        `master:jc:title:${normalizedTitle.toLowerCase()}`
      );

      const dupCode = await tx.justificationConcept.findFirst({
        where: { code: { equals: normalizedCode, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dupCode) {
        throw createHttpError(
          409,
          'Ya existe un concepto o protocolo con este código',
          'CONFLICT'
        );
      }

      const dupTitle = await tx.justificationConcept.findFirst({
        where: { title: { equals: normalizedTitle, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dupTitle) {
        throw createHttpError(
          409,
          'Ya existe un concepto o protocolo con este título',
          'CONFLICT'
        );
      }

      return tx.justificationConcept.create({
        data: {
          code: normalizedCode,
          title: normalizedTitle,
          description: normalizedDesc,
          category: normalizedCategory,
          isActive: data.isActive !== undefined ? data.isActive : true,
        },
      });
    });
  }

  static async updateJustificationConcept(
    id: number,
    data: {
      code?: string;
      title?: string;
      description?: string | null;
      category?: string;
      isActive?: boolean;
    }
  ) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.justificationConcept.findUnique({
        where: { id },
      });
      if (!existing) {
        throw createHttpError(
          404,
          'Concepto de justificación no encontrado',
          'NOT_FOUND'
        );
      }

      const updateData: Prisma.JustificationConceptUpdateInput = {};

      if (data.code !== undefined) {
        const normalizedCode = normalizeCode(data.code);
        if (
          SYSTEM_JUSTIFICATION_CONCEPT_CODES.has(existing.code) &&
          normalizedCode !== existing.code
        ) {
          throw createHttpError(
            409,
            `No se puede modificar el código de un concepto base del sistema (${existing.code})`,
            'CONFLICT'
          );
        }
        await acquireAdvisoryLock(
          tx,
          `master:jc:code:${normalizedCode.toLowerCase()}`
        );
        const dupCode = await tx.justificationConcept.findFirst({
          where: {
            id: { not: id },
            code: { equals: normalizedCode, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupCode) {
          throw createHttpError(
            409,
            'Ya existe un concepto o protocolo con este código',
            'CONFLICT'
          );
        }
        updateData.code = normalizedCode;
      }

      if (data.title !== undefined) {
        const normalizedTitle = normalizeText(data.title);
        await acquireAdvisoryLock(
          tx,
          `master:jc:title:${normalizedTitle.toLowerCase()}`
        );
        const dupTitle = await tx.justificationConcept.findFirst({
          where: {
            id: { not: id },
            title: { equals: normalizedTitle, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (dupTitle) {
          throw createHttpError(
            409,
            'Ya existe un concepto o protocolo con este título',
            'CONFLICT'
          );
        }
        updateData.title = normalizedTitle;
      }

      if (data.description !== undefined) {
        updateData.description =
          data.description !== null ? data.description.trim() || null : null;
      }

      if (data.category !== undefined) {
        updateData.category = normalizeCode(data.category);
      }

      if (data.isActive !== undefined) {
        updateData.isActive = data.isActive;
      }

      return tx.justificationConcept.update({
        where: { id },
        data: updateData,
      });
    });
  }

  static async deleteJustificationConcept(id: number) {
    const existing = await prisma.justificationConcept.findUnique({
      where: { id },
    });
    if (!existing) {
      throw createHttpError(
        404,
        'Concepto de justificación no encontrado',
        'NOT_FOUND'
      );
    }

    if (SYSTEM_JUSTIFICATION_CONCEPT_CODES.has(existing.code)) {
      throw createHttpError(
        409,
        `No se puede eliminar un concepto de justificación base del sistema (${existing.code})`,
        'CONFLICT'
      );
    }

    const [
      movementsCount,
      requisitionsCount,
      requestsCount,
      labMovementsCount,
    ] = await Promise.all([
      prisma.stockMovement.count({
        where: {
          OR: [
            { notes: { contains: existing.code, mode: 'insensitive' } },
            { notes: { contains: existing.title, mode: 'insensitive' } },
          ],
        },
      }),
      prisma.purchaseRequisition.count({
        where: {
          OR: [
            { justification: { contains: existing.code, mode: 'insensitive' } },
            {
              justification: { contains: existing.title, mode: 'insensitive' },
            },
          ],
        },
      }),
      prisma.request.count({
        where: {
          OR: [
            { justification: { contains: existing.code, mode: 'insensitive' } },
            {
              justification: { contains: existing.title, mode: 'insensitive' },
            },
          ],
        },
      }),
      prisma.labStockMovement.count({
        where: {
          OR: [
            { reason: { contains: existing.code, mode: 'insensitive' } },
            { reason: { contains: existing.title, mode: 'insensitive' } },
          ],
        },
      }),
    ]);

    const totalRefs =
      movementsCount + requisitionsCount + requestsCount + labMovementsCount;
    if (totalRefs > 0) {
      throw createHttpError(
        400,
        `No se puede eliminar el concepto de justificación: está referenciado en ${totalRefs} movimiento(s) o solicitud(es)`,
        'BAD_REQUEST'
      );
    }

    return prisma.justificationConcept.delete({ where: { id } });
  }
}
