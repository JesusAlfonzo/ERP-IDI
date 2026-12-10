import { Router } from 'express';
import {
  getDirectPayments,
  getDirectPaymentById,
  createDirectPayment,
  submitServiceOrder,
  approveServiceOrder,
  rejectServiceOrder,
  generatePaymentOrder,
  registerServicePayment,
  cancelServiceOrder,
  deleteDirectPayment,
} from '../controllers/direct-payment.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  ApproveServiceOrderBodySchema,
  CancelServiceOrderBodySchema,
  CreateDirectPaymentBodySchema,
  DeleteDirectPaymentBodySchema,
  DeleteDirectPaymentQuerySchema,
  DirectPaymentIdParamSchema,
  GeneratePaymentOrderBodySchema,
  ListDirectPaymentsQuerySchema,
  RegisterServicePaymentBodySchema,
  RejectServiceOrderBodySchema,
  SubmitServiceOrderBodySchema,
} from '../schemas/direct-payment.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Lectura y creación de Órdenes de Servicio
router.get(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION', 'COORDINADOR']),
  validateQuery(ListDirectPaymentsQuerySchema),
  getDirectPayments
);
router.get(
  '/:id',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION', 'COORDINADOR']),
  validateParams(DirectPaymentIdParamSchema),
  getDirectPaymentById
);
router.post(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION', 'COORDINADOR']),
  validateRequest(CreateDirectPaymentBodySchema),
  createDirectPayment
);

// Etapa 1 -> 2: Enviar a aprobación
router.post(
  '/:id/submit',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION', 'COORDINADOR']),
  validateParams(DirectPaymentIdParamSchema),
  validateRequest(SubmitServiceOrderBodySchema),
  submitServiceOrder
);

// Etapa 2: Aprobación / Rechazo
router.post(
  '/:id/approve',
  requireRoles(['ADMINISTRADOR', 'ADMINISTRACION', 'COORDINADOR']),
  validateParams(DirectPaymentIdParamSchema),
  validateRequest(ApproveServiceOrderBodySchema),
  approveServiceOrder
);
router.post(
  '/:id/reject',
  requireRoles(['ADMINISTRADOR', 'ADMINISTRACION', 'COORDINADOR']),
  validateParams(DirectPaymentIdParamSchema),
  validateRequest(RejectServiceOrderBodySchema),
  rejectServiceOrder
);

// Etapa 3: Generar Orden de Pago
router.post(
  '/:id/payment-order',
  requireRoles(['ADMINISTRADOR', 'ADMINISTRACION']),
  validateParams(DirectPaymentIdParamSchema),
  validateRequest(GeneratePaymentOrderBodySchema),
  generatePaymentOrder
);

// Etapa 4: Registrar Pago efectivo
router.post(
  '/:id/pay',
  requireRoles(['ADMINISTRADOR', 'ADMINISTRACION']),
  validateParams(DirectPaymentIdParamSchema),
  validateRequest(RegisterServicePaymentBodySchema),
  registerServicePayment
);

// Cancelar (antes de pago)
router.post(
  '/:id/cancel',
  requireRoles(['ADMINISTRADOR', 'ADMINISTRACION', 'COORDINADOR']),
  validateParams(DirectPaymentIdParamSchema),
  validateRequest(CancelServiceOrderBodySchema),
  cancelServiceOrder
);

// Eliminación permanente (exclusiva Administrador)
router.delete(
  '/:id',
  requireRoles(['ADMINISTRADOR']),
  validateParams(DirectPaymentIdParamSchema),
  validateQuery(DeleteDirectPaymentQuerySchema),
  validateRequest(DeleteDirectPaymentBodySchema),
  deleteDirectPayment
);

export default router;
