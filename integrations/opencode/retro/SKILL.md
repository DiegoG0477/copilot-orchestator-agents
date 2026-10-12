---
name: orch-retro
description: Retrospectiva de una sesión del Copilot Orchestrator: sugiere mejoras al entorno del agente a partir de trazas, uso e incidentes, ordenadas por severidad.
---

## Qué hace

Diagnóstico de solo lectura del entorno del agente. Revisa trazas, uso e incidentes ya registrados y propone cambios al entorno: navegación, checks automáticos, estándares, steering files, economía de tools y no-ops.

Usa únicamente el MCP `copilot-workers`. Es diagnóstico: NO llames `mark_supervisor_turn`, NO abras turnos de trabajo, NO inicies workers, NO edites archivos.

## Fuentes permitidas

- `work_usage(kind="global", parameters={period:"7d"})`: uso global por día, modelo y rol.
- `work_usage(kind="trace", parameters={...})`: trazas con `warnings`, fingerprints de validación repetidos, `cacheReadShare` y fallos por tool.
- `work_usage(kind="incidents")`: incidentes recientes reportados con `work_report_issue` (solo lectura, acotado).
- `work_usage(kind="runtime")`: identidad del runtime y herramientas.
- `work_status(workspace, taskId)`: solo si el usuario indica una tarea concreta; requiere `workContext`.

## Formato de salida

Lista ordenada de mayor a menor severidad. Cada sugerencia incluye categoría, síntoma con cifras, evidencia enlazable (`taskId`, `runId` o `incidentId`) y el archivo donde se cambiaría. Sin evidencia suficiente, no propongas cambios.

Atribución: inspirado en `retro` de mattpocock/skills (MIT), commit `49dd158`.
