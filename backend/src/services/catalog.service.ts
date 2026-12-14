import { prisma } from '../config/prisma.js';
import { LocationType, BatchStatus, type Prisma } from '@prisma/client';
import { CacheService } from './cache.service.js';
import { InventoryMasterService } from './inventory-master.service.js';

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function sanitizeBatches<T extends { costPrice?: unknown }>(
  batches: T[],
  includeCost: boolean
): Array<T | Omit<T, 'costPrice'>> {
  if (includeCost) return batches;
  return batches.map(({ costPrice: _costPrice, ...rest }) => rest);
}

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
    description?: string | null;
    code?: string | null;
  }) {
    return InventoryMasterService.createCategory(data);
  }

  static async updateCategory(
    id: number,
    data: { name?: string; description?: string | null; code?: string | null }
  ) {
    return InventoryMasterService.updateCategory(id, data);
  }

  static async deleteCategory(id: number) {
    return InventoryMasterService.deleteCategory(id);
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

  static async createBrand(name: string, description?: string | null) {
    return InventoryMasterService.createBrand({ name, description });
  }

  static async updateBrand(
    id: number,
    data: { name?: string; description?: string | null }
  ) {
    return InventoryMasterService.updateBrand(id, data);
  }

  static async deleteBrand(id: number) {
    return InventoryMasterService.deleteBrand(id);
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
    return InventoryMasterService.createUnit(data);
  }

  static async updateUnit(
    id: number,
    data: { name?: string; abbreviation?: string }
  ) {
    return InventoryMasterService.updateUnit(id, data);
  }

  static async deleteUnit(id: number) {
    return InventoryMasterService.deleteUnit(id);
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
    description?: string | null;
  }) {
    return InventoryMasterService.createLocation(data);
  }

  static async updateLocation(
    id: number,
    data: { name?: string; type?: LocationType; description?: string | null }
  ) {
    return InventoryMasterService.updateLocation(id, data);
  }

  static async deleteLocation(id: number) {
    return InventoryMasterService.deleteLocation(id);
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
    brandId?: number;
    unitId?: number;
    locationId?: number;
    isReagent?: boolean;
    includeInactive?: boolean;
    isActive?: boolean;
    page?: number;
    limit?: number;
    includeCost?: boolean;
  }) {
    const andClauses: Prisma.ProductWhereInput[] = [];

    if (filter?.unitId !== undefined) {
      andClauses.push({
        OR: [{ baseUnitId: filter.unitId }, { purchaseUnitId: filter.unitId }],
      });
    }

    if (filter?.search) {
      const escapedSearch = escapeLikePattern(filter.search);
      andClauses.push({
        OR: [
          { name: { contains: escapedSearch, mode: 'insensitive' } },
          { sku: { contains: escapedSearch, mode: 'insensitive' } },
          { barcode: { contains: escapedSearch, mode: 'insensitive' } },
          { description: { contains: escapedSearch, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.ProductWhereInput = {
      ...(filter?.isActive !== undefined
        ? { isActive: filter.isActive }
        : filter?.includeInactive
          ? {}
          : { isActive: true }),
      ...(filter?.categoryId !== undefined
        ? { categoryId: filter.categoryId }
        : {}),
      ...(filter?.brandId !== undefined ? { brandId: filter.brandId } : {}),
      ...(filter?.locationId !== undefined
        ? { stockBatches: { some: { locationId: filter.locationId } } }
        : {}),
      ...(filter?.isReagent !== undefined
        ? { isReagent: filter.isReagent }
        : {}),
      ...(andClauses.length > 0 ? { AND: andClauses } : {}),
    };

    const isPaginated =
      filter?.page !== undefined || filter?.limit !== undefined;
    const page = filter?.page ?? 1;
    const limit = filter?.limit ?? 50;

    const products = await prisma.product.findMany({
      where,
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
      ...(isPaginated ? { skip: (page - 1) * limit, take: limit } : {}),
    });

    const includeCost = filter?.includeCost ?? true;

    return products.map((prod) => {
      const totalStock = prod.stockBatches
        .filter((b) => b.status === BatchStatus.DISPONIBLE)
        .reduce((sum, b) => sum + Number(b.currentQuantity), 0);

      const safeBatches = sanitizeBatches(prod.stockBatches, includeCost);

      return {
        ...prod,
        stockBatches: safeBatches,
        totalStock,
        batches: safeBatches,
      };
    });
  }

  static async getCatalogProductById(
    id: bigint,
    options?: { allowInactive?: boolean; includeCost?: boolean }
  ) {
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

    if (!prod || (!options?.allowInactive && !prod.isActive)) {
      const error: any = new Error('Producto no encontrado en el catálogo');
      error.statusCode = 404;
      throw error;
    }

    const totalStock = prod.stockBatches
      .filter((b) => b.status === BatchStatus.DISPONIBLE)
      .reduce((sum, b) => sum + Number(b.currentQuantity), 0);

    const safeBatches = sanitizeBatches(
      prod.stockBatches,
      options?.includeCost ?? true
    );

    return {
      ...prod,
      stockBatches: safeBatches,
      totalStock,
      batches: safeBatches,
    };
  }
}

