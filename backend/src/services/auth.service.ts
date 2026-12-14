import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { prisma } from '../config/prisma.js';
import type { AuthUserPayload } from '../types/express.js';
import { TokenRevocationService } from './token-revocation.service.js';
import { RealtimeService } from './realtime.service.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '365d';

function createAuthError(
  message: string,
  statusCode: number,
  status: string
): Error {
  const err = new Error(message) as Error & {
    statusCode: number;
    status: string;
  };
  err.statusCode = statusCode;
  err.status = status;
  return err;
}

export class AuthService {
  static async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw createAuthError(
        'Usuario inactivo o no encontrado',
        401,
        'UNAUTHORIZED'
      );
    }

    const isCurrentValid = await bcrypt.compare(
      currentPassword,
      user.passwordHash
    );
    if (!isCurrentValid) {
      throw createAuthError(
        'La contraseña actual no es válida',
        400,
        'BAD_REQUEST'
      );
    }

    if (
      currentPassword === newPassword ||
      (await bcrypt.compare(newPassword, user.passwordHash))
    ) {
      throw createAuthError(
        'La nueva contraseña debe ser diferente a la contraseña actual',
        400,
        'BAD_REQUEST'
      );
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash } });
    await TokenRevocationService.revokeAllUserTokens(userId);
    RealtimeService.forceLogoutUser(
      userId,
      'Tu contraseña fue actualizada. Inicia sesión nuevamente.'
    );
  }

  static async logout(token: string, decoded?: AuthUserPayload) {
    await TokenRevocationService.revokeToken(token, decoded);
  }

  static async login(identifier: string, pass: string) {
    const normalizedIdentifier = identifier.trim();
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: normalizedIdentifier },
          { username: normalizedIdentifier },
        ],
      },
      include: {
        userRoles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw createAuthError('Credenciales inválidas', 401, 'UNAUTHORIZED');
    }

    const isPasswordValid = await bcrypt.compare(pass, user.passwordHash);
    if (!isPasswordValid) {
      throw createAuthError('Credenciales inválidas', 401, 'UNAUTHORIZED');
    }

    const roles = user.userRoles.map((ur) => ur.role.name);

    const payload: AuthUserPayload = {
      id: user.id,
      username: user.username,
      email: user.email,
      department: user.department,
      roles,
      jti: crypto.randomUUID(),
      iatMs: Date.now(),
    };

    const token = jwt.sign(payload, JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: JWT_EXPIRES_IN,
    } as SignOptions);

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        department: user.department,
        roles,
      },
    };
  }

  static async getMe(userId: number) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        email: true,
        fullName: true,
        department: true,
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: {
                id: true,
                name: true,
                description: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw createAuthError(
        'Usuario inactivo o no encontrado',
        401,
        'UNAUTHORIZED'
      );
    }

    return {
      ...user,
      roles: user.userRoles.map((ur) => ur.role.name),
    };
  }
}
