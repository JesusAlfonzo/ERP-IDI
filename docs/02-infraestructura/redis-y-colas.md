---
title: Redis, Caché y Colas (BullMQ)
description: Estrategia Cache-Aside, resiliencia con fallback automático, colas de exportación CSV y jobs programados en ERP-IDI.
sidebar_position: 3
tags: [infraestructura, redis, cache, bullmq, colas]
---

# Redis, Caché y Colas (BullMQ)

Redis 7 desempeña cuatro roles simultáneos en ERP-IDI: **caché de lecturas frecuentes**, **control de seguridad (blacklist JWT y rate limiting)**, **motor de colas BullMQ** y **bus Pub/Sub para Socket.IO**.

> [!IMPORTANT]
> En `docker-compose.yml`, Redis se ejecuta con `--maxmemory-policy noeviction` (requisito obligatorio de BullMQ para no perder metadatos de trabajos). Por ello, todas las claves de caché y blacklist definen **TTLs explícitos**.

---

## Resiliencia y Fallback Automático

El cliente (`backend/src/config/redis.ts`) opera con `lazyConnect: true` y manejo controlado de errores:
- Si Redis está apagado o deshabilitado (`REDIS_ENABLED=false`), `CacheService` consulta directamente PostgreSQL.
- El *rate limiter* cambia automáticamente a un bucket en memoria.
- Las exportaciones asíncronas cambian a ejecución no bloqueante en memoria (`setImmediate`).
- El servidor nunca se cae por una desconexión temporal de Redis.

---

## Mapa de Claves de Caché (`CacheService`)

Todas las claves usan el prefijo configurable `REDIS_KEY_PREFIX` (por defecto `erp:`).

| Dominio | Claves | TTL | Invalidación |
| :--- | :--- | :---: | :--- |
| **Catálogos y Maestros** | `catalog:categories`, `catalog:brands`, `catalog:units`, `catalog:locations:with-fridges`, `catalog:locations:masters` | 300 s | Al crear, editar o eliminar desde `CatalogService` o `InventoryMasterService` |
| **Departamentos** | `catalog:departments:active`, `catalog:departments:all` | 300 s | Al mutar en `DepartmentService` |
| **Monedas y Tasas BCV** | `currencies:list`, `exchange-rates:latest`, `exchange-rates:current` | 120 s | Al registrar o actualizar tasas en `CurrencyService` o `exchange-rate.controller` |
| **Dashboard KPIs** | `dashboard:metrics:u:<id>:r:<roles>` | 45 s | TTL corto + `DashboardService.invalidateCache()` en eventos operativos |
| **Notificaciones** | `dashboard:notifications:u:<id>:r:<roles>` | 30 s | TTL corto + filtrado de `dismissedIds` en memoria |
| **Resultados CSV** | `export:result:<jobId>` | 900 s | Expiración automática (15 min) |

---

## Colas BullMQ

### 1. Cola de Exportaciones (`backend/src/queues/export.queue.ts`)
- **Cola:** `exports` (concurrencia: `2`, reintentos: `2`).
- **Tipos soportados:** `inventory-valuation` y `kardex`.
- **Flujo:** `POST /api/exports/jobs` responde `202 Accepted` → Worker genera el CSV → guarda resultado en Redis por 15 min → emite evento Socket.IO `export:completed` al usuario solicitante.

### 2. Cola de Alertas Programadas (`backend/src/queues/scheduler.queue.ts`)
- **Cola:** `scheduler` (*Repeatable Jobs* idempotentes vía `upsertJobScheduler`):
  - `daily-inventory-alerts` (`30 7 * * *` diario): revisa lotes vencidos, lotes por vencer (`<= 30 días`) y productos bajo `minStockAlert`. Notifica a `ADMINISTRADOR`, `COORDINADOR` y `ALMACENISTA`.
  - `weekday-exchange-rate-reminder` (`30 8 * * 1-5` lun–vie): verifica si ya existe tasa BCV del día y notifica a `ADMINISTRADOR` y `ADMINISTRACION` si está pendiente.
- **Disparo manual:** `POST /api/dashboard/alerts/run-check` (solo `ADMINISTRADOR` / `COORDINADOR`).
