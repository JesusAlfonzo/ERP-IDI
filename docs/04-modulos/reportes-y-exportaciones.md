---
title: Reportes y Exportaciones
description: Reportería financiera y trazabilidad punta a punta, PDFs y exportaciones CSV síncronas y asíncronas con BullMQ.
sidebar_position: 9
tags: [modulos, reportes, exportaciones, csv, pdf, bullmq]
---

# Reportes y Exportaciones

Consolida la inteligencia operativa, financiera y de trazabilidad del instituto en vistas analíticas, documentos PDF y exportaciones CSV de alto volumen.

---

## Reportes Analíticos (`/api/reports`)

1. **Reporte Financiero por Examen:** Calcula el **sobrecosto real unitario** por examen diagnóstico agrupando corridas cerradas y desglosando consumos de kit principal, calibradores, controles de calidad y varianzas.
2. **Consolidado por Área (Clínico vs. Investigación):** Separa el gasto operativo de rutina clínica respecto al gasto imputado a proyectos de investigación.
3. **Trazabilidad Punta a Punta (4 Fases):** Reconstruye la cadena completa de custodia de un insumo/reactivo:
   `Orden de Compra → Lote en Almacén → Unidad en Nevera/Área → Corrida Semanal y Auditoría 5D`.
4. **Reportes de Inventario y PDFs:** Vistas imprimibles y generación de reportes PDF en cliente con `@react-pdf/renderer`.

---

## Exportaciones CSV (`/api/exports`)

El sistema ofrece **dos modos complementarios** para exportar `Valorización de Inventario` e `Historial Kardex`:

### 1. Descarga Síncrona Directa (retrocompatible)
- `GET /api/exports/inventory-valuation` (`ADMINISTRADOR`, `ALMACENISTA`, `COMPRAS`)
- `GET /api/exports/kardex` (`ADMINISTRADOR`, `ALMACENISTA`)

### 2. Exportación Asíncrona en Segundo Plano (BullMQ + Socket.IO)
Ideal para historiales Kardex extensos sin bloquear la petición HTTP:

```mermaid
sequenceDiagram
    participant U as Usuario (Frontend)
    participant API as Express (/api/exports/jobs)
    participant W as BullMQ Worker
    participant IO as Socket.IO

    U->>API: POST /api/exports/jobs { type: "kardex" }
    API-->>U: 202 Accepted { jobId, statusUrl, downloadUrl }
    W->>W: Genera CSV desde PostgreSQL
    W->>W: Guarda resultado en Redis (TTL 15 min)
    W->>IO: emit("export:completed") -> user:<id>
    IO-->>U: Toast interactivo "Exportación CSV lista"
    U->>API: GET /api/exports/jobs/:jobId/download
    API-->>U: Archivo CSV UTF-8 (BOM)
```

- Si Redis no está disponible, la cola opera automáticamente en **modo fallback en memoria** preservando los mismos endpoints y notificaciones.

---

## Rutas Frontend
- `/admin/reports` y `/admin/reports/traceability`
- `/inventory/reports` y `/lab/reports`
