import { Router } from 'express';
import {
  getBankAccounts,
  getBankAccountById,
  createBankAccount,
  updateBankAccount,
  deleteBankAccount,
  listBankAccountMovements,
  createBankAccountMovement,
  rejectImmutableMovementMutation,
} from '../controllers/bank-account.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  BankAccountIdParamSchema,
  BankAccountMovementIdParamSchema,
  CreateBankAccountBodySchema,
  CreateBankAccountMovementBodySchema,
  ListBankAccountMovementsQuerySchema,
  ListBankAccountsQuerySchema,
  UpdateBankAccountBodySchema,
} from '../schemas/bank-account.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

const READ_ROLES = ['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION'];
const MANAGE_ROLES = ['ADMINISTRADOR', 'ADMINISTRACION'];

// Lectura de cuentas bancarias institucionales: Administrador, Compras y Administración
router.get(
  '/',
  requireRoles(READ_ROLES),
  validateQuery(ListBankAccountsQuerySchema),
  getBankAccounts
);
router.get(
  '/:id',
  requireRoles(READ_ROLES),
  validateParams(BankAccountIdParamSchema),
  getBankAccountById
);

// Gestión y CRUD de cuentas: ADMINISTRADOR y ADMINISTRACION
router.post(
  '/',
  requireRoles(MANAGE_ROLES),
  validateRequest(CreateBankAccountBodySchema),
  createBankAccount
);
router.put(
  '/:id',
  requireRoles(MANAGE_ROLES),
  validateParams(BankAccountIdParamSchema),
  validateRequest(UpdateBankAccountBodySchema),
  updateBankAccount
);
// Eliminación: ESTRICTAMENTE ADMINISTRADOR
router.delete(
  '/:id',
  requireRoles(['ADMINISTRADOR']),
  validateParams(BankAccountIdParamSchema),
  deleteBankAccount
);

// Movimientos bancarios de la cuenta (append-only)
router.get(
  '/:id/movements',
  requireRoles(READ_ROLES),
  validateParams(BankAccountIdParamSchema),
  validateQuery(ListBankAccountMovementsQuerySchema),
  listBankAccountMovements
);
router.post(
  '/:id/movements',
  requireRoles(MANAGE_ROLES),
  validateParams(BankAccountIdParamSchema),
  validateRequest(CreateBankAccountMovementBodySchema),
  createBankAccountMovement
);

// Inmutabilidad explícita: los movimientos bancarios no se editan ni eliminan
router.put(
  '/:id/movements/:movementId',
  requireRoles(MANAGE_ROLES),
  validateParams(BankAccountMovementIdParamSchema),
  rejectImmutableMovementMutation
);
router.patch(
  '/:id/movements/:movementId',
  requireRoles(MANAGE_ROLES),
  validateParams(BankAccountMovementIdParamSchema),
  rejectImmutableMovementMutation
);
router.delete(
  '/:id/movements/:movementId',
  requireRoles(MANAGE_ROLES),
  validateParams(BankAccountMovementIdParamSchema),
  rejectImmutableMovementMutation
);

export default router;
