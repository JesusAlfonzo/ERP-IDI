import { Router } from 'express';
import {
  login,
  logout,
  getMe,
  changePassword,
} from '../controllers/auth.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { loginRateLimiter } from '../middlewares/rate-limit.middleware.js';
import { validateRequest } from '../middlewares/validate.middleware.js';
import {
  loginSchema,
  changePasswordSchema,
} from '../schemas/auth.schema.js';

const router: Router = Router();

router.post('/login', loginRateLimiter, validateRequest(loginSchema), login);
router.post('/logout', authenticateJWT, logout);
router.get('/me', authenticateJWT, getMe);
router.patch(
  '/change-password',
  authenticateJWT,
  validateRequest(changePasswordSchema),
  changePassword
);

export default router;
