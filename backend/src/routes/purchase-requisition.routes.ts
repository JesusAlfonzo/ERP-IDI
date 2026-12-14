import { Router } from 'express';
import {
  getRequisitions,
  getRequisitionById,
  createRequisition,
  updateRequisitionStatus,
  convertRequisitionToOrder,
} from '../controllers/purchase-requisition.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  ConvertRequisitionToOrderSchema,
  CreateRequisitionSchema,
  ListRequisitionsQuerySchema,
  RequisitionIdParamSchema,
  UpdateRequisitionStatusSchema,
} from '../schemas/purchase-requisition.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Lectura de preórdenes
router.get(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA', 'ADMINISTRACION']),
  validateQuery(ListRequisitionsQuerySchema),
  getRequisitions
);

router.get(
  '/:id',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA', 'ADMINISTRACION']),
  validateParams(RequisitionIdParamSchema),
  getRequisitionById
);

// Creación de preorden (Solicitud de cotización)
router.post(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']),
  validateRequest(CreateRequisitionSchema),
  createRequisition
);

// Transición de estado manual (ej. Pasar a EN_COTIZACION o CANCELADA)
router.patch(
  '/:id/status',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']),
  validateParams(RequisitionIdParamSchema),
  validateRequest(UpdateRequisitionStatusSchema),
  updateRequisitionStatus
);

// Adjudicación y conversión a orden de compra con proveedor y fiscalidad
router.post(
  '/:id/convert-to-order',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']),
  validateParams(RequisitionIdParamSchema),
  validateRequest(ConvertRequisitionToOrderSchema),
  convertRequisitionToOrder
);

export default router;
