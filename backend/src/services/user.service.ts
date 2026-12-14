import { prisma } from '../config/prisma.js';
import type { Prisma } from '@prisma/client';
import bcrypt from 'bcrypt';
import { TokenRevocationService } from './token-revocation.service.js';
import { RealtimeService } from './realtime.service.js';

export interface CreateUserDTO {
  username: string;
  email: string;
  password: string;
  fullName: string;
  department: string;
  roleIds: number[];
}

export interface UpdateUserDTO {
  email?: string;
  fullName?: string;
  department?: string;
  isActive?: boolean;
  password?: string;
  roles?: string[];
  roleIds?: number[];
}

function createUserError(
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

const userSafeSelect = {
  id: true,
  username: true,
  email: true,
  fullName: true,
  department: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  userRoles: {
    include: {
      role: true,
    },
  },
};

async function resolveAndValidateRoleIds(
  tx: Prisma.TransactionClient,
  input: { roleIds?: number[]; roles?: string[] }
): Promise<number[] | undefined> {
  if (input.roleIds !== undefined) {
    const uniqueIds = Array.from(new Set(input.roleIds));
    if (uniqueIds.length === 0) {
      throw createUserError(
        'El usuario debe conservar al menos un rol',
        400,
        'BAD_REQUEST'
      );
    }
    const existingRoles = await tx.role.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true },
    });
    if (existingRoles.length !== uniqueIds.length) {
      throw createUserError(
        'Uno o más roles solicitados no existen',
        400,
        'BAD_REQUEST'
      );
    }
    return uniqueIds;
  }

  if (input.roles !== undefined) {
    const uniqueNames = Array.from(new Set(input.roles.map((r) => r.trim())));
    if (uniqueNames.length === 0) {
      throw createUserError(
        'El usuario debe conservar al menos un rol',
        400,
        'BAD_REQUEST'
      );
    }
    const existingRoles = await tx.role.findMany({
      where: { name: { in: uniqueNames } },
      select: { id: true, name: true },
    });
    if (existingRoles.length !== uniqueNames.length) {
      throw createUserError(
        'Uno o más roles solicitados no existen',
        400,
        'BAD_REQUEST'
      );
    }
    return existingRoles.map((role) => role.id);
  }

  return undefined;
}

async function getAdminRoleId(tx: Prisma.TransactionClient): Promise<number | null> {
  const adminRole = await tx.role.findUnique({
    where: { name: 'ADMINISTRADOR' },
    select: { id: true },
  });
  return adminRole?.id ?? null;
}

export class UserService {
  /**
   * Obtiene todos los usuarios registrados con sus roles asociados
   */
  static async getAllUsers() {
    return prisma.user.findMany({
      select: userSafeSelect,
      orderBy: { id: 'asc' },
    });
  }

  /**
   * Obtiene un usuario específico por ID
   */
  static async getUserById(userId: number) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: userSafeSelect,
    });

    if (!user) {
      throw createUserError(
        `Usuario con ID ${userId} no encontrado`,
        404,
        'NOT_FOUND'
      );
    }

    return user;
  }

  /**
   * Crea un nuevo usuario y asigna sus roles iniciales
   */
  static async createUser(data: CreateUserDTO) {
    const normalizedUsername = data.username.trim().toLowerCase();
    const normalizedEmail = data.email.trim().toLowerCase();
    const normalizedFullName = data.fullName.trim();
    const normalizedDepartment = data.department.trim();

    const existing = await prisma.user.findFirst({
      where: {
        OR: [
          { email: { equals: normalizedEmail, mode: 'insensitive' } },
          { username: { equals: normalizedUsername, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });

    if (existing) {
      throw createUserError(
        'Ya existe un usuario registrado con ese correo o nombre de usuario',
        409,
        'CONFLICT'
      );
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    return prisma.$transaction(async (tx) => {
      const validatedRoleIds = await resolveAndValidateRoleIds(tx, {
        roleIds: data.roleIds,
      });

      const newUser = await tx.user.create({
        data: {
          username: normalizedUsername,
          email: normalizedEmail,
          fullName: normalizedFullName,
          department: normalizedDepartment,
          passwordHash,
          isActive: true,
        },
      });

      if (validatedRoleIds && validatedRoleIds.length > 0) {
        await tx.userRole.createMany({
          data: validatedRoleIds.map((roleId) => ({
            userId: newUser.id,
            roleId,
          })),
        });
      }

      return tx.user.findUnique({
        where: { id: newUser.id },
        select: userSafeSelect,
      });
    });
  }

  /**
   * Actualiza los datos de perfil o contraseña de un usuario
   */
  static async updateUser(
    userId: number,
    data: UpdateUserDTO,
    actorId?: number
  ) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw createUserError(
        `Usuario con ID ${userId} no encontrado`,
        404,
        'NOT_FOUND'
      );
    }

    const normalizedEmail =
      data.email !== undefined ? data.email.trim().toLowerCase() : undefined;

    if (
      normalizedEmail !== undefined &&
      normalizedEmail !== user.email.toLowerCase()
    ) {
      const emailOwner = await prisma.user.findFirst({
        where: {
          id: { not: userId },
          email: { equals: normalizedEmail, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (emailOwner) {
        throw createUserError(
          'Ya existe otro usuario registrado con ese correo electrónico',
          409,
          'CONFLICT'
        );
      }
    }

    let passwordHash = user.passwordHash;
    if (data.password) {
      passwordHash = await bcrypt.hash(data.password, 10);
    }

    const result = await prisma.$transaction(async (tx) => {
      const requestedRoleIds = await resolveAndValidateRoleIds(tx, {
        roleIds: data.roleIds,
        roles: data.roles,
      });
      const adminRoleId = await getAdminRoleId(tx);

      if (actorId === userId && data.isActive === false) {
        throw createUserError(
          'No puede desactivar su propia cuenta',
          409,
          'CONFLICT'
        );
      }
      if (
        actorId === userId &&
        adminRoleId !== null &&
        requestedRoleIds &&
        !requestedRoleIds.includes(adminRoleId)
      ) {
        throw createUserError(
          'No puede revocar el rol ADMINISTRADOR de su propia cuenta',
          409,
          'CONFLICT'
        );
      }

      const willLoseAdminOrDeactivate =
        adminRoleId !== null &&
        (data.isActive === false ||
          (requestedRoleIds !== undefined &&
            !requestedRoleIds.includes(adminRoleId)));

      if (willLoseAdminOrDeactivate && adminRoleId !== null) {
        const targetIsAdmin = await tx.userRole.findFirst({
          where: { userId, roleId: adminRoleId },
          select: { userId: true },
        });
        if (targetIsAdmin && user.isActive) {
          const activeAdmins = await tx.user.count({
            where: {
              isActive: true,
              userRoles: { some: { roleId: adminRoleId } },
            },
          });
          if (activeAdmins <= 1) {
            throw createUserError(
              'No se puede desactivar ni revocar el último administrador activo',
              409,
              'CONFLICT'
            );
          }
        }
      }

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          email: normalizedEmail ?? user.email,
          fullName:
            data.fullName !== undefined ? data.fullName.trim() : user.fullName,
          department:
            data.department !== undefined
              ? data.department.trim()
              : user.department,
          isActive: data.isActive !== undefined ? data.isActive : user.isActive,
          passwordHash,
        },
        select: userSafeSelect,
      });
      if (requestedRoleIds) {
        await tx.userRole.deleteMany({ where: { userId } });
        await tx.userRole.createMany({
          data: requestedRoleIds.map((roleId) => ({ userId, roleId })),
        });
      }
      return tx.user.findUnique({
        where: { id: updated.id },
        select: userSafeSelect,
      });
    });

    const shouldRevoke =
      data.isActive === false ||
      Boolean(data.password) ||
      Boolean(data.roles) ||
      Boolean(data.roleIds);

    if (shouldRevoke) {
      await TokenRevocationService.revokeAllUserTokens(userId);
      const reason =
        data.isActive === false
          ? 'Tu cuenta ha sido deshabilitada por un administrador.'
          : 'Tus permisos o credenciales fueron actualizados. Inicia sesión nuevamente.';
      RealtimeService.forceLogoutUser(userId, reason);
    }

    return result;
  }

  static async resetPassword(userId: number, newPassword: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      throw createUserError(
        `Usuario con ID ${userId} no encontrado`,
        404,
        'NOT_FOUND'
      );
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash } });
    await TokenRevocationService.revokeAllUserTokens(userId);
    RealtimeService.forceLogoutUser(
      userId,
      'Un administrador restableció tu contraseña. Inicia sesión nuevamente.'
    );
  }

  /**
   * Sincroniza los roles de un usuario
   */
  static async syncUserRoles(
    userId: number,
    roleIds: number[],
    actorId?: number
  ) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw createUserError(
        `Usuario con ID ${userId} no encontrado`,
        404,
        'NOT_FOUND'
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const validatedRoleIds = (await resolveAndValidateRoleIds(tx, {
        roleIds,
      }))!;
      const adminRoleId = await getAdminRoleId(tx);

      if (
        actorId === userId &&
        adminRoleId !== null &&
        !validatedRoleIds.includes(adminRoleId)
      ) {
        throw createUserError(
          'No puede revocar el rol ADMINISTRADOR de su propia cuenta',
          409,
          'CONFLICT'
        );
      }
      if (adminRoleId !== null && !validatedRoleIds.includes(adminRoleId)) {
        const targetIsAdmin = await tx.userRole.findFirst({
          where: { userId, roleId: adminRoleId },
          select: { userId: true },
        });
        if (targetIsAdmin && user.isActive) {
          const activeAdmins = await tx.user.count({
            where: {
              isActive: true,
              userRoles: { some: { roleId: adminRoleId } },
            },
          });
          if (activeAdmins <= 1) {
            throw createUserError(
              'No se puede revocar el último administrador activo',
              409,
              'CONFLICT'
            );
          }
        }
      }

      await tx.userRole.deleteMany({
        where: { userId },
      });

      await tx.userRole.createMany({
        data: validatedRoleIds.map((roleId) => ({
          userId,
          roleId,
        })),
      });

      return tx.user.findUnique({
        where: { id: userId },
        select: userSafeSelect,
      });
    });

    await TokenRevocationService.revokeAllUserTokens(userId);
    RealtimeService.forceLogoutUser(
      userId,
      'Tus roles de acceso fueron modificados. Inicia sesión nuevamente.'
    );
    return updated;
  }

  /**
   * Listado de roles disponibles en el sistema
   */
  static async getAvailableRoles() {
    return prisma.role.findMany({
      orderBy: { id: 'asc' },
    });
  }

  static async getRoleIdsByNames(names: string[]) {
    const uniqueNames = Array.from(new Set(names.map((n) => n.trim())));
    if (uniqueNames.length === 0) return [];
    const roles = await prisma.role.findMany({
      where: { name: { in: uniqueNames } },
      select: { id: true, name: true },
    });
    if (roles.length !== uniqueNames.length) {
      throw createUserError(
        'Uno o más roles solicitados no existen',
        400,
        'BAD_REQUEST'
      );
    }
    return roles.map((role) => role.id);
  }
}
