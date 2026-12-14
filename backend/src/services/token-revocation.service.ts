import crypto from 'node:crypto';
import type { AuthUserPayload } from '../types/express.js';
import { CacheService } from './cache.service.js';

const DEFAULT_TOKEN_TTL_SEC = 60 * 60 * 24 * 365; // 365d
const USER_REVOCATION_TTL_SEC = 60 * 60 * 24 * 365;
const MAX_LOCAL_ENTRIES = 10_000;

// Fallback local en memoria para garantizar revocación incluso cuando Redis está offline
const localBlacklist = new Map<string, number>(); // tokenId -> expiresAtMs
const localUserRevokedAt = new Map<number, { revokedAtMs: number; expiresAtMs: number }>();

function normalizeRevokedAtMs(value: number): number {
  // Compatibilidad con claves legacy guardadas en segundos (< 1e12)
  return value < 1_000_000_000_000 ? value * 1000 : value;
}

function isIssuedBeforeRevocation(
  decoded: AuthUserPayload,
  revokedAtMs: number
): boolean {
  if (typeof decoded.iatMs === 'number') {
    return decoded.iatMs < revokedAtMs;
  }
  if (typeof decoded.iat === 'number') {
    return decoded.iat * 1000 <= revokedAtMs;
  }
  return false;
}

function pruneLocalMaps(nowMs: number): void {
  if (localBlacklist.size > MAX_LOCAL_ENTRIES) {
    for (const [key, exp] of localBlacklist.entries()) {
      if (exp <= nowMs) localBlacklist.delete(key);
    }
  }
  if (localUserRevokedAt.size > MAX_LOCAL_ENTRIES) {
    for (const [key, entry] of localUserRevokedAt.entries()) {
      if (entry.expiresAtMs <= nowMs) localUserRevokedAt.delete(key);
    }
  }
}

function getTokenIdentifier(token: string, decoded?: AuthUserPayload): string {
  if (decoded?.jti) {
    return decoded.jti;
  }
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getRemainingTtlSeconds(decoded?: AuthUserPayload): number {
  if (!decoded?.exp) {
    return DEFAULT_TOKEN_TTL_SEC;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const remaining = decoded.exp - nowSec;
  return remaining > 0 ? remaining : 60;
}

export class TokenRevocationService {
  /**
   * Revoca un token específico (por ejemplo, al hacer logout).
   */
  static async revokeToken(
    token: string,
    decoded?: AuthUserPayload
  ): Promise<boolean> {
    const tokenId = getTokenIdentifier(token, decoded);
    const ttl = getRemainingTtlSeconds(decoded);
    const nowMs = Date.now();
    pruneLocalMaps(nowMs);
    localBlacklist.set(tokenId, nowMs + ttl * 1000);

    const storedInRedis = await CacheService.set(
      `auth:blacklist:${tokenId}`,
      true,
      ttl
    );
    return storedInRedis || true;
  }

  /**
   * Revoca todos los tokens emitidos antes del instante actual para un usuario.
   * Útil al cambiar contraseña, desactivar cuenta o modificar roles.
   */
  static async revokeAllUserTokens(userId: number): Promise<boolean> {
    const nowMs = Date.now();
    pruneLocalMaps(nowMs);
    localUserRevokedAt.set(userId, {
      revokedAtMs: nowMs,
      expiresAtMs: nowMs + USER_REVOCATION_TTL_SEC * 1000,
    });

    const storedInRedis = await CacheService.set(
      `auth:user-revoked:${userId}`,
      nowMs,
      USER_REVOCATION_TTL_SEC
    );
    return storedInRedis || true;
  }

  /**
   * Verifica si el token fue revocado individualmente o a nivel de usuario.
   * Consulta Redis y también el registro local en memoria como respaldo ante caídas de Redis.
   */
  static async isTokenRevoked(
    token: string,
    decoded: AuthUserPayload
  ): Promise<boolean> {
    const tokenId = getTokenIdentifier(token, decoded);
    const nowMs = Date.now();

    const localExp = localBlacklist.get(tokenId);
    if (localExp !== undefined) {
      if (localExp > nowMs) {
        return true;
      }
      localBlacklist.delete(tokenId);
    }

    const localUserEntry = localUserRevokedAt.get(decoded.id);
    if (localUserEntry !== undefined) {
      if (localUserEntry.expiresAtMs <= nowMs) {
        localUserRevokedAt.delete(decoded.id);
      } else if (isIssuedBeforeRevocation(decoded, localUserEntry.revokedAtMs)) {
        return true;
      }
    }

    const [isBlacklisted, userRevokedAt] = await Promise.all([
      CacheService.get<boolean>(`auth:blacklist:${tokenId}`),
      CacheService.get<number>(`auth:user-revoked:${decoded.id}`),
    ]);

    if (isBlacklisted === true) {
      return true;
    }

    if (
      typeof userRevokedAt === 'number' &&
      isIssuedBeforeRevocation(decoded, normalizeRevokedAtMs(userRevokedAt))
    ) {
      return true;
    }

    return false;
  }

  /**
   * Limpia las revocaciones locales de un usuario (útil en tests).
   */
  static clearLocalRevocationsForUser(userId: number): void {
    localUserRevokedAt.delete(userId);
  }
}
