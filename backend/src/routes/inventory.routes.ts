import { Router } from 'express';
import {
  getInventorySummary,
  getBatches,
  getAlerts,
} from '../controllers/inventory.controller.js';
import {
  getCatalogProducts,
  getCatalogProductById,
} from '../controllers/catalog.controller.js';
import { InventoryMasterController } from '../controllers/inventory-master.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import { validateParams, validateQuery } from '../middlewares/validate.middleware.js';
import {
  InventorySummaryQuerySchema,
  InventoryCatalogQuerySchema,
  InventoryBatchesQuerySchema,
  InventoryAlertsQuerySchema,
  InventoryIdParamSchema,
} from '../schemas/stock-adjustment.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

router.get(
  '/catalog',
  validateQuery(InventoryCatalogQuerySchema),
  getCatalogProducts
);
router.get(
  '/catalog/:id',
  validateParams(InventoryIdParamSchema),
  getCatalogProductById
);
router.get(
  '/',
  validateQuery(InventorySummaryQuerySchema),
  getInventorySummary
);
router.get(
  '/batches',
  validateQuery(InventoryBatchesQuerySchema),
  getBatches
);
router.get(
  '/alerts',
  validateQuery(InventoryAlertsQuerySchema),
  getAlerts
);

// Maestros de Categorías en Inventario (Solo ADMINISTRADOR para mutaciones)
router.get('/categories', InventoryMasterController.getCategories);
router.post(
  '/categories',
  requireRoles(['ADMINISTRADOR']),
  InventoryMasterController.createCategory
);
router.put(
  '/categories/:id',
  requireRoles(['ADMINISTRADOR']),
  InventoryMasterController.updateCategory
);
router.patch(
  '/categories/:id',
  requireRoles(['ADMINISTRADOR']),
  InventoryMasterController.updateCategory
);
router.delete(
  '/categories/:id',
  requireRoles(['ADMINISTRADOR']),
  InventoryMasterController.deleteCategory
);

export default router;
