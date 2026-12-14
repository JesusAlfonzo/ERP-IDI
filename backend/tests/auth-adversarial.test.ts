import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { ENV } from '../src/config/env.js';
import { CacheService } from '../src/services/cache.service.js';
import { closeRedis, initRedis } from '../src/config/redis.js';
import { clearMemoryRateLimits } from '../src/middlewares/rate-limit.middleware.js';
import { TokenRevocationService } from '../src/services/token-revocation.service.js';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function toBase64Url(input: object | string): string {
  const str = typeof input === 'string' ? input : JSON.stringify(input);
  return Buffer.from(str)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

describe('Adversarial Security Suite: /api/auth', () => {
  const runId = Date.now();
  const createdUserIds: number[] = [];

  const activePassword = 'InitialPassword#2026';
  const activeUsername = `auth_adv_active_${runId}`;
  const activeEmail = `auth_adv_active_${runId}@idi.ucv.ve`;
  let activeUserId = 0;

  const inactivePassword = 'InactivePassword#2026';
  const inactiveUsername = `auth_adv_inactive_${runId}`;
  const inactiveEmail = `auth_adv_inactive_${runId}@idi.ucv.ve`;

  const deactivatePassword = 'DeactivatePass#2026';
  const deactivateUsername = `auth_adv_deact_${runId}`;
  const deactivateEmail = `auth_adv_deact_${runId}@idi.ucv.ve`;
  let deactivateUserId = 0;

  const deletePassword = 'DeletePass#2026';
  const deleteUsername = `auth_adv_del_${runId}`;
  const deleteEmail = `auth_adv_del_${runId}@idi.ucv.ve`;
  let deleteUserId = 0;

  const pwdPolicyPassword = 'PolicyPassword#2026';
  const pwdPolicyUsername = `auth_adv_pwd_${runId}`;
  const pwdPolicyEmail = `auth_adv_pwd_${runId}@idi.ucv.ve`;
  let pwdPolicyUserId = 0;

  const racePassword = 'RacePassword#2026';
  const raceUsername = `auth_adv_race_${runId}`;
  const raceEmail = `auth_adv_race_${runId}@idi.ucv.ve`;
  let raceUserId = 0;

  async function createTestUser(params: {
    username: string;
    email: string;
    password: string;
    isActive?: boolean;
  }) {
    const passwordHash = await bcrypt.hash(params.password, 10);
    const user = await prisma.user.create({
      data: {
        username: params.username,
        email: params.email,
        passwordHash,
        fullName: `Test ${params.username}`,
        department: 'Seguridad',
        isActive: params.isActive ?? true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  beforeAll(async () => {
    await initRedis();

    const active = await createTestUser({
      username: activeUsername,
      email: activeEmail,
      password: activePassword,
      isActive: true,
    });
    activeUserId = active.id;

    await createTestUser({
      username: inactiveUsername,
      email: inactiveEmail,
      password: inactivePassword,
      isActive: false,
    });

    const deact = await createTestUser({
      username: deactivateUsername,
      email: deactivateEmail,
      password: deactivatePassword,
      isActive: true,
    });
    deactivateUserId = deact.id;

    const del = await createTestUser({
      username: deleteUsername,
      email: deleteEmail,
      password: deletePassword,
      isActive: true,
    });
    deleteUserId = del.id;

    const pwd = await createTestUser({
      username: pwdPolicyUsername,
      email: pwdPolicyEmail,
      password: pwdPolicyPassword,
      isActive: true,
    });
    pwdPolicyUserId = pwd.id;

    const race = await createTestUser({
      username: raceUsername,
      email: raceEmail,
      password: racePassword,
      isActive: true,
    });
    raceUserId = race.id;
  });

  afterAll(async () => {
    clearMemoryRateLimits();
    await CacheService.delByPattern('ratelimit:login:*');

    for (const userId of createdUserIds) {
      TokenRevocationService.clearLocalRevocationsForUser(userId);
      await CacheService.del(`auth:user-revoked:${userId}`);
    }

    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }

    await closeRedis();
  });

  // =========================================================================
  // 1. RATE LIMITING Y FUERZA BRUTA (POST /api/auth/login)
  // =========================================================================
  describe('1. Rate limiting y fuerza bruta (POST /api/auth/login)', () => {
    const prevRateLimitFlag = process.env.ENABLE_RATE_LIMIT_IN_TEST;
    const maxAttempts = ENV.RATE_LIMIT_LOGIN_MAX;

    beforeEach(async () => {
      process.env.ENABLE_RATE_LIMIT_IN_TEST = 'true';
      clearMemoryRateLimits();
      await CacheService.delByPattern('ratelimit:login:*');
    });

    afterEach(async () => {
      if (prevRateLimitFlag === undefined) {
        delete process.env.ENABLE_RATE_LIMIT_IN_TEST;
      } else {
        process.env.ENABLE_RATE_LIMIT_IN_TEST = prevRateLimitFlag;
      }
      clearMemoryRateLimits();
      await CacheService.delByPattern('ratelimit:login:*');
    });

    it('1.1 Debe devolver 429 TOO_MANY_REQUESTS con cabecera Retry-After al exceder el límite de intentos fallidos', async () => {
      for (let i = 0; i < maxAttempts; i++) {
        const res = await request(app)
          .post('/api/auth/login')
          .send({ identifier: activeUsername, password: 'WrongPassword!123' });
        expect(res.status).toBe(401);
      }

      const blocked = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: 'WrongPassword!123' });

      expect(blocked.status).toBe(429);
      expect(blocked.body.status).toBe('TOO_MANY_REQUESTS');
      expect(blocked.headers['retry-after']).toBeDefined();
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
    });

    it('1.2 No debe permitir bypass del rate limit manipulando la cabecera X-Forwarded-For', async () => {
      for (let i = 0; i < maxAttempts; i++) {
        const res = await request(app)
          .post('/api/auth/login')
          .set('X-Forwarded-For', `203.0.113.${(i % 200) + 1}`)
          .send({ identifier: activeUsername, password: 'WrongPassword!123' });
        expect(res.status).toBe(401);
      }

      const spoofedAttempt = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '198.51.100.99')
        .send({ identifier: activeUsername, password: 'WrongPassword!123' });

      expect(spoofedAttempt.status).toBe(429);
      expect(spoofedAttempt.body.status).toBe('TOO_MANY_REQUESTS');
      expect(spoofedAttempt.headers['retry-after']).toBeDefined();
    });

    it('1.3 No debe permitir bypass variando mayúsculas/espacios en el identificador', async () => {
      const variants = [
        activeUsername,
        activeUsername.toUpperCase(),
        `  ${activeUsername}  `,
        `  ${activeUsername.toUpperCase()} `,
      ];

      for (let i = 0; i < maxAttempts; i++) {
        const identifier = variants[i % variants.length]!;
        const res = await request(app)
          .post('/api/auth/login')
          .set('X-Forwarded-For', `192.0.2.${i + 1}`)
          .send({ identifier, password: 'WrongPassword!123' });
        expect(res.status).toBe(401);
      }

      const blocked = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '192.0.2.250')
        .send({ identifier: `  ${activeUsername} `, password: activePassword });

      expect(blocked.status).toBe(429);
      expect(blocked.body.status).toBe('TOO_MANY_REQUESTS');
    });

    it('1.4 Debe permitir login si acierta justo antes del límite, pero rechazar con 429 si acierta después del bloqueo', async () => {
      // maxAttempts - 1 fallos
      for (let i = 0; i < maxAttempts - 1; i++) {
        const res = await request(app)
          .post('/api/auth/login')
          .send({ identifier: activeUsername, password: 'WrongPassword!123' });
        expect(res.status).toBe(401);
      }

      // Intento #maxAttempts con contraseña correcta -> debe pasar (200)
      const justBeforeLimit = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      expect(justBeforeLimit.status).toBe(200);
      expect(justBeforeLimit.body.status).toBe('SUCCESS');

      // Intento #(maxAttempts + 1) con contraseña correcta -> ya excedió el límite (429)
      const afterLimit = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      expect(afterLimit.status).toBe(429);
      expect(afterLimit.body.status).toBe('TOO_MANY_REQUESTS');
      expect(afterLimit.headers['retry-after']).toBeDefined();
    });
  });

  // =========================================================================
  // 2. CICLO DE VIDA Y REVOCACIÓN DE TOKENS (POST /logout, GET /me)
  // =========================================================================
  describe('2. Ciclo de vida y revocación de tokens en Redis (POST /logout, GET /me)', () => {
    it('2.1 Debe rechazar con 401 cualquier reutilización de un JWT después de POST /logout', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      expect(loginRes.status).toBe(200);
      const token = loginRes.body.data.token as string;

      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${token}`);
      expect(logoutRes.status).toBe(200);

      const meAfterLogout = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meAfterLogout.status).toBe(401);
      expect(meAfterLogout.body.status).toBe('UNAUTHORIZED');

      const secondLogout = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${token}`);
      expect(secondLogout.status).toBe(401);
    });

    it('2.2 Debe rechazar con 401 un token JWT expirado', async () => {
      const expiredToken = jwt.sign(
        {
          id: activeUserId,
          username: activeUsername,
          email: activeEmail,
          roles: [],
        },
        JWT_SECRET,
        { expiresIn: '-10s' }
      );

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(res.status).toBe(401);
      expect(res.body.status).toBe('UNAUTHORIZED');
    });

    it('2.3 Debe rechazar con 401 un token con firma manipulada o secreto distinto', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      const validToken = loginRes.body.data.token as string;

      // Manipular el payload sin recalcular firma
      const [header, , signature] = validToken.split('.');
      const forgedPayload = toBase64Url({
        id: 1,
        username: 'admin',
        email: 'admin@idi.ucv.ve',
        roles: ['ADMINISTRADOR'],
      });
      const tamperedToken = `${header}.${forgedPayload}.${signature}`;

      const resTampered = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tamperedToken}`);
      expect(resTampered.status).toBe(401);

      const wrongSecretToken = jwt.sign(
        { id: activeUserId, username: activeUsername, email: activeEmail, roles: [] },
        'totally_wrong_secret_key',
        { expiresIn: '1h' }
      );
      const resWrongSecret = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${wrongSecretToken}`);
      expect(resWrongSecret.status).toBe(401);
    });

    it('2.4 Debe rechazar con 401 un token con algoritmo "none"', async () => {
      const header = toBase64Url({ alg: 'none', typ: 'JWT' });
      const payload = toBase64Url({
        id: activeUserId,
        username: activeUsername,
        email: activeEmail,
        roles: ['ADMINISTRADOR'],
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      const algNoneToken = `${header}.${payload}.`;

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${algNoneToken}`);
      expect(res.status).toBe(401);
      expect(res.body.status).toBe('UNAUTHORIZED');
    });

    it('2.5 Debe rechazar con 401 todas las variantes malformadas de la cabecera Authorization', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      const validToken = loginRes.body.data.token as string;

      const cases: Array<{ name: string; header?: string }> = [
        { name: 'sin cabecera', header: undefined },
        { name: 'vacía', header: '' },
        { name: 'solo Bearer con espacio', header: 'Bearer ' },
        { name: 'sin prefijo Bearer', header: validToken },
        { name: 'prefijo Basic', header: `Basic ${validToken}` },
        { name: 'con segmentos extra tras el token', header: `Bearer ${validToken} extra-segment` },
      ];

      for (const c of cases) {
        const req = request(app).get('/api/auth/me');
        if (c.header !== undefined) {
          req.set('Authorization', c.header);
        }
        const res = await req;
        expect(res.status, `Caso malformado: ${c.name}`).toBe(401);
        expect(res.body.status).toBe('UNAUTHORIZED');
      }
    });

    it('2.6 Debe rechazar con 401 el acceso de un usuario desactivado en BD mientras su JWT aún no expira', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: deactivateUsername, password: deactivatePassword });
      expect(loginRes.status).toBe(200);
      const token = loginRes.body.data.token as string;

      // Desactivación directa en BD (sin pasar por UserService ni Redis)
      await prisma.user.update({
        where: { id: deactivateUserId },
        data: { isActive: false },
      });

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meRes.status).toBe(401);
      expect(meRes.body.status).toBe('UNAUTHORIZED');
    });

    it('2.7 Debe rechazar con 401 el acceso de un usuario eliminado en BD mientras su JWT aún no expira', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: deleteUsername, password: deletePassword });
      expect(loginRes.status).toBe(200);
      const token = loginRes.body.data.token as string;

      await prisma.user.delete({ where: { id: deleteUserId } });

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meRes.status).toBe(401);
      expect(meRes.body.status).toBe('UNAUTHORIZED');
    });
  });

  // =========================================================================
  // 3. CAMBIO DE CONTRASEÑA (PATCH /api/auth/change-password)
  // =========================================================================
  describe('3. Cambio de contraseña (PATCH /api/auth/change-password)', () => {
    it('3.1 Debe rechazar si la contraseña actual es incorrecta sin revocar la sesión', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: pwdPolicyUsername, password: pwdPolicyPassword });
      const token = loginRes.body.data.token as string;

      const res = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: 'WrongCurrentPassword#1',
          newPassword: 'ValidNewPassword#2026',
        });

      expect([400, 401]).toContain(res.status);

      // El token debe seguir activo porque el cambio falló
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meRes.status).toBe(200);
    });

    it('3.2 Debe rechazar si la nueva contraseña es igual a la actual', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: pwdPolicyUsername, password: pwdPolicyPassword });
      const token = loginRes.body.data.token as string;

      const res = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: pwdPolicyPassword,
          newPassword: pwdPolicyPassword,
        });

      expect(res.status).toBe(400);
    });

    it('3.3 Debe rechazar con 400 VALIDATION_ERROR una contraseña por debajo de la política mínima (< 8 caracteres)', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: pwdPolicyUsername, password: pwdPolicyPassword });
      const token = loginRes.body.data.token as string;

      const res = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: pwdPolicyPassword,
          newPassword: 'Ab12345',
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('3.4 Debe rechazar con 400 VALIDATION_ERROR una contraseña compuesta solo por espacios', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: pwdPolicyUsername, password: pwdPolicyPassword });
      const token = loginRes.body.data.token as string;

      const res = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: pwdPolicyPassword,
          newPassword: '            ',
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('3.5 Debe rechazar con 400 VALIDATION_ERROR una contraseña gigante (prevención truncamiento/DoS bcrypt)', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: pwdPolicyUsername, password: pwdPolicyPassword });
      const token = loginRes.body.data.token as string;

      const res = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: pwdPolicyPassword,
          newPassword: 'A'.repeat(1000),
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('3.6 Debe invalidar todos los tokens previos del usuario al cambiar la contraseña exitosamente', async () => {
      const loginA = await request(app)
        .post('/api/auth/login')
        .send({ identifier: pwdPolicyUsername, password: pwdPolicyPassword });
      const loginB = await request(app)
        .post('/api/auth/login')
        .send({ identifier: pwdPolicyUsername, password: pwdPolicyPassword });

      const tokenA = loginA.body.data.token as string;
      const tokenB = loginB.body.data.token as string;

      const nextPassword = 'RotatedPassword#2026!';
      const changeRes = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          currentPassword: pwdPolicyPassword,
          newPassword: nextPassword,
        });
      expect(changeRes.status).toBe(200);

      const meA = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokenA}`);
      const meB = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokenB}`);

      expect(meA.status).toBe(401);
      expect(meB.status).toBe(401);

      // Restaurar contraseña para no afectar pruebas posteriores si se reordenan
      const hashBack = await bcrypt.hash(pwdPolicyPassword, 10);
      await prisma.user.update({
        where: { id: pwdPolicyUserId },
        data: { passwordHash: hashBack },
      });
    });

    it('3.7 Concurrencia Promise.all y login inmediato tras cambio de contraseña (ventana del mismo segundo)', async () => {
      const loginInit = await request(app)
        .post('/api/auth/login')
        .send({ identifier: raceUsername, password: racePassword });
      expect(loginInit.status).toBe(200);
      const oldToken = loginInit.body.data.token as string;

      const newRacePassword = 'NewRacePassword#2026!';

      // Ejecutar en paralelo cambio de contraseña y múltiples logins
      const [changeRes, loginOldConcurrent, loginNewConcurrent] = await Promise.all([
        request(app)
          .patch('/api/auth/change-password')
          .set('Authorization', `Bearer ${oldToken}`)
          .send({
            currentPassword: racePassword,
            newPassword: newRacePassword,
          }),
        request(app)
          .post('/api/auth/login')
          .send({ identifier: raceUsername, password: racePassword }),
        request(app)
          .post('/api/auth/login')
          .send({ identifier: raceUsername, password: newRacePassword }),
      ]);

      expect(changeRes.status).toBe(200);
      expect(loginOldConcurrent.status).not.toBe(500);
      expect(loginNewConcurrent.status).not.toBe(500);

      // Login inmediatamente después del cambio (dentro del mismo segundo)
      const postChangeLogin = await request(app)
        .post('/api/auth/login')
        .send({ identifier: raceUsername, password: newRacePassword });
      expect(postChangeLogin.status).toBe(200);

      const freshToken = postChangeLogin.body.data.token as string;
      const meWithFreshToken = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${freshToken}`);

      // El token recién emitido tras el cambio de contraseña NO debe quedar falsamente revocado
      expect(meWithFreshToken.status).toBe(200);
      expect(meWithFreshToken.body.data.id).toBe(raceUserId);
    });
  });

  // =========================================================================
  // 4. PREVENCIÓN DE ENUMERACIÓN Y FUGA DE DATOS
  // =========================================================================
  describe('4. Prevención de enumeración y fuga de datos', () => {
    it('4.1 POST /login debe devolver exactamente el mismo código y mensaje genérico para usuario inexistente, contraseña inválida y usuario deshabilitado', async () => {
      const nonExistent = await request(app)
        .post('/api/auth/login')
        .send({ identifier: `no_existe_${runId}`, password: 'AnyPassword#123' });

      const wrongPass = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: 'WrongPassword#123' });

      const inactiveWrongPass = await request(app)
        .post('/api/auth/login')
        .send({ identifier: inactiveUsername, password: 'WrongPassword#123' });

      const inactiveRightPass = await request(app)
        .post('/api/auth/login')
        .send({ identifier: inactiveUsername, password: inactivePassword });

      expect(nonExistent.status).toBe(401);
      expect(wrongPass.status).toBe(401);
      expect(inactiveWrongPass.status).toBe(401);
      expect(inactiveRightPass.status).toBe(401);

      expect(wrongPass.body.status).toBe(nonExistent.body.status);
      expect(wrongPass.body.message).toBe(nonExistent.body.message);

      expect(inactiveWrongPass.body.status).toBe(nonExistent.body.status);
      expect(inactiveWrongPass.body.message).toBe(nonExistent.body.message);

      expect(inactiveRightPass.body.status).toBe(nonExistent.body.status);
      expect(inactiveRightPass.body.message).toBe(nonExistent.body.message);
    });

    it('4.2 Ningún endpoint ni error debe exponer passwordHash ni trazas internas de Prisma/Redis', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      expect(loginRes.status).toBe(200);
      expect(JSON.stringify(loginRes.body)).not.toContain('passwordHash');
      expect(loginRes.body.data.user.passwordHash).toBeUndefined();

      const token = loginRes.body.data.token as string;
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meRes.status).toBe(200);
      expect(JSON.stringify(meRes.body)).not.toContain('passwordHash');
      expect(meRes.body.data.passwordHash).toBeUndefined();

      // Intentar provocar fuga de traza Prisma enviando un objeto en identifier
      const prismaProbe = await request(app)
        .post('/api/auth/login')
        .send({ identifier: { not: 'admin' }, password: 'Password123!' });

      const probeBody = JSON.stringify(prismaProbe.body);
      expect(probeBody).not.toMatch(/prisma|findFirst|passwordHash|Invalid `|invocation/i);
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA (.strict() EN ZOD)
  // =========================================================================
  describe('5. Validación estricta (.strict() en Zod)', () => {
    it('5.1 Debe rechazar payloads vacíos con 400 VALIDATION_ERROR en POST /login y PATCH /change-password', async () => {
      const loginEmpty = await request(app).post('/api/auth/login').send({});
      expect(loginEmpty.status).toBe(400);
      expect(loginEmpty.body.status).toBe('VALIDATION_ERROR');
      expect(Array.isArray(loginEmpty.body.errors)).toBe(true);

      const loginValid = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      const token = loginValid.body.data.token as string;

      const changeEmpty = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(changeEmpty.status).toBe(400);
      expect(changeEmpty.body.status).toBe('VALIDATION_ERROR');
      expect(Array.isArray(changeEmpty.body.errors)).toBe(true);
    });

    it('5.2 Debe rechazar tipos invertidos (objeto/array/número/booleano) con 400 VALIDATION_ERROR', async () => {
      const badLogins = [
        { identifier: { gt: '' }, password: 'Password123!' },
        { identifier: activeUsername, password: ['Password123!'] },
        { identifier: 12345, password: true },
      ];

      for (const payload of badLogins) {
        const res = await request(app).post('/api/auth/login').send(payload);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      const loginValid = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      const token = loginValid.body.data.token as string;

      const badChanges = [
        { currentPassword: { a: 1 }, newPassword: 'ValidNewPass#2026' },
        { currentPassword: activePassword, newPassword: ['ValidNewPass#2026'] },
        { currentPassword: 12345678, newPassword: 87654321 },
      ];

      for (const payload of badChanges) {
        const res = await request(app)
          .patch('/api/auth/change-password')
          .set('Authorization', `Bearer ${token}`)
          .send(payload);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('5.3 Debe rechazar campos extra no permitidos (role, isActive, id) con 400 VALIDATION_ERROR', async () => {
      const loginExtra = await request(app).post('/api/auth/login').send({
        identifier: activeUsername,
        password: activePassword,
        role: 'ADMINISTRADOR',
        isActive: true,
      });
      expect(loginExtra.status).toBe(400);
      expect(loginExtra.body.status).toBe('VALIDATION_ERROR');

      const loginValid = await request(app)
        .post('/api/auth/login')
        .send({ identifier: activeUsername, password: activePassword });
      const token = loginValid.body.data.token as string;

      const changeExtra = await request(app)
        .patch('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: activePassword,
          newPassword: 'AnotherValidPass#2026',
          role: 'ADMINISTRADOR',
          isActive: false,
        });
      expect(changeExtra.status).toBe(400);
      expect(changeExtra.body.status).toBe('VALIDATION_ERROR');
    });
  });
});
