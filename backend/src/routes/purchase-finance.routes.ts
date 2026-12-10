import { Router } from 'express';
import {
  registerInvoice,
  registerPayment,
  getOrderFinancialSummary,
} from '../controllers/purchase-finance.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  OrderFinanceIdParamSchema,
  RegisterInvoiceSchema,
  RegisterPaymentSchema,
} from '../schemas/order.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Resumen financiero de la orden
router.get(
  '/:orderId/finance',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']),
  validateParams(OrderFinanceIdParamSchema),
  getOrderFinancialSummary
);

// Registro de facturas y amortización de pagos
router.post(
  '/:orderId/invoices',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']),
  validateParams(OrderFinanceIdParamSchema),
  validateRequest(RegisterInvoiceSchema),
  registerInvoice
);

router.post(
  '/:orderId/payments',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']),
  validateParams(OrderFinanceIdParamSchema),
  validateRequest(RegisterPaymentSchema),
  registerPayment
);

export default router;
