import { Router } from 'express';
import { InventoryMasterController } from '../controllers/inventory-master.controller.js';
import { DepartmentController } from '../controllers/department.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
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
  ListPaymentMethodsQuerySchema,
  CreatePaymentMethodSchema,
  UpdatePaymentMethodSchema,
  ListJustificationConceptsQuerySchema,
  CreateJustificationConceptSchema,
  UpdateJustificationConceptSchema,
} from '../schemas/inventory-master.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Lectura abierta para usuarios autenticados
router.get('/categories', InventoryMasterController.getCategories);
router.get(
  '/categories/:id',
  validateParams(MasterIdParamSchema),
  InventoryMasterController.getCategoryById
);

router.get('/brands', InventoryMasterController.getBrands);
router.get(
  '/brands/:id',
  validateParams(MasterIdParamSchema),
  InventoryMasterController.getBrandById
);

router.get('/units', InventoryMasterController.getUnits);
router.get(
  '/units/:id',
  validateParams(MasterIdParamSchema),
  InventoryMasterController.getUnitById
);

router.get('/locations', InventoryMasterController.getLocations);
router.get(
  '/locations/:id',
  validateParams(MasterIdParamSchema),
  InventoryMasterController.getLocationById
);

router.get('/departments', DepartmentController.getDepartments);
router.get('/departments/:id', DepartmentController.getDepartmentById);

// Mutaciones restringidas EXCLUSIVAMENTE a Administrador institucional
const adminOnly = requireRoles(['ADMINISTRADOR']);

// Departamentos / Áreas
router.post('/departments', adminOnly, DepartmentController.createDepartment);
router.put('/departments/:id', adminOnly, DepartmentController.updateDepartment);
router.patch('/departments/:id', adminOnly, DepartmentController.updateDepartment);
router.delete('/departments/:id', adminOnly, DepartmentController.deleteDepartment);

// Categorías
router.post(
  '/categories',
  adminOnly,
  validateRequest(CreateMasterCategorySchema),
  InventoryMasterController.createCategory
);
router.put(
  '/categories/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterCategorySchema),
  InventoryMasterController.updateCategory
);
router.patch(
  '/categories/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterCategorySchema),
  InventoryMasterController.updateCategory
);
router.delete(
  '/categories/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  InventoryMasterController.deleteCategory
);

// Marcas
router.post(
  '/brands',
  adminOnly,
  validateRequest(CreateMasterBrandSchema),
  InventoryMasterController.createBrand
);
router.put(
  '/brands/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterBrandSchema),
  InventoryMasterController.updateBrand
);
router.patch(
  '/brands/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterBrandSchema),
  InventoryMasterController.updateBrand
);
router.delete(
  '/brands/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  InventoryMasterController.deleteBrand
);

// Unidades de Medida
router.post(
  '/units',
  adminOnly,
  validateRequest(CreateMasterUnitSchema),
  InventoryMasterController.createUnit
);
router.put(
  '/units/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterUnitSchema),
  InventoryMasterController.updateUnit
);
router.patch(
  '/units/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterUnitSchema),
  InventoryMasterController.updateUnit
);
router.delete(
  '/units/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  InventoryMasterController.deleteUnit
);

// Ubicaciones Físicas
router.post(
  '/locations',
  adminOnly,
  validateRequest(CreateMasterLocationSchema),
  InventoryMasterController.createLocation
);
router.put(
  '/locations/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterLocationSchema),
  InventoryMasterController.updateLocation
);
router.patch(
  '/locations/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateMasterLocationSchema),
  InventoryMasterController.updateLocation
);
router.delete(
  '/locations/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  InventoryMasterController.deleteLocation
);

// Métodos de Pago
router.get(
  '/payment-methods',
  validateQuery(ListPaymentMethodsQuerySchema),
  InventoryMasterController.getPaymentMethods
);
router.get(
  '/payment-methods/:id',
  validateParams(MasterIdParamSchema),
  InventoryMasterController.getPaymentMethodById
);
router.post(
  '/payment-methods',
  adminOnly,
  validateRequest(CreatePaymentMethodSchema),
  InventoryMasterController.createPaymentMethod
);
router.put(
  '/payment-methods/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdatePaymentMethodSchema),
  InventoryMasterController.updatePaymentMethod
);
router.patch(
  '/payment-methods/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdatePaymentMethodSchema),
  InventoryMasterController.updatePaymentMethod
);
router.delete(
  '/payment-methods/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  InventoryMasterController.deletePaymentMethod
);

// Conceptos de Justificación y Protocolos
router.get(
  '/justification-concepts',
  validateQuery(ListJustificationConceptsQuerySchema),
  InventoryMasterController.getJustificationConcepts
);
router.get(
  '/justification-concepts/:id',
  validateParams(MasterIdParamSchema),
  InventoryMasterController.getJustificationConceptById
);
router.post(
  '/justification-concepts',
  adminOnly,
  validateRequest(CreateJustificationConceptSchema),
  InventoryMasterController.createJustificationConcept
);
router.put(
  '/justification-concepts/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateJustificationConceptSchema),
  InventoryMasterController.updateJustificationConcept
);
router.patch(
  '/justification-concepts/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  validateRequest(UpdateJustificationConceptSchema),
  InventoryMasterController.updateJustificationConcept
);
router.delete(
  '/justification-concepts/:id',
  adminOnly,
  validateParams(MasterIdParamSchema),
  InventoryMasterController.deleteJustificationConcept
);

export default router;
