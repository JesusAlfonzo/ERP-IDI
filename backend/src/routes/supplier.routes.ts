import { Router } from 'express';
import {
  getSuppliers,
  getSupplierById,
  createSupplier,
  updateSupplier,
  deleteSupplier,
  getSupplierDebts,
  getSupplierStatement,
  registerSupplierPayment,
} from '../controllers/supplier.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  CreateSupplierBodySchema,
  EmptySupplierQuerySchema,
  ListSuppliersQuerySchema,
  RegisterSupplierPaymentBodySchema,
  RegisterSupplierPaymentParamBodySchema,
  SupplierIdParamSchema,
  UpdateSupplierBodySchema,
} from '../schemas/supplier.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Finanzas y deudas comerciales: Exclusivo Compras y Administrador
router.get(
  '/debts',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateQuery(EmptySupplierQuerySchema),
  getSupplierDebts
);
router.get(
  '/:id/statement',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateParams(SupplierIdParamSchema),
  validateQuery(EmptySupplierQuerySchema),
  getSupplierStatement
);
router.post(
  '/payments',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateRequest(RegisterSupplierPaymentBodySchema),
  registerSupplierPayment
);
router.post(
  '/:id/payments',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateParams(SupplierIdParamSchema),
  validateRequest(RegisterSupplierPaymentParamBodySchema),
  registerSupplierPayment
);

// Catálogo de proveedores: Lectura permitida para Compras, Almacén, Administración, Coordinación y Admin
router.get(
  '/',
  requireRoles([
    'ADMINISTRADOR',
    'COMPRAS',
    'ALMACENISTA',
    'ADMINISTRACION',
    'COORDINADOR',
  ]),
  validateQuery(ListSuppliersQuerySchema),
  getSuppliers
);
router.get(
  '/:id',
  requireRoles([
    'ADMINISTRADOR',
    'COMPRAS',
    'ALMACENISTA',
    'ADMINISTRACION',
    'COORDINADOR',
  ]),
  validateParams(SupplierIdParamSchema),
  getSupplierById
);

// Mutaciones de ficha de proveedor
router.post(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION', 'COORDINADOR']),
  validateRequest(CreateSupplierBodySchema),
  createSupplier
);
router.put(
  '/:id',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION', 'COORDINADOR']),
  validateParams(SupplierIdParamSchema),
  validateRequest(UpdateSupplierBodySchema),
  updateSupplier
);
router.delete(
  '/:id',
  requireRoles(['ADMINISTRADOR']),
  validateParams(SupplierIdParamSchema),
  deleteSupplier
);

export default router;
