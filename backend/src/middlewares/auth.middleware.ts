import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/prisma.js';
import type { AuthUserPayload } from '../types/express.js';
import { TokenRevocationService } from '../services/token-revocation.service.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

export const authenticateJWT = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    res.status(401).json({
      status: 'UNAUTHORIZED',
      message: 'Token de autorización ausente o inválido',
    });
    return;
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    res.status(401).json({
      status: 'UNAUTHORIZED',
      message: 'Token de autorización con formato incorrecto',
    });
    return;
  }

  const token = parts[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET, {
      algorithms: ['HS256'],
    }) as unknown as AuthUserPayload;

    const revoked = await TokenRevocationService.isTokenRevoked(token, decoded);
    if (revoked) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Sesión cerrada o token revocado',
      });
      return;
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { id: true, isActive: true },
    });

    if (!dbUser || !dbUser.isActive) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario inactivo o no encontrado',
      });
      return;
    }

    req.user = decoded;
    req.rawToken = token;
    next();
  } catch {
    res.status(401).json({
      status: 'UNAUTHORIZED',
      message: 'Token expirado o inválido',
    });
  }
};
