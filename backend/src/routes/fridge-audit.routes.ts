import { Router } from 'express';
import {
  createFridgeAudit,
  listFridgeAudits,
  getFridgeAuditById,
  reconcileFridgeAudit,
} from '../controllers/fridge-audit.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  CreateFridgeAuditSchema,
  FridgeAuditIdParamSchema,
  ListFridgeAuditsQuerySchema,
} from '../schemas/fridge-audit.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Creación y conciliación de arqueo físico (Supervisión y control crítico)
router.post(
  '/',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
  ]),
  validateRequest(CreateFridgeAuditSchema),
  createFridgeAudit
);

router.get(
  '/',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'LABORATORIO',
    'BIOANALISTA',
    'ADMINISTRACION',
  ]),
  validateQuery(ListFridgeAuditsQuerySchema),
  listFridgeAudits
);

router.get(
  '/:id',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
    'LABORATORIO',
    'BIOANALISTA',
    'ADMINISTRACION',
  ]),
  validateParams(FridgeAuditIdParamSchema),
  getFridgeAuditById
);

// Reconciliación en 1 Clic de Arqueo Físico (Caso Borde E6)
router.post(
  '/:id/reconcile',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR_LABORATORIO',
    'COORDINADOR',
  ]),
  validateParams(FridgeAuditIdParamSchema),
  reconcileFridgeAudit
);

export default router;
