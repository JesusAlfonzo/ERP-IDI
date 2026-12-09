---
title: Solicitudes Internas y Despachos
description: Flujo completo de solicitudes departamentales, ventana operativa semanal, aprobaciones y despachos parciales/totales multi-lote.
sidebar_position: 3
tags: [modulos, solicitudes, despachos, fefo]
---

# Solicitudes Internas y Despachos

Gestiona el requerimiento de insumos desde los distintos departamentos hacia el almacén central, aplicando reglas de ventana operativa, cupos semanales y despacho multi-lote con trazabilidad en Kardex.

---

## Ciclo de Vida de una Solicitud

```mermaid
stateDiagram-v2
    [*] --> PENDIENTE: Usuario crea solicitud
    PENDIENTE --> RECHAZADA: Dirección / Almacén rechaza
    PENDIENTE --> APROBADA: Aprobación con cantidades autorizadas
    APROBADA --> DESPACHADA_PARCIAL: Despacho parcial multi-lote
    DESPACHADA_PARCIAL --> DESPACHADA_PARCIAL: Entregas adicionales
    DESPACHADA_PARCIAL --> COMPLETADA: 100% despachado
    APROBADA --> COMPLETADA: Despacho total en una entrega
```

---

## Reglas de Negocio Clave

1. **Ventana Operativa y Cupo Semanal (`RequestWindowConfig`):**
   - Los usuarios con rol `SOLICITANTE` solo pueden registrar solicitudes dentro del horario y días habilitados (salvo suspensión de ventana) y respetando `maxWeeklyRequestsPerUser` por ciclo semanal (`weeklyTokenCycle`).
   - Los usuarios `ADMINISTRADOR` no tienen restricción de cupo semanal.
2. **Aprobación Obligatoria:**
   - Está estrictamente prohibido despachar una solicitud en estado `PENDIENTE`. Debe pasar primero por `approveRequest` definiendo `quantityApproved` por renglón.
   - Una solicitud aprobada puede permanecer en estado *Standby* (`APROBADA`) hasta que almacén asigne los lotes físicos.
3. **Despacho Multi-Lote (`dispatchRequest`):**
   - Permite asignar cantidades desde uno o varios lotes `DISPONIBLE` por cada ítem.
   - Descuenta `StockBatch.currentQuantity`, genera el `StockMovement` tipo `DESPACHO_SOLICITUD` y cambia automáticamente a `DESPACHADA_PARCIAL` o `COMPLETADA`.
4. **Notificaciones en Tiempo Real:**
   - Al crear solicitud → evento Socket.IO a `ADMINISTRADOR`, `COORDINADOR` y `ALMACENISTA`.
   - Al aprobar, rechazar o despachar → evento Socket.IO directo al solicitante (`user:<userId>`) + invalidación del caché del dashboard.

---

## Rutas Frontend y Backend
- **API:** `/api/requests` (`GET`, `POST`, `PATCH /:id`, `POST /:id/approve`, `POST /:id/reject`, `POST /:id/dispatch`, `GET /window-status`)
- **UI:** `/requests`, `/requests/new`, `/requests/[id]`, `/requests/[id]/dispatch`, `/coordinator/requests`
