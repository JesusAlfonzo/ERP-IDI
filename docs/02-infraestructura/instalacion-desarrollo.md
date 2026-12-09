---
title: Instalación y Desarrollo Local
description: Requisitos previos, variables de entorno, migraciones de base de datos y comandos de desarrollo para ERP-IDI.
sidebar_position: 1
tags: [infraestructura, instalacion, desarrollo, entorno]
---

# Instalación y Desarrollo Local

Esta guía cubre la puesta en marcha de **ERP-IDI** en una estación de desarrollo con **Node.js**, **pnpm** y **PostgreSQL 16** (y opcionalmente **Redis 7**).

---

## Requisitos Previos

- **Node.js** `>= 20.x`
- **pnpm** `11.x` (`corepack enable`)
- **PostgreSQL** `16` (local o vía Docker)
- **Redis** `7` *(opcional en desarrollo local: el backend cuenta con fallback automático)*

---

## Variables de Entorno

### Backend (`backend/.env`)

| Variable | Obligatoria | Valor por defecto | Descripción |
| :--- | :---: | :--- | :--- |
| `PORT` | No | `3000` (Docker: `3001`) | Puerto HTTP y Socket.IO del backend |
| `DATABASE_URL` | **Sí** | — | Cadena de conexión PostgreSQL para Prisma |
| `JWT_SECRET` | **Sí** | `jwt_default_secret_key` | Secreto de firma JWT (usar valor fuerte en producción) |
| `JWT_EXPIRES_IN` | No | `365d` | Vigencia de tokens JWT |
| `REDIS_URL` | No | `redis://localhost:6379` | URL de conexión a Redis |
| `REDIS_ENABLED` | No | `true` | `false` desactiva Redis explícitamente |
| `REDIS_KEY_PREFIX` | No | `erp:` | Prefijo de claves en Redis y BullMQ |
| `RATE_LIMIT_LOGIN_MAX` | No | `10` | Intentos máximos de login por ventana |
| `RATE_LIMIT_LOGIN_WINDOW_SEC` | No | `900` | Ventana del rate limiter (segundos) |
| `CORS_ORIGIN` | No | `localhost:3000,3001` | Orígenes adicionales permitidos (separados por coma) |
| `LOG_LEVEL` | No | `info` | Nivel de logging de Pino (`debug`, `info`, `warn`, `error`) |
| `CRON_INVENTORY_ALERTS` | No | `30 7 * * *` | Expresión cron para revisión diaria de inventario |
| `CRON_EXCHANGE_RATE_CHECK` | No | `30 8 * * 1-5` | Expresión cron para recordatorio de tasa BCV |

### Frontend (`frontend/.env.local`)

| Variable | Valor recomendado (local) | Valor en Docker/Nginx | Descripción |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3001/api` | `/api` | Base URL de API REST y Socket.IO |

---

## Pasos de Instalación

```bash
# 1. Instalar dependencias del monorepo
pnpm install

# 2. Generar Prisma Client y aplicar migraciones
pnpm --filter backend db:generate
pnpm --filter backend exec prisma migrate deploy

# 3. (Opcional) Sembrar datos iniciales
pnpm --filter backend db:seed

# 4. Iniciar backend y frontend en paralelo
pnpm dev
```

---

## Scripts Principales

| Comando | Descripción |
| :--- | :--- |
| `pnpm dev` | Inicia `backend` y `frontend` en modo desarrollo |
| `pnpm dev:backend` | Inicia solo el backend con recarga automática (`tsx watch`) |
| `pnpm dev:frontend` | Inicia solo Next.js en modo desarrollo |
| `pnpm build` | Compila ambos proyectos (`tsc` + `next build`) |
| `pnpm --filter backend test` | Ejecuta la suite Vitest del backend |
| `pnpm --filter backend db:migrate` | Crea/aplica migraciones de desarrollo Prisma |
