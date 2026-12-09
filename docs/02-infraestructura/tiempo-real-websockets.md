---
title: Tiempo Real con WebSockets (Socket.IO)
description: Arquitectura de Socket.IO, autenticación en handshake JWT, Redis Adapter, salas y catálogo completo de eventos.
sidebar_position: 4
tags: [infraestructura, websockets, socketio, tiempo-real]
---

# Tiempo Real con WebSockets (Socket.IO)

ERP-IDI integra **Socket.IO** sobre el mismo servidor HTTP de Express (`backend/src/config/socket.ts`) y un cliente centralizado en Next.js (`frontend/src/components/realtime/realtime-provider.tsx`), reduciendo el *polling* HTTP del navegador en ~90%.

---

## Flujo de Conexión y Autenticación

```mermaid
sequenceDiagram
    participant FE as Frontend (RealtimeProvider)
    participant IO as Socket.IO Server
    participant REDIS as Redis (Blacklist + Adapter)

    FE->>IO: connect({ auth: { token: JWT } })
    IO->>IO: jwt.verify(token)
    IO->>REDIS: TokenRevocationService.isTokenRevoked()
    alt Token válido y activo
        IO->>IO: join("user:<id>", "role:<ROLE>", "broadcast:authenticated")
        IO-->>FE: connect (200 / 101 Switching Protocols)
    else Token ausente, inválido o revocado
        IO-->>FE: connect_error ("UNAUTHORIZED")
    end
```

---

## Arquitectura de Salas y Escalabilidad

- **`user:<id>`:** Eventos privados (aprobación/rechazo/despacho de solicitudes propias, exportación lista, cierre de sesión forzado).
- **`role:<ROLE>`:** Eventos dirigidos a equipos operativos (ej. `role:ALMACENISTA`, `role:COMPRAS`, `role:ADMINISTRADOR`, `role:COORDINADOR`, `role:ADMINISTRACION`).
- **`broadcast:authenticated`:** Eventos globales para toda la institución (ej. actualización de Tasa BCV).
- **Redis Adapter (`@socket.io/redis-adapter`):** Se adjunta automáticamente cuando Redis está listo (`attachRedisAdapterToSocket()`), permitiendo escalar a múltiples instancias del backend. Si Redis no está activo, opera con el adaptador en memoria sin errores.

---

## Catálogo de Eventos (`RealtimeService`)

| Evento | Dirección | Destino | Payload Principal | Efecto en Frontend |
| :--- | :---: | :--- | :--- | :--- |
| `notification:new` | S → C | `user:<id>` / `role:<ROLE>` | `{ title, message, type, link, createdAt }` | Muestra `toast.notification` clicable + refresca campanita e invalida React Query |
| `notifications:refresh` | S → C | `user:<id>` / `role:<ROLE>` | `{ ts }` | Dispara `idi:notifications-refresh` e invalida `['notifications']` y `['dashboard']` |
| `exchange-rate:updated` | S → C | `broadcast:authenticated` | `{ usdRate, eurRate, effectiveDate, updatedAt }` | Actualiza tasa en Navbar, invalida `['exchange-rates']` y muestra toast informativo |
| `export:completed` | S → C | `user:<id>` | `{ jobId, type, filename, downloadUrl, completedAt }` | Muestra toast interactivo con descarga directa autenticada del CSV |
| `export:failed` | S → C | `user:<id>` | `{ jobId, type, error }` | Muestra `toast.error` con detalle del fallo |
| `auth:force-logout` | S → C | `user:<id>` | `{ reason, timestamp }` | Muestra alerta, cierra socket, limpia sesión y redirige a `/login` |

---

## Polling de Respaldo en Navbar

En `frontend/src/components/layout/navbar.tsx`, `useRealtime()` controla el intervalo de respaldo:
- **Socket conectado:** respaldo cada **60 segundos**.
- **Socket desconectado:** respaldo cada **15 segundos**.
