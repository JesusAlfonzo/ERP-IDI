import type { Request, Response, NextFunction } from 'express';
import { checkSystemStatus } from '../services/health.service.js';

export const getHealth = async (
  _req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const systemStatus = await checkSystemStatus();

    // Evitar cacheo de estados de salud en proxies/CDN
    res.setHeader('Cache-Control', 'no-store');

    // Si la base de datos falló devolvemos 503 (Servicio degradado), si no, 200 (OK)
    const statusCode = systemStatus.status === 'OK' ? 200 : 503;
    res.status(statusCode).json(systemStatus);
  } catch (error) {
    next(error);
  }
};
