import { Router } from 'express';
import {
  getDashboardSummary,
  getCustomReport,
  getCostRealByExamReport,
  getFinancialConsolidatedByAreaReport,
  getItemTraceabilityReport,
} from '../controllers/report.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
} from '../middlewares/validate.middleware.js';
import {
  dashboardQuerySchema,
  financialByExamQuerySchema,
  financialByAreaQuerySchema,
  traceabilityQuerySchema,
  traceabilityOptionalQuerySchema,
  traceabilityItemParamSchema,
  traceabilityBatchParamSchema,
  traceabilityProductParamSchema,
} from '../schemas/report.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

router.get(
  '/dashboard',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA', 'COMPRAS', 'ADMINISTRACION']),
  validateQuery(dashboardQuerySchema),
  getDashboardSummary
);

router.get(
  '/custom',
  requireRoles(['ADMINISTRADOR', 'COORDINADOR', 'ALMACENISTA', 'COMPRAS', 'ADMINISTRACION', 'SOLICITANTE']),
  getCustomReport
);

// Reportes Financieros de Laboratorio e Investigación (Fase 4)
router.get(
  '/financial/by-exam',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'ADMINISTRACION',
    'LABORATORIO',
    'BIOANALISTA',
  ]),
  validateQuery(financialByExamQuerySchema),
  getCostRealByExamReport
);

router.get(
  '/financial/by-area',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'ADMINISTRACION',
    'LABORATORIO',
  ]),
  validateQuery(financialByAreaQuerySchema),
  getFinancialConsolidatedByAreaReport
);

// Trazabilidad Punta a Punta (Fase 4)
router.get(
  '/traceability/item/:id',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'ADMINISTRACION',
    'LABORATORIO',
    'BIOANALISTA',
    'ALMACENISTA',
  ]),
  validateParams(traceabilityItemParamSchema),
  validateQuery(traceabilityOptionalQuerySchema),
  getItemTraceabilityReport
);

router.get(
  '/traceability/batch/:batchId',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'ADMINISTRACION',
    'LABORATORIO',
    'BIOANALISTA',
    'ALMACENISTA',
  ]),
  validateParams(traceabilityBatchParamSchema),
  validateQuery(traceabilityOptionalQuerySchema),
  getItemTraceabilityReport
);

router.get(
  '/traceability/product/:productId',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'ADMINISTRACION',
    'LABORATORIO',
    'BIOANALISTA',
    'ALMACENISTA',
  ]),
  validateParams(traceabilityProductParamSchema),
  validateQuery(traceabilityOptionalQuerySchema),
  getItemTraceabilityReport
);

router.get(
  '/traceability',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'ADMINISTRACION',
    'LABORATORIO',
    'BIOANALISTA',
    'ALMACENISTA',
  ]),
  validateQuery(traceabilityQuerySchema),
  getItemTraceabilityReport
);

export default router;
