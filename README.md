# ERP-IDI · Sistema de Gestión de Compras, Inventario y Laboratorio

Plataforma ERP institucional desarrollada para el **Instituto de Inmunología Dr. Nicolás E. Bianco C. (UCV)**. Centraliza el ciclo operativo de inventario (FEFO y Kardex), solicitudes departamentales, compras y preórdenes, tesorería multimoneda (USD/EUR/VES), laboratorio clínico con auditoría 5D, investigación y docencia, calidad/cuarentena y reportería ejecutiva.

---

## Stack Principal

| Capa | Tecnología |
| :--- | :--- |
| **Frontend** | Next.js 16 (App Router + Turbopack), React 19, TypeScript, Tailwind CSS 4, Radix UI, TanStack Query, TanStack Virtual, Socket.IO Client |
| **Backend** | Node.js, Express 5, TypeScript, Prisma ORM 6, Zod, Helmet, Compression, Pino |
| **Base de Datos** | PostgreSQL 16 (índices compuestos para FEFO, Kardex y notificaciones) |
| **Caché y Colas** | Redis 7 (`ioredis`) con fallback automático + BullMQ (exportaciones CSV y alertas programadas) |
| **Tiempo Real** | Socket.IO + `@socket.io/redis-adapter` (salas por usuario y rol) |
| **Infraestructura** | Monorepo `pnpm`, Docker Compose y Reverse Proxy Nginx (puerto 80 para intranet) |

---

## Inicio Rápido

### Desarrollo local (Monorepo pnpm)
```bash
pnpm install
pnpm --filter backend db:generate
pnpm --filter backend exec prisma migrate deploy
pnpm dev
```

### Despliegue en Red Local / Intranet (Docker + Nginx)
```bash
docker compose up -d --build
```
- **Aplicación unificada (Intranet):** `http://<IP-DEL-SERVIDOR>` (puerto `80`)
- **Health Check:** `http://<IP-DEL-SERVIDOR>/api/health`
- **Documentación OpenAPI (Swagger):** `http://<IP-DEL-SERVIDOR>/api/docs`

---

## Mapa de Documentación (`/docs`)

Toda la documentación técnica y funcional se encuentra organizada en formato **Docs-as-Code** dentro de [`docs/`](docs/index.md), lista para migrar directamente a Docusaurus, VitePress, Astro Starlight o MkDocs.

| Sección | Contenido | Enlace |
| :--- | :--- | :--- |
| **Introducción** | Visión general y guía de navegación | [`docs/index.md`](docs/index.md) |
| **01 · Arquitectura** | Stack tecnológico, arquitectura de componentes, modelo de datos y diseño UX | [`01-arquitectura/`](docs/01-arquitectura/arquitectura-sistema.md) |
| **02 · Infraestructura** | Instalación local, despliegue intranet Nginx, Redis/BullMQ y Socket.IO | [`02-infraestructura/`](docs/02-infraestructura/despliegue-intranet.md) |
| **03 · Seguridad** | Autenticación JWT + revocación Redis, rate limiting y matriz RBAC | [`03-seguridad/`](docs/03-seguridad/autenticacion-y-sesiones.md) |
| **04 · Módulos** | Documentación detallada de los 9 módulos funcionales del ERP | [`04-modulos/`](docs/04-modulos/dashboard-y-notificaciones.md) |
| **05 · Referencia** | Mapa de API REST, pruebas Vitest y guía de publicación en portal docs | [`05-referencia/`](docs/05-referencia/api-rest.md) |
