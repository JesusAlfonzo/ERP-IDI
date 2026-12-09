---
title: Roles y Permisos (RBAC)
description: Catálogo de roles institucionales, matriz de acceso por módulo y mecanismos de protección en backend y frontend.
sidebar_position: 2
tags: [seguridad, rbac, roles, permisos]
---

# Roles y Permisos (RBAC)

ERP-IDI implementa un control de acceso basado en roles (**RBAC**) aplicado en **dos capas independientes**:
1. **Backend:** Middleware `requireRoles([...])` (`backend/src/middlewares/role.middleware.ts`) sobre cada ruta Express.
2. **Frontend:** Filtrado de navegación en `Sidebar`/`Navbar` y validación estricta de ruta en `RoleGuard` (`frontend/src/components/auth/role-guard.tsx`).

---

## Catálogo de Roles del Sistema

| Rol | Perfil Operativo |
| :--- | :--- |
| `ADMINISTRADOR` | Control total del sistema, usuarios, maestros, finanzas, laboratorio e investigación |
| `COORDINADOR` | Supervisión ejecutiva, aprobaciones, reportes, auditorías de neveras y laboratorio |
| `ALMACENISTA` | Gestión de inventario central, recepción de compras, despachos, ajustes, cuarentena y Kardex |
| `COMPRAS` | Proveedores, preórdenes/requisiciones, cotizaciones, adjudicación y órdenes de compra |
| `ADMINISTRACION` | Tesorería, cuentas bancarias, tasas BCV, órdenes de pago, pagos directos y reportes financieros |
| `COORDINADOR_LABORATORIO` | Gestión de áreas de laboratorio, aprobación de solicitudes internas de reactivos y auditoría |
| `LABORATORIO` / `BIOANALISTA` | Operación en áreas asignadas (aislamiento estricto por `UserLabArea`), corridas semanales y consumos |
| `INVESTIGACION` / `DOCENCIA` | Proyectos de investigación, donaciones, ensayos clínicos/académicos y hallazgos |
| `SOLICITANTE` | Creación y seguimiento de solicitudes internas departamentales dentro de la ventana operativa |

---

## Matriz de Acceso por Módulo

| Módulo | Admin | Coord | Almacén | Compras | Admón | Lab / Bio | Inv / Doc | Solicitante |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Dashboard y Notificaciones** | Global | Global | Stock | Compras | Finanzas | Lab | Propio | Propio |
| **Usuarios y Seguridad** | Total | — | — | — | — | — | — | Perfil |
| **Maestros de Inventario** | Total | Lectura | Lectura | Lectura | Lectura | Lectura | Lectura | Lectura |
| **Inventario, Lotes y Kardex** | Total | Lectura | Total | Lectura | — | — | — | Catálogo |
| **Solicitudes y Despachos** | Total | Aprobar | Despachar | Crear | Crear | Crear | Crear | Crear |
| **Compras y Preórdenes** | Total | Aprobar | Recibir | Total | Lectura | — | — | — |
| **Tesorería y Tasas BCV** | Total | Lectura | — | Lectura | Total | — | — | Lectura tasa |
| **Laboratorio Clínico** | Total | Global | Traslados | — | — | Por área | — | — |
| **Investigación y Docencia** | Total | Global | Traslados | — | — | — | Total | — |
| **Exportaciones CSV / Jobs** | Total | Lectura | Total | Valoriz. | — | — | — | — |

---

## Reglas de Integridad Administrativa
- Un administrador **no puede desactivar su propia cuenta** ni revocarse a sí mismo el rol `ADMINISTRADOR`.
- El sistema impide revocar el rol al **último administrador activo** en la base de datos.
- En Laboratorio Clínico, un `BIOANALISTA` solo visualiza y consume reactivos pertenecientes a las áreas (`LabArea`) a las que está explícitamente asignado (`UserLabArea`).
