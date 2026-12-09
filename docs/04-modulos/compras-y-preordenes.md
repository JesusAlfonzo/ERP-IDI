---
title: Compras, Proveedores y Preórdenes
description: Gestión de proveedores, requisiciones/preórdenes de compra, adjudicación, órdenes de compra/servicio y recepción en almacén.
sidebar_position: 4
tags: [modulos, compras, proveedores, preordenes, ordenes]
---

# Compras, Proveedores y Preórdenes

Abarca el proceso completo de abastecimiento externo: registro de proveedores, levantamiento de preórdenes departamentales, adjudicación a órdenes de compra o servicio, facturación y recepción física en almacén.

---

## Flujo de Abastecimiento

```mermaid
flowchart LR
    PR["Preorden / Requisición\n(BORRADOR -> EN_COTIZACION)"] -->|"convertToOrder()"| OC["Orden de Compra / Servicio\n(ADJUDICADA)"]
    OC -->|"Recepción en Almacén"| STK["StockBatch + Kardex\n(ENTRADA_COMPRA)"]
    OC -->|"Facturación"| INV["OrderInvoice"]
    OC -->|"Cuentas por Pagar"| PAY["PaymentOrder / Tesorería"]
```

---

## Componentes del Módulo

1. **Proveedores (`/api/suppliers`, `/api/purchasing/suppliers`):**
   - Registro con RIF validado (formateo venezolano), tipo de proveedor (`SupplierType`), contactos, teléfonos y datos bancarios.
2. **Preórdenes / Requisiciones (`/api/purchase-requisitions`):**
   - Permiten consolidar necesidades departamentales con cantidades estimadas y justificación.
   - Estados: `BORRADOR` → `EN_COTIZACION` → `ADJUDICADA` / `CANCELADA`.
   - Al crearse, notifica por Socket.IO a `ADMINISTRADOR`, `COORDINADOR` y `COMPRAS`; al adjudicarse o cambiar estado, notifica al usuario creador.
   - `convertToOrder()` crea la `Order` formal vinculada (`requisitionId`) y marca la preorden como `ADJUDICADA`.
3. **Órdenes de Compra y Servicio (`/api/orders`):**
   - Soporte multimoneda (`USD`, `EUR`, `VES`) con tasa de cambio registrada y cálculo automático de base imponible, ítems exentos (`isExempt`), IVA y totales en USD y Bs.
   - Recepción física parcial o total en almacén que genera lotes (`StockBatch`) con número de lote, ubicación y fecha de vencimiento, creando el asiento `ENTRADA_COMPRA` en el Kardex.
   - Registro de facturas (`OrderInvoice`) y seguimiento de saldos pendientes hacia Tesorería.

---

## Rutas Frontend
- `/purchasing/requisitions` — Bandeja, creación y adjudicación de preórdenes
- `/purchasing/orders` — Órdenes de compra/servicio, edición y recepción física
- `/purchasing/suppliers` y `/purchasing/providers` — Directorio de proveedores
- `/purchasing/debts` — Cuentas por pagar vinculadas a compras
