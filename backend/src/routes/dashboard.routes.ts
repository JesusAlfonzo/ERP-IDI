import { Router } from 'express';
import {
  getDashboardData,
  getNotifications,
  runAlertChecks,
} from '../controllers/dashboard.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';

const router: Router = Router();

router.use(authenticateJWT);

router.get('/metrics', getDashboardData);
router.get('/notifications', getNotifications);
router.post(
  '/alerts/run-check',
  requireRoles(['ADMINISTRADOR', 'COORDINADOR']),
  runAlertChecks
);

export default router;
