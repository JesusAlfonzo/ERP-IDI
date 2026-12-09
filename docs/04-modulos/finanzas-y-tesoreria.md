---
title: Finanzas, Multimoneda y Tesorería
description: Gestión multimoneda (USD/EUR/VES), tasas oficiales BCV en tiempo real, cuentas bancarias, órdenes de pago y pagos directos.
sidebar_position: 5
tags: [modulos, finanzas, tesoreria, bcv, multimoneda]
---

# Finanzas, Multimoneda y Tesorería

Administra el flujo financiero institucional en un entorno **multimoneda** (Bolívares `VES/VED`, Dólares `USD` y Euros `EUR`), garantizando trazabilidad exacta de tasas BCV, saldos bancarios y liquidación de compromisos.

---

## Submódulos Financieros

1. **Monedas y Tasas de Cambio BCV (`/api/currencies`, `/api/exchange-rates`):**
   - Historial diario por fecha exacta (`@db.Date`) en `CurrencyExchange`.
   - Consulta de tasa vigente (`GET /api/exchange-rates/current`) y tasa por fecha (`GET /api/exchange-rates/by-date?date=YYYY-MM-DD`).
   - **Caché + Tiempo Real:** Las tasas vigentes se cachean en Redis (TTL 2 min). Al registrar o actualizar una tasa, el backend invalida la caché y emite `exchange-rate:updated` a todos los usuarios conectados por Socket.IO para actualizar inmediatamente el Navbar y las pantallas financieras.
   - **Recordatorio automático:** BullMQ verifica de lunes a viernes a las `08:30` si ya existe tasa del día.
2. **Cuentas Bancarias y Movimientos (`/api/financial/bank-accounts`):**
   - Catálogo de cuentas institucionales por moneda (nacional o divisas) con control de saldo y libro de movimientos (`BankAccountMovement`).
3. **Pagos Directos (`/api/financial/direct-payments`):**
   - Registro de egresos operativos sin orden de compra previa (servicios, caja chica, viáticos), especificando beneficiario, concepto, método de pago (`PaymentMethodCatalog`), cuenta origen y referencia.
4. **Tesorería y Órdenes de Pago (`/api/treasury`):**
   - Gestión de `PaymentOrder` vinculadas a órdenes de compra o servicio.
   - Liquidación mediante `TreasuryPayment` y `TreasuryPaymentLine` (soporta pagos parciales o combinados desde múltiples cuentas/métodos), generando automáticamente los débitos en `BankAccountMovement` y actualizando el estado de deuda.

---

## Rutas Frontend
- `/admin/financial/payments` — Pagos directos, órdenes de pago y tesorería
- `/purchasing/debts` y `/purchasing/debts/payment` — Gestión y liquidación de cuentas por pagar
- Widget de **Tasa BCV en vivo** en el `Navbar` (actualizable por roles autorizados con difusión inmediata)
