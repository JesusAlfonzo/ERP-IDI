import { prisma } from '../config/prisma.js';
import { LocationType, BatchStatus } from '@prisma/client';
import { CacheService } from './cache.service.js';
import { InventoryMasterService } from './inventory-master.service.js';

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

