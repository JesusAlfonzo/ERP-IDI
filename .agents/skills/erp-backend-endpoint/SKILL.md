---
name: erp-backend-endpoint
description: >-
  Use this skill when creating or modifying REST endpoints, controllers, services,
  or routes in the ERP-IDI Express 5 backend. Enforces layered architecture, RBAC,
  BigInt serialization, Zod validation, cache invalidation, and real-time events.
---

# ERP-IDI Backend Endpoint Workflow

Follow this procedure whenever adding or updating a backend feature in `backend/src/`.

## Architecture Layers

1. **Schema (`backend/src/schemas/<domain>.schema.ts`)** *(when payload validation is needed)*:
   - Define Zod schemas and attach via `validate.middleware.ts`.
2. **Service (`backend/src/services/<domain>.service.ts`)**:
   - Use static methods on a `<Domain>Service` class.
   - Import Prisma from `../config/prisma.js` (note `.js` ESM extension required by TypeScript `NodeNext`/ESM).
   - Wrap multi-step inventory, lab, or financial writes in `prisma.$transaction`.
   - Use `CacheService.getOrSet` for read-heavy catalogs/configs and invalidate on writes (`CacheService.del` / `DashboardService.invalidateCache()`).
   - Emit real-time updates via `RealtimeService` when domain state changes affect other users.
3. **Controller (`backend/src/controllers/<domain>.controller.ts`)**:
   - Return standardized envelope: `{ status: 'SUCCESS', data: serializeBigInt(result) }`.
   - Always serialize Prisma `BigInt` fields with `serializeBigInt` from `../utils/serializer.js`.
   - Forward unexpected errors to `next(error)` so `error.middleware.ts` handles them.
4. **Route (`backend/src/routes/<domain>.routes.ts`)**:
   - Protect routes with `authenticateJWT` (`../middlewares/auth.middleware.js`).
   - Enforce RBAC with `requireRoles([...])` (`../middlewares/role.middleware.js`).
   - Register the router in `backend/src/app.ts` under `/api/<prefix>`.

## Rules & Conventions

- Always use `.js` extensions in relative TypeScript imports (`import { prisma } from '../config/prisma.js'`).
- Never bypass `authenticateJWT` or `requireRoles` on operational routes.
- Never log sensitive tokens or password hashes; use `logger` from `../config/logger.js` instead of `console.log`.

## Verification

1. Build TypeScript: `pnpm --filter backend build`
2. Run relevant Vitest integration tests: `pnpm --filter backend test tests/<suite>.test.ts`
