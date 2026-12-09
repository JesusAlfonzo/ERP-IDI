---
name: erp-redis-bullmq
description: >-
  Use this skill when adding Redis caching, cache invalidation, rate limiting,
  JWT revocation, or BullMQ background/scheduled jobs in ERP-IDI. Ensures
  explicit TTLs, automatic fallback when Redis is offline, and BullMQ safety.
---

# ERP-IDI Redis & BullMQ Workflow

Use this runbook whenever extending caching, rate limits, or background queues in `backend/src/`.

## Core Constraints

- **Mandatory TTLs:** Redis runs with `--maxmemory-policy noeviction` (required by BullMQ). Every cache or blacklist key MUST set a finite TTL in seconds.
- **Automatic Fallback:** Never assume Redis is reachable. Always use `CacheService` (`backend/src/services/cache.service.ts`) and `isRedisReady()` (`backend/src/config/redis.ts`) so the backend degrades cleanly to PostgreSQL/memory when Redis is down.
- **No `KEYS *`:** Always use `CacheService.delByPattern(pattern)` (which uses `SCAN`) for wildcard invalidation.

## Adding Cache-Aside to a Service

1. Pick a namespaced key without the `erp:` prefix (added automatically by `CacheService`), e.g. `catalog:suppliers` or `dashboard:metrics:u:${userId}`.
2. Wrap reads with `CacheService.getOrSet(key, ttlSeconds, fetcher)`.
3. Invalidate keys immediately after `create`, `update`, or `delete` operations (`CacheService.del(...)`).
4. If multiple services mutate the same entity (e.g., `CatalogService` and `InventoryMasterService`), invalidate shared keys in **all** mutating services.

## Adding a BullMQ Queue or Scheduled Job

1. Create or update the queue file in `backend/src/queues/<name>.queue.ts`.
2. Use `getBullMQConnectionOptions()` from `../config/redis.js` (provides `maxRetriesPerRequest: null`).
3. For scheduled/cron jobs, register via `queue.upsertJobScheduler(...)` in `backend/src/queues/scheduler.queue.ts`.
4. Provide a fallback execution path (or direct service call) when `!isRedisReady()`.
5. Start the worker inside the `initRedis().then(...)` block in `backend/src/server.ts` and close it in `shutdown()`.

## Verification

1. `pnpm --filter backend build`
2. `pnpm --filter backend test tests/redis-integration.test.ts tests/platform-optimization.test.ts`
