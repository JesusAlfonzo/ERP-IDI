import type { Request, Response, NextFunction } from 'express';
import { AuthService } from '../services/auth.service.js';
import { logger } from '../config/logger.js';

export const login = async (
  req: Request,
  res: Response,
  _next: NextFunction
): Promise<void> => {
  try {
    const { identifier, password } = req.body as {
      identifier: string;
      password: string;
    };

    const data = await AuthService.login(identifier, password);

    res.status(200).json({
      status: 'SUCCESS',
      data,
    });
  } catch (error) {
    const statusCode = (error as { statusCode?: number })?.statusCode;
    if (statusCode === 401) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: (error as Error).message,
      });
      return;
    }

    logger.error({ err: error }, 'Error inesperado durante POST /api/auth/login');
    res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      message: 'Ocurrió un error inesperado al procesar la autenticación',
    });
  }
};

export const getMe = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res
        .status(401)
        .json({ status: 'UNAUTHORIZED', message: 'No autenticado' });
      return;
    }

    const userData = await AuthService.getMe(req.user.id);

    res.status(200).json({
      status: 'SUCCESS',
      data: userData,
    });
  } catch (error) {
    next(error);
  }
};

export const changePassword = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res
        .status(401)
        .json({ status: 'UNAUTHORIZED', message: 'No autenticado' });
      return;
    }

    const { currentPassword, newPassword } = req.body as {
      currentPassword: string;
      newPassword: string;
    };

    await AuthService.changePassword(req.user.id, currentPassword, newPassword);

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Contraseña actualizada exitosamente',
    });
  } catch (error) {
    next(error);
  }
};

export const logout = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.rawToken || !req.user) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'No autenticado',
      });
      return;
    }

    await AuthService.logout(req.rawToken, req.user);

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Sesión cerrada exitosamente',
    });
  } catch (error) {
    next(error);
  }
};
