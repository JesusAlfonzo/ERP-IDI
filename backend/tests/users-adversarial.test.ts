import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { initRedis, closeRedis } from '../src/config/redis.js';
import { TokenRevocationService } from '../src/services/token-revocation.service.js';
import {
  getAdminAuthToken,
  getAuthTokenForRoles,
  getOrCreateTestDepartment,
} from './setup.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function assertNoSensitiveFields(payload: unknown, path = 'root'): void {
  if (Array.isArray(payload)) {
    payload.forEach((item, idx) =>
      assertNoSensitiveFields(item, `${path}[${idx}]`)
    );
    return;
  }
  if (payload && typeof payload === 'object') {
    for (const [key, value] of Object.entries(payload)) {
      expect(
        ['passwordHash', 'password_hash', 'password'].includes(key),
        `Campo sensible "${key}" expuesto en ${path}`
      ).toBe(false);
      assertNoSensitiveFields(value, `${path}.${key}`);
    }
  }
}

describe('Adversarial Security & Hardening Suite: /api/users', () => {
  const runId = Date.now();
  const createdUserIds: number[] = [];
  const createdLabAreaIds: number[] = [];
  const createdRequestIds: bigint[] = [];

  let adminToken = '';
  let adminUserId = 0;
  let adminRoleId = 0;
  let bioanalistaRoleId = 0;
  let comprasRoleId = 0;

  let activeLabAreaId = 0;
  let inactiveLabAreaId = 0;

  async function createRawUser(params: {
    username: string;
    email: string;
    password: string;
    fullName?: string;
    department?: string;
    isActive?: boolean;
    roleIds?: number[];
  }) {
    const passwordHash = await bcrypt.hash(params.password, 10);
    const user = await prisma.user.create({
      data: {
        username: params.username,
        email: params.email,
        passwordHash,
        fullName: params.fullName ?? `User ${params.username}`,
        department: params.department ?? 'Laboratorio',
        isActive: params.isActive ?? true,
      },
    });
    createdUserIds.push(user.id);

    if (params.roleIds && params.roleIds.length > 0) {
      await prisma.userRole.createMany({
        data: params.roleIds.map((roleId) => ({ userId: user.id, roleId })),
      });
    }

    return user;
  }

  function signUserToken(user: {
    id: number;
    username: string;
    email: string;
    department: string;
    roles: string[];
  }): string {
    return jwt.sign(
      {
        id: user.id,
        username: user.username,
        email: user.email,
        department: user.department,
        roles: user.roles,
        jti: `adv-test-${runId}-${user.id}-${Math.random()}`,
        iatMs: Date.now(),
      },
      JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' }
    );
  }

  beforeAll(async () => {
    await initRedis();
    adminToken = getAdminAuthToken();

    const decodedAdmin = jwt.decode(adminToken) as { id: number };
    adminUserId = decodedAdmin.id;

    // Resolver roles reales de la BD
    const roles = await prisma.role.findMany();
    const adminRole = roles.find((r) => r.name === 'ADMINISTRADOR');
    const bioRole = roles.find((r) => r.name === 'BIOANALISTA');
    const comprasRole = roles.find((r) => r.name === 'COMPRAS');

    if (!adminRole) {
      throw new Error('Rol ADMINISTRADOR no encontrado en PostgreSQL');
    }
    adminRoleId = adminRole.id;
    bioanalistaRoleId = bioRole?.id ?? roles.find((r) => r.id !== adminRole.id)!.id;
    comprasRoleId = comprasRole?.id ?? bioanalistaRoleId;

    // Crear áreas de laboratorio de prueba (una activa y una inactiva)
    const activeArea = await prisma.labArea.create({
      data: {
        code: `USR-ADV-ACT-${runId}`,
        name: `Área Activa Test ${runId}`,
        isActive: true,
      },
    });
    activeLabAreaId = activeArea.id;
    createdLabAreaIds.push(activeArea.id);

    const inactiveArea = await prisma.labArea.create({
      data: {
        code: `USR-ADV-INA-${runId}`,
        name: `Área Inactiva Test ${runId}`,
        isActive: false,
      },
    });
    inactiveLabAreaId = inactiveArea.id;
    createdLabAreaIds.push(inactiveArea.id);
  });

  afterAll(async () => {
    for (const reqId of createdRequestIds) {
      await prisma.request.deleteMany({ where: { id: reqId } });
    }
    if (createdLabAreaIds.length > 0) {
      await prisma.userLabArea.deleteMany({
        where: { labAreaId: { in: createdLabAreaIds } },
      });
      await prisma.labArea.deleteMany({
        where: { id: { in: createdLabAreaIds } },
      });
    }
    if (createdUserIds.length > 0) {
      for (const uid of createdUserIds) {
        TokenRevocationService.clearLocalRevocationsForUser(uid);
      }
      await prisma.userLabArea.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.userRole.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await closeRedis();
  });

  // =========================================================================
  // 1. ESCALACIÓN DE PRIVILEGIOS Y BLOQUEO DEL SISTEMA (RBAC)
  // =========================================================================
  describe('1. Escalación de privilegios y bloqueo del sistema (RBAC)', () => {
    it('debe rechazar con 401 cualquier endpoint de /api/users sin token', async () => {
      const checks = await Promise.all([
        request(app).get('/api/users'),
        request(app).get('/api/users/roles'),
        request(app).get(`/api/users/${adminUserId}`),
        request(app).post('/api/users').send({}),
        request(app).patch(`/api/users/${adminUserId}`).send({}),
        request(app).patch(`/api/users/${adminUserId}/reset-password`).send({}),
        request(app).put(`/api/users/${adminUserId}/roles`).send({}),
      ]);

      for (const res of checks) {
        expect(res.status).toBe(401);
      }
    });

    it('debe bloquear con 403 a un usuario sin rol permitido (BIOANALISTA) en todos los endpoints de /api/users', async () => {
      const bioToken = getAuthTokenForRoles(['BIOANALISTA']);

      const responses = await Promise.all([
        request(app).get('/api/users').set('Authorization', `Bearer ${bioToken}`),
        request(app).get('/api/users/roles').set('Authorization', `Bearer ${bioToken}`),
        request(app)
          .get(`/api/users/${adminUserId}`)
          .set('Authorization', `Bearer ${bioToken}`),
        request(app)
          .post('/api/users')
          .set('Authorization', `Bearer ${bioToken}`)
          .send({
            username: `unauth_${runId}`,
            email: `unauth_${runId}@idi.org`,
            password: 'ValidPassword123!',
            fullName: 'No Autorizado',
            department: 'Lab',
            roleIds: [bioanalistaRoleId],
          }),
        request(app)
          .patch(`/api/users/${adminUserId}`)
          .set('Authorization', `Bearer ${bioToken}`)
          .send({ fullName: 'Hacked' }),
        request(app)
          .patch(`/api/users/${adminUserId}/reset-password`)
          .set('Authorization', `Bearer ${bioToken}`)
          .send({ newPassword: 'NewPassword123!' }),
        request(app)
          .put(`/api/users/${adminUserId}/roles`)
          .set('Authorization', `Bearer ${bioToken}`)
          .send({ roleIds: [bioanalistaRoleId] }),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(403);
        expect(res.body.status).toBe('FORBIDDEN');
      }
    });

    it('debe permitir GET /api/users a roles operativos autorizados (COMPRAS) pero bloquear con 403 cualquier mutación o detalle', async () => {
      const comprasToken = getAuthTokenForRoles(['COMPRAS']);

      const listRes = await request(app)
        .get('/api/users')
        .set('Authorization', `Bearer ${comprasToken}`);
      expect(listRes.status).toBe(200);
      assertNoSensitiveFields(listRes.body);

      const forbiddenResponses = await Promise.all([
        request(app).get('/api/users/roles').set('Authorization', `Bearer ${comprasToken}`),
        request(app)
          .get(`/api/users/${adminUserId}`)
          .set('Authorization', `Bearer ${comprasToken}`),
        request(app)
          .post('/api/users')
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({}),
        request(app)
          .patch(`/api/users/${adminUserId}`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({ fullName: 'Escalated' }),
        request(app)
          .patch(`/api/users/${adminUserId}/reset-password`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({ newPassword: 'EscalatedPassword1!' }),
        request(app)
          .put(`/api/users/${adminUserId}/roles`)
          .set('Authorization', `Bearer ${comprasToken}`)
          .send({ roleIds: [adminRoleId] }),
      ]);

      for (const res of forbiddenResponses) {
        expect(res.status).toBe(403);
      }
    });

    it('debe bloquear con 403 a un usuario no-admin intentando inyectar role/roleIds/isActive al editar su propio perfil', async () => {
      const selfUser = await createRawUser({
        username: `self_esc_${runId}`,
        email: `self_esc_${runId}@idi.org`,
        password: 'SelfPassword123!',
        roleIds: [bioanalistaRoleId],
      });
      const selfToken = signUserToken({
        id: selfUser.id,
        username: selfUser.username,
        email: selfUser.email,
        department: selfUser.department,
        roles: ['BIOANALISTA'],
      });

      const res = await request(app)
        .patch(`/api/users/${selfUser.id}`)
        .set('Authorization', `Bearer ${selfToken}`)
        .send({
          fullName: 'Self Escalated',
          role: 'ADMINISTRADOR',
          roles: ['ADMINISTRADOR'],
          roleIds: [adminRoleId],
          isActive: true,
        });

      expect(res.status).toBe(403);
      expect(res.body.status).toBe('FORBIDDEN');
    });

    it('debe bloquear auto-desactivación y auto-revocación de rol ADMINISTRADOR', async () => {
      const secondAdmin = await createRawUser({
        username: `self_admin_${runId}`,
        email: `self_admin_${runId}@idi.org`,
        password: 'AdminPassword123!',
        roleIds: [adminRoleId],
      });
      const secondAdminToken = signUserToken({
        id: secondAdmin.id,
        username: secondAdmin.username,
        email: secondAdmin.email,
        department: secondAdmin.department,
        roles: ['ADMINISTRADOR'],
      });

      const selfDeactivate = await request(app)
        .patch(`/api/users/${secondAdmin.id}`)
        .set('Authorization', `Bearer ${secondAdminToken}`)
        .send({ isActive: false });
      expect([400, 409]).toContain(selfDeactivate.status);

      const selfDemotePatch = await request(app)
        .patch(`/api/users/${secondAdmin.id}`)
        .set('Authorization', `Bearer ${secondAdminToken}`)
        .send({ roleIds: [bioanalistaRoleId] });
      expect([400, 409]).toContain(selfDemotePatch.status);

      const selfDemotePut = await request(app)
        .put(`/api/users/${secondAdmin.id}/roles`)
        .set('Authorization', `Bearer ${secondAdminToken}`)
        .send({ roleIds: [bioanalistaRoleId] });
      expect([400, 409]).toContain(selfDemotePut.status);
    });

    it('debe bloquear la desactivación o degradación del último administrador activo del sistema', async () => {
      // Crear un admin temporal que actuará como el único admin activo durante la prueba
      const soleAdmin = await createRawUser({
        username: `sole_admin_${runId}`,
        email: `sole_admin_${runId}@idi.org`,
        password: 'SoleAdminPassword123!',
        roleIds: [adminRoleId],
      });

      // Otro usuario con token admin en JWT pero SIN rol admin activo en BD (simula actor externo/desfasado)
      const actorUser = await createRawUser({
        username: `actor_ext_${runId}`,
        email: `actor_ext_${runId}@idi.org`,
        password: 'ActorPassword123!',
        roleIds: [comprasRoleId],
      });
      const actorToken = signUserToken({
        id: actorUser.id,
        username: actorUser.username,
        email: actorUser.email,
        department: actorUser.department,
        roles: ['ADMINISTRADOR'],
      });

      const otherActiveAdmins = await prisma.user.findMany({
        where: {
          id: { not: soleAdmin.id },
          isActive: true,
          userRoles: { some: { role: { name: 'ADMINISTRADOR' } } },
        },
        select: { id: true },
      });
      const otherAdminIds = otherActiveAdmins.map((u) => u.id);

      try {
        if (otherAdminIds.length > 0) {
          await prisma.user.updateMany({
            where: { id: { in: otherAdminIds } },
            data: { isActive: false },
          });
        }

        // 1. Intentar desactivar al último admin activo vía PATCH
        const deactivateRes = await request(app)
          .patch(`/api/users/${soleAdmin.id}`)
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ isActive: false });
        expect([400, 409]).toContain(deactivateRes.status);

        // 2. Intentar degradar al último admin activo vía PUT /:id/roles
        const demotePutRes = await request(app)
          .put(`/api/users/${soleAdmin.id}/roles`)
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ roleIds: [bioanalistaRoleId] });
        expect([400, 409]).toContain(demotePutRes.status);

        // 3. Intentar degradar al último admin activo vía PATCH /:id
        const demotePatchRes = await request(app)
          .patch(`/api/users/${soleAdmin.id}`)
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ roleIds: [bioanalistaRoleId] });
        expect([400, 409]).toContain(demotePatchRes.status);

        // Confirmar que el último admin sigue activo y con rol ADMINISTRADOR
        const checkSole = await prisma.user.findUnique({
          where: { id: soleAdmin.id },
          include: { userRoles: { include: { role: true } } },
        });
        expect(checkSole?.isActive).toBe(true);
        expect(checkSole?.userRoles.some((ur) => ur.role.name === 'ADMINISTRADOR')).toBe(true);
      } finally {
        if (otherAdminIds.length > 0) {
          await prisma.user.updateMany({
            where: { id: { in: otherAdminIds } },
            data: { isActive: true },
          });
        }
      }
    });
  });

  // =========================================================================
  // 2. UNICIDAD, NORMALIZACIÓN Y CONCURRENCIA
  // =========================================================================
  describe('2. Unicidad, normalización y concurrencia', () => {
    it('debe rechazar con 409 CONFLICT emails y usernames duplicados variando mayúsculas y espacios', async () => {
      const baseUsername = `norm_user_${runId}`;
      const baseEmail = `norm.user.${runId}@idi.org`;

      const firstRes = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `  ${baseUsername.toUpperCase()}  `,
          email: `  ${baseEmail.toUpperCase()}  `,
          password: 'StrongPassword123!',
          fullName: 'Usuario Normalizado',
          department: 'Laboratorio',
          roleIds: [bioanalistaRoleId],
        });

      expect(firstRes.status).toBe(201);
      createdUserIds.push(firstRes.body.data.id);
      expect(firstRes.body.data.email).toBe(baseEmail.toLowerCase());
      expect(firstRes.body.data.username).toBe(baseUsername.toLowerCase());

      // Duplicado por email con minúsculas/espacios distintos
      const dupEmailRes = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `other_${runId}`,
          email: `  ${baseEmail}  `,
          password: 'StrongPassword123!',
          fullName: 'Duplicado Email',
          department: 'Laboratorio',
          roleIds: [bioanalistaRoleId],
        });
      expect(dupEmailRes.status).toBe(409);
      expect(dupEmailRes.body.status).toBe('CONFLICT');

      // Duplicado por username con distinta capitalización
      const dupUserRes = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: baseUsername,
          email: `other.${runId}@idi.org`,
          password: 'StrongPassword123!',
          fullName: 'Duplicado Username',
          department: 'Laboratorio',
          roleIds: [bioanalistaRoleId],
        });
      expect(dupUserRes.status).toBe(409);
      expect(dupUserRes.body.status).toBe('CONFLICT');
    });

    it('debe rechazar con 409 CONFLICT al actualizar email hacia otro usuario existente (case-insensitive)', async () => {
      const userA = await createRawUser({
        username: `upd_a_${runId}`,
        email: `upd.a.${runId}@idi.org`,
        password: 'Password123!',
        roleIds: [bioanalistaRoleId],
      });
      const userB = await createRawUser({
        username: `upd_b_${runId}`,
        email: `upd.b.${runId}@idi.org`,
        password: 'Password123!',
        roleIds: [bioanalistaRoleId],
      });

      const res = await request(app)
        .patch(`/api/users/${userB.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: `  ${userA.email.toUpperCase()}  ` });

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('CONFLICT');
    });

    it('debe manejar dos POST /api/users simultáneos (Promise.all) con el mismo email/username devolviendo 201 y 409 (nunca 500)', async () => {
      const raceUsername = `race_user_${runId}`;
      const raceEmail = `race.user.${runId}@idi.org`;

      const [res1, res2] = await Promise.all([
        request(app)
          .post('/api/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            username: `  ${raceUsername}  `,
            email: `  ${raceEmail}  `,
            password: 'RacePassword123!',
            fullName: 'Race User 1',
            department: 'Sistemas',
            roleIds: [bioanalistaRoleId],
          }),
        request(app)
          .post('/api/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            username: raceUsername.toUpperCase(),
            email: raceEmail.toUpperCase(),
            password: 'RacePassword123!',
            fullName: 'Race User 2',
            department: 'Sistemas',
            roleIds: [bioanalistaRoleId],
          }),
      ]);

      for (const r of [res1, res2]) {
        if (r.status === 201 && r.body?.data?.id) {
          createdUserIds.push(r.body.data.id);
        }
      }

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      const conflictRes = res1.status === 409 ? res1 : res2;
      expect(conflictRes.body.status).toBe('CONFLICT');
    });
  });

  // =========================================================================
  // 3. ROLES, ÁREAS Y RESTABLECIMIENTO DE CONTRASEÑA
  // =========================================================================
  describe('3. Roles, áreas y restablecimiento de contraseña', () => {
    it('debe rechazar roles inexistentes o vacíos en POST, PATCH y PUT /:id/roles con 400/404 controlado (nunca 500 ni P2003)', async () => {
      // Crear usuario con roleId inexistente
      const createInvalidRole = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `badrole_${runId}`,
          email: `badrole_${runId}@idi.org`,
          password: 'ValidPassword123!',
          fullName: 'Rol Invalido',
          department: 'Lab',
          roleIds: [999999],
        });
      expect([400, 404]).toContain(createInvalidRole.status);
      expect(createInvalidRole.body.status).not.toBe('FOREIGN_KEY_VIOLATION');

      // Crear usuario sin roles
      const createEmptyRoles = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `norole_${runId}`,
          email: `norole_${runId}@idi.org`,
          password: 'ValidPassword123!',
          fullName: 'Sin Roles',
          department: 'Lab',
          roleIds: [],
        });
      expect(createEmptyRoles.status).toBe(400);

      // Crear usuario válido para probar PATCH y PUT
      const targetUser = await createRawUser({
        username: `role_target_${runId}`,
        email: `role_target_${runId}@idi.org`,
        password: 'ValidPassword123!',
        roleIds: [bioanalistaRoleId],
      });

      // PATCH con nombre de rol inexistente mezclado con uno válido (no debe ignorar silenciosamente el inválido)
      const patchMixedRoles = await request(app)
        .patch(`/api/users/${targetUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roles: ['BIOANALISTA', 'SUPER_HACKER_INEXISTENTE'] });
      expect([400, 404]).toContain(patchMixedRoles.status);

      // PUT /:id/roles con roleId inexistente
      const putInvalidRole = await request(app)
        .put(`/api/users/${targetUser.id}/roles`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roleIds: [999999] });
      expect([400, 404]).toContain(putInvalidRole.status);
      expect(putInvalidRole.body.status).not.toBe('FOREIGN_KEY_VIOLATION');

      // PUT /:id/roles con arreglo vacío
      const putEmptyRole = await request(app)
        .put(`/api/users/${targetUser.id}/roles`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roleIds: [] });
      expect(putEmptyRole.status).toBe(400);
    });

    it('debe rechazar asignación de áreas de laboratorio inexistentes/inactivas o usuarios inexistentes/inactivos en POST /api/lab/areas/:id/users', async () => {
      const activeUser = await createRawUser({
        username: `lab_act_${runId}`,
        email: `lab_act_${runId}@idi.org`,
        password: 'ValidPassword123!',
        roleIds: [bioanalistaRoleId],
        isActive: true,
      });
      const inactiveUser = await createRawUser({
        username: `lab_ina_${runId}`,
        email: `lab_ina_${runId}@idi.org`,
        password: 'ValidPassword123!',
        roleIds: [bioanalistaRoleId],
        isActive: false,
      });

      // Área inexistente -> 404
      const nonExistentArea = await request(app)
        .post('/api/lab/areas/999999/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userIds: [activeUser.id] });
      expect(nonExistentArea.status).toBe(404);

      // Área inactiva -> 400/409
      const inactiveAreaRes = await request(app)
        .post(`/api/lab/areas/${inactiveLabAreaId}/users`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userIds: [activeUser.id] });
      expect([400, 409]).toContain(inactiveAreaRes.status);

      // Usuario inexistente -> 400/404 controlado (nunca 500 ni P2003)
      const nonExistentUserRes = await request(app)
        .post(`/api/lab/areas/${activeLabAreaId}/users`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userIds: [999999] });
      expect([400, 404]).toContain(nonExistentUserRes.status);
      expect(nonExistentUserRes.body.status).not.toBe('FOREIGN_KEY_VIOLATION');

      // Usuario inactivo -> 400/409
      const inactiveUserRes = await request(app)
        .post(`/api/lab/areas/${activeLabAreaId}/users`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userIds: [inactiveUser.id] });
      expect([400, 409]).toContain(inactiveUserRes.status);
    });

    it('debe rechazar contraseñas vacías, de solo espacios, muy cortas, >72 chars o de tipo incorrecto', async () => {
      const pwdUser = await createRawUser({
        username: `pwd_val_${runId}`,
        email: `pwd_val_${runId}@idi.org`,
        password: 'InitialPassword123!',
        roleIds: [bioanalistaRoleId],
      });

      const invalidPasswords: unknown[] = [
        '',
        '        ', // 8 espacios
        '   1234   ', // menos de 8 caracteres útiles
        'short7!',
        'A'.repeat(73), // excede límite bcrypt 72 bytes
        12345678, // número
        { secret: '12345678' }, // objeto
      ];

      for (const badPwd of invalidPasswords) {
        const res = await request(app)
          .patch(`/api/users/${pwdUser.id}/reset-password`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ newPassword: badPwd });
        expect(res.status, `Falló con newPassword=${JSON.stringify(badPwd)}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      // También en POST /api/users con contraseña de solo espacios
      const createSpacePwd = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `spacepwd_${runId}`,
          email: `spacepwd_${runId}@idi.org`,
          password: '        ',
          fullName: 'Space Password',
          department: 'Lab',
          roleIds: [bioanalistaRoleId],
        });
      expect(createSpacePwd.status).toBe(400);
      expect(createSpacePwd.body.status).toBe('VALIDATION_ERROR');
    });

    it('debe invalidar sesiones/tokens activos en Redis al restablecer contraseña, cambiar roles o desactivar usuario', async () => {
      const sessionPassword = 'SessionPassword#123';
      const sessionUser = await createRawUser({
        username: `sess_user_${runId}`,
        email: `sess_user_${runId}@idi.org`,
        password: sessionPassword,
        roleIds: [bioanalistaRoleId],
      });

      // 1. Login inicial y verificar token activo
      const login1 = await request(app)
        .post('/api/auth/login')
        .send({ identifier: sessionUser.username, password: sessionPassword });
      expect(login1.status).toBe(200);
      const token1 = login1.body.data.token as string;

      const me1 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token1}`);
      expect(me1.status).toBe(200);

      // 2. Restablecer contraseña -> token1 debe quedar revocado (401)
      const newPassword = 'ResetPassword#456';
      const resetRes = await request(app)
        .patch(`/api/users/${sessionUser.id}/reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newPassword });
      expect(resetRes.status).toBe(200);

      const meAfterReset = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token1}`);
      expect(meAfterReset.status).toBe(401);

      // 3. Login con nueva contraseña debe funcionar
      const login2 = await request(app)
        .post('/api/auth/login')
        .send({ identifier: sessionUser.username, password: newPassword });
      expect(login2.status).toBe(200);
      const token2 = login2.body.data.token as string;

      // 4. Sincronizar roles -> token2 debe quedar revocado (401)
      const syncRes = await request(app)
        .put(`/api/users/${sessionUser.id}/roles`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roleIds: [comprasRoleId] });
      expect(syncRes.status).toBe(200);

      const meAfterRoleSync = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token2}`);
      expect(meAfterRoleSync.status).toBe(401);

      // 5. Login de nuevo y desactivar usuario -> token3 revocado (401) y login bloqueado (401)
      const login3 = await request(app)
        .post('/api/auth/login')
        .send({ identifier: sessionUser.username, password: newPassword });
      expect(login3.status).toBe(200);
      const token3 = login3.body.data.token as string;

      const deactRes = await request(app)
        .patch(`/api/users/${sessionUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });
      expect(deactRes.status).toBe(200);

      const meAfterDeact = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token3}`);
      expect(meAfterDeact.status).toBe(401);

      const loginAfterDeact = await request(app)
        .post('/api/auth/login')
        .send({ identifier: sessionUser.username, password: newPassword });
      expect(loginAfterDeact.status).toBe(401);
    });
  });

  // =========================================================================
  // 4. INTEGRIDAD REFERENCIAL Y POLÍTICA DE DESACTIVACIÓN
  // =========================================================================
  describe('4. Integridad referencial y política de solo desactivación', () => {
    it('debe mantener DELETE /api/users/:id deshabilitado (404) y permitir desactivar usuarios con registros históricos sin romper relaciones', async () => {
      const dept = await getOrCreateTestDepartment();
      const histUser = await createRawUser({
        username: `hist_user_${runId}`,
        email: `hist_user_${runId}@idi.org`,
        password: 'HistPassword123!',
        roleIds: [bioanalistaRoleId],
      });

      const reqRecord = await prisma.request.create({
        data: {
          requestNumber: `REQ-UADV-${runId}`,
          userId: histUser.id,
          departmentId: dept.id,
          status: 'PENDIENTE',
          priority: 'RUTINA',
          justification: 'Prueba adversarial de desactivación con historial',
          weeklyTokenCycle: '2026-W50',
        },
      });
      createdRequestIds.push(reqRecord.id);

      // DELETE no está expuesto
      const deleteRes = await request(app)
        .delete(`/api/users/${histUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(deleteRes.status).toBe(404);

      // Desactivación vía PATCH preserva el historial intacto
      const deactRes = await request(app)
        .patch(`/api/users/${histUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });
      expect(deactRes.status).toBe(200);
      expect(deactRes.body.data.isActive).toBe(false);

      const savedReq = await prisma.request.findUnique({
        where: { id: reqRecord.id },
      });
      expect(savedReq?.userId).toBe(histUser.id);
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA Y FUGA DE DATOS SENSIBLES
  // =========================================================================
  describe('5. Validación estricta y fuga de datos sensibles', () => {
    it('debe rechazar IDs malformados con 400 VALIDATION_ERROR en todos los endpoints con :id', async () => {
      const malformedIds = ['abc', '0', '-5', '1.5', '99999999999999'];

      for (const badId of malformedIds) {
        const getRes = await request(app)
          .get(`/api/users/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(getRes.status, `GET /api/users/${badId}`).toBe(400);
        expect(getRes.body.status).toBe('VALIDATION_ERROR');

        const patchRes = await request(app)
          .patch(`/api/users/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ fullName: 'Test' });
        expect(patchRes.status, `PATCH /api/users/${badId}`).toBe(400);
        expect(patchRes.body.status).toBe('VALIDATION_ERROR');

        const resetRes = await request(app)
          .patch(`/api/users/${badId}/reset-password`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ newPassword: 'ValidPassword123!' });
        expect(resetRes.status, `PATCH /api/users/${badId}/reset-password`).toBe(400);
        expect(resetRes.body.status).toBe('VALIDATION_ERROR');

        const rolesRes = await request(app)
          .put(`/api/users/${badId}/roles`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ roleIds: [bioanalistaRoleId] });
        expect(rolesRes.status, `PUT /api/users/${badId}/roles`).toBe(400);
        expect(rolesRes.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('debe devolver 404 NOT_FOUND para IDs inexistentes (nunca 400 ni 500 P2025)', async () => {
      const missingId = 999999;

      const responses = await Promise.all([
        request(app)
          .get(`/api/users/${missingId}`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .patch(`/api/users/${missingId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ fullName: 'Ghost' }),
        request(app)
          .patch(`/api/users/${missingId}/reset-password`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ newPassword: 'ValidPassword123!' }),
        request(app)
          .put(`/api/users/${missingId}/roles`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ roleIds: [bioanalistaRoleId] }),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(404);
        expect(res.body.status).toBe('NOT_FOUND');
      }
    });

    it('debe rechazar campos extra (.strict() en Zod) y valores whitespace-only en department/fullName/email', async () => {
      const strictTarget = await createRawUser({
        username: `strict_u_${runId}`,
        email: `strict_u_${runId}@idi.org`,
        password: 'ValidPassword123!',
        roleIds: [bioanalistaRoleId],
      });

      const postExtra = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `extra_${runId}`,
          email: `extra_${runId}@idi.org`,
          password: 'ValidPassword123!',
          fullName: 'Extra Field User',
          department: 'Lab',
          roleIds: [bioanalistaRoleId],
          isSuperAdmin: true,
        });
      if (postExtra.status === 201 && postExtra.body?.data?.id) {
        createdUserIds.push(postExtra.body.data.id);
      }
      expect(postExtra.status).toBe(400);
      expect(postExtra.body.status).toBe('VALIDATION_ERROR');

      const postBlankDept = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `blankdept_${runId}`,
          email: `blankdept_${runId}@idi.org`,
          password: 'ValidPassword123!',
          fullName: '   ',
          department: '   ',
          roleIds: [bioanalistaRoleId],
        });
      expect(postBlankDept.status).toBe(400);
      expect(postBlankDept.body.status).toBe('VALIDATION_ERROR');

      const patchExtra = await request(app)
        .patch(`/api/users/${strictTarget.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'Updated', passwordHash: 'hacked_hash' });
      expect(patchExtra.status).toBe(400);
      expect(patchExtra.body.status).toBe('VALIDATION_ERROR');

      const resetExtra = await request(app)
        .patch(`/api/users/${strictTarget.id}/reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newPassword: 'ValidPassword123!', forceAdmin: true });
      expect(resetExtra.status).toBe(400);
      expect(resetExtra.body.status).toBe('VALIDATION_ERROR');

      const rolesExtra = await request(app)
        .put(`/api/users/${strictTarget.id}/roles`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roleIds: [bioanalistaRoleId], extraProp: 'nope' });
      expect(rolesExtra.status).toBe(400);
      expect(rolesExtra.body.status).toBe('VALIDATION_ERROR');
    });

    it('nunca debe exponer passwordHash ni campos sensibles en GET, POST, PATCH ni PUT y debe devolver roles consistentemente', async () => {
      const createRes = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `safe_u_${runId}`,
          email: `safe_u_${runId}@idi.org`,
          password: 'SafePassword123!',
          fullName: 'Safe User',
          department: 'Calidad',
          roleIds: [bioanalistaRoleId],
        });
      expect(createRes.status).toBe(201);
      const userId = createRes.body.data.id as number;
      createdUserIds.push(userId);
      assertNoSensitiveFields(createRes.body);
      expect(Array.isArray(createRes.body.data.roles)).toBe(true);

      const getAllRes = await request(app)
        .get('/api/users')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(getAllRes.status).toBe(200);
      assertNoSensitiveFields(getAllRes.body);

      const getOneRes = await request(app)
        .get(`/api/users/${userId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(getOneRes.status).toBe(200);
      assertNoSensitiveFields(getOneRes.body);
      expect(Array.isArray(getOneRes.body.data.roles)).toBe(true);

      const patchRes = await request(app)
        .patch(`/api/users/${userId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'Safe User Updated' });
      expect(patchRes.status).toBe(200);
      assertNoSensitiveFields(patchRes.body);
      expect(Array.isArray(patchRes.body.data.roles)).toBe(true);

      const putRolesRes = await request(app)
        .put(`/api/users/${userId}/roles`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roleIds: [comprasRoleId] });
      expect(putRolesRes.status).toBe(200);
      assertNoSensitiveFields(putRolesRes.body);
      expect(Array.isArray(putRolesRes.body.data.roles)).toBe(true);
    });
  });
});
