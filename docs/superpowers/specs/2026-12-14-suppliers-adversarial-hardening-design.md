# Suppliers Module Adversarial Hardening Design

**Date:** 2026-12-14  
**Status:** Approved

## Intent & Why
Harden `/api/suppliers` and its two aliases (`/api/purchasing/suppliers`, `/api/purchasing/providers`) — including CRUD and financial sub-endpoints (`/debts`, `/:id/statement`, `/payments`, `/:id/payments`) — against real-world edge cases, concurrency races, invalid payloads, referential integrity leaks, inactive supplier misuse, and RBAC gaps.

## Goals
1. Enforce strict Zod validation (`.strict()`) for params, query strings, and request bodies on all endpoints in `supplier.routes.ts`.
2. Enforce fiscal normalization and uniqueness on both `rifOrId` and normalized `name` (case-insensitive, collapsed internal whitespace), handling concurrent `POST`/`PUT` races with `409 CONFLICT` (never `500 P2002`).
3. Guarantee 100% parity across `/api/suppliers`, `/api/purchasing/suppliers`, and `/api/purchasing/providers`.
4. Guarantee referential integrity on `DELETE /:id` (`Order`, `DirectPayment`, `PaymentOrder` → `409 CONFLICT`, never `500 P2003`) and block inactive suppliers across orders, requisition conversion, and direct payments (including `newSupplier.promoteIfExists`).
5. Validate contact/fiscal fields (`rifOrId`, `name`, `email`, `phone`, `contactName`, `address`, `supplierType`, `isActive`) and search/filter query params (`search`, `type`, `exactType`, `includeInactive`).
6. Return proper HTTP status codes (`400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`) without leaking Prisma internal errors.

## Non-Goals
- Breaking existing valid API contracts (`rif` alias for `rifOrId`, `amount`/`amountPaid`/`amountUsd` aliases in payments, `_t` cache-buster in query params).
- Changing existing RBAC role matrices unless a real gap is found.

## Approaches Considered
1. **Zod schema layer (`supplier.schema.ts`) + Service hardening (`supplier.service.ts` + `direct-payment.service.ts`)** *(Selected)*: Matches all other hardened modules in `backend/src/schemas/`, guarantees parity across all 3 route aliases automatically because they mount the same router, and keeps domain invariants (uniqueness, concurrency, inactive checks) in services.
2. **Controller-only ad-hoc validation** *(Rejected)*: Duplicates error formatting, misses `.strict()`, and diverges from the project's `validateRequest`/`validateParams`/`validateQuery` convention.
