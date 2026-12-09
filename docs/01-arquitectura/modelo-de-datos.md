---
title: Modelo de Datos
description: Dominios de Prisma ORM, relaciones principales en PostgreSQL 16 e índices compuestos de rendimiento.
sidebar_position: 3
tags: [arquitectura, postgresql, prisma, base-de-datos]
---

# Modelo de Datos (PostgreSQL + Prisma)

El esquema relacional reside en `backend/prisma/schema.prisma` y organiza el ERP en **16 dominios funcionales** con integridad referencial estricta y soporte multimoneda (`Decimal(18, 2)` / `Decimal(18, 4)`).

---

## Diagrama Entidad-Relación de Alto Nivel

```mermaid
erDiagram
    User ||--o{ UserRole : tiene
    Role ||--o{ UserRole : asigna
    Department ||--o{ Request : origina
    Department ||--o{ PurchaseRequisition : solicita

    Product ||--o{ StockBatch : almacena
    Location ||--o{ StockBatch : ubica
    Location ||--o{ Fridge : contiene

    Supplier ||--o{ Order : provee
    PurchaseRequisition ||--o{ Order : genera
    Order ||--o{ OrderItem : detalla
    Order ||--o{ OrderInvoice : factura
    Order ||--o{ PaymentOrder : liquida
    BankAccount ||--o{ BankAccountMovement : registra

    Request ||--o{ RequestItem : incluye
    StockMovement ||--o{ StockMovementItem : mueve
    StockBatch ||--o{ StockMovementItem : afecta

    LabArea ||--o{ LabReagentUnit : gestiona
    LabWeeklyRun ||--o{ LabRunConsumption : registra
    LabWeeklyRun ||--o{ LabConsumptionAuditLog : audita
    Fridge ||--o{ FridgePhysicalAudit : coteja

    ResearchProject ||--o{ ResearchTrial : ejecuta
    ResearchProject ||--o{ ResearchDonation : recibe
```

---

## Catálogo de Dominios

| # | Dominio | Modelos Principales |
| :--- | :--- | :--- |
| 1–2 | **Seguridad y Acceso (RBAC)** | `User`, `Role`, `Permission`, `RolePermission`, `UserRole`, `RefreshToken` |
| 3 | **Monedas y Tasas BCV** | `Currency`, `CurrencyExchange` |
| 4 | **Organización y Catálogo** | `Department`, `Category`, `Brand`, `Unit`, `Supplier`, `Product` |
| 5 | **Infraestructura Física** | `Location`, `Fridge` |
| 6 | **Compras y Tesorería** | `PurchaseRequisition`, `Order`, `OrderItem`, `OrderInvoice`, `OrderPayment`, `DirectPayment`, `PaymentOrder`, `TreasuryPayment`, `TreasuryPaymentLine`, `BankAccount`, `BankAccountMovement` |
| 7 | **Stock Central y Kardex** | `StockBatch`, `StockMovement`, `StockMovementItem` |
| 8 | **Laboratorio (Neveras/Reactivos)** | `LabReagentUnit`, `LabStockMovement` |
| 9–11 | **Solicitudes, Incidencias y Ventana** | `Request`, `RequestItem`, `BatchIncident`, `RequestWindowConfig` |
| 12 | **Maestros Operativos** | `PaymentMethodCatalog`, `JustificationConcept` |
| 13–14 | **Laboratorio Clínico y Auditoría 5D** | `LabArea`, `UserLabArea`, `LabExam`, `LabAreaProduct`, `LabExamProduct`, `LabInternalRequest`, `LabWeeklyRun`, `LabRunConsumption`, `LabConsumptionAuditLog` |
| 15 | **Investigación y Docencia** | `ResearchProject`, `ResearchProjectMember`, `ResearchInvestor`, `ResearchInvestment`, `ResearchDonation`, `ResearchStockTransfer`, `ResearchTrial`, `ResearchFinding` |
| 16 | **Cotejo Físico de Neveras** | `FridgePhysicalAudit`, `FridgePhysicalAuditItem` |

---

## Índices Compuestos de Rendimiento

Además de llaves primarias y restricciones únicas, se mantienen índices compuestos específicos (migración `20261209130000_add_performance_indexes`) para las consultas de mayor carga:

| Tabla | Índice | Consulta Optimizada |
| :--- | :--- | :--- |
| `stock_batches` | `(product_id, status, expiration_date)` | Selección FEFO (First-Expired, First-Out) |
| `stock_batches` | `(status, expiration_date)` | Alertas automáticas de vencimiento |
| `stock_movements` | `(created_at)` y `(type, created_at)` | Historial Kardex y filtros por tipo |
| `requests` | `(user_id, status, updated_at)` y `(status, updated_at)` | Notificaciones y bandeja de solicitudes |
| `purchase_requisitions` | `(created_by_id, status, updated_at)` y `(status, updated_at)` | Seguimiento de preórdenes |
| `orders` | `(status, created_at)` y `(supplier_id)` | Bandeja de compras y cuentas por pagar |
| `lab_consumption_audit_logs` | `(lab_reagent_unit_id, created_at)`, `(lab_area_id, concept)` | Trazabilidad 5D y reportes financieros |

---

## Convenciones de Serialización
- Los identificadores de alto volumen (`Order`, `Request`, `StockBatch`, `StockMovement`, `Product`, etc.) utilizan `BigInt`.
- El backend convierte `BigInt` de forma segura mediante `serializeBigInt()` (`backend/src/utils/serializer.ts`) antes de responder JSON o almacenar en Redis.
