# Design: Adversarial Hardening of `/api/purchase-requisitions`

**Date:** 2026-12-14
**Status:** Approved

## Intent & Why
Harden the `/api/purchase-requisitions` backend module (CRUD, status transitions, and conversion to Purchase Orders via `/api/orders`) against real-world edge cases, malformed inputs, state machine bypasses, and concurrency race conditions, backed by an adversarial Vitest + Supertest integration suite.

## Scope & Decisions
- **Endpoints in scope (existing 5 routes):**
  - `GET /api/purchase-requisitions`
  - `GET /api/purchase-requisitions/:id`
  - `POST /api/purchase-requisitions`
  - `PATCH /api/purchase-requisitions/:id/status`
  - `POST /api/purchase-requisitions/:id/convert-to-order`
- **Non-goals:** Do not add new `PUT /:id` or `DELETE /:id` endpoints, do not add new enum states (`APROBADA`/`RECHAZADA`), and do not introduce department-level scoping for cross-department purchasing roles (`ADMINISTRADOR`, `COMPRAS`, `ADMINISTRACION`, `ALMACENISTA`).
- **State Machine (`PurchaseRequisitionStatus`):**
  - `BORRADOR` -> `EN_COTIZACION` | `CANCELADA`
  - `EN_COTIZACION` -> `CANCELADA` (and `ADJUDICADA` exclusively via `convert-to-order` or `POST /api/orders` with `requisitionId`)
  - `ADJUDICADA` -> terminal (no transitions allowed -> `409 CONFLICT`)
  - `CANCELADA` -> terminal (no transitions allowed -> `409 CONFLICT`)
  - Conversion from `BORRADOR` is rejected with `409 CONFLICT` (must transition to `EN_COTIZACION` first).
- **Concurrency & Atomicity:**
  - `createRequisition`: serialize `PRE-YYYY-XXXX` generation with `pg_advisory_xact_lock(7001002)` inside `prisma.$transaction`.
  - `updateStatus` and `convertToOrder`: lock target row with `SELECT id, status FROM purchase_requisitions WHERE id = $1 FOR UPDATE` inside `prisma.$transaction`.
  - `convertToOrder`: execute `OrderService.createOrderInTx(tx, ...)` inside the same transaction as the row lock and status transition to `ADJUDICADA`.

## Approaches Considered
1. **Selected — Unified Transactional Hardening + Strict Zod Layer:** Add `purchase-requisition.schema.ts` with `.strict()` schemas reusing `PositiveBigIntSchema`, `PositiveIntSchema`, `StockQuantitySchema`, and `CostPriceSchema`; enforce state machine and `FOR UPDATE` row locking in `PurchaseRequisitionService`; refactor `OrderService.createOrder` to delegate to `OrderService.createOrderInTx(tx, data)` so conversion is a single atomic transaction.
2. **Rejected — Application-level checks without row locking:** Leaves TOCTOU race conditions open between concurrent `convert-to-order` and `PATCH /:id/status` calls.

## Constraints
- Preserve `.js` ESM relative import extensions (`NodeNext`).
- Preserve existing contract for `frontend/src/services/purchasing.service.ts` and existing passing tests (`purchase-requisition.test.ts`, `orders-adversarial.test.ts`, `product-update.test.ts`).
- Allow `_t` query cache-buster (already handled by `validateQuery`).
- Zero TypeScript errors on `pnpm --filter backend build`.
