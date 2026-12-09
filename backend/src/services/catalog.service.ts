import { prisma } from '../config/prisma.js';
import { LocationType, BatchStatus } from '@prisma/client';
import { CacheService } from './cache.service.js';

const CATALOG_TTL_SECONDS = 300;
const CATALOG_CACHE_KEYS = {
  categories: 'catalog:categories',
  brands: 'catalog:brands',
  units: 'catalog:units',
  locationsWithFridges: 'catalog:locations:with-fridges',
  locationsMasters: 'catalog:locations:masters',
} as const;

export class CatalogService {
  // ================= CATEGORÍAS =================
  static async listCategories() {
    return CacheService.getOrSet(
      CATALOG_CACHE_KEYS.categories,
      CATALOG_TTL_SECONDS,
      () =>
        prisma.category.findMany({
          include: {
            _count: { select: { products: true } },
          },
          orderBy: { name: 'asc' },
        })
    );
  }

  static async createCategory(data: {
    name: string;
    description?: string;
    code?: string;
  }) {
    const created = await prisma.category.create({
      data: {
        name: data.name.trim(),
        description: data.description?.trim() || null,
        code: data.code?.trim() || null,
      },
      include: {
        _count: { select: { products: true } },
      },
    });
    await CacheService.del(CATALOG_CACHE_KEYS.categories);
    return created;
  }

  static async updateCategory(
    id: number,
    data: { name?: string; description?: string; code?: string }
  ) {
    const updateData: {
      name?: string;
      description?: string | null;
      code?: string | null;
    } = {};

    if (data.name !== undefined) {
      updateData.name = data.name.trim();
    }
    if (data.description !== undefined) {
      updateData.description = data.description.trim() || null;
    }
    if (data.code !== undefined) {
      updateData.code = data.code.trim() || null;
    }

    const updated = await prisma.category.update({
      where: { id },
      data: updateData,
      include: {
        _count: { select: { products: true } },
      },
    });
    await CacheService.del(CATALOG_CACHE_KEYS.categories);
    return updated;
  }

  static async deleteCategory(id: number) {
    const productsCount = await prisma.product.count({
      where: { categoryId: id },
    });
    if (productsCount > 0) {
      const error: any = new Error(
        `No se puede eliminar la categoría: tiene ${productsCount} producto(s) asignado(s)`
      );
      error.statusCode = 400;
      throw error;
    }
    const deleted = await prisma.category.delete({ where: { id } });
    await CacheService.del(CATALOG_CACHE_KEYS.categories);
    return deleted;
  }

  // ================= MARCAS =================
  static async listBrands() {
    return CacheService.getOrSet(
      CATALOG_CACHE_KEYS.brands,
      CATALOG_TTL_SECONDS,
      () =>
        prisma.brand.findMany({
          include: {
            _count: { select: { products: true } },
          },
          orderBy: { name: 'asc' },
        })
    );
  }

  static async createBrand(name: string, description?: string) {
    const created = await prisma.brand.create({
      data: { name: name.trim(), description: description?.trim() || null },
      include: {
        _count: { select: { products: true } },
      },
    });
    await CacheService.del(CATALOG_CACHE_KEYS.brands);
    return created;
  }

  static async updateBrand(
    id: number,
    data: { name?: string; description?: string }
  ) {
    const updated = await prisma.brand.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.description !== undefined
          ? { description: data.description.trim() || null }
          : {}),
      },
      include: {
        _count: { select: { products: true } },
      },
    });
    await CacheService.del(CATALOG_CACHE_KEYS.brands);
    return updated;
  }

  static async deleteBrand(id: number) {
    const productsCount = await prisma.product.count({
      where: { brandId: id },
    });
    if (productsCount > 0) {
      const error: any = new Error(
        `No se puede eliminar la marca: tiene ${productsCount} producto(s) asignado(s)`
      );
      error.statusCode = 400;
      throw error;
    }
    const deleted = await prisma.brand.delete({ where: { id } });
    await CacheService.del(CATALOG_CACHE_KEYS.brands);
    return deleted;
  }

  // ================= UNIDADES DE MEDIDA =================
  static async listUnits() {
    return CacheService.getOrSet(
      CATALOG_CACHE_KEYS.units,
      CATALOG_TTL_SECONDS,
      () =>
        prisma.unit.findMany({
          include: {
            _count: { select: { baseProducts: true, purchProducts: true } },
          },
          orderBy: { name: 'asc' },
        })
    );
  }

  static async createUnit(data: { name: string; abbreviation: string }) {
    const created = await prisma.unit.create({
      data: {
        name: data.name.trim(),
        abbreviation: data.abbreviation.trim(),
      },
      include: {
        _count: { select: { baseProducts: true, purchProducts: true } },
      },
    });
    await CacheService.del(CATALOG_CACHE_KEYS.units);
    return created;
  }

  static async updateUnit(
    id: number,
    data: { name?: string; abbreviation?: string }
  ) {
    const updateData: { name?: string; abbreviation?: string } = {};

    if (data.name !== undefined) {
      updateData.name = data.name.trim();
    }
    if (data.abbreviation !== undefined) {
      updateData.abbreviation = data.abbreviation.trim();
    }

    const updated = await prisma.unit.update({
      where: { id },
      data: updateData,
      include: {
        _count: { select: { baseProducts: true, purchProducts: true } },
      },
    });
    await CacheService.del(CATALOG_CACHE_KEYS.units);
    return updated;
  }

  static async deleteUnit(id: number) {
    const productsCount = await prisma.product.count({
      where: {
        OR: [{ baseUnitId: id }, { purchaseUnitId: id }],
      },
    });
    if (productsCount > 0) {
      const error: any = new Error(
        `No se puede eliminar la unidad de medida: tiene ${productsCount} producto(s) asignado(s)`
      );
      error.statusCode = 400;
      throw error;
    }
    const orderItemsCount = await prisma.orderItem.count({
      where: { unitId: id },
    });
    if (orderItemsCount > 0) {
      const error: any = new Error(
        `No se puede eliminar la unidad de medida: tiene ${orderItemsCount} ítem(s) de orden de compra vinculado(s)`
      );
      error.statusCode = 400;
      throw error;
    }
    const deleted = await prisma.unit.delete({ where: { id } });
    await CacheService.del(CATALOG_CACHE_KEYS.units);
    return deleted;
  }

  // ================= UBICACIONES FÍSICAS =================
  static async listLocations() {
    return CacheService.getOrSet(
      CATALOG_CACHE_KEYS.locationsWithFridges,
      CATALOG_TTL_SECONDS,
      () =>
        prisma.location.findMany({
          include: {
            fridges: true,
            _count: { select: { stockBatches: true, fridges: true } },
          },
          orderBy: { name: 'asc' },
        })
    );
  }

  static async createLocation(data: {
    name: string;
    type: LocationType;
    description?: string;
  }) {
    const created = await prisma.location.create({
      data: {
        name: data.name.trim(),
        type: data.type,
        description: data.description?.trim() || null,
      },
      include: {
        _count: { select: { stockBatches: true, fridges: true } },
      },
    });
    await CacheService.del(
      CATALOG_CACHE_KEYS.locationsWithFridges,
      CATALOG_CACHE_KEYS.locationsMasters
    );
    return created;
  }

  static async updateLocation(
    id: number,
    data: { name?: string; type?: LocationType; description?: string }
  ) {
    const updateData: {
      name?: string;
      type?: LocationType;
      description?: string | null;
    } = {};

    if (data.name !== undefined) {
      updateData.name = data.name.trim();
    }
    if (data.type !== undefined) {
      updateData.type = data.type;
    }
    if (data.description !== undefined) {
      updateData.description = data.description.trim() || null;
    }

    const updated = await prisma.location.update({
      where: { id },
      data: updateData,
      include: {
        _count: { select: { stockBatches: true, fridges: true } },
      },
    });
    await CacheService.del(
      CATALOG_CACHE_KEYS.locationsWithFridges,
      CATALOG_CACHE_KEYS.locationsMasters
    );
    return updated;
  }

  static async deleteLocation(id: number) {
    const batchesCount = await prisma.stockBatch.count({
      where: { locationId: id },
    });
    if (batchesCount > 0) {
      const error: any = new Error(
        `No se puede eliminar la ubicación: tiene ${batchesCount} lote(s) de inventario asociado(s)`
      );
      error.statusCode = 400;
      throw error;
    }
    const fridgesCount = await prisma.fridge.count({
      where: { locationId: id },
    });
    if (fridgesCount > 0) {
      const error: any = new Error(
        `No se puede eliminar la ubicación: tiene ${fridgesCount} equipo(s) de frío vinculado(s)`
      );
      error.statusCode = 400;
      throw error;
    }
    const movementsCount = await prisma.stockMovement.count({
      where: {
        OR: [{ originLocationId: id }, { destinationLocationId: id }],
      },
    });
    if (movementsCount > 0) {
      const error: any = new Error(
        `No se puede eliminar la ubicación: tiene ${movementsCount} movimiento(s) histórico(s) registrado(s)`
      );
      error.statusCode = 400;
      throw error;
    }
    const deleted = await prisma.location.delete({ where: { id } });
    await CacheService.del(
      CATALOG_CACHE_KEYS.locationsWithFridges,
      CATALOG_CACHE_KEYS.locationsMasters
    );
    return deleted;
  }

  // ================= DEPARTAMENTOS ACTIVOS =================
  static async listActiveDepartments() {
    const users = await prisma.user.findMany({
      select: { department: true },
      distinct: ['department'],
      where: { isActive: true },
      orderBy: { department: 'asc' },
    });
    return users.map((u) => u.department);
  }

  // ================= CATÁLOGO DE PRODUCTOS / INSUMOS =================
  /**
   * Endpoint principal de catálogo de inventario.
   * Devuelve listado de Product (no de Batch).
   * Cada Product incluye su relación category, brand, baseUnit y la relación batches (lotes físicos).
   * totalStock se calcula sumando las cantidades de los lotes en estado DISPONIBLE.
   */
  static async getCatalog(filter?: {
    search?: string;
    categoryId?: number;
    isReagent?: boolean;
    includeInactive?: boolean;
    isActive?: boolean;
  }) {
    const products = await prisma.product.findMany({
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
        stockBatches: {
          include: {
            location: true,
          },
          orderBy: [{ expirationDate: 'asc' }, { createdAt: 'desc' }],
        },
      },
      orderBy: { name: 'asc' },
    });

    return products.map((prod) => {
      const totalStock = prod.stockBatches
        .filter((b) => b.status === BatchStatus.DISPONIBLE)
        .reduce((sum, b) => sum + Number(b.currentQuantity), 0);

      return {
        ...prod,
        totalStock,
        batches: prod.stockBatches,
      };
    });
  }

  static async getCatalogProductById(id: bigint) {
    const prod = await prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        brand: true,
        baseUnit: true,
        purchaseUnit: true,
        stockBatches: {
          include: {
            location: true,
          },
          orderBy: [{ expirationDate: 'asc' }, { createdAt: 'desc' }],
        },
      },
    });

    if (!prod) {
      const error: any = new Error('Producto no encontrado en el catálogo');
      error.statusCode = 404;
      throw error;
    }

    const totalStock = prod.stockBatches
      .filter((b) => b.status === BatchStatus.DISPONIBLE)
      .reduce((sum, b) => sum + Number(b.currentQuantity), 0);

    return {
      ...prod,
      totalStock,
      batches: prod.stockBatches,
    };
  }
}

