---
title: Despliegue en Intranet (Docker + Nginx)
description: Arquitectura de despliegue local con Docker Compose y Reverse Proxy Nginx en puerto 80 sin dominio público ni SSL.
sidebar_position: 2
tags: [infraestructura, docker, nginx, intranet, despliegue]
---

# Despliegue en Intranet (Docker + Nginx)

ERP-IDI está preparado para operar dentro de la **red local (LAN / intranet)** de la institución sin necesidad de dominio expuesto a internet ni certificados SSL públicos.

---

## Topología de Contenedores

`docker-compose.yml` levanta 5 servicios coordinados:

| Servicio | Contenedor | Imagen / Build | Puerto Interno | Puerto Expuesto |
| :--- | :--- | :--- | :---: | :---: |
| **nginx** | `erp-idi-nginx` | `nginx:1.27-alpine` | `80` | `${NGINX_PORT:-80}:80` |
| **frontend** | `erp-idi-frontend` | `frontend/Dockerfile` | `3000` | `3000` |
| **backend** | `erp-idi-backend` | `backend/Dockerfile` | `3001` | `3001` |
| **db** | `erp-idi-db` | `postgres:16-alpine` | `5432` | `5432` |
| **redis** | `erp-idi-redis` | `redis:7-alpine` | `6379` | `6379` |

```mermaid
flowchart LR
    PC["Equipos de la Empresa\nhttp://<IP-SERVIDOR>"] --> NGINX["erp-idi-nginx (:80)"]
    NGINX -->|"/"| FE["erp-idi-frontend (:3000)"]
    NGINX -->|"/api/"| BE["erp-idi-backend (:3001)"]
    NGINX -->|"/socket.io/ (WS Upgrade)"| BE
    BE --> DB["erp-idi-db (:5432)"]
    BE --> REDIS["erp-idi-redis (:6379)"]
```

---

## Ventajas de Nginx en Red Local

1. **Un solo punto de acceso:** Los usuarios ingresan simplemente a `http://192.168.x.x` (o el nombre interno del servidor) sin recordar puertos.
2. **Cero problemas de CORS:** `frontend` se compila con `NEXT_PUBLIC_API_URL=/api`, por lo que las peticiones REST y WebSockets viajan al mismo origen.
3. **Soporte nativo de WebSockets:** `nginx/nginx.conf` configura `Upgrade` y `Connection "upgrade"` en `/socket.io/` con `proxy_read_timeout 86400s`.
4. **Compresión Gzip en borde:** Reduce el tráfico de red interna en respuestas JSON, JS, CSS y SVG.

---

## Comandos de Operación

```bash
# Construir y levantar toda la pila en segundo plano
docker compose up -d --build

# Aplicar migraciones de base de datos dentro del contenedor backend
docker compose exec backend pnpm exec prisma migrate deploy

# Verificar estado y healthchecks
docker compose ps
curl http://localhost/api/health

# Ver logs en vivo de un servicio
docker compose logs -f backend
docker compose logs -f nginx

# Detener la pila preservando datos (volúmenes postgres_data y redis_data)
docker compose down
```

---

## Verificación de Salud (`/api/health`)

El endpoint `GET /api/health` reporta en tiempo real el estado de los 3 subsistemas clave:

```json
{
  "status": "OK",
  "database": "CONNECTED",
  "redis": "CONNECTED",
  "websocket": {
    "status": "ACTIVE",
    "connections": 4,
    "adapter": "redis"
  },
  "timestamp": "2026-12-09T13:00:00.000Z"
}
```
