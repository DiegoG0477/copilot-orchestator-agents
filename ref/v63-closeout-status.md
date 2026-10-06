# V6.3 closeout — Copilot CLI + progressive planner

Fecha: 6 de octubre de 2026.

## Gaps cerrados en código

| Gap | Estado | Evidencia |
| --- | --- | --- |
| work_investigate sin `instruction` | Implementado | `work_begin.next` publica argumentos requeridos; descripciones de tools y custom agent prohíben schema probing. |
| work_decide opaco | Implementado | `action=request/resolve` usa schemas discriminados y publica sus argumentos reales. |
| Trace sólo workers | Implementado | Cada handler de facade persiste `supervisor.facade.call`; trace separa supervisor/workers/workflow totals y reporta retries/contract errors. |
| Validación transport-level invisible | Limitación explícita | El MCP SDK rechaza algunos inputs antes del handler; trace expone `supervisorTransportValidationObserved=false` y warning, evitando reportar cobertura falsa. |
| Versión Copilot CLI no contractual | Implementado | Mínimo soportado `1.0.92`, verificado por preflight/doctor/launcher. |
| Auth/env sin preflight | Implementado | BYOK/env tokens, estado OAuth administrado y fallback `gh auth`; SDK catalog debe validar o la instalación falla cerrada. |
| Precedencia MCP por proyecto | Implementado | Preflight detecta `.mcp.json` / `.github/mcp.json` conflictivo antes de lanzar el custom agent. |
| E2E Copilot CLI real | Implementado como prueba live opt-in | `smoke:v63:copilot-cli:live`: binario real → agent → MCP → facade → worker → Validator → publish sobre repo temporal. No corre en CI por defecto. |
| Root-only planning | Implementado | `mode=root`, `decision=progressive_root`, placeholders no ejecutables y grupos PLANNING/BLOCKED. |
| Expansión on-demand | Implementado | `mode=group_expand` expande sólo un grupo y exige que quede READY. |
| Checkpoint → PLAN_GROUP | Implementado | Los group keys conservados registran lineage desde `PLAN_CHECKPOINT` al `PLAN_GROUP`. |
| PLAN estable durante expansión | Implementado | Group/root revisions permanecen bajo el mismo PLAN id; no invalidan slices en ejecución. |
| Pipelining | Infraestructura implementada | Planner tiene lock separado; dependencias bloquean implementación, no planificación anticipada. El trace mide solapamiento real cuando el supervisor emite calls concurrentes. |
| ROI/latencia/consumo progresivo | Instrumentado | Trace: root runs, expansion runs/credits, time-to-first-READY, credits-to-first-READY, overlap y pipeliningObserved. |

## Qué sigue requiriendo evidencia real

No se sintetizan ni se declaran PASS sin observarlos:

- resultado del live E2E en la cuenta Copilot del usuario;
- disponibilidad concreta de modelos/tier del catálogo autenticado;
- selección visual del agente en TUI de Antigravity cuando la CLI no expone una API verificable equivalente;
- pruebas físicas autorizadas en dispositivos reales;
- distribución de ROI/latencia/créditos bajo workloads de producción.

## Comandos de validación

```bash
npm test
copilot-orchestrator doctor
copilot-cli-orchestrator
```

Live Copilot CLI, sólo cuando se autorice consumo real:

```bash
ORCHESTRATOR_LIVE_COPILOT_E2E=1 npm run smoke:v63:copilot-cli:live
```

El test live no hace commit, push ni PR.
