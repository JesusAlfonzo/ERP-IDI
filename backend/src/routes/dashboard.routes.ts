import { Router } from 'express';
import {
  getDashboardData,
  getNotifications,
  runAlertChecks,
} from '../controllers/dashboard.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  dashboardMetricsQuerySchema,
  dashboardNotificationsQuerySchema,
  runAlertChecksSchema,
} from '../schemas/dashboard.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

router.get(
  '/metrics',
  validateQuery(dashboardMetricsQuerySchema),
  getDashboardData
);
router.get(
  '/notifications',
  validateQuery(dashboardNotificationsQuerySchema),
  getNotifications
);
router.post(
  '/alerts/run-check',
  requireRoles(['ADMINISTRADOR', 'COORDINADOR']),
  validateRequest(runAlertChecksSchema),
  runAlertChecks
);

export default router;
