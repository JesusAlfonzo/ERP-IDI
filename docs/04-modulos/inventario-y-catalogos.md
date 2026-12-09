---
title: Inventario, Catálogos y Kardex
description: Gestión de maestros de inventario, catálogo de productos, lotes FEFO, movimientos Kardex y ajustes/mermas.
sidebar_position: 2
tags: [modulos, inventario, catalogos, kardex, fefo]
---

# Inventario, Catálogos y Kardex

Controla el catálogo maestro de insumos y reactivos, las existencias físicas por lote con trazabilidad **FEFO** (*First-Expired, First-Out*), el libro **Kardex** inmutable y los ajustes o descartes por merma.

---

## Submódulos y Entidades

1. **Maestros de Inventario (`/api/inventory/masters` y `/api/catalog`):**
   - Categorías (`Category`), Marcas (`Brand`), Unidades de Medida (`Unit`), Ubicaciones Físicas (`Location`), Equipos de Frío (`Fridge`), Métodos de Pago (`PaymentMethodCatalog`) y Conceptos de Justificación (`JustificationConcept`).
   - Todas las lecturas maestras se sirven con caché **Cache-Aside** en Redis (TTL 5 min) e invalidación sincronizada al mutar desde cualquiera de los dos endpoints.
2. **Catálogo de Productos (`/api/products`):**
   - Control de SKU único, código de barras, unidad base vs. unidad de compra con factor de conversión (`conversionFactor`), exención de IVA (`isTaxExempt`), umbral de alerta (`minStockAlert`) y clasificación de reactivos clínicos (`isLabReagent`, `labItemType`, `theoreticalYield`, calibradores).
3. **Stock por Lotes (`StockBatch`):**
   - Cada ingreso crea o actualiza lotes con `lotNumber`, `locationId`, `costPrice`, `expirationDate`, `status` (`DISPONIBLE`, `CUARENTENA`, `AGOTADO`, `VENCIDO`, etc.) y `ownershipType` (`CLINICAL_ROUTINE` vs. `RESEARCH_PROJECT`).
   - Optimizado con índices compuestos `(product_id, status, expiration_date)` para selección FEFO instantánea.
4. **Kardex de Movimientos (`StockMovement` + `StockMovementItem`):**
   - Registra cada entrada por compra (`ENTRADA_COMPRA`), despacho de solicitud (`DESPACHO_SOLICITUD`), ajuste (`AJUSTE_INVENTARIO`), descarte/merma (`DESCARTE_MERMA`) o traslado a laboratorio (`TRASLADO_A_LABORATORIO`).
   - Indexado por `(created_at)` y `(type, created_at)` para consultas rápidas y exportaciones CSV.
5. **Ajustes y Mermas (`/api/inventory/adjustments`):**
   - Permite regularizaciones positivas/negativas con justificación obligatoria, actualizando `StockBatch` y generando automáticamente el asiento correspondiente en el Kardex dentro de una transacción ACID.

---

## Rutas Frontend
- `/inventory/products` — Existencias y gestión de productos/lotes
- `/inventory/catalog` — Catálogo general de insumos
- `/inventory/kardex` — Historial completo de movimientos
- `/inventory/adjustments` — Ajustes de inventario y mermas
- `/inventory/settings` — Maestros de categorías, marcas, unidades y ubicaciones
