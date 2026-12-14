import { Router } from 'express';
import {
  downloadInventoryValuationCSV,
  downloadKardexCSV,
  createExportJob,
  getExportJob,
  downloadExportJobResult,
} from '../controllers/export.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  inventoryValuationQuerySchema,
  kardexQuerySchema,
  exportJobIdParamSchema,
  createExportJobSchema,
} from '../schemas/export.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Endpoints síncronos (retrocompatibles + filtros opcionales validados)
router.get(
  '/inventory-valuation',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  validateQuery(inventoryValuationQuerySchema),
  downloadInventoryValuationCSV
);

router.get(
  '/kardex',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA']),
  validateQuery(kardexQuerySchema),
  downloadKardexCSV
);

// Endpoints asíncronos (BullMQ + fallback en memoria)
router.post(
  '/jobs',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  validateRequest(createExportJobSchema),
  createExportJob
);

router.get(
  '/jobs/:jobId',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  validateParams(exportJobIdParamSchema),
  getExportJob
);

router.get(
  '/jobs/:jobId/download',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  validateParams(exportJobIdParamSchema),
  downloadExportJobResult
);

export default router;
