---
title: Bienvenida a ERP-IDI
description: Documentación técnica, arquitectónica y funcional del sistema ERP-IDI del Instituto de Inmunología (UCV).
sidebar_position: 1
tags: [erp-idi, introduccion, indice]
---

# Documentación Oficial de ERP-IDI

**ERP-IDI** es un sistema integral de planificación de recursos diseñado para gestionar el flujo completo de suministros, reactivos clínicos, compras, finanzas multimoneda e investigación científica del **Instituto de Inmunología Dr. Nicolás E. Bianco C. (UCV)**.

Esta documentación sigue el enfoque **Docs-as-Code**: cada documento posee metadatos YAML (*frontmatter*), diagramas Mermaid y enlaces relativos que permiten publicarla sin fricción en plataformas como **Docusaurus**, **VitePress**, **Astro Starlight** o **MkDocs Material**.

---

## Mapa General

### 01 · Arquitectura y Diseño
- [Stack Tecnológico](./01-arquitectura/stack-tecnologico.md) — Versiones, librerías y justificación técnica por capa.
- [Arquitectura del Sistema](./01-arquitectura/arquitectura-sistema.md) — Diagrama de componentes, monorepo y flujos HTTP/WebSocket/Colas.
- [Modelo de Datos](./01-arquitectura/modelo-de-datos.md) — Dominios Prisma/PostgreSQL, diagrama ER e índices de rendimiento.
- [Diseño y Experiencia de Usuario (UX)](./01-arquitectura/diseno-y-ux.md) — Sistema visual, componentes UI, TanStack Query y virtualización.

### 02 · Infraestructura y Operación
- [Instalación y Desarrollo Local](./02-infraestructura/instalacion-desarrollo.md) — Variables de entorno, migraciones y comandos diarios.
- [Despliegue en Intranet (Docker + Nginx)](./02-infraestructura/despliegue-intranet.md) — Topología en red local puerto 80 sin dominio público ni SSL.
- [Redis, Caché y Colas (BullMQ)](./02-infraestructura/redis-y-colas.md) — Estrategia Cache-Aside, fallback automático, exportaciones y cron jobs.
- [Tiempo Real con WebSockets (Socket.IO)](./02-infraestructura/tiempo-real-websockets.md) — Handshake JWT, Redis Adapter, salas y catálogo de eventos.

### 03 · Seguridad y Control de Acceso
- [Autenticación, Sesiones y Endurecimiento](./03-seguridad/autenticacion-y-sesiones.md) — JWT con `jti`, blacklist en Redis, cierre forzado, rate limit y Helmet.
- [Roles y Permisos (RBAC)](./03-seguridad/roles-y-permisos-rbac.md) — Matriz de roles institucionales y protección en API y UI.

### 04 · Módulos Funcionales
- [Dashboard y Notificaciones](./04-modulos/dashboard-y-notificaciones.md)
- [Inventario, Catálogos y Kardex](./04-modulos/inventario-y-catalogos.md)
- [Solicitudes Internas y Despachos](./04-modulos/solicitudes-y-despachos.md)
- [Compras, Proveedores y Preórdenes](./04-modulos/compras-y-preordenes.md)
- [Finanzas, Multimoneda y Tesorería](./04-modulos/finanzas-y-tesoreria.md)
- [Laboratorio Clínico y Auditoría 5D](./04-modulos/laboratorio-clinico.md)
- [Investigación y Docencia](./04-modulos/investigacion-y-docencia.md)
- [Calidad, Cuarentena y Cotejo de Neveras](./04-modulos/calidad-y-auditorias.md)
- [Reportes y Exportaciones](./04-modulos/reportes-y-exportaciones.md)

### 05 · Referencia Técnica
- [Referencia de API REST](./05-referencia/api-rest.md)
- [Pruebas Automatizadas y Calidad](./05-referencia/pruebas-y-calidad.md)
- [Guía de Migración a Herramientas de Documentación](./05-referencia/guia-migracion-docs.md)
