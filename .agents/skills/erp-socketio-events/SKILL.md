---
name: erp-socketio-events
description: >-
  Use this skill when adding or modifying Socket.IO real-time events, rooms,
  or frontend real-time handlers in ERP-IDI. Covers RealtimeService, JWT
  handshake rooms, RealtimeProvider, and TanStack Query invalidation.
---

# ERP-IDI Socket.IO Real-Time Workflow

Follow this procedure whenever adding a new real-time event between `backend` and `frontend`.

## Room Conventions (`backend/src/config/socket.ts`)

Every authenticated socket automatically joins:
- `user:<id>` — private notifications, export completions, forced logouts.
- `role:<ROLE>` — operational alerts for specific roles (`ADMINISTRADOR`, `COORDINADOR`, `ALMACENISTA`, `COMPRAS`, `ADMINISTRACION`, etc.).
- `broadcast:authenticated` — global events (e.g., `exchange-rate:updated`).

## Adding a New Event

1. **Backend (`backend/src/services/realtime.service.ts`):**
   - Define a typed payload interface.
   - Add a static helper on `RealtimeService` using `emitToUser`, `emitToRoles`, or `emitToAll`.
   - Keep emissions safe when `getIO()` returns `null` (so HTTP-only tests never fail).
2. **Domain Trigger (Backend Service/Controller/Queue):**
   - Call `RealtimeService.<helper>(...)` **after** the Prisma transaction commits.
   - Invalidate relevant Redis cache (`DashboardService.invalidateCache()` or `CacheService.del(...)`) before emitting.
3. **Frontend (`frontend/src/components/realtime/realtime-provider.tsx`):**
   - Register `socket.on('<event>', handler)` and clean it up in `socket.off('<event>', handler)`.
   - Invalidate affected TanStack Query keys (`queryClient.invalidateQueries({ queryKey: [...] })`).
   - Optionally trigger `toast.notification(...)` or a custom `window.dispatchEvent(...)` if legacy components listen for it.

## Verification

1. Add a test case in `backend/tests/socketio-integration.test.ts` using `socket.io-client` and `waitForEvent`.
2. Run:
   - `pnpm --filter backend build`
   - `pnpm --filter backend test tests/socketio-integration.test.ts`
   - `pnpm --filter frontend build`
