import type { Request, Response, NextFunction } from 'express';
import { CatalogService } from '../services/catalog.service.js';
import { serializeBigInt } from '../utils/serializer.js';

function checkAdmin(req: Request, res: Response): boolean {
  const userRoles = req.user?.roles ?? [];
  if (!userRoles.includes('ADMINISTRADOR')) {
    res.status(403).json({
      status: 'FORBIDDEN',
      message:
        'Acceso denegado: Se requieren privilegios de Administración institucional.',
    });
    return false;
  }
  return true;
}

// --- CATEGORÍAS ---
export const getCategories = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const categories = await CatalogService.listCategories();
    res.status(200).json({ status: 'SUCCESS', data: categories });
  } catch (error) {
    next(error);
  }
};

export const createCategory = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const category = await CatalogService.createCategory(req.body);
    res.status(201).json({ status: 'SUCCESS', data: category });
  } catch (error) {
    next(error);
  }
};

export const updateCategory = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    const updated = await CatalogService.updateCategory(id, req.body);
    res.status(200).json({ status: 'SUCCESS', data: updated });
  } catch (error) {
    next(error);
  }
};

export const deleteCategory = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    await CatalogService.deleteCategory(id);
    res
      .status(200)
      .json({ status: 'SUCCESS', message: 'Categoría eliminada exitosamente' });
  } catch (error) {
    next(error);
  }
};

// --- MARCAS ---
export const getBrands = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const brands = await CatalogService.listBrands();
    res.status(200).json({ status: 'SUCCESS', data: brands });
  } catch (error) {
    next(error);
  }
};

export const createBrand = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const { name, description } = req.body;
    const brand = await CatalogService.createBrand(name, description);
    res.status(201).json({ status: 'SUCCESS', data: brand });
  } catch (error) {
    next(error);
  }
};

export const updateBrand = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    const brand = await CatalogService.updateBrand(id, req.body);
    res.status(200).json({ status: 'SUCCESS', data: brand });
  } catch (error) {
    next(error);
  }
};

export const deleteBrand = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    await CatalogService.deleteBrand(id);
    res
      .status(200)
      .json({ status: 'SUCCESS', message: 'Marca eliminada exitosamente' });
  } catch (error) {
    next(error);
  }
};

// --- UNIDADES DE MEDIDA ---
export const getUnits = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const units = await CatalogService.listUnits();
    res.status(200).json({ status: 'SUCCESS', data: units });
  } catch (error) {
    next(error);
  }
};

export const createUnit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const unit = await CatalogService.createUnit(req.body);
    res.status(201).json({ status: 'SUCCESS', data: unit });
  } catch (error) {
    next(error);
  }
};

export const updateUnit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    const updated = await CatalogService.updateUnit(id, req.body);
    res.status(200).json({ status: 'SUCCESS', data: updated });
  } catch (error) {
    next(error);
  }
};

export const deleteUnit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    await CatalogService.deleteUnit(id);
    res
      .status(200)
      .json({ status: 'SUCCESS', message: 'Unidad de medida eliminada exitosamente' });
  } catch (error) {
    next(error);
  }
};

// --- UBICACIONES ---
export const getLocations = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const locations = await CatalogService.listLocations();
    res
      .status(200)
      .json({ status: 'SUCCESS', data: serializeBigInt(locations) });
  } catch (error) {
    next(error);
  }
};

export const createLocation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const location = await CatalogService.createLocation(req.body);
    res
      .status(201)
      .json({ status: 'SUCCESS', data: serializeBigInt(location) });
  } catch (error) {
    next(error);
  }
};

export const updateLocation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    const updated = await CatalogService.updateLocation(id, req.body);
    res.status(200).json({ status: 'SUCCESS', data: serializeBigInt(updated) });
  } catch (error) {
    next(error);
  }
};

export const deleteLocation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!checkAdmin(req, res)) return;

    const id = Number(req.params.id);
    await CatalogService.deleteLocation(id);
    res
      .status(200)
      .json({ status: 'SUCCESS', message: 'Ubicación física eliminada exitosamente' });
  } catch (error) {
    next(error);
  }
};

// --- DEPARTAMENTOS ---
export const getDepartments = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const depts = await CatalogService.listActiveDepartments();
    res.status(200).json({ status: 'SUCCESS', data: depts });
  } catch (error) {
    next(error);
  }
};

// --- PRODUCTOS DEL CATÁLOGO ---
const INACTIVE_CATALOG_ROLES = new Set([
  'ADMINISTRADOR',
  'COMPRAS',
  'ALMACENISTA',
]);

const COST_VISIBLE_ROLES = new Set([
  'ADMINISTRADOR',
  'COMPRAS',
  'FINANZAS',
  'ALMACENISTA',
]);

function hasAnyRole(req: Request, allowed: Set<string>): boolean {
  const userRoles = req.user?.roles ?? [];
  return userRoles.some((role) => allowed.has(role));
}

export const getCatalogProducts = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const {
      search,
      categoryId,
      brandId,
      unitId,
      locationId,
      isReagent,
      includeInactive,
      isActive,
      page,
      limit,
    } = req.query;

    const wantsInactive = includeInactive === 'true' || isActive === 'false';
    if (wantsInactive && !hasAnyRole(req, INACTIVE_CATALOG_ROLES)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'Acceso denegado: No tiene permisos para consultar productos inactivos en el catálogo.',
      });
      return;
    }

    const filter: {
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
      includeCost: boolean;
    } = {
      includeCost: hasAnyRole(req, COST_VISIBLE_ROLES),
    };

    if (typeof search === 'string' && search.trim() !== '') {
      filter.search = search.trim();
    }
    if (categoryId !== undefined) filter.categoryId = Number(categoryId);
    if (brandId !== undefined) filter.brandId = Number(brandId);
    if (unitId !== undefined) filter.unitId = Number(unitId);
    if (locationId !== undefined) filter.locationId = Number(locationId);
    if (isReagent !== undefined) filter.isReagent = isReagent === 'true';
    if (includeInactive === 'true') filter.includeInactive = true;
    if (isActive === 'true' || isActive === 'false') {
      filter.isActive = isActive === 'true';
    }
    if (page !== undefined) filter.page = Number(page);
    if (limit !== undefined) filter.limit = Number(limit);

    const products = await CatalogService.getCatalog(filter);

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(products),
    });
  } catch (error) {
    next(error);
  }
};

export const getCatalogProductById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = BigInt(String(req.params.id));
    const product = await CatalogService.getCatalogProductById(id, {
      allowInactive: hasAnyRole(req, INACTIVE_CATALOG_ROLES),
      includeCost: hasAnyRole(req, COST_VISIBLE_ROLES),
    });

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(product),
    });
  } catch (error: any) {
    if (error.statusCode === 404 || error.message?.includes('no encontrado')) {
      res.status(404).json({
        status: 'NOT_FOUND',
        message: error.message || 'Producto no encontrado en el catálogo',
      });
      return;
    }
    next(error);
  }
};

