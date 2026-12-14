import { Router } from 'express';
import { getHealth } from '../controllers/health.controller.js';

const router: Router = Router();

router
  .route('/')
  .get(getHealth)
  .all((_req, res) => {
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({
      status: 'METHOD_NOT_ALLOWED',
      message: 'Método HTTP no permitido para /api/health. Use GET.',
    });
  });

router.use((_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json({
    status: 'NOT_FOUND',
    message: 'Ruta de healthcheck no encontrada',
  });
});

export default router;
