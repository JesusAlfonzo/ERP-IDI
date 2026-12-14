import { Router } from 'express';
import {
  getCurrenciesWithRates,
  registerExchangeRate,
} from '../controllers/currency.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  getCurrenciesQuerySchema,
  registerCurrencyRateBodySchema,
} from '../schemas/currency.schema.js';

const router: Router = Router();
const WRITE_ROLES = ['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION'];

router.use(authenticateJWT);

// Lectura de monedas y tasas para cualquier usuario autenticado
router.get('/', validateQuery(getCurrenciesQuerySchema), getCurrenciesWithRates);

// Ajuste manual de tasa diario para Admin, Compras y Administración
router.post(
  '/rate',
  requireRoles(WRITE_ROLES),
  validateRequest(registerCurrencyRateBodySchema),
  registerExchangeRate
);

router.put(
  '/rate',
  requireRoles(WRITE_ROLES),
  validateRequest(registerCurrencyRateBodySchema),
  registerExchangeRate
);

export default router;
