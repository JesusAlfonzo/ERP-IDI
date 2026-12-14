# Purchase Requisitions Adversarial Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden `/api/purchase-requisitions` (validation, RBAC, numeric/item boundaries, strict state machine, atomic conversion to Purchase Order, and concurrency locking) and verify every edge case with an adversarial Vitest + Supertest suite.

**Architecture:** Introduce strict Zod schemas in `backend/src/schemas/purchase-requisition.schema.ts` wired via `validateParams`/`validateQuery`/`validateRequest` on all 5 routes; enforce typed HTTP errors (`400`/`404`/`409`), strict state transitions, and PostgreSQL transactional locks (`pg_advisory_xact_lock` + `SELECT ... FOR UPDATE`) in `PurchaseRequisitionService`; extract `OrderService.createOrderInTx(tx, data)` so requisition conversion and order creation commit atomically in one transaction.

**Tech Stack:** TypeScript (ESM `NodeNext`), Express 5, Zod, Prisma ORM + PostgreSQL, Vitest, Supertest.

**Spec:** `docs/superpowers/specs/2026-12-14-purchase-requisitions-hardening-design.md`

## Global Constraints

- All relative TypeScript imports must use `.js` extensions (`NodeNext` ESM).
- Existing 5 routes only: `GET /`, `GET /:id`, `POST /`, `PATCH /:id/status`, `POST /:id/convert-to-order` (no `PUT`/`DELETE`).
- Allowed roles remain: read `['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA', 'ADMINISTRACION']`; write/status/convert `['ADMINISTRADOR', 'COMPRAS', 'ADMINISTRACION']`.
- Preserve frontend payload compatibility (`frontend/src/services/purchasing.service.ts`) and `_t` query cache-buster via `validateQuery`.
- Existing suites (`purchase-requisition.test.ts`, `orders-adversarial.test.ts`, `product-update.test.ts`) and `pnpm --filter backend build` must stay green.
- Clean up created test records and close Redis (`closeRedis()`) in `afterAll` so Vitest exits cleanly.

## Review Focus

- `POST /api/purchase-requisitions` with `departmentSection` containing only whitespace and no `departmentId` must return `400 VALIDATION_ERROR` (not fall back silently to a default department).
- `POST /api/purchase-requisitions` with `estimatedPrice: 0` must be rejected with `400 VALIDATION_ERROR` (only `null`/`undefined` or strictly positive up to 4 decimals allowed).
- `POST /api/purchase-requisitions/:id/convert-to-order` with `itemId` belonging to a different requisition or nonexistent `itemId` must return `404 NOT_FOUND` or `400 BAD_REQUEST` (never silently ignored).
- Concurrent `POST /:id/convert-to-order` racing against `PATCH /:id/status` (`CANCELADA`) must serialize cleanly via `FOR UPDATE` so an order is never linked to a `CANCELADA` requisition.
- Direct `POST /api/orders` with `requisitionId` pointing to a `BORRADOR` requisition must also reject with `409 CONFLICT`, keeping the state machine consistent across both entry points.

---

## File Structure

- **Create:** `backend/src/schemas/purchase-requisition.schema.ts` — strict Zod schemas for params, query, create, status update, and convert-to-order payloads.
- **Modify:** `backend/src/routes/purchase-requisition.routes.ts` — attach `validateParams`, `validateQuery`, and `validateRequest` middlewares.
- **Modify:** `backend/src/controllers/purchase-requisition.controller.ts` — consume Zod-validated inputs, remove unsafe `BigInt(id)` / `Number(...)` coercions.
- **Modify:** `backend/src/services/purchase-requisition.service.ts` — add `createHttpError`, strict `ALLOWED_TRANSITIONS`, `pg_advisory_xact_lock(7001002)`, `FOR UPDATE` row locks, catalog existence/active checks (`department`, `unit`, `product`, `itemId`), and atomic conversion via `OrderService.createOrderInTx`.
- **Modify:** `backend/src/services/order.service.ts` — extract `createOrderInTx(tx, data)` with `FOR UPDATE` requisition lock and `status !== EN_COTIZACION` guard.
- **Create:** `backend/tests/purchase-requisitions-adversarial.test.ts` — adversarial integration suite covering all 5 pillars.

---

### Task 1: Strict Zod Schemas, Route Validation, 404 Semantics & RBAC Hardening

**Files:**
- Create: `backend/src/schemas/purchase-requisition.schema.ts`
- Modify: `backend/src/routes/purchase-requisition.routes.ts:1-50`
- Modify: `backend/src/controllers/purchase-requisition.controller.ts:1-273`
- Modify: `backend/src/services/purchase-requisition.service.ts:122-170`
- Test: `backend/tests/purchase-requisitions-adversarial.test.ts`

**Interfaces:**
- Consumes: `PositiveBigIntSchema`, `PositiveIntSchema`, `StockQuantitySchema`, `CostPriceSchema` from `../schemas/stock-adjustment.schema.js`; `validateParams`, `validateQuery`, `validateRequest` from `../middlewares/validate.middleware.js`.
- Produces:
  - `RequisitionIdParamSchema` (`{ id: bigint }`)
  - `ListRequisitionsQuerySchema` (`{ status?: PurchaseRequisitionStatus, search?: string }`)
  - `CreateRequisitionSchema`
  - `UpdateRequisitionStatusSchema` (`{ status: PurchaseRequisitionStatus }`)
  - `ConvertRequisitionToOrderSchema`
  - `createHttpError(statusCode: number, message: string, status?: string): Error` in `purchase-requisition.service.ts`.

- [ ] **Step 1: Write failing tests for Pillar 5 (strict validation, malformed IDs, 404s, extra fields, 401/403 RBAC)**

Create `backend/tests/purchase-requisitions-adversarial.test.ts` with isolated fixtures (`RUN_TAG`, test category, base/purchase units, active/inactive products, active/inactive/service suppliers, active/inactive departments, USD/EUR/VES currencies, tokens for `ADMINISTRADOR`, `COMPRAS`, `ADMINISTRACION`, `ALMACENISTA`, `SOLICITANTE`, `LABORATORIO`, `COORDINADOR`, and `afterAll` cleanup + `closeRedis()`). Add `describe('5. Validación estricta y RBAC', ...)`:
- `5.1` Malformed `:id` (`abc`, `0`, `-5`, `1.5`) on `GET /:id`, `PATCH /:id/status`, `POST /:id/convert-to-order` -> `400` with `body.status === 'VALIDATION_ERROR'`.
- `5.2` Nonexistent `:id` (`999999999`) on `GET /:id`, `PATCH /:id/status`, `POST /:id/convert-to-order` -> `404` with `body.status === 'NOT_FOUND'` (never `500` or `400`).
- `5.3` Extra unexpected fields in body (`POST /`, `PATCH /:id/status`, `POST /:id/convert-to-order`) and query (`GET /?extraField=1`) -> `400` with `body.status === 'VALIDATION_ERROR'`; `GET /?_t=12345` -> `200`.
- `5.4` Unauthenticated requests (no token / invalid token) -> `401 UNAUTHORIZED`.
- `5.5` Unauthorized roles (`SOLICITANTE`, `LABORATORIO`, `COORDINADOR`) -> `403 FORBIDDEN` on `GET /`, `GET /:id`, `POST /`, `PATCH /:id/status`, `POST /:id/convert-to-order`.
- `5.6` `ALMACENISTA` -> `200` on `GET /` and `GET /:id`, but `403 FORBIDDEN` on `POST /`, `PATCH /:id/status`, `POST /:id/convert-to-order`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: FAIL (malformed IDs return `400 BAD_REQUEST` instead of `VALIDATION_ERROR`, nonexistent IDs return `400` instead of `404`, extra fields are accepted).

- [ ] **Step 3: Create `backend/src/schemas/purchase-requisition.schema.ts` and wire routes + controller + 404 errors**

In `backend/src/schemas/purchase-requisition.schema.ts`:
- `RequisitionIdParamSchema = z.object({ id: PositiveBigIntSchema }).strict()`
- `ListRequisitionsQuerySchema = z.object({ status: z.nativeEnum(PurchaseRequisitionStatus).optional(), search: z.string().trim().max(200).optional() }).strict()`
- `PositiveEstimatedPriceSchema`: finite number/numeric string `> 0`, `<= 99_999_999_999_999.9999`, max 4 decimals (optional/nullable on create).
- `PositiveUnitPriceSchema`: finite number/numeric string `> 0`, `<= 99_999_999_999_999.9999`, max 4 decimals (required on convert).
- `CreateRequisitionItemSchema`: `{ productId: PositiveBigIntSchema, unitId: PositiveIntSchema, quantityRequested: StockQuantitySchema, estimatedPrice: PositiveEstimatedPriceSchema.nullish() }` `.strict()`.
- `CreateRequisitionSchema`: `{ departmentId: PositiveIntSchema.optional(), departmentSection: z.string().trim().min(1).max(150).optional(), justification: z.string().trim().min(1).max(2000), notes: z.string().trim().max(2000).nullish(), items: z.array(CreateRequisitionItemSchema).min(1).max(200) }` `.strict()` + `.superRefine` checking (a) either `departmentId` or non-empty `departmentSection` is provided, and (b) no duplicate `productId` in `items`.
- `UpdateRequisitionStatusSchema = z.object({ status: z.nativeEnum(PurchaseRequisitionStatus) }).strict()`
- `ConvertRequisitionItemSchema`: `{ itemId: PositiveBigIntSchema.optional(), productId: PositiveBigIntSchema, unitId: PositiveIntSchema, quantityOrdered: StockQuantitySchema, unitPrice: PositiveUnitPriceSchema, isExempt: z.boolean().optional() }` `.strict()`.
- `ConvertRequisitionToOrderSchema`: `{ supplierId: PositiveIntSchema, currencyId: PositiveIntSchema.optional(), currency: z.string().trim().min(1).max(10).optional(), exchangeRate: PositiveUnitPriceSchema.nullish(), notes: z.string().trim().max(2000).nullish(), items: z.array(ConvertRequisitionItemSchema).min(1).max(200) }` `.strict()` + `.superRefine` checking (a) `currencyId` or `currency` provided, and (b) no duplicate `productId` in `items`.

In `backend/src/routes/purchase-requisition.routes.ts`: attach `validateQuery`, `validateParams`, `validateRequest` to each corresponding route.

In `backend/src/controllers/purchase-requisition.controller.ts`: read validated fields from `req.params`, `req.query`, `req.body` (removing manual `if (!id)` / `if (!items)` / unsafe casts).

In `backend/src/services/purchase-requisition.service.ts`: add `createHttpError(statusCode, message, status)` and throw `404 NOT_FOUND` in `getRequisitionById`, `updateStatus`, and `convertToOrder` when requisition is not found.

- [ ] **Step 4: Run tests to verify Pillar 5 passes**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: PASS for all Task 1 tests.

- [ ] **Step 5: Commit**

```powershell
git add backend/src/schemas/purchase-requisition.schema.ts backend/src/routes/purchase-requisition.routes.ts backend/src/controllers/purchase-requisition.controller.ts backend/src/services/purchase-requisition.service.ts backend/tests/purchase-requisitions-adversarial.test.ts
git commit -m "feat(purchasing): add strict Zod schemas, 404 semantics and RBAC tests for purchase-requisitions"
```

---

### Task 2: Item & Numeric Boundary Hardening on Requisition Creation (`POST /`)

**Files:**
- Modify: `backend/src/services/purchase-requisition.service.ts:172-320`
- Test: `backend/tests/purchase-requisitions-adversarial.test.ts`

**Interfaces:**
- Consumes: `CreateRequisitionSchema` (Task 1), `createHttpError` (Task 1).
- Produces: Hardened `PurchaseRequisitionService.createRequisition(data: CreatePurchaseRequisitionDTO)` enforcing catalog existence/active state (`404`/`409`) and `pg_advisory_xact_lock(7001002)`.

- [ ] **Step 1: Write failing tests for Pillar 3 (items, numeric limits, blank strings, catalog integrity)**

Append `describe('3. Ítems y límites numéricos', ...)` to `backend/tests/purchase-requisitions-adversarial.test.ts`:
- `3.1` Empty `items: []` and missing `items` -> `400 VALIDATION_ERROR`.
- `3.2` `quantityRequested` at `0`, `-5`, `NaN`, `1.123` (>2 decimals), `99999999999.99` (> `Decimal(12,2)`) -> `400 VALIDATION_ERROR`.
- `3.3` `estimatedPrice` at `0`, `-10`, `10.12345` (>4 decimals), `100000000000000` (> `Decimal(18,4)`) -> `400 VALIDATION_ERROR`; `estimatedPrice: null` or omitted -> `201`.
- `3.4` Duplicate `productId` in `items` array -> `400 VALIDATION_ERROR`.
- `3.5` Empty/whitespace `justification` (`""`, `"   "`) or whitespace-only `departmentSection` without `departmentId` -> `400 VALIDATION_ERROR`.
- `3.6` Nonexistent `departmentId` (`404 NOT_FOUND`), inactive `departmentId` (`409 CONFLICT`), nonexistent `unitId` (`404 NOT_FOUND`, never `P2003`), nonexistent `productId` (`404 NOT_FOUND`), inactive `productId` (`409 CONFLICT` with `/deshabilitado/i`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: FAIL on `3.6` (missing `unitId` hits `P2003` `400`, missing `departmentId`/`productId` return `400` instead of `404`, inactive `departmentId` is accepted, inactive `productId` returns `400` instead of `409`).

- [ ] **Step 3: Harden `PurchaseRequisitionService.createRequisition`**

In `backend/src/services/purchase-requisition.service.ts`:
- Validate all unique `productId`s: missing -> `createHttpError(404, ..., 'NOT_FOUND')`, `!isActive` -> `createHttpError(409, ..., 'CONFLICT')` keeping `deshabilitado` in the message.
- Validate all unique `unitId`s against `prisma.unit.findMany`: any missing -> `createHttpError(404, ..., 'NOT_FOUND')`.
- Inside `prisma.$transaction`:
  - Acquire `await tx.$executeRaw\`SELECT pg_advisory_xact_lock(7001002)\`` before reading `latest` `requisitionNumber`.
  - When `departmentId` is provided: missing -> `createHttpError(404, ..., 'NOT_FOUND')`, `!dep.isActive` -> `createHttpError(409, ..., 'CONFLICT')`.

- [ ] **Step 4: Run tests to verify Pillar 3 passes**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: PASS for all Task 1 + Task 2 tests.

- [ ] **Step 5: Commit**

```powershell
git add backend/src/services/purchase-requisition.service.ts backend/tests/purchase-requisitions-adversarial.test.ts
git commit -m "fix(purchasing): validate catalog entities and lock requisitionNumber sequence on create"
```

---

### Task 3: Strict State Machine on `PATCH /api/purchase-requisitions/:id/status`

**Files:**
- Modify: `backend/src/services/purchase-requisition.service.ts:322-349`
- Test: `backend/tests/purchase-requisitions-adversarial.test.ts`

**Interfaces:**
- Consumes: `UpdateRequisitionStatusSchema` (Task 1), `createHttpError` (Task 1).
- Produces: Hardened transactional `PurchaseRequisitionService.updateStatus(id: bigint, status: PurchaseRequisitionStatus)` with `ALLOWED_STATUS_TRANSITIONS` and `FOR UPDATE` row lock.

- [ ] **Step 1: Write failing tests for Pillar 1 (state machine enforcement)**

Append `describe('1. Máquina de estados', ...)` to `backend/tests/purchase-requisitions-adversarial.test.ts`:
- `1.1` Valid transitions: `BORRADOR -> EN_COTIZACION` (`200`), `BORRADOR -> CANCELADA` (`200`), `EN_COTIZACION -> CANCELADA` (`200`).
- `1.2` Manual transition to `ADJUDICADA` via `PATCH /:id/status` from `BORRADOR` or `EN_COTIZACION` -> `409 CONFLICT`.
- `1.3` Terminal state `ADJUDICADA`: attempting `-> BORRADOR`, `-> EN_COTIZACION`, `-> CANCELADA`, `-> ADJUDICADA` -> `409 CONFLICT` and DB status remains `ADJUDICADA`.
- `1.4` Terminal state `CANCELADA`: attempting `-> BORRADOR`, `-> EN_COTIZACION`, `-> ADJUDICADA`, `-> CANCELADA` -> `409 CONFLICT` and DB status remains `CANCELADA`.
- `1.5` Backward / redundant transitions: `EN_COTIZACION -> BORRADOR`, `BORRADOR -> BORRADOR`, `EN_COTIZACION -> EN_COTIZACION` -> `409 CONFLICT`.
- `1.6` Invalid enum value (`status: 'APROBADA'`) -> `400 VALIDATION_ERROR`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: FAIL (`updateStatus` currently allows all transitions with `200`).

- [ ] **Step 3: Implement strict state machine with `FOR UPDATE` in `PurchaseRequisitionService.updateStatus`**

In `backend/src/services/purchase-requisition.service.ts`:
- Define:
  ```ts
  const ALLOWED_STATUS_TRANSITIONS: Record<PurchaseRequisitionStatus, PurchaseRequisitionStatus[]> = {
    [PurchaseRequisitionStatus.BORRADOR]: [
      PurchaseRequisitionStatus.EN_COTIZACION,
      PurchaseRequisitionStatus.CANCELADA,
    ],
    [PurchaseRequisitionStatus.EN_COTIZACION]: [
      PurchaseRequisitionStatus.CANCELADA,
    ],
    [PurchaseRequisitionStatus.ADJUDICADA]: [],
    [PurchaseRequisitionStatus.CANCELADA]: [],
  };
  ```
- Wrap `updateStatus` in `prisma.$transaction`:
  - Lock row with `tx.$queryRaw<{ id: bigint; status: PurchaseRequisitionStatus }[]>\`SELECT id, status FROM purchase_requisitions WHERE id = ${id} FOR UPDATE\``.
  - If empty -> `createHttpError(404, 'Preorden de compra no encontrada', 'NOT_FOUND')`.
  - If `status === PurchaseRequisitionStatus.ADJUDICADA` -> `createHttpError(409, 'La preorden solo puede pasar a ADJUDICADA mediante conversión a orden de compra', 'CONFLICT')`.
  - If `!ALLOWED_STATUS_TRANSITIONS[current.status].includes(status)` -> `createHttpError(409, \`Transición de estado no permitida: ${current.status} -> ${status}\`, 'CONFLICT')`.
  - Update and return inside `tx`, then invalidate dashboard cache and send realtime notification outside `tx`.

- [ ] **Step 4: Run tests to verify Pillar 1 passes**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: PASS for all Task 1–3 tests.

- [ ] **Step 5: Commit**

```powershell
git add backend/src/services/purchase-requisition.service.ts backend/tests/purchase-requisitions-adversarial.test.ts
git commit -m "fix(purchasing): enforce strict state machine with row locking on purchase-requisitions"
```

---

### Task 4: Atomic Conversion to Purchase Order (`POST /:id/convert-to-order`) & `OrderService.createOrderInTx`

**Files:**
- Modify: `backend/src/services/order.service.ts:529-650`
- Modify: `backend/src/services/purchase-requisition.service.ts:351-406`
- Test: `backend/tests/purchase-requisitions-adversarial.test.ts`

**Interfaces:**
- Consumes: `ConvertRequisitionToOrderSchema` (Task 1), `createHttpError` (Task 1).
- Produces:
  - `OrderService.createOrderInTx(tx: Prisma.TransactionClient, data: CreateOrderDTO)`
  - Atomic `PurchaseRequisitionService.convertToOrder(id: bigint, data: ConvertRequisitionToOrderDTO)` running inside one `prisma.$transaction`.

- [ ] **Step 1: Write failing tests for Pillar 2 (conversion preconditions, catalog errors, itemId validation, exact data preservation)**

Append `describe('2. Conversión a Orden de Compra', ...)` to `backend/tests/purchase-requisitions-adversarial.test.ts`:
- `2.1` Converting a `BORRADOR` requisition -> `409 CONFLICT` (and 0 orders created).
- `2.2` Converting a `CANCELADA` requisition -> `409 CONFLICT` (and 0 orders created).
- `2.3` Converting an already `ADJUDICADA` requisition a second time -> `409 CONFLICT` (and still exactly 1 order linked in DB).
- `2.4` Direct `POST /api/orders` with `requisitionId` of a `BORRADOR` requisition -> `409 CONFLICT`.
- `2.5` Missing `supplierId`, missing currency, empty `items: []`, `quantityOrdered <= 0`, `unitPrice <= 0`, duplicate `productId` -> `400 VALIDATION_ERROR`.
- `2.6` Nonexistent supplier (`404`), inactive supplier (`409`), `SERVICIOS` supplier (`400`), nonexistent product (`404`), inactive product (`409`), nonexistent unit (`404`), nonexistent currency (`404`).
- `2.7` `itemId` belonging to another requisition or nonexistent `itemId` -> `404 NOT_FOUND` (and requisition stays `EN_COTIZACION`, 0 orders created).
- `2.8` Happy path (USD and EUR): verify created `Order` preserves exact `requisitionId`, `supplierId`, `currency`/`currencyId`, `exchangeRate`, items (`productId`, `unitId`, `quantityOrdered`, `unitPrice`, `multiplier`, `isExempt`), SENIAT totals (`taxableAmount`, `exemptAmount`, `taxAmount`, `totalAmount`, `totalAmountUsd`, `totalAmountBs`), and requisition status becomes `ADJUDICADA`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: FAIL (`2.1`, `2.4`, `2.7` fail because `BORRADOR` is currently allowed and `itemId` ownership is not checked).

- [ ] **Step 3: Extract `OrderService.createOrderInTx` and make `PurchaseRequisitionService.convertToOrder` atomic**

In `backend/src/services/order.service.ts`:
- Extract `static async createOrderInTx(tx: Prisma.TransactionClient, data: CreateOrderDTO, precomputed?: Awaited<ReturnType<typeof OrderService.computeOrderCalculations>>)`:
  - Acquire `pg_advisory_xact_lock(7001001)` for `ORD-YYYY-XXXX`.
  - If `data.requisitionId` is present: lock row with `SELECT id, status FROM purchase_requisitions WHERE id = ${data.requisitionId} FOR UPDATE`; if missing -> `404 NOT_FOUND`; if `status !== PurchaseRequisitionStatus.EN_COTIZACION` -> `409 CONFLICT` (message naming current status).
  - Create `Order` and update `purchaseRequisition.status = PurchaseRequisitionStatus.ADJUDICADA` inside `tx`.
- Keep `OrderService.createOrder(data)` computing calculations and delegating to `prisma.$transaction((tx) => this.createOrderInTx(tx, data, calc))`.

In `backend/src/services/purchase-requisition.service.ts`:
- Refactor `convertToOrder(id, data)` to run inside a single `prisma.$transaction`:
  - Lock requisition with `SELECT id, status, requisition_number, created_by_id FROM purchase_requisitions WHERE id = ${id} FOR UPDATE`.
  - If missing -> `404 NOT_FOUND`.
  - If `status !== PurchaseRequisitionStatus.EN_COTIZACION` -> `409 CONFLICT`.
  - If any item provides `itemId`: verify all provided `itemId`s exist in `tx.purchaseRequisitionItem` with `requisitionId: id`; if any mismatch/missing -> `404 NOT_FOUND`.
  - Call `OrderService.createOrderInTx(tx, { ... })` (which also updates requisition status to `ADJUDICADA` atomically; remove the redundant post-transaction `prisma.purchaseRequisition.update`).
  - After commit, invalidate dashboard cache and emit `RealtimeService.notifyUser`.

- [ ] **Step 4: Run tests to verify Pillar 2 passes**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: PASS for all Task 1–4 tests.

- [ ] **Step 5: Commit**

```powershell
git add backend/src/services/order.service.ts backend/src/services/purchase-requisition.service.ts backend/tests/purchase-requisitions-adversarial.test.ts
git commit -m "fix(purchasing): make requisition-to-order conversion atomic with FOR UPDATE locking"
```

---

### Task 5: Concurrency Hardening (`Promise.all`) & Full Regression Verification

**Files:**
- Test: `backend/tests/purchase-requisitions-adversarial.test.ts`

**Interfaces:**
- Consumes: Transactional locks from Tasks 2, 3, and 4 (`pg_advisory_xact_lock(7001002)`, `FOR UPDATE` on `purchase_requisitions`, `OrderService.createOrderInTx`).
- Produces: Complete verified adversarial test suite and green backend build.

- [ ] **Step 1: Write concurrency tests for Pillar 4**

Append `describe('4. Concurrencia transaccional (Promise.all)', ...)` to `backend/tests/purchase-requisitions-adversarial.test.ts`:
- `4.1` Two simultaneous `POST /:id/convert-to-order` calls on the same `EN_COTIZACION` requisition via `Promise.all` -> statuses sorted equal `[201, 409]`, zero `500`, exactly `1` `Order` in PostgreSQL with `requisitionId = id`, requisition status `ADJUDICADA`.
- `4.2` Simultaneous `POST /:id/convert-to-order` vs `PATCH /:id/status` (`CANCELADA`) on the same `EN_COTIZACION` requisition -> one succeeds (`201` or `200`) and the other gets `409 CONFLICT`; if `201` won then DB status is `ADJUDICADA` with 1 order, if `200` won then DB status is `CANCELADA` with 0 orders.
- `4.3` Two simultaneous `PATCH /:id/status` calls on the same `BORRADOR` requisition (`EN_COTIZACION` vs `CANCELADA`, and double `EN_COTIZACION`) -> statuses sorted equal `[200, 409]`, zero `500`.
- `4.4` Three simultaneous `POST /api/purchase-requisitions` calls via `Promise.all` -> all 3 return `201` with 3 distinct `PRE-YYYY-XXXX` numbers (zero `P2002` / `409` / `500`).

- [ ] **Step 2: Run the complete adversarial suite**

Run: `pnpm --filter backend test tests/purchase-requisitions-adversarial.test.ts`
Expected: PASS (all 5 pillars green, clean exit).

- [ ] **Step 3: Run full related regression suites and TypeScript build**

Run:
```powershell
pnpm --filter backend test --fileParallelism=false tests/purchase-requisitions-adversarial.test.ts tests/purchase-requisition.test.ts tests/orders-adversarial.test.ts tests/product-update.test.ts
pnpm --filter backend build
```
Expected: All test files PASS with zero failures and `build` exits with code 0 (zero TypeScript errors).

- [ ] **Step 4: Commit**

```powershell
git add backend/tests/purchase-requisitions-adversarial.test.ts
git commit -m "test(purchasing): add concurrency tests and verify full purchase-requisitions hardening"
```
