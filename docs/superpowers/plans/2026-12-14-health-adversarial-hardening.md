# `/api/health` Adversarial Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:test-driven-development and superpowers:systematic-debugging. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden `GET /api/health` against dependency failures, hangs/timeouts, sensitive information disclosure, concurrency bursts, and disallowed HTTP methods/subroutes without breaking existing health contracts.

**Architecture:** Preserve the existing layered structure (`health.routes.ts` -> `health.controller.ts` -> `health.service.ts` + `config/redis.ts` + `config/socket.ts`). Add bounded timeouts with cleaned-up timers, parallel dependency probing, isolated `try/catch` around every probe, `Cache-Control: no-store`, structured Pino logging (no raw `console.error`), and clean JSON `405`/`404` responses on `/api/health`.

**Tech Stack:** Express 5, TypeScript (ESM), Prisma ORM, ioredis, Socket.IO, Pino, Vitest, Supertest.

## Global Constraints

- Preserve existing `GET /api/health` contract (`200` when `database === 'CONNECTED'` with `status: 'OK'`, `503` with `status: 'DEGRADED'` otherwise; `redis` in `['CONNECTED', 'DISCONNECTED', 'DISABLED']`; `websocket: { status: 'ACTIVE' | 'INACTIVE', connections, adapter: 'redis' | 'memory' }`).
- Keep only `GET /api/health` (no `/live` or `/ready` subroutes).
- Disallowed methods (`POST`, `PUT`, `PATCH`, `DELETE`) on `/api/health` return `405 METHOD_NOT_ALLOWED` JSON with `Allow: GET, HEAD`.
- Unknown subroutes under `/api/health/*` return `404 NOT_FOUND` JSON.
- No sensitive info (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, credentials, stack traces, internal paths/versions) in healthy or degraded responses.

---

### Task 1: Adversarial Test Suite (TDD Red Phase)

**Files:**
- Create: `backend/tests/health-adversarial.test.ts`

- [ ] **Step 1:** Write tests covering all 4 adversarial areas (T1.1–T1.4, T2.1–T2.3, T3.1–T3.2, T4.1–T4.4).
- [ ] **Step 2:** Run `pnpm --filter backend test tests/health-adversarial.test.ts` and verify expected Red failures before touching production code.

### Task 2: Minimal Hardening Fixes (TDD Green Phase)

**Files:**
- Modify: `backend/src/services/health.service.ts`
- Modify: `backend/src/controllers/health.controller.ts`
- Modify: `backend/src/routes/health.routes.ts`
- Modify: `backend/src/config/redis.ts`
- Modify: `backend/src/config/socket.ts`

- [ ] **Step 1:** Add bounded timeout + timer cleanup to PostgreSQL check and `pingRedis()`, execute DB and Redis checks in parallel, isolate `pingRedis()` and `getSocketStats()` in `try/catch`, replace `console.error` with Pino `logger.error`.
- [ ] **Step 2:** Harden `getSocketStats()` against missing `engine` during teardown.
- [ ] **Step 3:** Add `Cache-Control: no-store` in `health.controller.ts` and clean JSON `405 METHOD_NOT_ALLOWED` (`Allow: GET, HEAD`) + `404 NOT_FOUND` in `health.routes.ts`.
- [ ] **Step 4:** Re-run `tests/health-adversarial.test.ts`, existing health integration tests, and `pnpm --filter backend build`.
