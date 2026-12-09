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

const router: Router = Router();

router.use(authenticateJWT);

// Endpoints síncronos (retrocompatibles)
router.get(
  '/inventory-valuation',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  downloadInventoryValuationCSV
);

router.get(
  '/kardex',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA']),
  downloadKardexCSV
);

// Endpoints asíncronos (BullMQ + fallback en memoria)
router.post(
  '/jobs',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  createExportJob
);

router.get(
  '/jobs/:jobId',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  getExportJob
);

router.get(
  '/jobs/:jobId/download',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS']),
  downloadExportJobResult
);

export default router;
