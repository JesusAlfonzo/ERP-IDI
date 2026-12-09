---
title: Autenticación, Sesiones y Endurecimiento
description: Flujo JWT con revocación en Redis, logout real, cierre forzado, rate limiting y protección HTTP con Helmet.
sidebar_position: 1
tags: [seguridad, jwt, autenticacion, rate-limiting, helmet]
---

# Autenticación, Sesiones y Endurecimiento

La seguridad de ERP-IDI combina autenticación **JWT firmada con `jti` único**, **revocación inmediata en Redis**, **cierre de sesión en tiempo real vía Socket.IO**, **rate limiting** contra fuerza bruta y cabeceras HTTP con **Helmet**.

---

## Ciclo de Vida del Token JWT

1. **Inicio de sesión (`POST /api/auth/login`):**
   - Protegido por `loginRateLimiter` (`backend/src/middlewares/rate-limit.middleware.ts`): límite por IP (por defecto `10` intentos cada `15 minutos`), respaldado en Redis (`INCR` + `EXPIRE`) con fallback en memoria. Al excederlo responde `429 TOO_MANY_REQUESTS` con cabecera `Retry-After`.
   - Valida credenciales con `bcrypt.compare` y verifica `user.isActive === true`.
   - Emite un JWT con `id`, `username`, `email`, `department`, `roles` y un identificador único `jti` (`crypto.randomUUID()`).
2. **Validación por petición (`authenticateJWT`):**
   - Verifica firma y expiración del JWT.
   - Consulta `TokenRevocationService.isTokenRevoked(token, decoded)` en Redis:
     - Comprueba blacklist individual `auth:blacklist:<jti>`.
     - Comprueba revocación masiva `auth:user-revoked:<userId>` comparando `decoded.iat <= userRevokedAt`.
3. **Cierre de sesión (`POST /api/auth/logout`):**
   - El frontend (`AuthService.logout()`) invoca `POST /api/auth/logout`, desconecta el socket y limpia `localStorage` + cookie `erp_token`.
   - El backend agrega el `jti` a la blacklist de Redis con TTL igual a la vigencia restante del token.

---

## Revocación Automática y Cierre Forzado (`auth:force-logout`)

Cuando ocurre un evento sensible sobre una cuenta, el backend ejecuta **simultáneamente** `TokenRevocationService.revokeAllUserTokens(userId)` y `RealtimeService.forceLogoutUser(userId, reason)`:

| Evento | Servicio Origen | Efecto |
| :--- | :--- | :--- |
| Cambio de contraseña propio | `AuthService.changePassword` | Invalida sesiones previas + expulsa sockets |
| Restablecimiento de contraseña por admin | `UserService.resetPassword` | Invalida sesiones previas + expulsa sockets |
| Desactivación de cuenta (`isActive: false`) | `UserService.updateUser` | Bloqueo inmediato en API y navegador |
| Modificación o sincronización de roles | `UserService.updateUser` / `syncUserRoles` | Obliga a re-autenticar con los nuevos permisos |

---

## Endurecimiento HTTP y Observabilidad

- **Helmet:** Activo globalmente en `backend/src/app.ts` (`X-Content-Type-Options: nosniff`, `X-Frame-Options`, `X-DNS-Prefetch-Control`, etc.).
- **Compresión:** `compression()` comprime respuestas JSON/texto cuando el cliente acepta `gzip`.
- **Trazabilidad:** `pino-http` asigna un `X-Request-Id` a cada solicitud y registra método, ruta, código HTTP y tiempo de respuesta en formato JSON estructurado.
