import { Router } from 'express';
import {
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  getBrands,
  createBrand,
  updateBrand,
  deleteBrand,
  getUnits,
  createUnit,
  updateUnit,
  deleteUnit,
  getLocations,
  createLocation,
  updateLocation,
  deleteLocation,
  getDepartments,
  getCatalogProducts,
  getCatalogProductById,
} from '../controllers/catalog.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  CatalogProductIdParamSchema,
  CatalogProductsQuerySchema,
  EmptyCatalogQuerySchema,
} from '../schemas/catalog.schema.js';
import {
  MasterIdParamSchema,
  CreateMasterCategorySchema,
  UpdateMasterCategorySchema,
  CreateMasterBrandSchema,
  UpdateMasterBrandSchema,
  CreateMasterUnitSchema,
  UpdateMasterUnitSchema,
  CreateMasterLocationSchema,
  UpdateMasterLocationSchema,
} from '../schemas/inventory-master.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Lectura general de catálogo (abierta a usuarios autenticados)
router.get('/', validateQuery(CatalogProductsQuerySchema), getCatalogProducts);
router.get(
  '/products',
  validateQuery(CatalogProductsQuerySchema),
  getCatalogProducts
);
router.get(
  '/products/:id',
  validateParams(CatalogProductIdParamSchema),
  getCatalogProductById
);
router.get(
  '/categories',
  validateQuery(EmptyCatalogQuerySchema),
  getCategories
);
router.get('/brands', validateQuery(EmptyCatalogQuerySchema), getBrands);
router.get('/units', validateQuery(EmptyCatalogQuerySchema), getUnits);
router.get('/locations', validateQuery(EmptyCatalogQuerySchema), getLocations);
router.get(
  '/departments',
  validateQuery(EmptyCatalogQuerySchema),
  getDepartments
);

// Mutaciones administrativas (EXCLUSIVAMENTE ADMINISTRADOR)
const adminOnly = requireRoles(['ADMINISTRADOR']);

// Categorías
router.post(
  '/categories',
  adminOnly,
  validateRequest(CreateMasterCategorySchema),
  createCategory
);
router.patch(
  '/categories/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterCategorySchema),
  updateCategory
);
router.put(
  '/categories/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterCategorySchema),
  updateCategory
);
router.delete(
  '/categories/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  deleteCategory
);

// Marcas
router.post(
  '/brands',
  adminOnly,
  validateRequest(CreateMasterBrandSchema),
  createBrand
);
router.patch(
  '/brands/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterBrandSchema),
  updateBrand
);
router.put(
  '/brands/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterBrandSchema),
  updateBrand
);
router.delete(
  '/brands/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  deleteBrand
);

// Unidades de Medida
router.post(
  '/units',
  adminOnly,
  validateRequest(CreateMasterUnitSchema),
  createUnit
);
router.patch(
  '/units/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterUnitSchema),
  updateUnit
);
router.put(
  '/units/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterUnitSchema),
  updateUnit
);
router.delete(
  '/units/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  deleteUnit
);

// Ubicaciones Físicas
router.post(
  '/locations',
  adminOnly,
  validateRequest(CreateMasterLocationSchema),
  createLocation
);
router.patch(
  '/locations/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterLocationSchema),
  updateLocation
);
router.put(
  '/locations/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterLocationSchema),
  updateLocation
);
router.delete(
  '/locations/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  deleteLocation
);

export default router;
