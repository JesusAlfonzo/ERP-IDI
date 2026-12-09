---
title: Stack Tecnológico
description: Inventario completo de tecnologías, frameworks y librerías utilizadas en ERP-IDI.
sidebar_position: 1
tags: [arquitectura, stack, tecnologias]
---

# Stack Tecnológico

ERP-IDI está construido como un **monorepo TypeScript** gestionado con **pnpm workspaces** (`backend` y `frontend`), priorizando tipado estricto de extremo a extremo, alto rendimiento en consultas y resiliencia operativa en entornos de intranet.

---

## Resumen por Capa

### Frontend (`frontend/`)
| Tecnología | Versión | Propósito |
| :--- | :--- | :--- |
| **Next.js** | `16.3.x` | Framework React con App Router y compilador Turbopack |
| **React** | `19.2.x` | Biblioteca de interfaz de usuario con React Compiler |
| **TypeScript** | `5.x` | Tipado estático de componentes, servicios y contratos API |
| **Tailwind CSS** | `4.x` | Sistema de estilos utilitario y diseño responsivo |
| **Radix UI** | Varios | Primitivas accesibles (Dialog, Dropdown, Select, Tabs, Tooltip, etc.) |
| **TanStack Query** | `5.x` | Caché de estado servidor, deduplicación e invalidación por WebSockets |
| **TanStack Virtual** | `3.x` | Virtualización de tablas de gran volumen (`VirtualTable`) |
| **Socket.IO Client** | `4.x` | Conexión WebSocket autenticada con reconexión automática |
| **React Hook Form + Zod** | `7.x` / `4.x` | Gestión y validación declarativa de formularios |
| **@react-pdf/renderer** | `4.9.x` | Generación de documentos PDF descargables/imprimibles |
| **Axios** | `1.x` | Cliente HTTP con interceptores JWT y manejo centralizado de errores |
| **Lucide React** | `1.x` | Iconografía vectorial consistente |

### Backend (`backend/`)
| Tecnología | Versión | Propósito |
| :--- | :--- | :--- |
| **Node.js + Express** | Express `5.2.x` | Servidor HTTP REST modular con manejo nativo de promesas |
| **TypeScript** | `7.x` / `tsx` | Tipado estricto y ejecución rápida en desarrollo |
| **Prisma ORM** | `6.4.x` | Modelado relacional, migraciones SQL y cliente tipado |
| **PostgreSQL** | `16` (`alpine`) | Motor relacional transaccional ACID |
| **Redis + ioredis** | Redis `7` / `ioredis 6` | Caché Cache-Aside, blacklist JWT y rate limiting con fallback automático |
| **BullMQ** | `6.x` | Colas de trabajos en segundo plano (exportaciones CSV y cron jobs) |
| **Socket.IO + Redis Adapter** | `4.x` / `8.x` | Eventos en tiempo real y sincronización horizontal vía Pub/Sub |
| **Helmet + Compression** | `8.x` / `1.x` | Endurecimiento de cabeceras HTTP y compresión Gzip/Deflate |
| **Pino + pino-http** | `10.x` | Logging estructurado en JSON con `X-Request-Id` y latencias |
| **JWT + bcrypt** | `9.x` / `6.x` | Autenticación stateless con revocación y hash seguro de contraseñas |
| **Zod + Swagger UI** | `4.x` / `5.x` | Validación de payloads y documentación OpenAPI interactiva (`/api/docs`) |
| **Vitest + Supertest** | `5.x` / `7.x` | Pruebas unitarias y de integración HTTP/WebSocket |

### Infraestructura y Despliegue
| Componente | Tecnología | Propósito |
| :--- | :--- | :--- |
| **Gestor de paquetes** | `pnpm 11` | Monorepo eficiente con lockfile unificado |
| **Contenedores** | Docker Compose | Orquestación de `db`, `redis`, `backend`, `frontend` y `nginx` |
| **Reverse Proxy** | `nginx:1.27-alpine` | Punto de entrada único (puerto 80) para intranet con Gzip y WebSocket Upgrade |
