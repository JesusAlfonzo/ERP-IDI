---
title: Dashboard y Notificaciones
description: Métricas segmentadas por rol, alertas operativas en tiempo real y revisiones programadas de inventario y BCV.
sidebar_position: 1
tags: [modulos, dashboard, notificaciones, kpis, alertas]
---

# Dashboard y Notificaciones

El módulo de **Dashboard y Notificaciones** concentra la visibilidad ejecutiva y operativa del sistema, adaptando sus pestañas y métricas dinámicamente a los roles del usuario conectado.

---

## Segmentación de Métricas por Rol (`GET /api/dashboard/metrics`)

- **Sección Solicitante / Usuario:** Mis solicitudes recientes, conteo por estado, viales abiertos en laboratorio y estado de la ventana operativa semanal.
- **Sección Almacén:** Valorización de inventario, lotes próximos a vencer, alertas de stock bajo mínimo (`minStockAlert`), movimientos recientes y solicitudes pendientes de despacho.
- **Sección Compras:** Preórdenes activas, órdenes pendientes de recepción y montos comprometidos en USD/VES.
- **Sección Pagos / Finanzas:** Cuentas por pagar, pagos directos recientes, saldos bancarios consolidados y tasas BCV vigentes.
- **Sección Ejecutiva (`ADMINISTRADOR` / `COORDINADOR`):** Actividad agregada por departamento y consolidado global.

---

## Caché y Tiempo Real

- **Caché Redis:** `DashboardService.getDashboardMetrics` se cachea por `(userId, roles)` durante **45 segundos**, y `getNotifications` durante **30 segundos** (aplicando `dismissedIds` en memoria).
- **Invalidación automática:** Cambios en solicitudes, preórdenes o ejecuciones de `AlertCheckService` invocan `DashboardService.invalidateCache()` y emiten `notifications:refresh` / `notification:new` por Socket.IO.
- **Frontend:** `RealtimeProvider` refresca el Navbar e invalida las queries `['dashboard']` y `['notifications']` en TanStack Query.

---

## Alertas Automáticas y Disparo Manual

| Mecanismo | Frecuencia | Alcance | Destinatarios |
| :--- | :--- | :--- | :--- |
| `daily-inventory-alerts` (BullMQ) | Diario `07:30` | Lotes vencidos, por vencer (`<= 30 días`) y productos bajo mínimo | `ADMINISTRADOR`, `COORDINADOR`, `ALMACENISTA` |
| `weekday-exchange-rate-reminder` (BullMQ) | Lun–Vie `08:30` | Verifica si existe tasa BCV cargada para la fecha actual | `ADMINISTRADOR`, `ADMINISTRACION` |
| `POST /api/dashboard/alerts/run-check` | Bajo demanda | Ejecuta ambas revisiones inmediatamente y retorna el resumen | `ADMINISTRADOR`, `COORDINADOR` |
