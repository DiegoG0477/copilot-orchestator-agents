---
name: orch-usage
description: Reporte global de consumo de AI Credits de Copilot del MCP por día, 7 días, 30 días o mes calendario, sin importar proyecto.
---

Usa exclusivamente el MCP `copilot-workers`. Este comando es de diagnóstico: no marques un nuevo supervisor turn y no lances workers.

Interpreta el argumento así:
- vacío, `day`, `today` => `global_usage(period="day", detail="auto")`
- `YYYY-MM-DD` => `global_usage(period="day", date="YYYY-MM-DD", detail="auto")`
- `7d` => `global_usage(period="7d", detail="summary")`
- `7d YYYY-MM-DD` => mismo rango de 7 días terminando en esa fecha
- `30d` => `global_usage(period="30d", detail="summary")`
- `30d YYYY-MM-DD` => mismo rango de 30 días terminando en esa fecha
- `YYYY-MM` o `month YYYY-MM` => `global_usage(period="month", month="YYYY-MM", detail="summary")`
- agrega `full` para detalle completo de tareas/sesiones en rangos de varios días.

Mantén `includeQuota=true`.

Presenta el resultado preservando los números del tool. Para un día destaca:
- AI credits totales;
- modelos y créditos;
- sprints/workspaces;
- tareas;
- sesiones con rol/profile/model, credits, duración/model calls/tool calls;
- supervisor turns.

Para 7d/30d/mes destaca primero la tabla/resumen diario:
- fecha;
- credits totales;
- créditos por modelo;
- proyectos/workspaces principales.
Después muestra totales globales del rango, modelos, roles/profiles y top tasks/sessions.

Aclara siempre que el histórico proviene de telemetría local del orchestrator y NO incluye Copilot usado fuera de este MCP. `quotaNow` sí es una captura actual de la cuenta.

Ejemplos:
- `/orch-usage`
- `/orch-usage 2026-09-30`
- `/orch-usage 7d`
- `/orch-usage 30d`
- `/orch-usage 2026-09`
- `/orch-usage 2026-09 full`
