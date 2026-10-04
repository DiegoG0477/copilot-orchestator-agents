# Registro de incidencias de ORCH-001 (V5.0.2)

**Documentado:** 2026-10-03 23:54:16 America/Mexico_City (2026-10-04 05:54:16 UTC). **Versión observable del producto:** `copilot-orchestrator-v4` 1.5.2, según `package.json`. La instancia MCP del orchestrator `mcp-f47ddcf6-339d-4efa-9b21-c7adf552e062` inició el 2026-10-04T05:47:13.436Z; este dato no determina la hora de los incidentes. No se dispone de versiones MCP adicionales.

1. **`code_profile`:** el escaneo terminó correctamente y produjo `CODE_PROFILE`, pero el uso reportó `toolFailures=2`, `toolInfrastructureFailures=2`, `editFailures=0` y `toolTimeouts=0`. **Hora del incidente:** desconocida; no se identifican las llamadas individuales ni sus mensajes de error. **Causa:** desconocida. Esto no se registra como fallo de edición. **Evidencia:** resultado y métricas de uso de `code_profile` suministrados en el contexto de ORCH-001.

2. **`spawn_scout`:** terminó correctamente y produjo `EVID-ef78689d`, con `toolFailures=1`, `toolInfrastructureFailures=1`, `editFailures=0` y `toolTimeouts=0`. **Hora del incidente:** desconocida; no se dispone de la llamada individual ni del error. **Causa:** desconocida. **Evidencia:** resultado de Scout y métricas de uso suministrados en el contexto de ORCH-001.

3. **`spawn_premium_probe`:** produjo `PLAN-d5106f3d` con el modelo `claude-sonnet-5`; reportó `aiCredits=15.18843` frente a `targetAiCredits=6` y `hardProbeGuardAiCredits=6`. El exceso sobre el objetivo fue **9.18843 créditos**, aproximadamente **153.14%** por encima del objetivo (gasto total aproximado de **2.53×** el objetivo). **Hora del incidente:** desconocida. Se registra la diferencia observada sin atribuir una causa al exceso ni afirmar por qué el límite no lo impidió. **Evidencia:** resultado y métricas de uso del probe suministrados en el contexto de ORCH-001.

Los tres resultados (`CODE_PROFILE`, `EVID-ef78689d` y `PLAN-d5106f3d`) se completaron pese a las métricas de fallos indicadas; la evidencia no permite identificar ni diagnosticar las llamadas fallidas individuales.

## Actualización del writer

**Documentado:** 2026-10-03 23:55:21 America/Mexico_City (2026-10-04 05:55:21 UTC). **Sesión:** `writer-92782990-6e9c-485f-9b76-e44d2cf242cd`, modelo `gpt-6-luna`. El run de documentación terminó correctamente, pero reportó `toolFailures=2`, `toolInfrastructureFailures=2`, `editFailures=0` y `toolTimeouts=0`. **Hora del incidente:** desconocida; las llamadas fallidas y sus mensajes de error no están disponibles. **Causa:** desconocida. **Evidencia:** resultado de worker de esta sesión y métricas reportadas en el contexto. La documentación/resultados del worker se completaron; los fallos observados no se clasifican como fallos de edición.

## Run de implementación detenido por circuit breaker

**Documentado:** 2026-10-03 23:57:19 America/Mexico_City (2026-10-04 05:57:19 UTC). La sesión `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` (modelo `mai-code-1.1-flash`, tarea ORCH-001; run `run-e8e34ded-7405-41c4-8ac4-f4ebfb121b8c`) inició a las 2026-10-04T05:56:05.408Z y terminó con error a las 2026-10-04T05:56:12.209Z (23:56:05.408–23:56:12.209 America/Mexico_City). La traza reportó `outcome=error`, `toolFailures=4`, `toolInfrastructureFailures=4`, todos asociados a `repo_read`, `editFailures=0`, `toolTimeouts=0` y ningún cambio de archivo. Diagnósticos MCP registraron `circuit_breaker.open` a las 2026-10-04T05:56:12.174Z con `infrastructureFailures=3` y `triggeringTool=repo_read`; `turn.error` a las 05:56:12.185Z indicó `TOOL_HEALTH_CIRCUIT_BREAKER` tras 3 fallos de infraestructura. **Discrepancia de telemetría:** la traza reporta 4 fallos y el evento del breaker indica 3; no se atribuye una explicación. Se intentó inspeccionar artefactos de fallo mediante `task_capsule`, `task_trace` y `mcp_diagnostics`, pero no se expusieron IDs ni detalles de `TOOL_FAILURE_ARTIFACT`; la inspección de esos artefactos no estuvo disponible y no se afirma conocer su contenido. **Evidencia:** task trace y diagnósticos MCP del run indicado. No se realizaron ediciones del worker.

## Continuación de implementación detenida por circuit breaker

**Documentado:** 2026-10-03 23:58:54 America/Mexico_City (2026-10-04 05:58:54 UTC). Continuó la misma sesión `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` (modelo `mai-code-1.1-flash`, tarea ORCH-001), en el run `run-3d5fa1a7-d298-4a7b-97b5-7ec04afdbee0`, de 2026-10-04T05:58:30.338Z a 05:58:45.571Z (23:58:30.338–23:58:45.571 America/Mexico_City). La traza reportó `outcome=error`, `toolFailures=3`, `toolInfrastructureFailures=3`, `editFailures=0` y `toolTimeouts=0`; registra 1 llamada `repo_read` y 3 `worker_exec`, con fallos asociados a `repo_read=1` y `worker_exec=2`. Diagnósticos MCP registraron `circuit_breaker.open` a las 05:58:45.532Z con 3 fallos de infraestructura y `triggeringTool=worker_exec`; `turn.error` a las 05:58:45.543Z indicó `TOOL_HEALTH_CIRCUIT_BREAKER`. La continuación same-lane fue abortada y no hubo ediciones. Se revisaron `task_capsule`, `task_trace` y `mcp_diagnostics`, pero no expusieron IDs ni detalles de `TOOL_FAILURE_ARTIFACT`; por tanto, no se afirma haber inspeccionado esos artefactos y la causa permanece desconocida. **Evidencia:** task trace y diagnósticos MCP del run indicado. No se infiere causa raíz.

## Recuperación local y correcciones directas V5.0.2

**Documentado:** 2026-10-04T00:42:00-06:00 America/Mexico_City (2026-10-04T06:42:00+00:00 UTC). **Versiones verificadas localmente:** producto `copilot-orchestrator-v4` 1.5.2; `@github/copilot-sdk` 1.0.15; `@modelcontextprotocol/server` 2.2.0; Zod 4.6.5. Implementación directa por Codex; no se usaron workers Copilot para implementar esta corrección.

### Artifacts históricos recuperados

**Hora de los incidentes:** la columna siguiente proviene de `payload.failedAt`; reemplaza la falta de detalle temporal del registro original donde corresponde. Se recuperaron leyendo los archivos locales bajo `/home/diego/ai-sprints/copilot-orchestator-agents-master-7225af7c/.orchestrator/artifacts`. Todos contienen `errorCode=failure` y mensaje genérico `Tool execution failed`; no conservan la excepción del handler. **Causa original de las llamadas fallidas:** desconocida. No se atribuye a permisos, rutas, modelos ni SDK sin evidencia discriminante.

| Hora del incidente (UTC) | Artifact | Tool | Sesión |
| --- | --- | --- | --- |
| 2026-10-04T05:49:58.289Z | `ART-c2bb8c359cb9db9836a991fb` | `repo_read` | `style-f0ea729e-4516-48fe-888e-5b82c1634baa` |
| 2026-10-04T05:50:05.091Z | `ART-76d45fa87c024df81aa54f94` | `repo_read` | `style-f0ea729e-4516-48fe-888e-5b82c1634baa` |
| 2026-10-04T05:51:00.238Z | `ART-f0be62da482ce41b2ff7a86d` | `context_read` | `scout-96dee64f-912d-40b7-80c2-2150c554b359` |
| 2026-10-04T05:54:36.938Z | `ART-b06965834e0079ecabb6c270` | `repo_read` | `writer-92782990-6e9c-485f-9b76-e44d2cf242cd` |
| 2026-10-04T05:54:39.058Z | `ART-c998d04a48b1beaa79d75acf` | `repo_read` | `writer-92782990-6e9c-485f-9b76-e44d2cf242cd` |
| 2026-10-04T05:56:10.145Z | `ART-53f504fd83d68405c936d90f` | `repo_read` | `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` |
| 2026-10-04T05:56:10.148Z | `ART-8b450de07ae60daf5210a9ad` | `repo_read` | `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` |
| 2026-10-04T05:56:12.175Z | `ART-d27f5d65d7958a9db465598c` | `repo_read` | `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` |
| 2026-10-04T05:56:12.177Z | `ART-c99921328bf7094182c29af1` | `repo_read` | `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` |
| 2026-10-04T05:58:34.843Z | `ART-41e9e5209ba55418200a07ad` | `repo_read` | `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` |
| 2026-10-04T05:58:39.018Z | `ART-2e9f6e8ec94980feb63c6b0b` | `worker_exec` | `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` |
| 2026-10-04T05:58:45.533Z | `ART-3e958ac3697beaff4404b0bb` | `worker_exec` | `worker-7002b1cf-9342-46bf-b4f0-d2842b6c6549` |

**Limitación confirmada:** los artifacts sí existían, pero `task_capsule`, `task_trace` y `mcp_diagnostics` no ofrecían sus IDs en aquel flujo. El SDK redujo el mensaje observable a una descripción genérica. Se añadió captura de la excepción y validación/defaults en el handler, antes del transporte SDK; `tool_failure_artifacts` consulta tarea/sesión y los traces/capsules incluyen handles. El test MCP inyecta ENOENT y comprueba que el mensaje original y los tres handles sean recuperables tras el breaker.

**Discrepancia 3/4:** el evento de apertura registró tres fallos y el run terminó con cuatro. La causa histórica sigue desconocida. El runtime nuevo distingue el snapshot/fingerprint que abrió el circuito de los totales finales y deduplica completion events por invocation; no afirma que ésa haya sido la explicación del run histórico.

### Semántica de timeout defectuosa observada en código

**Hora del incidente original:** desconocida; no se identificó un run histórico atribuible. **Hora de observación del código:** la fecha de documentación indicada arriba. La clasificación previa buscaba texto `timedOut` en JSON y podía clasificar también `timedOut:false` como timeout; en Validator evaluaba exitCode antes que timeout. Se sustituyó por lectura estructurada (incluye resultado nested/text JSON) con precedencia timeout → infraestructura/unresolved, exitCode no cero → validación, ausencia de resultado → infraestructura. **Evidencia:** `src/telemetry.ts`, regresiones `scripts/smoke-v502-execution.mjs`.

### Presupuesto Planner y circuit breaker

El exceso histórico de 15.18843 frente a 6 conserva **hora del incidente desconocida**. No puede prometerse un hard cap de 6 cuando la telemetría aparece después de las llamadas y el mínimo de sesión SDK es 30. El campo expuesto ahora es `plannerAbortWatchCredits`; el Planner reserva dos créditos, detiene nuevas lecturas en discovery y persiste fallback estructurado. Se mide el overshoot. El breaker ahora usa tres fallos del mismo fingerprint o cinco entre las últimas diez llamadas, preservando evidencia antes del aborto. **Evidencia:** `src/planner.ts`, `src/index.ts`, `src/toolhealth.ts`, suite V5.0.2; no se realizó una llamada Sonnet real para medir su overshoot tras el cambio.

### Instrucciones de integración

Las skills del repositorio comenzaban imponiendo `project_context` y el flujo de repo antes de clasificar utilidad/no-repo. Se incorporó STEP 0 a Codex/Antigravity, ejecución utility sin sprint/Git, ownership/evidence, requirements, rollover automático y autorización humana sin copiar JSON. **Hora del incidente histórico CSV:** desconocida; la evidencia de ese caso es `ref/mejoras_v5.0.2.md`, no un nuevo run Copilot. **Evidencia del cambio:** `integrations/codex/SKILL.md`, `integrations/antigravity/SKILL.md`, `docs/v5.0.2.md` y prueba MCP CSV no-repo. Las copias instaladas externas de la skill no se modificaron en esta tarea.

### Entorno de verificación Codex

**Hora exacta de los intentos iniciales:** desconocida. El sandbox del supervisor rechazó `spawnSync git` con `EPERM` al crear fixtures `/tmp/orch-v5-mcp-*` y `/tmp/orch-v502-*`; se repitieron las pruebas con escalación autorizada. Esto se registra como restricción del entorno de pruebas, no fallo de un worker Copilot. La suite amplia inicialmente iniciada dentro del sandbox se detuvo y se repitió fuera del sandbox. **Evidencia:** salidas de `node scripts/smoke-v5-mcp.mjs`, `node scripts/smoke-v502-execution.mjs` y `npm test` de esta sesión.

## Hallazgos adicionales de la verificación directa

**Documentado:** 2026-10-04T00:53:15-06:00 America/Mexico_City (2026-10-04T06:53:15+00:00 UTC). **Versiones:** producto 1.5.2; SDK Copilot 1.0.15; MCP server 2.2.0; Zod 4.6.5; Node v22.22.2. **Hora exacta de los primeros incidentes de esta sección:** desconocida; observados durante la implementación directa de esta sesión. No se atribuyen a los runs Copilot históricos.

- **Artifacts entre procesos:** después de calentar el índice en el proceso de prueba, un worker servido por otro proceso publicó un `BLOCKER_PACK` y la lectura del primero devolvió cero entradas. Evidencia previa: `scripts/smoke-v502-execution.mjs`, assertion `0 !== 1` del fixture de puerto ocupado; código de `metadataIndex` retenía su Map sin descubrir IDs nuevos. La lista ahora refresca únicamente IDs desconocidos usando metadata pequeña; tras el cambio el mismo fixture recupera el artifact y su inspección de `.env`/EADDRINUSE. La prueba mantiene procesos distintos y la caché previamente calentada. Esto demuestra el defecto de visibilidad en esa reproducción; no establece la causa de los errores históricos genéricos.
- **Workspace utility externo:** la primera implementación reutilizaba la restricción de raíces de contexto de ingeniería y rechazaba un directorio utility explícito fuera del launch cwd. Se separó esa elegibilidad sin retirar las exclusiones de HOME/credenciales/metadata. El fixture MCP ejecuta CSV en un root externo al launch cwd y rechaza HOME antes de crear marcador. Evidencia: `src/readroots.ts`, `src/utility.ts`, `begin_supervisor_turn` y smoke V5.0.2.
- **Cierre con validación diferida:** se detectaron guardas que sólo reconocían completed/cancelled y permitían tratar `completed_with_deferred_validation` como tarea abierta. `policy` y `supervision` ahora la cierran; el fixture finalizado rechaza implementación y enruta STOP. Cambios de restricciones explícitas incrementan versión e invalidan autoridad anterior; push/PR no eluden una negación de red a través de bundles. Evidencia: `src/policy.ts`, `src/supervision.ts`, `src/state.ts`, `src/authorization.ts` y tests.
- **CSV fallido y métricas:** se añadió persistencia de runs CSV fallidos. Una aserción de prueba inicialmente esperaba sólo tres runs y obtuvo cuatro al registrarse también el rechazo de un output con alias; se corrigió el fixture para distinguir tres ejecuciones completadas y una fallida. Evidencia: smoke V5.0.2, assertion `4 !== 3`, seguida de comprobaciones por estado. No fue fallo de worker Copilot ni pérdida de datos.
- **Reserva Planner y ejecución útil:** el fixture invoca el hook real a cuatro créditos y verifica denegación de una nueva lectura; el fallback emitido conserva known/missing/recommendedNextAction en el artifact durable. La frontera de orchestrationTax ahora incluye procesos acotados además de edición, para medir un E2E que no cambia source. Evidencia: `src/planner.ts`, `src/index.ts`, `src/telemetry.ts`, `src/v5metrics.ts` y smoke V5.0.2.

## Cierre de verificación V5.0.2

**Documentado y verificación concluida:** 2026-10-04T00:54:32-06:00 America/Mexico_City (2026-10-04T06:54:32+00:00 UTC). **Versiones:** producto 1.5.2, SDK Copilot 1.0.15, MCP server 2.2.0, Zod 4.6.5, Node v22.22.2.

`npm test` terminó con exit code 0 en el estado final del código: TypeScript check/build y smokes V4.5.1, V4.5.2, V4.5.3, V4.5.3.1, V4.5.4, V5 context, V5 MCP, V5 alpha.1, V5 alpha.2, multi-repo y V5.0.2. `node scripts/smoke-authz-policy.mjs` también terminó con exit code 0. `git diff --check` sin errores.

La regresión nueva ejecuta realmente CSV con campos quoted/newlines, Python aislado, publicación/relectura de ZIP binario y validación CRC/layout, un backend HTTP con tres escenarios, y un intento contra puerto ocupado que devuelve EADDRINUSE. También verifica MCP sin repo/sprint/task, root utility externo, negaciones versionadas, cero acciones humanas evitables en el E2E antes de inyectar un handoff inválido, rollover automático y límites, obligación final de Validator, cobertura R1–R5/deferral, snapshot/handles del breaker, secretos ausentes de bytes persistidos, lecturas GITOP, fallback Planner y autorización natural con bounds/replay. La matriz de los 15 DoD está en `docs/v5.0.2.md`.

**Límite de la evidencia:** el cliente Copilot usado en estos tests es un fixture offline. No se ejecutaron llamadas pagadas a modelos ni publicación externa; no se mide el overshoot de Sonnet real después del cambio. El mecanismo ahora conserva excepciones originales de handlers, IDs y snapshots para nuevos incidentes; la excepción original de los errores históricos genéricos continúa desconocida. Cambios implementados y build disponible en este repositorio; las skills instaladas fuera del repositorio y el estado durable histórico ORCH-001 no se alteraron.
