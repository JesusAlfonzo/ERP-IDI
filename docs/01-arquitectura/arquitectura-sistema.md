---
title: Arquitectura del Sistema
description: Topología de componentes, estructura del monorepo y flujos de comunicación de ERP-IDI.
sidebar_position: 2
tags: [arquitectura, componentes, monorepo]
---

# Arquitectura del Sistema

ERP-IDI adopta una arquitectura **cliente-servidor desacoplada** con capa de caché/colas en **Redis**, comunicación reactiva vía **Socket.IO** y un **Reverse Proxy Nginx** que unifica el tráfico en red local.

---

## Diagrama de Componentes

```mermaid
flowchart TB
    subgraph Client["Navegador (Red Local / Intranet)"]
        UI["Next.js 16 + React 19"]
        TQ["TanStack Query Cache"]
        WS_C["RealtimeProvider (Socket.IO Client)"]
        UI <--> TQ
        WS_C -->|"Invalidación + Toasts"| TQ
    end

    NGINX["Nginx Reverse Proxy (:80)\nGzip + WS Upgrade"]

    subgraph Backend["Backend Node.js (:3001)"]
        MW["Helmet · Compression · Pino · CORS · RateLimit"]
        AUTH["AuthMiddleware (JWT + Redis Blacklist)"]
        CTRL["Controllers + Routes (Express 5)"]
        SVC["Domain Services (Lógica de Negocio)"]
        CACHE["CacheService (Cache-Aside)"]
        RT["RealtimeService + Socket.IO Server"]
        Q["BullMQ Workers (Exports + Scheduler)"]

        MW --> AUTH --> CTRL --> SVC
        SVC <--> CACHE
        SVC --> RT
        SVC --> Q
        Q --> RT
    end

    subgraph Data["Persistencia y Mensajería"]
        PG[("PostgreSQL 16\nPrisma ORM + Índices")]
        REDIS[("Redis 7\nCaché · Blacklist · BullMQ · Pub/Sub")]
    end

    UI -->|"HTTP /api/*"| NGINX
    WS_C <-->|"WebSocket /socket.io/*"| NGINX
    NGINX -->|"/"| UI
    NGINX -->|"/api & /socket.io"| MW
    SVC --> PG
    Q --> PG
    CACHE -.->|"Fallback automático"| REDIS
    Q -.->|"Fallback en memoria"| REDIS
    RT -.->|"Redis Adapter"| REDIS
```

---

## Estructura del Monorepo

```text
ERP-IDI/
├── backend/
│   ├── prisma/              # schema.prisma, migraciones SQL y seed.ts
│   ├── src/
│   │   ├── config/          # env, prisma, redis, socket, logger, swagger
│   │   ├── controllers/     # Adaptadores HTTP por dominio
│   │   ├── middlewares/     # auth, role, validate, rate-limit, error
│   │   ├── queues/          # BullMQ: export.queue.ts, scheduler.queue.ts
│   │   ├── routes/          # Definición de endpoints REST
│   │   ├── schemas/         # Validadores Zod
│   │   ├── services/        # Lógica de negocio, caché y tiempo real
│   │   └── utils/           # Serializadores BigInt, paginación, formateadores VE
│   └── tests/               # Suites de integración Vitest + Supertest
├── frontend/
│   └── src/
│       ├── app/             # Next.js App Router: login y (dashboard)/*
│       ├── components/      # layout, providers, realtime, common, ui, pdf
│       ├── hooks/           # use-realtime-queries, use-debounce, use-pagination
│       ├── lib/             # api-client (Axios), socket.ts, csv.ts
│       ├── services/        # Clientes tipados por módulo
│       ├── types/           # Contratos TypeScript
│       └── utils/           # toast, currency, formatters
├── nginx/
│   └── nginx.conf           # Proxy inverso intranet puerto 80
├── docs/                    # Documentación Docs-as-Code (esta carpeta)
├── docker-compose.yml       # Pila completa: db, redis, backend, frontend, nginx
└── pnpm-workspace.yaml      # Configuración del monorepo
```

---

## Principios Arquitectónicos Clave

1. **Separación por capas en Backend:** `Routes → Middlewares (Auth/RBAC/Zod) → Controllers → Services → Prisma`. Las transacciones financieras y de inventario utilizan `prisma.$transaction`.
2. **Resiliencia con Fallback Automático:** Redis acelera lecturas, revocación de JWT y colas BullMQ, pero si Redis no está disponible temporalmente, el backend degrada de forma segura hacia PostgreSQL y memoria sin detener la operación.
3. **Eventos Reactivos en Tiempo Real:** Los cambios de estado en solicitudes, preórdenes, tasas BCV, exportaciones y seguridad de usuarios emiten eventos Socket.IO que actualizan el frontend e invalidan las consultas de TanStack Query al instante.
4. **Trazabilidad Estructural:** Cada petición HTTP recibe un `X-Request-Id` registrado por Pino, y las operaciones de inventario y laboratorio generan registros inmutables (Kardex y `LabConsumptionAuditLog`).
