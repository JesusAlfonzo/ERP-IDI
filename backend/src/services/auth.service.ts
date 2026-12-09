import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { prisma } from '../config/prisma.js';
import type { AuthUserPayload } from '../types/express.js';
import { TokenRevocationService } from './token-revocation.service.js';
import { RealtimeService } from './realtime.service.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '365d';

export class AuthService {
  static async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new Error('La contraseña actual no es válida');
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
    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: identifier }, { username: identifier }],
      },
      include: {
        userRoles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!user) {
      throw new Error('Credenciales inválidas');
    }

    if (!user.isActive) {
      throw new Error('Usuario deshabilitado. Contacte a soporte.');
    }

    const isPasswordValid = await bcrypt.compare(pass, user.passwordHash);
    if (!isPasswordValid) {
      throw new Error('Credenciales inválidas');
    }

    const roles = user.userRoles.map((ur) => ur.role.name);

    const payload: AuthUserPayload = {
      id: user.id,
      username: user.username,
      email: user.email,
      department: user.department,
      roles,
      jti: crypto.randomUUID(),
    };

    const token = jwt.sign(payload, JWT_SECRET, {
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

    if (!user) {
      throw new Error('Usuario no encontrado');
    }

    return {
      ...user,
      roles: user.userRoles.map((ur) => ur.role.name),
    };
  }
}
