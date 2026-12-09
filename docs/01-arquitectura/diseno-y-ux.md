---
title: Diseño y Experiencia de Usuario (UX)
description: Sistema visual, componentes reutilizables, gestión de estado con TanStack Query y virtualización en el frontend.
sidebar_position: 4
tags: [arquitectura, frontend, ux, ui, tanstack-query]
---

# Diseño y Experiencia de Usuario (UX)

El frontend en **Next.js 16 (App Router)** está diseñado para flujos operativos intensivos en datos (almacén, laboratorio, compras y tesorería), priorizando legibilidad, velocidad de respuesta y retroalimentación en tiempo real.

---

## Sistema Visual y Layout

- **Base estética:** Tailwind CSS 4 + primitivas accesibles de **Radix UI** (`Dialog`, `DropdownMenu`, `Select`, `Tabs`, `Tooltip`, `Switch`, `Checkbox`).
- **Estructura persistente (`AppLayout`):**
  - **Sidebar colapsable** (`Ctrl + B` / `Cmd + B`, preferencia guardada en `localStorage`) filtrado dinámicamente según los roles del usuario.
  - **Navbar superior** con breadcrumbs contextuales, indicador de tasa BCV vigente (USD/EUR), campanita de notificaciones en tiempo real y menú de usuario.
  - **RoleGuard:** Protege cada ruta del App Router validando los roles del usuario autenticado antes de renderizar la vista.
- **Impresión y PDF:** Clases utilitarias `no-print` / `print:hidden` en navegación y generación de documentos formales con `@react-pdf/renderer` (`components/pdf/`).

---

## Gestión de Estado de Servidor (TanStack Query)

`QueryProvider` (`frontend/src/components/providers/query-provider.tsx`) envuelve toda la aplicación desde `app/layout.tsx` con configuración adaptada a un ERP reactivo:

- `staleTime: 30_000` (30 s): evita recargas redundantes al navegar entre pestañas y módulos.
- `gcTime: 300_000` (5 min): mantiene caché en memoria para retorno instantáneo.
- `refetchOnWindowFocus: false`: la frescura se garantiza mediante invalidación dirigida por Socket.IO.
- **Hooks reutilizables** en `frontend/src/hooks/use-realtime-queries.ts`:
  - `useDashboardMetricsQuery()`
  - `useNotificationsQuery(excludeIds)`
  - `useExchangeRatesQuery()`
  - `useCurrenciesQuery()`

Cuando `RealtimeProvider` recibe eventos desde el servidor (`notification:new`, `notifications:refresh`, `exchange-rate:updated`), invalida automáticamente las claves correspondientes en `QueryClient`.

---

## Virtualización de Tablas (`VirtualTable`)

Para vistas con cientos o miles de filas (Kardex, lotes históricos, auditorías), se provee el componente reutilizable `frontend/src/components/common/VirtualTable.tsx` basado en `@tanstack/react-virtual`:

- Renderiza únicamente las filas visibles en el viewport + *overscan* configurable.
- Mantiene cabeceras fijas (`sticky top-0`) y medición dinámica de altura por fila.
- Soporta clic por fila, estilos condicionales y estado vacío personalizado.

---

## Notificaciones y Retroalimentación (Toasts)

El sistema de toasts (`frontend/src/utils/toast.ts`) soporta:
- Mensajes breves (`toast.success`, `toast.error`, `toast.info`).
- **Tarjetas interactivas en tiempo real** (`toast.notification`) con acabado translúcido (*Liquid Glass*), etiqueta de severidad (`INFO`, `WARNING`, `ALERT`, `SUCCESS`) y acción directa al hacer clic (navegación a la solicitud o descarga directa de un CSV generado por BullMQ).
