---
title: Pruebas Automatizadas y Calidad
description: Estrategia de pruebas con Vitest y Supertest, suites disponibles y verificación de compilación.
sidebar_position: 2
tags: [referencia, pruebas, vitest, calidad, ci]
---

# Pruebas Automatizadas y Calidad

El backend utiliza **Vitest 5** + **Supertest** + **Socket.IO Client** para pruebas de integración sobre la aplicación Express real, mientras que el frontend valida tipado estricto y generación de rutas con **Next.js 16 (`next build`)**.

---

## Comandos de Verificación

```bash
# Compilación TypeScript del backend
pnpm --filter backend build

# Compilación de producción y verificación TypeScript del frontend
pnpm --filter frontend build

# Suites de infraestructura y plataforma (Redis, Socket.IO, Helmet, Compression, Alertas)
pnpm --filter backend test tests/redis-integration.test.ts tests/socketio-integration.test.ts tests/platform-optimization.test.ts

# Suite de catálogos, maestros y RBAC
pnpm --filter backend test tests/catalog.test.ts

# Ejecutar toda la suite del backend
pnpm --filter backend test
```

---

## Inventario de Suites en `backend/tests/`

| Suite | Alcance Principal |
| :--- | :--- |
| `redis-integration.test.ts` | Healthcheck Redis, `CacheService` (hit/miss/fallback), rate limiting `429`, logout/revocación JWT y exportaciones asíncronas `/api/exports/jobs` |
| `socketio-integration.test.ts` | Handshake JWT, rechazo de no autenticados, salas por usuario/rol, broadcast de tasa BCV, `export:completed` y `auth:force-logout` |
| `platform-optimization.test.ts` | Cabeceras `helmet`, `X-Request-Id` (Pino), compresión `gzip` y `POST /api/dashboard/alerts/run-check` (RBAC) |
| `catalog.test.ts` | Catálogos base, maestros de inventario y RBAC 100% Administrador |
| `inventory-adjustment.test.ts` | Ajustes de inventario, mermas y trazabilidad Kardex |
| `requests.test.ts` | Ventana operativa, cupo semanal, aprobación y despachos multi-lote |
| `purchase-requisition.test.ts` | Preórdenes y conversión a órdenes de compra |
| `service-orders.test.ts`, `supplier-crud.test.ts` | Órdenes de servicio y CRUD/validación de proveedores |
| `bank-account-and-payments.test.ts`, `treasury-payments.test.ts` | Cuentas bancarias, pagos directos y tesorería |
| `phase1` – `phase4` y `lab-*.test.ts` | Laboratorio clínico, aislamiento por área, corridas semanales, calibradores, investigación, reportes y cotejo de neveras |

> [!TIP]
> Cuando las pruebas de integración corran contra una base de datos PostgreSQL compartida, es recomendable ejecutarlas de forma secuencial si realizan limpieza de registros entre suites (`--fileParallelism=false`).
