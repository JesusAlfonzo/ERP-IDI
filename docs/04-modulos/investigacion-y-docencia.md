---
title: Investigación y Docencia
description: Gestión de proyectos científicos, investigadores, inversionistas, donaciones, traslados de stock, ensayos y hallazgos.
sidebar_position: 7
tags: [modulos, investigacion, docencia, proyectos, donaciones, ensayos]
---

# Investigación y Docencia

Administra el ciclo financiero, logístico y científico de los proyectos de investigación y docencia del instituto, manteniendo **separación contable y física** respecto a la rutina clínica.

---

## Entidades y Flujo del Módulo (`/api/research`)

```mermaid
flowchart LR
    INV["Inversionistas /\nFondos"] --> PROJ["ResearchProject\n(Miembros + Presupuesto)"]
    DON["Donaciones\n(ResearchDonation)"] -->|"StockBatch\n(RESEARCH_PROJECT)"| PROJ
    ALM["Almacén Central"] -->|"ResearchStockTransfer"| PROJ
    PROJ --> TRIAL["ResearchTrial\n(Ensayos y Consumos)"]
    TRIAL --> FIND["ResearchFinding\n(Hallazgos y Resultados)"]
```

---

## Capacidades Principales

1. **Proyectos y Equipo (`ResearchProject` + `ResearchProjectMember`):**
   - Registro de líneas de investigación, responsable, fechas, estado, presupuesto y equipo investigador.
2. **Financiamiento e Inversionistas (`ResearchInvestor` + `ResearchInvestment`):**
   - Seguimiento de aportes financieros por entidad/patrocinador y moneda.
3. **Donaciones y Traslados de Insumos (`ResearchDonation` + `ResearchStockTransfer`):**
   - Ingreso de insumos donados directamente como lotes etiquetados con `ownershipType = RESEARCH_PROJECT` vinculados al proyecto (`researchProjectId`).
   - Traslado controlado de insumos desde almacén hacia un proyecto específico, evitando mezclar costos clínicos con costos de investigación.
4. **Ensayos y Hallazgos (`ResearchTrial`, `ResearchTrialConsumption`, `ResearchFinding`):**
   - Registro de consumos de reactivos/insumos por ensayo con vínculo directo a `LabConsumptionAuditLog` (`researchTrialId`) para consolidación financiera separada (`Clínico vs. Investigación`).
   - Documentación estructurada de hallazgos y resultados científicos por proyecto.

---

## Rutas Frontend
- `/research/projects` — Gestión de proyectos e investigadores
- `/research/donations` — Registro de donaciones e insumos asignados
- `/research/trials` — Ensayos, consumos y hallazgos
