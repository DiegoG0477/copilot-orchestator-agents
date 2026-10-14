---
name: orch-retro
description: Retrospectiva de una sesión del Copilot Orchestrator: sugiere mejoras al entorno del agente a partir de trazas, uso e incidentes, ordenadas por severidad.
---

## Qué hace

Diagnóstico de solo lectura del entorno del agente. Revisa trazas y uso ya registrados y propone cambios al entorno: navegación, checks automáticos, estándares, steering files, economía de tools y no-ops.

Usa únicamente el MCP `copilot-workers`. Es diagnóstico: NO llames `mark_supervisor_turn`, NO abras turnos de trabajo, NO inicies workers, NO edites archivos. No uses Bash, Read ni Edit del supervisor.

## Fuentes permitidas

- `work_usage(kind="global", parameters={period:"7d"})`: uso global por día, modelo y rol.
- `work_usage(kind="trace", parameters={...})`: trazas de sesión con avisos (`warnings`), fingerprints de validación repetidos, `cacheReadShare` y fallos por tool.
- `work_usage(kind="incidents")`: incidentes recientes reportados con `work_report_issue` (solo lectura, acotado).
- `work_usage(kind="runtime")`: identidad y herramientas del runtime.
- `work_status(workspace, taskId)`: solo si el usuario indica una tarea concreta; requiere `workContext`.

## Categorías a revisar

1. **Navegación:** lecturas repetidas, compactaciones, uso de CodeGraph cuando había índice.
2. **Checks automáticos:** fingerprints de validación repetidos, checks declarados que no se ejecutaron.
3. **Estándares:** huecos del `CODE_PROFILE` o de `AGENTS.md` que causaron fallos.
4. **Steering files:** tamaño de `AGENTS.md` y de la política de worker si se ven truncados o ignorados.
5. **Economía de tools:** fallos por tool, `cacheReadShare` bajo, duraciones atípicas.
6. **No-ops:** capacidades seleccionadas que no cambiaron el resultado.

## Formato de salida

Lista ordenada de mayor a menor severidad (alta, media, baja). Cada sugerencia incluye:

- Categoría y síntoma observado, con cifras.
- Evidencia enlazable: `taskId`, `runId` o `incidentId`.
- Archivo donde se cambiaría (por ejemplo `AGENTS.md`, `SUPERVISOR.md`, `install.sh`, o la capacidad afectada).

Si no hay evidencia suficiente, dilo y no propongas cambios. Una corrida sin datos reales no es un fallo: informa que no hay muestra.

Atribución: inspirado en `retro` de mattpocock/skills (MIT), commit `49dd158`.
