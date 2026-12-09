import crypto from 'node:crypto';
import type { AuthUserPayload } from '../types/express.js';
import { CacheService } from './cache.service.js';

const DEFAULT_TOKEN_TTL_SEC = 60 * 60 * 24 * 365; // 365d
const USER_REVOCATION_TTL_SEC = 60 * 60 * 24 * 365;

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
    return CacheService.set(`auth:blacklist:${tokenId}`, true, ttl);
  }

  /**
   * Revoca todos los tokens emitidos antes del instante actual para un usuario.
   * Útil al cambiar contraseña, desactivar cuenta o modificar roles.
   */
  static async revokeAllUserTokens(userId: number): Promise<boolean> {
    const revokedAtSec = Math.floor(Date.now() / 1000);
    return CacheService.set(
      `auth:user-revoked:${userId}`,
      revokedAtSec,
      USER_REVOCATION_TTL_SEC
    );
  }

  /**
   * Verifica si el token fue revocado individualmente o a nivel de usuario.
   * Si Redis no está disponible, hace fallback silencioso retornando false.
   */
  static async isTokenRevoked(
    token: string,
    decoded: AuthUserPayload
  ): Promise<boolean> {
    const tokenId = getTokenIdentifier(token, decoded);

    const [isBlacklisted, userRevokedAt] = await Promise.all([
      CacheService.get<boolean>(`auth:blacklist:${tokenId}`),
      CacheService.get<number>(`auth:user-revoked:${decoded.id}`),
    ]);

    if (isBlacklisted === true) {
      return true;
    }

    if (
      typeof userRevokedAt === 'number' &&
      typeof decoded.iat === 'number' &&
      decoded.iat <= userRevokedAt
    ) {
      return true;
    }

    return false;
  }
}
