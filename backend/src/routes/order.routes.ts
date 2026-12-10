import { Router } from 'express';
import {
  getOrders,
  getOrderById,
  createOrder,
  updateOrder,
  sendOrder,
  receiveOrder,
} from '../controllers/order.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  CreateOrderSchema,
  ListOrdersQuerySchema,
  OrderIdParamSchema,
  ReceiveOrderSchema,
  UpdateOrderSchema,
} from '../schemas/order.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Lectura de órdenes: Personal involucrado en el flujo de compras y recepción física
router.get(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA', 'ADMINISTRACION']),
  validateQuery(ListOrdersQuerySchema),
  getOrders
);
router.get(
  '/:id',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA', 'ADMINISTRACION']),
  validateParams(OrderIdParamSchema),
  getOrderById
);

// Creación, edición y envío de órdenes: Exclusivo para Compras y Dirección
router.post(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateRequest(CreateOrderSchema),
  createOrder
);
router.put(
  '/:id',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateParams(OrderIdParamSchema),
  validateRequest(UpdateOrderSchema),
  updateOrder
);
router.patch(
  '/:id/send',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateParams(OrderIdParamSchema),
  sendOrder
);

// Recepción física de insumos en almacén: Exclusivo Almacén y Dirección
router.post(
  '/:id/receive',
  requireRoles(['ADMINISTRADOR', 'ALMACENISTA']),
  validateParams(OrderIdParamSchema),
  validateRequest(ReceiveOrderSchema),
  receiveOrder
);

export default router;
