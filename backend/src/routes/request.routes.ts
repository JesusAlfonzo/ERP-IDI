import { Router } from 'express';
import {
  getRequests,
  getRequestById,
  createRequest,
  updateRequest,
  approveRequest,
  rejectRequest,
  dispatchRequest,
  getWindowStatus,
  getWindowConfig,
  updateWindowConfig,
} from '../controllers/request.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  RequestIdParamSchema,
  CreateRequestSchema,
  UpdateRequestSchema,
  RejectRequestSchema,
  ApproveRequestSchema,
  DispatchRequestSchema,
  UpdateWindowConfigSchema,
} from '../schemas/request.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Rutas de configuración y estado de ventana institucional (Deben registrarse antes de /:id)
router.get('/window-status', getWindowStatus);
router.get('/window-config', requireRoles(['ADMINISTRADOR']), getWindowConfig);
router.put(
  '/window-config',
  requireRoles(['ADMINISTRADOR']),
  validateRequest(UpdateWindowConfigSchema),
  updateWindowConfig
);

// Consultas y creación disponibles para usuarios autenticados (Bioanalistas, etc.)
router.get('/', getRequests);
router.get('/:id', validateParams(RequestIdParamSchema), getRequestById);
router.post('/', validateRequest(CreateRequestSchema), createRequest);
router.put(
  '/:id',
  validateParams(RequestIdParamSchema),
  validateRequest(UpdateRequestSchema),
  updateRequest
);

// Despacho de almacén
router.post(
  '/:id/dispatch',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA']),
  validateParams(RequestIdParamSchema),
  validateRequest(DispatchRequestSchema),
  dispatchRequest
);

// Aprobación o rechazo exclusivo para Almacenista y Administrador
router.patch(
  '/:id/approve',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA']),
  validateParams(RequestIdParamSchema),
  validateRequest(ApproveRequestSchema),
  approveRequest
);

router.post(
  '/:id/reject',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA']),
  validateParams(RequestIdParamSchema),
  validateRequest(RejectRequestSchema),
  rejectRequest
);

export default router;
