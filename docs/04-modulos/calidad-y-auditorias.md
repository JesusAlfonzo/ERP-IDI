---
title: Calidad, Cuarentena y Cotejo de Neveras
description: Control de lotes en cuarentena, incidencias técnicas, mermas y auditorías de cotejo físico de neveras.
sidebar_position: 8
tags: [modulos, calidad, cuarentena, auditoria, neveras]
---

# Calidad, Cuarentena y Cotejo de Neveras

Asegura la integridad física y sanitaria de los reactivos e insumos almacenados, gestionando bloqueos por cuarentena, incidencias técnicas y auditorías periódicas de inventario en equipos de frío.

---

## Submódulos de Calidad

### 1. Cuarentena e Incidencias de Lotes (`BatchIncident`)
- Permite mover lotes desde `DISPONIBLE` a `CUARENTENA` ante fallas de cadena de frío, empaques dañados, defectos de fábrica o dudas de estabilidad.
- Un lote en `CUARENTENA` queda **excluido automáticamente** de sugerencias FEFO y despachos hasta su resolución (liberación a `DISPONIBLE` o descarte definitivo con registro en Kardex).

### 2. Auditoría de Cotejo Físico de Neveras (`/api/fridge-audits`)
- **Modelos:** `FridgePhysicalAudit` y `FridgePhysicalAuditItem`.
- Permite a Coordinación / Administración / Laboratorio realizar inventarios físicos de una nevera (`Fridge`) comparando:
  - **Stock teórico del sistema** vs. **conteo físico real** por cada `LabReagentUnit`.
- **Efectos automáticos al cerrar el cotejo (transacción ACID):**
  - Calcula varianzas positivas y negativas por unidad.
  - Actualiza las existencias reales de cada vial/kit en nevera (marcando automáticamente en `AGOTADO` las unidades que llegaron a `0`).
  - Genera registros inmutables en `LabConsumptionAuditLog` (Auditoría 5D) documentando cada diferencia encontrada.

---

## Rutas Frontend
- `/quality` y `/quality/quarantine` — Bandeja de control de calidad y cuarentena
- `/purchasing/quarantine`, `/inventory/quality`, `/lab/quality` — Vistas contextuales por área
- `/coordinator/fridge-audit` y `/coordinator/quarantine` — Cotejo físico de neveras y resoluciones
