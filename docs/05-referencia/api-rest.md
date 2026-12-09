---
title: Referencia de API REST
description: Mapa de prefijos de endpoints REST de ERP-IDI, contratos de respuesta y acceso a Swagger OpenAPI.
sidebar_position: 1
tags: [referencia, api, rest, swagger, openapi]
---

# Referencia de API REST

El backend expone una API REST JSON bajo el prefijo `/api` (configurable vía `NEXT_PUBLIC_API_URL`) y documentación OpenAPI interactiva en:
- **Swagger UI:** `GET /api/docs`
- **Especificación JSON:** `GET /api/docs.json`

Todas las rutas protegidas requieren cabecera `Authorization: Bearer <JWT>`.

---

## Mapa de Endpoints por Dominio

| Prefijo | Módulo | Endpoints Destacados |
| :--- | :--- | :--- |
| `/api/health` | Salud del sistema | `GET /` (estado de PostgreSQL, Redis y Socket.IO) |
| `/api/auth` | Autenticación | `POST /login` (con rate limit), `POST /logout`, `GET /me`, `PATCH /change-password` |
| `/api/users` | Usuarios y RBAC | CRUD de usuarios, roles, restablecimiento de contraseña |
| `/api/dashboard` | Dashboard y Alertas | `GET /metrics`, `GET /notifications`, `POST /alerts/run-check` |
| `/api/catalog` | Catálogo Base | Categorías, marcas, unidades, ubicaciones, catálogo de productos |
| `/api/inventory/masters` | Maestros de Inventario | CRUD administrativo de categorías, marcas, unidades, ubicaciones, métodos de pago y conceptos |
| `/api/products` | Productos | CRUD de productos, SKU, unidades y parámetros de reactivos |
| `/api/inventory` | Stock, Kardex y Ajustes | Lotes, movimientos Kardex, ajustes positivos/negativos y cuarentena |
| `/api/requests` | Solicitudes Internas | CRUD, `GET /window-status`, aprobar, rechazar y despachar multi-lote |
| `/api/suppliers` | Proveedores | CRUD de proveedores (alias `/api/purchasing/suppliers`, `/api/purchasing/providers`) |
| `/api/purchase-requisitions` | Preórdenes | CRUD, cambios de estado y conversión a orden de compra |
| `/api/orders` | Compras y Facturación | Órdenes de compra/servicio, recepción en almacén, facturas y pagos |
| `/api/currencies` | Monedas | Listado de monedas y registro de tasas |
| `/api/exchange-rates` | Tasas BCV | `GET /current`, `GET /by-date?date=YYYY-MM-DD`, actualización con broadcast Socket.IO |
| `/api/financial/bank-accounts` | Cuentas Bancarias | Cuentas institucionales y movimientos bancarios |
| `/api/financial/direct-payments` | Pagos Directos | Registro y consulta de pagos directos |
| `/api/treasury` | Tesorería | Órdenes de pago, liquidaciones y cuentas por pagar |
| `/api/lab` | Laboratorio Clínico | Áreas, neveras, reactivos, solicitudes internas FEFO, corridas semanales y auditoría 5D |
| `/api/fridge-audits` | Cotejo de Neveras | Registro y consulta de auditorías físicas de neveras |
| `/api/research` | Investigación | Proyectos, inversionistas, donaciones, traslados, ensayos y hallazgos |
| `/api/reports` | Reportes | Reporte financiero por examen, consolidado por área y trazabilidad 4 fases |
| `/api/exports` | Exportaciones CSV | Síncronas (`/inventory-valuation`, `/kardex`) y asíncronas BullMQ (`/jobs`, `/jobs/:id`, `/jobs/:id/download`) |

---

## Formato Estándar de Respuestas

```json
{
  "status": "SUCCESS",
  "data": { "...": "..." }
}
```

Errores controlados:
- `400 BAD_REQUEST` — Validación Zod o regla de negocio incumplida.
- `401 UNAUTHORIZED` — Token ausente, expirado o revocado en Redis.
- `403 FORBIDDEN` — Rol insuficiente o acceso fuera de área asignada.
- `404 NOT_FOUND` — Recurso inexistente o trabajo de exportación expirado.
- `429 TOO_MANY_REQUESTS` — Límite de intentos excedido (incluye cabecera `Retry-After`).
