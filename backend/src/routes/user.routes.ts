import { Router } from 'express';
import {
  listUsers,
  getUserById,
  createUser,
  updateUser,
  syncUserRoles,
  listRoles,
  resetPassword,
} from '../controllers/user.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  userIdParamSchema,
  createUserSchema,
  updateUserSchema,
  resetPasswordSchema,
  syncUserRolesSchema,
} from '../schemas/user.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

// Rutas exclusivas para administradores (salvo listado operativo GET /)
router.get('/roles', requireRoles(['ADMINISTRADOR']), listRoles);
router.get(
  '/',
  requireRoles([
    'ADMINISTRADOR',
    'COORDINADOR',
    'ADMINISTRACION',
    'COMPRAS',
    'ALMACENISTA',
  ]),
  listUsers
);
router.get(
  '/:id',
  requireRoles(['ADMINISTRADOR']),
  validateParams(userIdParamSchema),
  getUserById
);
router.post(
  '/',
  requireRoles(['ADMINISTRADOR']),
  validateRequest(createUserSchema),
  createUser
);
router.patch(
  '/:id',
  requireRoles(['ADMINISTRADOR']),
  validateParams(userIdParamSchema),
  validateRequest(updateUserSchema),
  updateUser
);
router.patch(
  '/:id/reset-password',
  requireRoles(['ADMINISTRADOR']),
  validateParams(userIdParamSchema),
  validateRequest(resetPasswordSchema),
  resetPassword
);
router.put(
  '/:id/roles',
  requireRoles(['ADMINISTRADOR']),
  validateParams(userIdParamSchema),
  validateRequest(syncUserRolesSchema),
  syncUserRoles
);

export default router;
