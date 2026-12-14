# Suppliers Module Adversarial Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development. Follow TDD strictly: write failing tests first (Red), present selectable bug/change list to user for approval, then implement only approved fixes (Green) and verify.

**Goal:** Harden `/api/suppliers`, `/api/purchasing/suppliers`, and `/api/purchasing/providers` (CRUD + financial sub-endpoints) against concurrency, uniqueness, validation, referential integrity, inactive supplier, and RBAC edge cases.

**Architecture:** Add strict Zod schemas in `backend/src/schemas/supplier.schema.ts` wired into `backend/src/routes/supplier.routes.ts` (automatically giving 100% parity to all 3 aliases), harden `SupplierService` (normalized name uniqueness, concurrency-safe `P2002` handling, proper `404` errors, empty/whitespace guards) and close any inactive-supplier gap in `DirectPaymentService`.

**Tech Stack:** TypeScript (ESM `.js` imports), Express 5, Zod, Prisma ORM (PostgreSQL), Vitest + Supertest.

**Spec:** `docs/superpowers/specs/2026-12-14-suppliers-adversarial-hardening-design.md`

## Global Constraints
- Follow TDD strictly: write `backend/tests/suppliers-adversarial.test.ts` and run Red phase before modifying any production code.
- Stop after Red phase and present every discovered bug/change as a selectable checklist (`- [ ] 1. ...`) with root cause, exact proposed fix, and business-rule options.
- Preserve backwards compatibility for `rif` alias, `amount`/`amountPaid`/`amountUsd` payment aliases, `_t` query cache-buster, and existing tests (`supplier-crud.test.ts`, `supplier-types-and-format.test.ts`).

## Review Focus
- `PUT /api/suppliers/:id` with `{ isActive: "false" }` must return `400 VALIDATION_ERROR`, not coerce to `true`.
- Concurrent `POST` with equivalent RIFs (`" j-12345678-9 "` vs `"J123456789"`) or equivalent names must never return `500` or leak `P2002`.
- `DirectPayment` creation with `newSupplier: { rifOrId, promoteIfExists: true }` pointing to an **inactive** supplier must not reactivate or link it silently.
- `GET /:id/statement` and `POST /:id/payments` for a non-existent supplier must return `404 NOT_FOUND`, not `400 BAD_REQUEST`.
- Malformed `:id` (`abc`, `0`, `-1`, `1.5`, `999999999999999`) must return `400 VALIDATION_ERROR` without leaking Prisma validation messages.

---

### Task 1: Adversarial Test Suite (TDD Red Phase)

**Files:**
- Create: `backend/tests/suppliers-adversarial.test.ts`

- [ ] **Step 1: Write comprehensive adversarial integration tests covering all 5 blocks + financial sub-endpoints**
  - Block 1: Fiscal/name normalization, duplicate rejection (`409`), and `Promise.all` concurrency on `POST` (RIF & name) and `PUT` (RIF).
  - Block 2: Full parity matrix across `/api/suppliers`, `/api/purchasing/suppliers`, and `/api/purchasing/providers` (validation, business rules, financial routes, RBAC).
  - Block 3: Referential integrity (`DELETE` blocked with `409` for `Order`, `DirectPayment`, `PaymentOrder`; clean delete `200` with 0 deps) and inactive supplier rejection across `POST /api/orders`, `POST /api/purchase-requisitions/:id/convert`, and `POST /api/financial/direct-payments` (`supplierId`, `beneficiary`, and `newSupplier.promoteIfExists`).
  - Block 4: Contact/fiscal validation (`rifOrId`, `name`, `email`, `phone`, `contactName`, `address`, `supplierType`, `isActive`) and search/filter query validation (`search` special chars & max length, `type`, `exactType`, `includeInactive`, unknown params).
  - Block 5: Malformed IDs (`400 VALIDATION_ERROR`), non-existent IDs (`404 NOT_FOUND` including `/:id/statement` and `/:id/payments`), `.strict()` extra fields, empty `PUT` body, and RBAC (`401`/`403`) matrix.

- [ ] **Step 2: Run Red phase and record all failures**
  - Run: `pnpm --filter backend test tests/suppliers-adversarial.test.ts`
  - Expected: Multiple FAILs exposing real bugs/gaps in current implementation.

- [ ] **Step 3: Perform Systematic Debugging Phase 1 (Root Cause Investigation) and present selectable bug list to user**
  - Trace each failing test to exact file/line/root cause.
  - Stop and wait for user selection before touching production code.

---

### Task 2: Implement Approved Fixes (TDD Green Phase)

**Files (pending user selection after Red phase):**
- Create: `backend/src/schemas/supplier.schema.ts`
- Modify: `backend/src/routes/supplier.routes.ts`
- Modify: `backend/src/controllers/supplier.controller.ts`
- Modify: `backend/src/services/supplier.service.ts`
- Modify: `backend/src/services/direct-payment.service.ts` (if inactive `promoteIfExists` bug confirmed and selected)

- [ ] **Step 1: Implement only the fixes approved by the user**
- [ ] **Step 2: Run `pnpm --filter backend test tests/suppliers-adversarial.test.ts`**
  - Expected: All tests PASS.
- [ ] **Step 3: Run related suites & TypeScript build**
  - Run: `pnpm --filter backend test tests/supplier-crud.test.ts tests/supplier-types-and-format.test.ts tests/suppliers-adversarial.test.ts --fileParallelism=false`
  - Run: `pnpm --filter backend build`
  - Expected: 0 errors, all tests PASS.
