import { Router } from 'express';
import {
  getCurrentExchangeRates,
  getExchangeRatesByDate,
  updateExchangeRates,
} from '../controllers/exchange-rate.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  getExchangeRatesByDateQuerySchema,
  updateExchangeRatesBodySchema,
} from '../schemas/exchange-rate.schema.js';

const router: Router = Router();

const WRITE_ROLES = ['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION'];

/**
 * GET /api/exchange-rates/current
 * Retorna las tasas oficiales BCV vigentes para USD y EUR respecto al Bolívar (VED/VES).
 * Requiere autenticación JWT.
 */
router.get('/current', authenticateJWT, getCurrentExchangeRates);

/**
 * GET /api/exchange-rates/by-date?date=YYYY-MM-DD
 * Retorna las tasas manuales registradas exactamente para la fecha indicada
 * junto al último valor referencial vigente hasta esa fecha.
 * Requiere autenticación JWT y validación estricta de query.
 */
router.get(
  '/by-date',
  authenticateJWT,
  validateQuery(getExchangeRatesByDateQuerySchema),
  getExchangeRatesByDate
);

/**
 * POST y PUT /api/exchange-rates (y alias /current)
 * Permite a ADMINISTRADOR, COMPRAS o ADMINISTRACION registrar o actualizar tasas de cambio.
 */
router.post(
  '/',
  authenticateJWT,
  requireRoles(WRITE_ROLES),
  validateRequest(updateExchangeRatesBodySchema),
  updateExchangeRates
);

router.put(
  '/',
  authenticateJWT,
  requireRoles(WRITE_ROLES),
  validateRequest(updateExchangeRatesBodySchema),
  updateExchangeRates
);

router.post(
  '/current',
  authenticateJWT,
  requireRoles(WRITE_ROLES),
  validateRequest(updateExchangeRatesBodySchema),
  updateExchangeRates
);

router.put(
  '/current',
  authenticateJWT,
  requireRoles(WRITE_ROLES),
  validateRequest(updateExchangeRatesBodySchema),
  updateExchangeRates
);

export default router;
