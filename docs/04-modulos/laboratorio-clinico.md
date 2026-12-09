---
title: Laboratorio Clínico y Auditoría 5D
description: Gestión de áreas clínicas, aislamiento de stock, neveras, reactivos, corridas semanales con calibradores y auditoría inmutable de 5 dimensiones.
sidebar_position: 6
tags: [modulos, laboratorio, reactivos, corridas, auditoria-5d]
---

# Laboratorio Clínico y Auditoría 5D

Módulo especializado para el control granular de reactivos, calibradores y exámenes diagnósticos en las áreas clínicas del instituto, garantizando trazabilidad desde el almacén central hasta el consumo real por prueba.

---

## Arquitectura Funcional del Laboratorio

```mermaid
flowchart LR
    ALM["Almacén Central\n(StockBatch · CLINICAL_ROUTINE)"] -->|"Traslado / Solicitud Interna FEFO"| UNIT["LabReagentUnit\n(Nevera + LabArea)"]
    UNIT -->|"Consumo en Corrida"| RUN["LabWeeklyRun\n(OPEN_ACCUMULATING -> CLOSED)"]
    RUN -->|"Doble descuento:\nKit + Calibrador"| VAR["Conciliación Física\n(yieldVariance)"]
    VAR --> LOG["LabConsumptionAuditLog\n(Auditoría Inmutable 5D)"]
```

---

## Capacidades Principales (`/api/lab`)

1. **Aislamiento Estricto por Área (`LabArea` + `UserLabArea`):**
   - Cada bioanalista solo accede a las unidades, neveras, solicitudes y corridas de sus áreas asignadas (ej. Inmunología, Hematología).
   - Separación obligatoria entre stock clínico (`CLINICAL_ROUTINE`) y stock de investigación (`RESEARCH_PROJECT`).
   - Los roles `COORDINADOR`, `COORDINADOR_LABORATORIO` y `ADMINISTRADOR` tienen visibilidad global.
2. **Solicitudes Internas y Sugerencia FEFO (`LabInternalRequest`):**
   - El bioanalista solicita reactivos a coordinación; el motor sugiere automáticamente el lote `EN_USO` o `SELLADO` más próximo a vencer (FEFO).
3. **Motor de Corridas Semanales (`LabWeeklyRun` + `LabRunConsumption`):**
   - Apertura de corrida (`OPEN_ACCUMULATING`) y cierre con **doble descuento automático** (kit principal + calibradores externos cuando el protocolo lo requiere).
   - **Conciliación física al vuelo (`yieldVariance`):**
     - *Over-yield* (rendimiento físico superior al teórico): absorbe el excedente en `yieldVariance` positivo sin bloquear la operación.
     - *Agotamiento prematuro*: registra `yieldVariance` negativo y marca la unidad como `AGOTADO`.
4. **Auditoría Inmutable de 5 Dimensiones (`LabConsumptionAuditLog`):**
   - Cada consumo/ajuste queda sellado con quién, cuándo, qué unidad/lote, en qué área/examen y bajo qué concepto auditable (`CLINICAL_EXAM`, `CALIBRATION`, `QUALITY_CONTROL`, `YIELD_VARIANCE`, `PHYSICAL_AUDIT`, etc.).

---

## Rutas Frontend
- `/lab/dashboard`, `/lab/fridges`, `/lab/requests`, `/lab/runs`, `/lab/runs/[id]/close`, `/lab/quality`, `/lab/reports`
- `/laboratory/consumption`, `/laboratory/fridges`
