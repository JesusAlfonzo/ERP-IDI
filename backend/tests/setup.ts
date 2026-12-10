import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma } from '../src/config/prisma.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

// Resolver el usuario administrador real en PostgreSQL al cargar el módulo de pruebas
// para que getAdminAuthToken() siga siendo síncrono y no viole FKs (created_by_id).
const resolvedAdminUser = await (async () => {
  try {
    const adminByUsername = await prisma.user.findUnique({
      where: { username: 'admin' },
      select: { id: true, username: true, email: true, department: true },
    });
    if (adminByUsername) return adminByUsername;

    const firstActive = await prisma.user.findFirst({
      where: { isActive: true },
      orderBy: { id: 'asc' },
      select: { id: true, username: true, email: true, department: true },
    });
    if (firstActive) return firstActive;
  } catch {
    // Fallback si la BD no está disponible durante carga de tests puramente unitarios
  }
  return {
    id: 1,
    username: 'admin',
    email: 'admin@idi.ucv.ve',
    department: 'Sistemas',
  };
})();

/**
 * Genera un token JWT válido para pruebas de integración con rol ADMINISTRADOR
 */
export const getAdminAuthToken = (): string => {
  const payload = {
    id: resolvedAdminUser.id,
    username: resolvedAdminUser.username,
    email: resolvedAdminUser.email,
    department: resolvedAdminUser.department,
    roles: ['ADMINISTRADOR'],
    jti: crypto.randomUUID(),
  };

  return jwt.sign(payload, JWT_SECRET, { expiresIn: '1h' });
};

/**
 * Genera un token JWT para pruebas con roles específicos
 */
export const getAuthTokenForRoles = (roles: string[]): string => {
  const payload = {
    id: 99,
    username: 'testuser',
    email: 'testuser@idi.ucv.ve',
    department: 'Laboratorio',
    roles,
    jti: crypto.randomUUID(),
  };

  return jwt.sign(payload, JWT_SECRET, { expiresIn: '1h' });
};

/**
 * Helper para asegurar la existencia de un Departamento de pruebas en la base de datos
 */
export const getOrCreateTestDepartment = async () => {
  return prisma.department.upsert({
    where: { code: 'DEP-TEST' },
    update: {},
    create: {
      code: 'DEP-TEST',
      name: 'Departamento de Pruebas',
      description: 'Área reservada para tests de integración',
      isActive: true,
    },
  });
};
