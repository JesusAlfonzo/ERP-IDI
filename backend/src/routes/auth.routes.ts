import { Router } from 'express';
import {
  login,
  logout,
  getMe,
  changePassword,
} from '../controllers/auth.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { loginRateLimiter } from '../middlewares/rate-limit.middleware.js';

const router: Router = Router();

router.post('/login', loginRateLimiter, login);
router.post('/logout', authenticateJWT, logout);
router.get('/me', authenticateJWT, getMe);
router.patch('/change-password', authenticateJWT, changePassword);

export default router;
