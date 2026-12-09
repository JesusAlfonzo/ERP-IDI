---
name: erp-testing-vitest
description: >-
  Use this skill when writing or running backend unit/integration tests in
  ERP-IDI with Vitest, Supertest, and Socket.IO Client. Covers auth token
  helpers, rate-limit behavior in tests, and avoiding PostgreSQL collisions.
---

# ERP-IDI Backend Testing Workflow (Vitest + Supertest)

Use this runbook when writing or debugging backend tests in `backend/tests/`.

## Test Helpers (`backend/tests/setup.ts`)

- `getAdminAuthToken()`: returns a valid JWT for `ADMINISTRADOR` (`id: 1`).
- `getAuthTokenForRoles(roles: string[])`: returns a valid JWT with `id: 99` and the specified roles array (note: `id` is fixed at `99`).
- `getOrCreateTestDepartment()`: ensures a `DEP-TEST` department exists in PostgreSQL.

## Environment Behaviors in Tests

- `pino` logger is automatically set to `level: 'silent'` when `VITEST` or `NODE_ENV=test` is set.
- `loginRateLimiter` is skipped by default in tests unless `ENABLE_RATE_LIMIT_IN_TEST=true` is set, or you test `createRateLimiter(...)` on an isolated Express instance.
- `CacheService` and `export.queue.ts` work both with Redis running and in automatic fallback mode. Always clean up Redis/Socket/BullMQ resources in `afterAll` (`closeRedis()`, `stopExportQueue()`, `closeSocketServer()`).

## Running Tests Safely

- Targeted suite (fast):
  ```powershell
  pnpm --filter backend test tests/<suite>.test.ts
  ```
- Multiple suites sharing PostgreSQL (avoid cross-file FK collisions):
  ```powershell
  pnpm --filter backend test --fileParallelism=false
  ```

## Verification Checklist

1. Test both happy paths and RBAC rejections (`401` unauthenticated, `403` wrong role, `400` invalid payload).
2. Confirm `pnpm --filter backend build` passes with zero TypeScript errors.
3. Confirm all targeted tests exit cleanly without hanging handles.
