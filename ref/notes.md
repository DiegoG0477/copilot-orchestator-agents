# Notas de uso de orchestrator

<!-- Contenido siguiente conservado de la publicación ORCH-009. -->
# Notes

## Incidentes observados en la tarea ORCH-001

**Documentado:** 2026-10-01T22:26:03Z. Todos los timestamps de esta nota están en UTC. La hora del incidente y la hora de documentación se indican por separado cuando se conocen. **Versiones observables:** orchestrator 1.5.2; `@github/copilot-sdk` 1.0.15; `@modelcontextprotocol/server` 2.2.0 y `@modelcontextprotocol/core` 2.2.0.

1. **Fallo inicial al resolver supporting read root.** La primera llamada Scout falló con `ENOENT`/`realpath` al declarar `ref/notes.md` como `supportingReadRoot` cuando el archivo aún no existía. **Hora del incidente:** no recuperable. La siguiente sesión Scout exitosa comenzó a las 2026-10-01T21:56:15.799Z; esta hora no identifica ni estima la hora del fallo. La llamada fallida ocurrió antes de crear o iniciar una sesión, por lo que el protocolo MCP negociado no aplica. **Evidencia:** diagnóstico proporcionado para esta tarea; no hay evento de la llamada fallida en `mcp_diagnostics` ni en `task_trace`.

2. **Planner probes excedieron el límite de créditos.** El probe de 2026-10-01T21:59:02.337Z a 21:59:12.940Z consumió 6.18712 créditos frente al límite duro de 6 y abortó sin producir PLAN. Después de `gather evidence`, otro probe, de 2026-10-01T22:02:14.003Z a 22:02:54.500Z, consumió 9.62756 créditos frente al mismo límite y produjo `PLAN-172d7f76`. **Evidencia:** registros de uso y resultado del planner incluidos en el contexto de esta tarea.

3. **Worker barato detenido por el governor.** De 2026-10-01T22:10:18.623Z a 22:12:48.857Z, el worker barato fue detenido por `CHEAP_TURN_GOVERNOR` tras 37 llamadas, con 27 fallos de infraestructura reportados y sin cambios. **Evidencia:** resultado del worker incluido en el contexto de esta tarea.

4. **Validación y continuación de edición bloqueadas.** Validator, de 2026-10-01T22:20:11.516Z a 22:21:01.069Z, confirmó cero cambios y señaló que no había pruebas focalizadas para esta política. La continuación, de 2026-10-01T22:21:31.738Z a 22:24:58.028Z, reportó errores repetidos de `source_edit`, 3 fallos de edición y 9 fallos de infraestructura; no persistió archivos. **Evidencia:** resultados de Validator y de la continuación incluidos en el contexto de esta tarea.

5. **Cobertura incompleta de actividad en trazas.** `task_trace` muestra la advertencia `supervisor_activity_not_observed`; por tanto, las métricas disponibles no cubren las llamadas nativas del supervisor. **Evidencia:** advertencia del `task_trace` referida en el contexto de esta tarea.

Estos registros describen los resultados observados en esta tarea. No atribuyen al primer error una hora aproximada ni amplían las métricas más allá de la cobertura indicada por `task_trace`.

## Actualización de seguimiento

**Documentado:** 2026-10-01T22:29:50Z. Se mantienen las versiones observables indicadas arriba; timestamps en UTC.

1. **Nuevo fallo de edición tras renovar el writeScope.** El intento `source_edit` de 2026-10-01T22:28:23.657Z a 22:28:28.648Z terminó con `Error: Tool execution failed`, un fallo de edición y ningún cambio persistido. Antes del intento se renovó el writeScope del token de turno anterior al vigente, pero el error volvió a ocurrir. La hipótesis de token obsoleto no quedó confirmada; la renovación no resolvió el fallo. **Causa interna:** desconocida; no hay evidencia suficiente para atribuirla.

2. **Slice de política pendiente y sin pruebas ejecutadas.** El slice `shared-root-policy` quedó incompleto. `VALID-cb154623` confirmó que la política aún no existe y que no se ejecutaron pruebas. No se aplicó código de producto. **Evidencia:** resultado de Validator y resultado del intento de edición incluidos en el contexto de esta actualización.

3. **Resumen de cobertura de `task_trace`.** El acumulado hasta 2026-10-01T22:28:28.648Z informa 9 ejecuciones de worker, 27.1075705 créditos, 138 llamadas a herramientas, 52 fallos en total, incluidos 46 de infraestructura y 4 de edición/escritura. Advierte `supervisor_activity_not_observed`: las métricas no cuentan herramientas nativas del supervisor. Por ello, estas cifras no describen toda la actividad del supervisor. **Evidencia:** resumen de `task_trace` incluido en el contexto; su cobertura tiene esa limitación explícita.

4. **Fallos de infraestructura del writer.** El run que creó estos documentos registró 2 fallos de infraestructura de herramientas y terminó creando ambos archivos. **Evidencia:** resultado del writer incluido en el contexto de esta actualización.

Esta actualización complementa la nota anterior, no cambia sus horas ni atribuye causas no confirmadas. El problema de edición repetido permanece observado, pero su causa interna no está establecida.

## Estado comunicado durante la sesión

**Documentado:** 2026-10-01T22:36:55Z. Versiones del encabezado anterior; timestamps en UTC.

1. En ese momento, `AGENTS.md` y `ref/notes.md` estaban creados, pero el código seguía sin editarse: `source_edit` había vuelto a fallar después de renovar el writeScope. La tarea permanecía activa. Después, el usuario autorizó continuar los cambios directamente en el workspace.

2. En ese momento no se había aplicado código ni ejecutado pruebas. El trabajo directo autorizado queda fuera del estado descrito por esta entrada; esta nota conserva el registro temporal tal como se comunicó.

## Implementación directa y revisión del plan

**Documentado:** 2026-10-01T22:57:55Z. Timestamps en UTC. **Versiones del orchestrator involucradas:** producto 1.5.2; `@github/copilot-sdk` 1.0.15; servidor/core MCP 2.2.0.

1. **El plan omitió una prioridad del documento fuente.** `PLAN-172d7f76` recogió los slices de raíces de lectura, Git, scope y red, pero no incluyó la prioridad 5 de `ref/3_mejoras.md`: convertir las concesiones rollover/default/validation en envelopes estructurados con coincidencia exacta de límites. Detecté la diferencia al comparar el plan con el documento completo y la implementé bajo la autorización del usuario para editar directamente el workspace. **Evidencia:** contenido local de `ref/3_mejoras.md` y plan `PLAN-172d7f76` disponible en el contexto de la tarea.

2. **Limitación de `source_edit` confirmada como bloqueo operativo, causa aún desconocida.** Tras los fallos y la renovación de writeScope ya anotados, el usuario autorizó continuar directamente en el workspace. La implementación se hizo en archivos locales; esta entrada no atribuye una causa al error del backend ni afirma que el orquestador haya aplicado esos cambios.

3. **Verificación del cambio directo.** `npm run check`, `npm run build`, `node scripts/smoke-authz-policy.mjs`, `node scripts/smoke-v5-mcp.mjs` y `node scripts/smoke-v5-alpha2.mjs` terminaron correctamente. La prueba nueva verifica rechazo de raíces sensibles, filtrado de `.git`/`.orchestrator` en lectura directa y consumo único de decisiones con respuesta estructurada exacta. **Evidencia:** resultados de comandos locales del 2026-10-01; no son ejecuciones de Validator ni validación final de Orchestrator.

**Revalidado:** 2026-10-01T23:03:11Z. Versiones del producto y SDK sin cambio observable: orchestrator 1.5.2, `@github/copilot-sdk` 1.0.15, MCP server/core 2.2.0. Las mismas cinco comprobaciones finalizaron con código cero tras conectar la validación compartida también al montaje de `worker_exec` y probar el caso de un archivo explícito seguro dentro de `$HOME`. El test MCP ahora comprueba además que elevar red o habilitar el envelope Validator sin DEC fresh falla, que Git push exige `decisionId` y que `update_task` ya no puede materializar `approvedScopeChangesToAdd`. No se ejecutó la suite completa.

4. **Documentado:** 2026-10-01T23:08:47Z. **Validator sin resultado de proceso para sus invocaciones de pruebas.** La sesión `validator-667c02d1-3794-4d28-b69c-96575ae2f631` (`run-e3480420-70e2-47fe-a026-c9a1b4868fcd`) se ejecutó entre 2026-10-01T23:05:40.131Z y 23:07:04.647Z con orchestrator 1.5.2, SDK 1.0.15 y MCP server/core 2.2.0. Reportó 25 llamadas a herramientas, 10 fallos de comprobación de validación y cero fallos de infraestructura; para `npm run build` y los tres smoke tests indicó `Tool execution failed`, sin código de salida ni salida de proceso. Marcó la cobertura de implementación/documentación como PASS y la de pruebas como DEFERRED. **Contraste local:** en esta workspace, `npm run check`, `npm run build`, `smoke-authz-policy`, `smoke-v5-mcp` y `smoke-v5-alpha2` terminaron con código cero. No hay evidencia para atribuir al código los fallos de invocación del Validator. El primer intento de `spawn_validator` también fue rechazado porque faltaba `objectiveKey`; al repetirlo con `orchestrator-improvements`, la validación se ejecutó.

5. **Documentado:** 2026-10-01T23:48:30Z. **La política durable requiere autorización Git estructurada antes de publicar.** Al recibir la petición explícita de Conventional Commit y push, el workspace de ORCH-001 aún tenía `executionPolicy.commit=false` y `networkPolicy=none`. Preparé una DEC fresh de un solo uso (`DEC-9eccf3d0`) para el manifiesto exacto del commit convencional; queda pendiente de respuesta del usuario. Después de crear el hash local será necesaria una DEC distinta que fije ese hash para el push. Esto es una restricción de autorización observada, no un fallo del producto. Versiones: orchestrator 1.5.2, SDK 1.0.15 y MCP server/core 2.2.0.

## Actualización de seguimiento ORCH-001 (V5.0.2)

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


## V6 — implementación directa y verificación

**Documentación:** 2026-10-04T01:29:10-06:00 America/Mexico_City (2026-10-04T07:29:10+00:00 UTC). **Versión:** package/MCP 1.6.0; SDK Copilot 1.0.15; MCP server 2.2.0; Zod 4.6.5; Node 22.22.2; @ast-grep/napi 0.45.3; Java adapter 0.0.7; @vscode/ripgrep 1.18.0. **Instantes individuales de incidentes:** desconocidos; ocurrieron durante las pruebas de esta implementación, no se estiman timestamps de cada fallo.

La V5.0.2 está publicada en PR #19, rama `feat/v5.0.2-implementation`. V6 parte de su commit `7336f40` en `feat/v6-implementation`. Se implementó directamente en este workspace, sin ejecutar workers Copilot pagados ni delegar a otro orchestrator. Los workers usados para verificar contratos son fixtures SDK offline; los procesos de Git/rg/AST/npm/bwrap/HTTP y las operaciones de archivos sí se ejecutan.

## Incidencias observadas y corregidas

- **Cápsula incompatible con fixture anterior:** al cambiar a PromptFrame, `smoke-v5-mcp` esperaba `TASK_CAPSULE` y luego perdió `currentSlice.key`. La primera falla era el lector del fixture; la segunda demostró que la recompilación omitía `planSliceKey`. El runtime ahora recompila la cápsula con el slice durable de la sesión, y el fixture lee `CURRENT DURABLE TASK`. Evidencia: `src/index.ts`, `scripts/smoke-v5-mcp.mjs`; regresión del siguiente slice obligatorio y recovery concluida con exit 0.
- **Delta después de fallo de transporte:** la reanudación intentó enviar CAPSULE_DELTA aunque el send anterior falló antes de que el fixture recibiera contexto. El hash se acepta para delta sólo tras respuesta reconocida; errores de transporte/compaction invalidan el estado reconocido. Evidencia: `sendWorkerTurn`, `sessionPromptFrames`, fixture `INJECT_TRANSPORT_FAILURE` y recovery. No se infiere cómo se comportó el transporte histórico real.
- **Artefacto nuevo devuelto como handle:** la primera implementación de DEBUG_PACK/DESIGN_PROFILE devolvía handle donde sus consumidores necesitaban payload. Se normalizó la lectura del artifact después de crearlo. Evidencia: `ensureDebugPack`, `discoverDesignProfile` y pruebas de primer estado/revisión de DESIGN.md.
- **Último estado de debugging con deduplicación immutable:** repetir un payload DEBUG_PACK devolvía su timestamp original y podía dejar una revisión de arquitectura anterior como latest. La prueba obtuvo `normal_slice` donde correspondía `debug_architecture_review`. Se añadieron revisiones monotónicas a cada transición, manteniendo artifacts inmutables y sin permitir reset de attempts. La prueba ahora obtiene diagnóstico Critic, conserva `adviceArtifactId` y rechaza reutilizarlo tras un nuevo fix fallido.
- **Búsqueda sin rg de sistema:** este host sólo tenía el rg empaquetado por Codex en un directorio de usuario; el resolver de comandos de V5 lo rechazó como executable no confiable. V6 usa un binario Microsoft de versión exacta, integrado por dependencia con integrity del lock y sin postinstall/runtime fetch, cuando no hay rg de sistema confiable. No se relajó `trustedProgram` ni la política de comandos arbitrarios de workers. La búsqueda trabaja sobre copias privadas de archivos previamente acotados. Evidencia: `src/code-search.ts`, package-lock, smoke real de 100 matches con retorno de 25 y artifact.
- **AST multilenguaje:** un patrón catch aislado no es una unidad parseable de JS y produjo `Multiple AST nodes`. Se sustituyó por selección estructural de catch_clause y bloque vacío, y se añadió el adapter Java pinneado. También apareció un error TypeScript de `Kinds<TypesMap>` potencialmente numérico; se normalizó la comparación a String. Evidencia: matches reales JS/Java, `CAPABILITY_UNAVAILABLE` para idioma sin adapter y check/build. El primer ensayo del updater se detuvo correctamente ante ese check fallido; tras corregirlo, el staging y sus checks concluyeron con exit 0.
- **Recursos y bodies:** el primer reader aceptaba cualquier ID del catálogo y pluginContext cargaba bodies antes de routing. Ahora la selección precede la carga, y el reader sólo ofrece expertise del rol/tarea y categorías actuales. La regresión mide cero lecturas de bodies para una tarea backend normal y rechaza Web Guidelines en implementation. Evidencia: `adaptiveContext`, `capabilityReadCounts`, `makeCapabilityResourceTool`.
- **Revisión de arquitectura reutilizable:** el circuito sparse existente persistía sólo checkpoint/advice, sin artifact de diagnóstico compatible con DEBUG_PACK. Se añadió CRITIC_PACK/ADVISOR_PACK immutable con versión y número de attempts, y la selección de diagnóstico para el gate de tres fixes. Fallar otro fix invalida esa evidencia. No concede permisos ni cambia presupuesto.
- **Claim con evidencia de otro comando/concurrencia:** sólo comparar familia test/build era insuficiente para un comando nombrado, y capturar hash después del proceso podía atribuirlo al source cambiado mientras corría. Se exige argv exacto para comandos declarados y coherencia before/after; bug-fixed necesita rerun del comando reproducido. Evidencia: rejection de `npm run test:other`, source cambiado y claim sin ejecución, más el MCP completo failure→fix→pass.
- **Handshake atado a versión:** al subir el MCP a 1.6.0, el smoke multi-repo esperaba literalmente banner 1.5.2 y expiró aunque el servidor estaba ready. La prueba ahora reconoce un banner semver. Evidencia: stderr con `MCP v1.6.0 ready`, `scripts/smoke-multirepo-startup.mjs`.

## Límites preservados y evidencia de mantenimiento

- **Licencias:** Vercel agent-skills declara MIT en README, sin root LICENSE en la revisión seleccionada; OpenAI build-web-apps declara MIT en su plugin manifest. Se conserva la evidencia original y los notices, sin afirmar que existiera un root LICENSE. No se copian cuerpos restrictivos de Anthropic ni Product Design propietario. Catálogo VoltAgent: LICENSE MIT real y snapshots de Linear/Vercel con SHA/checksum; themes son originales del proyecto.
- **Visual:** las pruebas verifican transporte del attachment/shape con SDK offline, deferral por modelo sin vision, PNG CRC, matching viewport, RMSE y hashes actuales. No hubo análisis pagado de imágenes ni browser real. `visual_compare` compara screenshots suministradas y no prueba su origen browser. Si falta esa evidencia, permanece DEFERRED_VISUAL; no se anuncia fidelidad sin diff actual.
- **Workbench:** contratos WITH/WITHOUT y promoción se prueban con telemetría nativa en shape pero valores sintéticos explícitos. Se exigen sesiones independientes, validación actual sin reutilizar muestras, intents holdout, métricas observadas y DEC fresca. No se afirma mejora de calidad/créditos reales en modelos a partir del fixture.
- **Benchmark:** 32 casos deterministas de routing, tres repeticiones locales de context para ZombieBox/Quarkus. Baseline repetido estilo V5 y tokens estimados; no replay pagado de V5.0.1. AI credits/cacheReadShare/rollovers/accepted criteria quedan null si no fueron observados. Evidencia: `scripts/benchmark-v6.mjs`, reporte regenerable con `--output`.
- **Updater:** ensayo de una revisión exacta ya instalada de Taste generó staging `/tmp/orch-vendor-update-ZTJknK`, proposal/diff, pin/license checks y check/build/smoke con exit 0. `applied=false`, `committed=false`. Es prueba del mecanismo de staging; no valida semántica de una revisión nueva. Ningún worker descarga instrucciones en runtime normal.

La matriz de los 16 DoD y los comandos/API de las seis iteraciones están en `docs/v6.md`. Las skills de clientes se sincronizan en el repositorio; instalaciones externas del usuario y estado histórico ORCH-001 no se reescriben.


## Verificación final V6 y preservación de bytes upstream

**Documentado:** 2026-10-04T01:34:23-06:00 America/Mexico_City (2026-10-04T07:34:23+00:00 UTC). **Versiones:** MCP/package 1.6.0, SDK 1.0.15, Node 22.22.2.

`npm test` terminó con exit 0 sobre el código final: check/build, todas las regresiones V4/V5/V5.0.2, V6 adaptive, ciclo MCP y benchmark. `node scripts/smoke-authz-policy.mjs` terminó con exit 0. El benchmark final resolvió 32/32 casos sin LLM (100%); conservó null en métricas de modelos no ejecutados. El updater final también concluyó con exit 0 en staging `/tmp/orch-vendor-update-5CJGwt`, sin apply/commit. No se ejecutaron modelos pagados ni browser real.

`git diff --cached --check` detectó trailing whitespace presente en los snapshots originales de Taste/Vercel. Se preservaron sus bytes/checksums mediante atributos específicos `-text -whitespace` para third_party, catálogo externo y la especificación técnica original del usuario (hard breaks Markdown); el check del resto del cambio queda activo y el comando completo pasó después de aplicar esos atributos. Esto es fidelidad al upstream, no limpieza de código propio. Instante individual de detección: desconocido.

Se verificó además que una política vigente que prohíbe tests y builds no provoca un intento prohibido para satisfacer el gate de debugging: DEBUG_PACK conserva un límite de política confirmado y los fixes permanecen static-only, sin claims de éxito ejecutable. La evidencia de política pierde validez si se levanta esa prohibición. Se añadió telemetría de categorías también para sesiones sparse/vision, y búsquedas de catch vacío omiten parsers HTML/CSS incompatibles en un repo mixto. Evidencia: tests V6 y runtime correspondiente.


## Revisión final: comparación equivalente del Workbench

**Documentado:** 2026-10-04T01:40:12-06:00 America/Mexico_City (2026-10-04T07:40:12+00:00 UTC). **Versiones:** package/MCP 1.6.0; SDK 1.0.15; Node 22.22.2. **Instante de detección:** desconocido; revisión local posterior a la publicación inicial de PR #20.

Se detectó que las comprobaciones de sesiones independientes y configuración WITH/WITHOUT no bastaban para impedir comparar tareas o fuentes iniciales distintas. El controlador ahora registra versión, firma de tarea/política, hash de código previo, rol, modelo y perfil; el benchmark exige contextos actuales del mismo intervalo de ejecución y grupos con esas condiciones equivalentes. La validación de un Validator dentro de su propia sesión se admite sin reutilizar la misma muestra de validación. Evidencia: `src/capability-evals.ts`, `src/index.ts`, prueba negativa `BENCHMARK_CASE_MISMATCH` y prueba positiva de promoción en `scripts/smoke-v6-adaptive.mjs`.

`npm test` volvió a terminar con exit 0 tras el ajuste (check/build, regresiones anteriores, V6/MCP y 32/32 casos de routing). Evidencia local: `/tmp/orch-v6-matched-final.log`. Las muestras de Workbench siguen siendo fixtures explícitos; no se infiere rendimiento de modelos reales.


## V6.0.1: patch de integración sobre la rama V6

**Documentado:** 2026-10-04T12:26:56-06:00 America/Mexico_City (2026-10-04T18:26:56+00:00 UTC). **Versiones:** package/MCP 1.6.1, previo 1.6.0 en d1d8543; SDK Copilot 1.0.15; Node 22.22.2. **Instantes individuales de findings/ensayos:** desconocidos; no se estiman. Referencia de review del usuario: `ref/mejoras_v6.0.1.md`, agregada en c381113.

La implementación se hizo directamente en `feat/v6-implementation`, sin modelos Copilot pagados ni otro orchestrator. PR #19 sigue OPEN hacia master y #20 sigue OPEN sobre `feat/v5.0.2-implementation` según consulta GitHub durante el patch. El retarget a master corresponde después de integrar #19; no se ejecutaron merges ni se alteró la rama anterior desde este patch. La entrega actual se identifica inequívocamente como 1.6.1; la identidad histórica de una distribución independiente de la rama V5.0.2 requeriría su propio bump/backport.

### Findings de la review corregidos

- El clasificador confundía transformaciones CSV/JSON con refactors y negación de un proyecto nuevo. Ahora ingeniería precede a palabras de artefacto; repoRequired=false estructurado conserva autoridad. Regresiones en smoke:v601.
- CLI/installer/README declaraban V5-alpha/1.5.2 mientras MCP/package eran 1.6.0. MCP/CLI/installer/doctor toman package.json y el patch usa 1.6.1; BUILD_INFO recibe esa misma versión. Encabezados históricos del README se preservan como historia.
- El prompt podía cargar frontend-quality y Taste simultáneamente. frontend-quality es el driver openai-frontend; exclusividad incluye los tres bodies, y las autoridades explícita/referencia/DESIGN.md los desplazan.
- Los triggers del manifest y confidence=1 eran engañosos. El engine genérico evalúa frases/globs/frameworks/languages/signals, devuelve scores/evidence/skips y restringe auto bodies medium/large a >=0.8. Prueba con un nuevo manifest quarkus-jpa cargado de archivo sin editar router.
- Mode off ocultaba builtins activos. Builtins/enforcedBuiltins siguen mostrando presupuesto, search disponible y debugging aplicable, aunque se deshabiliten overlays. Systematic-debugging se retiró como no-op y se conserva alias a debug-pack.
- La política sin tests/builds inventaba BLOCKER_PACK confirmed sin intento. Ahora usa EXECUTION_POLICY_LIMIT USER_POLICY sin claim técnico; BLOCKER_PACK pasa el guard común. La transición de estado legacy conserva artifacts históricos y crea un DEBUG_PACK nuevo con el límite correcto.
- El fix con reproducción prohibida eludía inspección/hipótesis. Sólo se exime PROCESS_RESULT; exige SOURCE_INSPECTION actual, Git reciente, una hipótesis acotada y observaciones relevantes. MCP prueba fuente real, denegación inicial, registro de evidencia y CAS estático sin ningún PROCESS_RESULT en esa tarea. Los claims finales permanecen static-only/unverified.
- Una promoción reemplazaba la skill anterior. Se unen snapshots por repo con owner/version/DEC individual, preferred/disabled preservados y revisiones. Otro repo no oculta los anteriores. Prueba promueve A+B con datos de telemetría y decisiones expresamente sintéticos.
- Bodies custom grandes se cargaban completos y sus IDs podían colisionar. Materializador compartido con upstream, preview/handle/paginación, IDs/aliases reservados y desactivación task-scoped de custom aprobados; prueba bodies de 12000 caracteres y resource de 11200.
- Budget de observaciones podía seguir acumulando resúmenes grandes. Mask progresivo 600/200/handle-only a 100/125/150%; campos esenciales y artifacts completos preservados. Bodies reciben saldo de policy después de contracts; autoridad obligatoria se conserva y su exceso se reporta con categoryOverruns, sin afirmar que haya un cap duro del SDK.
- Comparación visual estricta: se mantienen RMSE y PASS/FAIL; SSIM local e histograma de color son diagnóstico adicional. No se ejecutó browser real ni se infiere fidelidad perceptual sólo de esos números.

### Incidencias durante el desarrollo del patch

- Check TypeScript rechazó un repo nullable tras recargar owner dentro de promoción serializada (`TS2345`, capability-evals.ts). Se exigió task.repo vigente dentro del lock; check/build posterior pasó. Es un fallo de tipado observado, no infraestructura.
- El primer engine genérico activó debug-pack en el fixture docs-only por su palabra regression. Falló el caso docs-only del benchmark; se conservó el gate de intención de bug antes del matching de ese builtin. El benchmark posterior resolvió 32/32.
- La prueba SSIM idéntica esperaba igualdad floating-point exacta: observó 0.9999999999998757 frente a 1. Se corrigió la aserción a tolerancia 1e-10; no se cambió la decisión RMSE para forzar el test.
- Algunos probes locales usaron nombres supuestos que no existen (execution-mode.ts, repoio.ts, readio.ts, codeprofile.ts, toolfailures.ts); rg/sed informaron ausencia. Se localizaron los módulos reales. Esto ocurrió en exploración directa, no en repo_read/worker_exec de Copilot.

Dos ejecuciones completas previas de `npm test` terminaron con exit 0; la última verificación final incluye el ajuste adicional de desactivación de custom y se reportará al finalizar. `git diff --check` pasó. Documentación de contratos/regresiones y operación de stack: `docs/v6.0.1.md`. No se atribuyen costos, hit rate, calidad ni ejecución de modelos reales a fixtures SDK/Workbench.


**Verificación final documentada:** 2026-10-04T12:27:37-06:00 America/Mexico_City (2026-10-04T18:27:37+00:00 UTC), package/MCP 1.6.1. `npm test` terminó con exit 0 en `/tmp/orch-v601-release-tests.log` (incluye el último ajuste de custom disabled, migración legacy y resource paging). `node scripts/smoke-authz-policy.mjs` terminó con exit 0 en `/tmp/orch-v601-authz.log`. CLI real: `copilot-orchestrator 1.6.1`. Benchmark: 32/32, cero llamadas LLM. `git diff --check` pasó; los snapshots upstream/checksums no se modificaron.

## Workflow Orchestrator V6.0.2 — fallos registrados

**Documentado:** 2026-10-04T19:28:20Z UTC. **Versión del paquete del repo:** 1.6.1. **Versión del servidor Orchestrator MCP:** desconocida; instancia `mcp-bd65026b-4e48-4d65-8dd0-bc51fcbe8b5e`, iniciada 2026-10-04T19:15:02.805Z, stack instalado bajo `copilot-orchestrator-v4`. **Modelos:** Scout `gpt-6-luna`; implementación `mai-code-1.1-flash`. **Evidencia:** task `V602-001`, baseline `baseline-2026-10-04T19-18-43-727Z-a74b8593`, artefactos `ART-f2f21aa67373f48d17e4a0a0`, `ART-a6077eeaf9bebac99d14d8d5`, `ART-b81d7577352f088d560ce0d4`, `ART-08e52079f4b0e5689659cfae`, `ART-fd03eaf9673eb30b9de950b8`, `ART-6f9219a7b8aa3f41f2cfd0e9`, `ART-195b6e9e418bf954f3b039d8`, `ART-c374b8881e48a1871d4ded68`, `ART-b2e640a5147f210d18809e48`, `ART-d4d381b079a6fd1cc70bde99`, `ART-c0a91c36de05a7a6e6bc7ece`, `ART-76728de14c28ba9140758263`, `ART-79ba93142a200640544721ac`, y run `run-ba1d1826-381a-400c-915a-f7558512fc58`. Scout final guard falló dos veces con `CLAIM_CONFIDENCE_GUARD: malformed claim` (causa desconocida); intentó directorios inexistentes `test/` y `tests/` (ENOENT, 19:19:31.571/.572Z) y `repo_read(operation="status")` inválido (ZodError, 19:21:33.916Z). La lane de implementación usó rutas absolutas en `repo_read` (rechazadas, 19:22:56.429/.492/.499Z; circuit breaker fingerprint `3c37f18837fa1e911858bad1`), excedió el límite de Code Search (`maxResults=200`, máximo 100, 19:23:35.855Z), intentó wrappers/comandos bloqueados (`bash`, `node -e`, `python3 -c`, `grep`, `sed`, 19:23:39.040–19:25:55.795Z; circuit breaker `29810ce0cd4e2f55a6db4dca`) y leyó un directorio como archivo (19:26:14.661Z). `npm test` falló al escribir `dist/*.js` por filesystem read-only (hora de incidente no devuelta); la política se actualizó para enviar `dist` a outputs privados, pero no hubo revalidación satisfactoria. `project_context` informó CodeGraph v1.4.1 no disponible por ausencia de índice opt-in (hora de incidente desconocida). No hubo cambios de producto ni un resultado verde. El informe completo, con fechas separadas y todos los detalles disponibles, está en [ref/notes_v6.0.2.md](notes_v6.0.2.md).


## V6.0.2 — implementación y regresiones del patch

**Documentado:** 2026-10-04T19:45:32Z UTC. **Horas de los fallos intermedios:** desconocidas; las respuestas de ejecución no devolvieron una marca de incidente individual. **Versiones observadas:** package/MCP del código probado 1.6.2; Node 22.22.2, npm 10.9.7, SDK Copilot 1.0.15, MCP server library 2.2.0, TypeScript 7.0.2, Zod 4.6.5, bubblewrap 0.12.0 y Git 2.55.0. Los clientes/modelos Scout y Workbench de los tests son fixtures explícitos, no una instancia pagada de Luna/MAI.

Fallos y detalles observados durante esta implementación, con evidencia de comandos/salidas:

- El primer `npm run check` devolvió TS7023 en `src/readroots.ts`: el listado automático de directorios se había implementado con una llamada recursiva que impedía inferir el tipo. Se reemplazó por un listado directo acotado; los typechecks posteriores pasan.
- Las suites históricas `smoke:v454` y `smoke:v5:alpha2` esperaban rechazo universal de wrappers. Esa expectativa ya no corresponde al patch pedido: se ejecutan en el sandbox y se verifica el efecto real sobre source/Git. Un `git rebase HEAD~1` sin cambios devolvió exit 0, conservando HEAD; el test pasó a comprobar que el historial permanece igual. Evidencia: Missing expected rejection y AssertionError para ese rebase en ejecuciones intermedias de `npm test`.
- `trustedProgram('node')` resolvió `/usr/bin/node-22`; el filtro inicial del patch aún lo clasificaba como generic y lo rechazaba. La salida diagnóstica mostró ese path y EXECUTION_POLICY_DENIED. Se añadieron aliases de Node versionados y las pruebas reales de intérpretes pasan.
- El fixture de infraestructura para `smoke:v502` inicialmente producía fingerprints distintos al construir un error nuevo con stacks variables; después le faltaba taskId y `tool_failure_artifacts` devolvía cero artefactos para el task. El fixture ahora usa EMFILE con stack estable y metadata del worker/task. No se atribuye ese fallo al servicio real: el MCP comprueba tres fallos reales de handler simulados, sus artefactos y el breaker.
- La comprobación de compatibility legacy de `smoke:v601` se añadió mientras una suite intermedia ya tenía `dist` compilado, y falló por export ausente. Se terminó esa ejecución y se reconstruyó antes de la suite final. Otro error del fixture asumía que `skillBenchmark` devuelve payload completo; devuelve un handle. Se corrigió usando `loadArtifact`. Evidencia: SyntaxError por approvedBenchmarkRoles y TypeError al leer bench.payload.evaluatedRoles.
- El primer test de diagnóstico de `dist` usaba un directorio inexistente y observó ENOENT al crearlo en el namespace, en lugar del EROFS/TS5033 del incidente original. Se corrigió el fixture para escribir un output existente read-only, como en las notas. La prueba ahora demuestra el diagnóstico, el build con output privado y la independencia de source_edit. La causa del claim malformado del workflow original sigue siendo desconocida.
- El SDK instalado convierte schemas con `toJSONSchema()`; un transform Zod para truncar maxResults no sería representable por ese contrato. El límite se aplica dentro de code_search; `smoke:v602` verifica tanto la conversión del schema como una búsqueda real con maxResults=200 acotada a 100.

Límites explícitos: las salidas de build son privadas y descartadas; tsconfigs heredados/formatos no reconocidos pueden necesitar outputDirs explícitos. Shells/intérpretes comparten el sandbox y el grant de red de los scripts de proyecto; no se pretende analizar semánticamente cada comando hijo. Las prohibiciones explícitas de tests/builds siguen impidiendo ejecución opaca. No se ejecutó benchmark pagado ni browser/Image Gen; la suite comprueba el contrato de disponibilidad y DEFERRED_VISUAL. Sin índice CodeGraph se mantiene búsqueda text/AST; no se indexó el repo. Scout conserva una salida rechazada recuperable y sólo intenta una corrección estructural sin tools ni cambios de evidencia/confianza.

**Regresiones focalizadas:** `smoke:v601`, `smoke:v602`, `smoke:v502`, `smoke:v5:alpha2` y `smoke:authz` pasan tras esos ajustes. Evidencia: salidas de herramientas de esta sesión y `/tmp/v602-mcp.log`, `/tmp/v602-alpha2.log`, `/tmp/v602-final-tail.log`. La suite completa del código final se registra aparte al terminar.


**Verificación final documentada:** 2026-10-04T19:47:39Z UTC, package/MCP probado 1.6.2. `npm test` final terminó con exit 0; incluye check/build, todas las suites históricas, multirepo, MCP V5/V6 (y recuperación Scout), benchmark determinista V6, smoke:v601, smoke:v602 y smoke:authz. **Evidencia:** `/tmp/v602-release-tests.log`, SHA-256 `16c713f87d73ca2afeceec29f7d505fa1f7aca2a0b016dd3ef317441bde28be2`. `git diff --check` y `bash -n install.sh` pasan. CLI real: `copilot-orchestrator 1.6.2`. Los snapshots upstream no se cambiaron; sus checksums se verifican en las regresiones. No se ejecutó un workload de modelo pagado ni browser real. El remoto `origin/feat/v6-implementation` coincidía con HEAD inicial `6af08c337fdd951567596a34a2b54e9698b7e2fd` antes de los commits del patch. `ref/mejoras_v6.1.md`, aparecido durante el trabajo, se conserva fuera de este patch.

## 2026-10-04T20:28:31.845Z — V6.1 shadow runtime integration and verification

Documentation time: 2026-10-04T20:28:31.845Z (UTC). Incident times: unknown; local command logs do not contain event timestamps. Branch: `feat/v6.1-agent-native-sandbox`, base `feat/v6-implementation` at `37d3bc3`. Versions observed: orchestrator 1.7.0 (initial migration checks still printed 1.6.2), Node 22.22.2, Copilot SDK 1.0.15, MCP server 2.2.0, TypeScript 7.0.2, Zod 4.6.5, bubblewrap 0.12.0.

Observed failures and evidence:

- Initial TypeScript wiring used unsupported SDK fields `SessionConfig.maxAiCredits` and `CopilotSession.destroy`; `npm run check` rejected both. Corrected to `sessionLimits.maxAiCredits` and `disconnect`, using the installed SDK declarations. Other intermediate typechecks caught missing artifact imports, session-variable references, a duplicate local name and a nonexistent live telemetry credit property; corrected before runtime tests.
- The initial V6.1 unit fixture lacked `ensureSprint`, compared an undefined optional property against JSON serialization, and quoted Python incorrectly through bash. Those were fixture errors, corrected without changing runtime policy. The supporting-directory fixture initially lacked an eligible configured context root; its explicit test context is now configured.
- Real MCP execution initially failed with an undefined read output. Evidence: `/tmp/v61-mcp.log` and the stdio `spawn_worker` assertion. The primary reader rejected the `.orchestrator` ancestor of its assigned shadow root. Fixed metadata checks to inspect paths *relative to the assigned root*, preserving rejection of metadata inside that root.
- Initial whole-baseline CAS rejected its own sibling staging files as concurrent edits (`SHADOW_CONFLICT: host changed during preparation`, new sandbox fixture). Fixed the preparation comparison to exclude only this publication's exact temporary files, and rollback to touch only files actually applied. Concurrent host edits remain preserved and rejected.
- Historical fixtures asserted per-edit scope/debug rejection and direct `.env` access. These assertions no longer match V6.1: source edits are shadow-local, debug/scope checks are at publication, and credential paths are unavailable. Fixtures now retain tests for source escape denial, debug evidence, architecture-review state, and completion/publication boundaries, using `.env.example` for public configuration. A preliminary unchanged edit incorrectly advanced debugging to FIX and produced `DEBUG_ATTEMPTS_CANNOT_RESET`; updates now require an actual source delta.
- The older version smoke required exactly `1.6.x` and rejected 1.7.0; `/tmp/v61-tests.log` records it. The test now checks package/CLI agreement, valid semantic version format and the minimum supported minor version.
- The large Validator-source fixture exposed bubblewrap `--args` semantics: supplying the command inside the option file printed usage and returned exit 1 (`/tmp/v61-release-tests.log`, `smoke-v61-sandbox.mjs`). The file now contains only namespace options, while the command follows the outer `--`. The real 1000-file readonly mount fixture subsequently passed (`/tmp/v61-native-sandbox.log`). Command argv remains bounded independently.
- The new stdio publication fixture initially omitted the durable `objectiveKey`; `spawn_validator` rejected cross-objective reuse (`/tmp/v61-native-mcp.log`). Supplying the existing objective fixes the fixture; the authority check remains intact.

Verified evidence so far: actual bubblewrap shell/source edits and arbitrary outputs stay in shadow; readonly Scout/Validator source, host writes and host-loopback access are denied; attached credential files are masked; offline npm installation uses fixture registry bytes with checked integrity and real sandbox npm; duplicate/continued publication and exact scope/Validator/PatchGraph/CAS pass. Real stdio MCP verifies pending-publication finalization denial, exact candidate validation and publication into the real worktree. Final full-suite evidence is recorded separately after completion.

Limits: live Luna responses, public registry availability and a running Docker daemon were not exercised. Namespace services last only for their bounded command. Multi-file publication serializes cooperating control-plane writers with CAS and rollback; it is not a crash-atomic transaction against arbitrary same-UID host writers. These are explicit runtime/documentation boundaries, not inferred causes of the recorded failures.

### 2026-10-04T20:28:31.845Z — V6.1 final verification

Documentation time: 2026-10-04T20:28:31.845Z (UTC); test incident time: not applicable. Full npm test completed with exit 0; evidence: /tmp/v61-final-tests.log. It includes typecheck/build, V4/V5/V6 regressions, authorization, actual sandbox execution, offline dependency installation, 1000-file Validator mounts and stdio candidate publication. The final unassigned code-profile Scout capability check removed shadow shell from sessions without a task snapshot; typecheck/build and the V6.1 stdio regression were rerun (/tmp/v61-final-mcp.log). No live Luna/public-registry/Docker-daemon verification is claimed.

### 2026-10-04T20:38:06.099Z — V6.1 final boundary follow-up

Documentation time: 2026-10-04T20:38:06.099Z (UTC). Incident time: unknown. Versions: orchestrator 1.7.0, Node 22.22.2 and the SDK/bubblewrap versions recorded above. The last new registry-authority fixture changed workflow requirements without a revision summary; the full suite rejected it with "Requirement changes require requirementRevisionSummary so superseded criteria remain auditable" at smoke-v61-sandbox.mjs:73 (/tmp/v61-final-all-tests.log, before rerun). Added the fixture's explicit revision summary; the runtime audit requirement remains intact.

Final review also bound process receipts to the invocation's requirement version, checked the current requirement version at publication, removed shell execution from unassigned Scouts, and verified broker cancellation as CAPABILITY_REVOKED. Credential-free known-registry reads now receive deterministic audited AMBER authority for new tasks; explicit network negation and legacy networkPolicy=none remain effective, with an explicit registryDownloads override for the latter. Invalid download URLs return recoverable model-argument feedback. Targeted check/build/sandbox/stdio runs passed in /tmp/v61-final-review.log; the final expanded suite is being rerun after the fixture correction.

**Expanded final verification documented:** 2026-10-04T20:39:21.709Z (UTC), orchestrator 1.7.0. Final npm test exited 0 after the revision-summary fixture correction. Evidence: /tmp/v61-final-all-tests.log, SHA-256 e4f784d619588e335a5114c576206b1e99055984856d7cecbddec982ad278813; exit marker /tmp/v61-final-all-tests.exit. This final run includes all historical suites, authorization, actual shadow isolation, offline npm, large Validator mounts, registry authority/negation, cancellation and real stdio exact publication. git diff --check also passes. Live model/registry/Docker limits remain as recorded above.

**Documentation follow-up:** 2026-10-04T20:39:43.462Z (UTC), version 1.7.0. Incident time: unknown. Staging the supplied specification exposed an intentional Markdown two-space line break as trailing whitespace at ref/mejoras_v6.1.md:1216. Replaced it with the equivalent backslash line break, preserving the text and rendering. Evidence: git diff --cached --check warning; final branch diff is checked against feat/v6-implementation after this correction. No runtime code changed.

**PR publication follow-up:** 2026-10-04T20:40:21.964Z (UTC), orchestrator 1.7.0. Incident time: unknown. gh pr create with base feat/v6-implementation returned "Base ref must be a branch" and blank-SHA/no-commits diagnostics. GitHub API subsequently showed that base missing (HTTP 404); PR #20 was merged into master at 2026-10-04T19:51:38Z, merge e88a722709ab7306162b20adad68817654ee32f2. Fetch and ancestry inspection confirmed master contains the original implementation base 37d3bc3. Creating the V6.1 PR against master preserves the intended isolated diff; no deleted branch is restored.

### 2026-10-05T21:12:00.000Z — V6.2 P0.3 toolchains, compact responses, and regression fixes

Documentation time: 2026-10-05T21:12:00.000Z (UTC). Incident time: unknown for earlier regressions; 2026-10-05T19:00:00Z - 2026-10-05T19:02:00Z for test failures observed during test execution. Versions: copilot-orchestrator-v4 1.7.0, Node v22.22.2, TypeScript 5.9.3.

1. **Compact response boundary (smoke:v454 failure):**
   - Incident time: 2026-10-05T19:00:00Z.
   - Evidence: `smoke-v454-stabilization.mjs:24` failed with `AssertionError: 1 !== 5`.
   - Root cause: `beginSupervisorTurn` in compact mode (`detail === 'compact'`) omitted `markerId: marker.runId` while returning `turnToken`.
   - Resolution: Added `markerId: marker.runId` to the compact response payload in `src/turns.ts`.

2. **update_task blocker assertion guard (smoke:v502 failure):**
   - Incident time: 2026-10-05T18:40:00Z.
   - Evidence: `smoke-v502-execution.mjs:216` expected rejection with `BLOCKER_EVIDENCE_GUARD` when setting an unconfirmed blocker.
   - Root cause: Wrapping `assertBlocker` in try/catch inside `update_task` swallowed caller validation errors.
   - Resolution: Reverted the try/catch in `update_task` so caller input is strictly validated. The defensive guard remains properly isolated to `worker.turn.finish` when parsing external worker output (`BLOCKER_PACK_JSON:`).

3. **Artifact task boundary enforcement (smoke:v5:alpha2 failure):**
   - Incident time: 2026-10-05T19:00:45Z.
   - Evidence: `smoke-v5-alpha2.mjs:81` failed with `AssertionError: Missing expected rejection: /different task/` when reading an unassigned artifact (`COMMAND_OUTPUT`) from a task-bound reader.
   - Root cause: A recent change in `src/artifacts.ts` exempted all unassigned artifacts (`a.metadata.taskId == null`) regardless of whether the artifact kind was in `allowedGlobalKinds`.
   - Resolution: Restored strict condition `if (taskMismatch && !(a.metadata.taskId == null && allowedGlobalKinds.has(a.kind))) throw new Error("Artifact belongs to a different task");`.

4. **P0.3 toolchain cache mounts:**
   - Implemented `validatorToolchainCaches` in `src/execstorage.ts` mounting host `GOMODCACHE`, `~/.m2/repository`, and `~/.gradle/caches` as readonly mounts, paired with private task-scoped caches. Added readonly mount flag handling to `sandboxArgs` in `src/workerexec.ts`.

5. **P1 Compact responses:**
   - Updated `sprintContext` and `beginSupervisorTurn` to support `detail: 'compact' | 'full'` (defaulting to compact < 3500 characters) to prevent client log buffer truncation.

6. **Shadow fast copy:**
   - Preserved `copyTree` fast path in `src/shadow.ts` using `git ls-files -z`.

Verification: Full `npm test` suite (20+ smoke test files and benchmarks) ran and exited with code 0 cleanly.


## V6.2 integration hardening — 2026-10-05T22:40:58.012337+00:00

Documentation timestamp above; exact original incident time unknown. Base: 6e4cc5a, package 1.7.0. Fixed duplicate Antigravity frontmatter, added strict source/installed validation and offline doctor, preserved AGY launch cwd, replaced unvalidated model defaults with live-catalog policy and explicit/unknown subscription metadata. No model sessions are created by discovery or regression tests. The earlier export workflow was packaging only, not implementation validation. CLI discovery is reported unverified when the binary does not advertise a non-interactive listing; never use `agy agents` as an invented prompt. Mandatory checks/remaining MCP gaps are tracked separately, not claimed closed by this integration migration.


## V6.2 core hardening — 2026-10-05T22:59:38.173779+00:00

Documentation timestamp; original incident time unknown. Base integration: 6db2739, package 1.7.0. Fixed snapshot hardlink detachment and exact subtree selection, tracked deletions, source .config separation, candidate-bound mandatory language checks at certification and publication, routing alias validation, disabled legacy turn mutations, removed synthesized reviewer model fallback, added deterministic reconciliation receipts that do not clobber another MCP instance, automatic private toolchain caches and isolated Gradle read-only dependency cache. Regression evidence: local tsc build and nine new core tests passed, including real syntax validation and hardlinked-host publication. Full protected suite requires bubblewrap: local container lacks it and correctly fails closed; GitHub Actions is the full validation environment. No paid model sessions. Gradle cache contract: https://docs.gradle.org/current/userguide/dependency_caching.html . Live Antigravity/device selection remains a runtime check, not a claimed CI result.


## V6.2 supervisor, device and planner hardening — 2026-10-05T23:34:23.879936+00:00

Documentation timestamp; original incident time unknown. Version 1.7.1, base 0769aa4. Added ten-tool supervisor facade with task/message authority, exact dispatch to existing guarded schemas, candidate publication and durable-result paging. Added expiring task/version DEVICE_PROFILE grants and bounded ADB, PNG, local Docker logs and loopback HTTP evidence collection. No arbitrary shell, device install, external HTTP or automatic audio/video PASS. Added adaptive Planner bands, completion reserve, per-version observed aggregate budget, maximum three epochs, durable partial checkpoint groups and bounded same-model rollover with no-progress rejection. A YIELD is not an implementation failure or valid PLAN. Updated installer and seven integration instructions, repairing Codex skill preamble. Local 49 new tests passed, including real stdio MCP with SDK fixtures; protected full suite runs in Actions. No paid model requests. Live AGY/device/account verification is not claimed. Plan detection remains unknown when explicit subscription metadata is not available. Abort watches are not absolute spend caps: one SDK request can overshoot. Full hierarchical PLAN_ROOT/PLAN_GROUP specification and production ROI benchmarks are not certified by these changes.

The first complete phase-three CI run exposed a historical fixture hardcoding the four-credit discovery boundary. The fixture now reads the actual planning packet and still asserts discovery is denied at its boundary. The production prompt now reports the actual adaptive abort-watch instead of the old constant. New adaptive epoch tests remained passing; no assertion or policy gate was removed.


## Model preset selector — 2026-10-06T01:00:59.123158+00:00

Base 297973a / package 1.7.1. The interrupted previous turn left only a workspace export. Added installer menu legacy/new + Pro/Pro+, noninteractive options and durable selection before authentication. Legacy follows the former auto-config cheap Gemini route; pinned MAI is supported. All Sonnet5 roles upgraded to 5.5. New presets follow the user table, preserve explicit budgets/pins and never infer subscription from quota. Local node/bash syntax, typecheck and 43 model-free tests passed. Production credit savings are not claimed; prior incident time unknown.

<!-- Contenido siguiente conservado de la publicación ORCH-009. -->
Date documented: 2026-10-06T17:38:38.592-06:00
Incident time: 2026-10-06T17:38:38.592-06:00 (unknown if different)
Relevant versions: Node.js toolchain unavailable in current shadow (npm run check -> `tsc: command not found`); package manifest advertises TypeScript project at `copilot-orchestrator-v4@1.7.4`.
Evidence:
- `npm run check && npm run build` exited 127 with `sh: line 1: tsc: command not found`.
- `npm install --silent` exited 1 with no stderr output in the current shadow environment.
- Working tree preserved partial edits in: `install.sh`, `bin/mcp-launcher.mjs`, `src/diagnostics.ts`, `src/index.ts`, `src/supervisor-facade.ts`, and `src/toolhealth.ts`.
Observations:
- The bounded implementation turn reached the cheap-turn guard before finishing the remaining MCP diagnostics wiring.
- The exact remaining slice is the final `src/index.ts` incident logging hook and the final env propagation checks for `ORCHESTRATOR_DIAGNOSTICS_DIR`.
- No additional subsystem expansion was introduced; the task remained limited to the current diagnostics wiring slice.

## Lab codex / 2026-10-08T01:37:09.343Z

- Documentation timestamp: 2026-10-08T01:37:09.343Z; incident: 2026-10-08T01:35:59.798Z–2026-10-08T01:37:09.341Z.
- Version: 1.7.12; target: source; source build SHA-256: d81a7771ed7c356d2293a7ea960b46a515fd6247063d4744fc284b2273f66d5a.
- Evidence: /tmp/orchestrator-lab-ZJWTML/report.json, stdout.jsonl, stderr.log.
- Observed: exit=0; timeout=false; checks={"deterministicCheck":false,"completed":false,"unchangedHead":true}; contract failures=1. Cause unknown until the evidence is inspected.

## Lab codex / 2026-10-08T01:42:35.370Z

- Documentation timestamp: 2026-10-08T01:42:35.370Z; incident: 2026-10-08T01:40:10.095Z–2026-10-08T01:42:35.368Z.
- Version: 1.7.12; target: source; source build SHA-256: 76e71cb931a29c36150b8a37a9f6624093c58b985f95a55e72403ff1c6e19597.
- Evidence: /tmp/orchestrator-lab-5aILRs/report.json, stdout.jsonl, stderr.log.
- Observed: exit=0; timeout=false; checks={"deterministicCheck":true,"completed":false,"unchangedHead":true}; contract failures=2. Cause unknown until the evidence is inspected.

## Auditoría y laboratorio reproducible — 2026-10-08T01:53:26.281338+00:00

- Fecha de documentación: 2026-10-08T01:53:26.281338+00:00 (UTC). Versión del checkout: 1.7.12; Node v22.22.2; Copilot SDK 1.0.15; MCP server 2.2.0; codex-cli 0.161.0.
- Evidencia original: `ref/fallos.md`, conservada sin editar. Fecha del incidente original: desconocida; no se infiere de la fecha de esta auditoría.
- Shadow/finalización: el control revisaba workers históricos, mientras la fachada mostraba principalmente el último. Ahora status y wait exponen el bloqueador exacto; reconciliación exige último run terminal exacto, identidad de proceso verificable e inactividad probada. Otra instancia o metadatos ausentes no demuestran muerte. Los registros legacy ambiguos siguen bloqueados; no se modificó la tarea real del incidente.
- Concurrencia: registro de workers protegido entre procesos, inicialización sin sobrescritura y exclusión por tarea para ejecución/publicación/reconciliación. Prueba con cuatro procesos y 32 registros, liberación tras matar al propietario y rechazo de doble aceptación de implementación. Esto no demuestra exclusión general para todos los registros del proyecto ni concurrencia Git entre repositorios/tareas.
- Contrato Git: `work_git` no exponía los bounds de cada operación y status generaba snapshots voluminosos. Ahora anuncia esquemas derivados, status compacto y continuación `purpose:git` de tareas completadas con autorización independiente. Reproducción automatizada completa de bundle → confirm → prepare → commit → push contra remoto bare local desechable. No hubo commit/push del repositorio del usuario.
- Ejecución genérica: resolución de ejecutables relativos desde cwd, invocación de symlinks de Python/venv conservada y herramientas explícitas de raíces de soporte montadas. Pruebas reales de namespace con wrapper tipo Gradle, Python, shell y ejecutable externo autorizado; no se afirma haber probado distribuciones completas Maven, Django, Gradle o Android. Políticas existentes y aislamiento permanecen activos.

### Incidentes observados en el laboratorio

1. 2026-10-08T01:35:59.798Z–01:37:09.341Z: el supervisor terminó al recibir la implementación asíncrona; la instrucción del protocolo le pedía esperar otro turno. Evidencia: `/tmp/orchestrator-lab-ZJWTML/report.json` y `stdout.jsonl`. Corrección: espera acotada por operationId dentro del mismo turno y reserva serializada para evitar duplicados. La misma ejecución intentó leer un artifact con limit=20000, superior al máximo2500; los resultados acotados ahora preservan el estado y la siguiente acción, con guía de paginación válida.
2. 2026-10-08T01:40:10.095Z–01:42:35.368Z: cambio aplicado y check correcto, pero finalización bloqueada por `PLAN_INVALID_UNAUTHORIZED_DEFERRAL`. Evidencia: `/tmp/orchestrator-lab-5aILRs/`, criterio circular de propia finalización y autoridad inventada en la cobertura. Corrección: criterios de producto verificables antes de publicar, formas explícitas de autoridad y validación temprana del contrato. No se eliminan criterios persistidos ni se autorizan aplazamientos automáticamente.
3. Limitación de catálogo observada 2026-10-08T01:26:34.325Z: la respuesta real SDK contenía34 entradas y no devolvía Gemini3.8/3.7 Flash; ambos candidatos aparecieron `not_returned_by_sdk`. Evidencia adicional: `/tmp/orchestrator-model-diagnosis.log`, comando reproducible `npm run models:diagnose`. La causa upstream de esa ausencia no está establecida. Preferencias cheap, MAI fallback y exclusiones deliberadas se conservaron; el diagnóstico no escribe configuración.
4. Limitación de Antigravity: no se encontró override MCP por invocación en la ayuda CLI inspeccionada. El adaptador del banco exige `--target installed`, no altera configuración global y no se probó en vivo. Fecha de incidente: no aplica, limitación documentada en 2026-10-08T01:53:26.281338+00:00.

### Verificación y alcance

- `npm test` completo terminó con exit0; `/tmp/orchestrator-final-suite.log`. Incluye los cambios finales de machine-id e inicialización atómica. Después sólo se ampliaron pruebas/documentación y el informe del banco; el laboratorio offline volvió a pasar con esas ampliaciones.
- Último banco offline: `/tmp/orchestrator-lab-xgdRmj/report.json`, `regressionsPassed=true`, HEAD sin cambios. Incluye siete regresiones nuevas y la suite real de sandbox.
- Cliente Codex real: 2026-10-08T01:45:25.148Z–01:46:57.630Z, `/tmp/orchestrator-lab-hVPnzn/report.json`:92.5s,8 llamadas de fachada,0 fallos de contrato, Python check correcto, tarea completada, HEAD sin cambios. Relectura del transcript confirmó0 eventos `command_execution` y0 `file_change` nativos. Esta ejecución precedió únicamente los últimos endurecimientos de identidad/inicialización cubiertos por la batería offline. No es un benchmark comparativo de rendimiento.
- Los hashes `sourceHash` de los informes identifican sólo `dist/index.js` del checkout, no todo el build ni la instalación global. Trazas en `/tmp` retenidas para inspección, no garantizadas tras limpieza del sistema.
- Cambios compilados en el checkout, sin reinstalar clientes globales; Codex del laboratorio usa override local. Se preservaron las modificaciones preexistentes del usuario. Las pruebas reproducen clases concretas de fallos, no prueban ausencia universal de bugs.

## Segundo barrido: recuperación legacy e instalación — 2026-10-08T02:47:27.187488+00:00

- Documentado: 2026-10-08T02:47:27.187488+00:00 (UTC). Incidente Antigravity pegado por el usuario: hora exacta desconocida. Instalador pegado por el usuario muestra backup `20261007-202216`; no se infiere de ello la hora exacta de cada llamada.
- Versiones relevantes: checkout/MCP1.7.12, Node22.22.2, SDK1.0.15, MCP server2.2.0. Transcript del usuario: Antigravity CLI1.3.1, supervisor Gemini3.8 Flash High, Copilot CLI1.0.92. Estas versiones del transcript no se confunden con una nueva prueba live.
- El usuario autorizó herramientas locales y commit/push por iteración; no se usó la integración copilot-workers para orquestar este trabajo ni se lanzaron workers de modelo. Las regresiones automatizadas usan módulos y fixtures locales, incluyendo los tests existentes de protocolo MCP.

Hallazgos y correcciones:

1. `work_status` recomendaba siempre reconciliar cualquier worker histórico running, incluso después de una reconciliación que exigía evidencia imposible de aportar por la fachada. Se distingue ahora proceso local vivo, propietario vivo en otra instancia, recuperación demostrable y mantenimiento legacy. La última opción termina con `stop/noAutomaticRetry`, comando de vista previa y condiciones explícitas; no redirige a reconciliar ni a otro Validator.
2. `work_decide(reconcile)` descartaba silenciosamente parámetros desconocidos. Ahora el esquema vacío es estricto y devuelve el esquema exacto al rechazar force/sessionId/otros campos. Los errores de action muestran los valores admitidos; los errores de usage exponen el esquema del reporte. Las instrucciones de las cuatro integraciones prohíben adivinar tools/atestaciones ante un bloqueo terminal.
3. Bloqueos estructurados de worker no figuraban en la clasificación de fallos de la telemetría. Ahora se registran como bloqueos de política. Un status no vuelve a leer el mismo worker si ya obtuvo su estado como bloqueador.
4. `install.sh` mataba todos los runtimes coincidentes mediante SIGKILL sin evidencia de que fueran stale. Se eliminaron las llamadas de kill, incluido el helper repair-antigravity. El preflight ahora rechaza sobreescribir una instalación activa antes de copiar código. Esto evita el kill del instalador, pero no es una transacción de despliegue ni impide por sí solo que alguien abra otro cliente durante la instalación: los clientes deben permanecer cerrados.
5. El fingerprint antiguo sólo mostraba HEAD pese a instalar código dirty. BUILD_INFO registra ahora HEAD, cantidad de entradas dirty y hashes separados de los inputs source/installed. Se usa npm ci cuando existe lockfile. El instalador sigue superponiendo archivos: los inputs residuales de una versión anterior se advierten mediante diferencias de hash; no se implementó un despliegue atómico en esta iteración.
6. Recuperación legacy explícita: comando local `repair-workers`, preview read-only, digest de workspace/tarea/registro, flag humano de exclusividad local y clientes/descendientes detenidos, locks por tarea/registro, rechazo de propietarios vivos/identidades ambiguas/procesos visibles/censo incompleto/registro cambiado. Guarda el registro original y la atestación antes de marcar únicamente ese worker failed, conserva timestamp de ejecución, soporta reintento de recibo previo e idempotencia. No fabrica runs terminales ni finalización. Los launchers legacy no cooperantes y workspaces remotos/compartidos quedan fuera del contrato; la atestación nunca se infiere de una petición general. Se añadió run_sparse_supervision a la exclusión por tarea que faltaba entre los escritores actuales del registro.

Evidencia y límites:

- Lectura real de ORCH-009: worker `worker-d47729e7-dcfd-4dba-9e81-c0214018db2d`, updatedAt `2026-10-07T22:55:36.546Z`, sin ownerProcess ni run terminal persistido del lastRunId. Preview: `/tmp/orch009-maintenance-preview.json`. Detectó MCP125692 y Copilot runtime128660 activos, ownerActivity=unknown; no se aplicó reparación ni se cerraron procesos. Una validación anterior sólo podrá reutilizarse si sigue pasando los guards de freshness originales.
- El preflight de instalación real detectó esos procesos y rechazó la operación sin reemplazar archivos. No se ejecutó una instalación global ni Antigravity live en esta iteración.
- Batería completa previa exit0: `/tmp/orch-pass2-baseline.log`; primera iteración registrada y enviada en `fb72222`.
- Segunda batería completa exit0: `/tmp/orch-pass2-final.log`. Focalizadas43/43: `/tmp/orch-pass2-focused.log`. Suite nueva9/9, repetida tras el último refinamiento JS de detección de rutas: `/tmp/orch-pass2-maintenance-final.log`. Cubre rechazo, concurrencia, recibo previo a una interrupción, idempotencia, timestamp conservado, parámetros estrictos, telemetría y fingerprint dirty. `bash -n`, sintaxis JS y `git diff --check` correctos.
- Se preservan sin atribuirlos a esta auditoría los cambios previos de diagnósticos/launcher, la edición previa de install.sh y la sustitución previa de ref/notes.md. Los commits de esta iteración sólo incluyen sus hunks propios; ref/fallos.md permanece evidencia local no añadida al remoto.

- Verificación adicional del contenido exacto preparado para commit, extraído con checkout-index y sin los cambios previos del usuario: TypeScript check/build y46/46 pruebas focalizadas pasaron; `/tmp/orch-pass2-staged-tests.log`.

## ORCH-009: reparación aplicada y finalización coherente — 2026-10-08T03:44:56.858988+00:00

- Documentado: 2026-10-08T03:44:56.858988+00:00 (UTC). Hora exacta del incidente Antigravity pegado por el usuario: desconocida. Versiones: proyecto1.7.12, Node22.22.2, SDK1.0.15, MCP server2.2.0; transcript Antigravity1.3.1. No se realizó una nueva prueba live de Antigravity.
- Causa del bloqueo persistente: el instalador nuevo preservaba sesiones y no reparaba automáticamente el registro legacy running sin ownerProcess ni último run terminal. La señal publishReady sólo expresaba validez de evidencia y resultaba engañosa ante un bloqueo de finalización.
- Autorización específica del usuario: «Sí: local, exclusivo y clientes cerrados». Tras censo vacío se aplicó mantenimiento con digest exacto, locks de ejecución/registro y recibo del estado previo. Worker worker-d47729e7-dcfd-4dba-9e81-c0214018db2d marcado failed, conservando updatedAt2026-10-07T22:55:36.546Z; no se mataron procesos ni se fabricó evidencia de ejecución exitosa.
- Recibo durable en el workspace de ORCH-009: `.orchestrator/maintenance/worker-interruption-0f7726ed10d513aeaa679d34d5991e2d0d2528ab194103f3a681c316f3b4bf6d.json`. Evidencia local adicional: `/tmp/orch009-preview-confirmed.json`, `/tmp/orch009-maintenance-applied.json`, `/tmp/orch009-after-maintenance.json`, `/tmp/orch009-finalization.json` (temporales, no garantizados tras limpieza).
- Se extrajo la lógica original finalize_task a una función de dominio local compartida. Mantiene publicación actual, reconciliación, cobertura FINAL, versión, evidencia, aplazamientos autorizados, requisitos, freshness y decisiones pendientes. Conserva la exclusión por tarea dentro de la función, antes de leer gates, evitando doble lock en MCP.
- Finalización real por esa función: ORCH-009 completed, finalized=true, cero workers running; candidato ART-50192da317a580899484fe5d, fingerprint e7e24c2b13c3c4b19f16567db9fe7afcfa838523bf4c05f6ec9ce7f95592c57b, prueba ART-11404c7842f40b25fb5942ee y FINAL VALID-5fc11c68 conservados. No se usó copilot-workers ni se ejecutaron nuevos Validators. El contrato legacy sin criterios explícitos se conserva; no equivale a una validación nueva de cambios ajenos en el working tree.
- Fachada: validationReady distingue prueba exacta + FINAL vigente; publishReady exige además ausencia de workers running y decisiones actuales pendientes; finalized refleja estado durable. Status y publish devuelven el mismo recovery terminal, sin reabrir el bucle de reconciliación. Las decisiones canceladas/obsoletas no se presentan como pendientes. La prueba del candidato compara fingerprint, no sólo candidateId. Freshness se comparte con finalización y rechaza fechas de validación inválidas.
- Verificación: batería completa `npm test` exit0 (`/tmp/orch-full-tests.log`); check/build y41/41 focalizadas (`/tmp/orch-final-targeted.log`);11/11 mantenimiento ampliado con bloqueo por decisión pendiente y cierre local reutilizando FINAL (`/tmp/orch-maintenance-final.log`). Una primera prueba detectó dos fixtures sintéticos sin fingerprint; se corrigieron los fixtures para representar las pruebas reales, sin relajar la verificación. Se mantiene una regresión del bloqueo published+legacy worker y de paridad status/publish.
- Consulta de cierre advisor1.4.6, Specialist gpt-6-astra/high: aceptó el alcance limitado condicionado a suite final y preservación de gates. No recibió herramientas ni control del repositorio. No se atribuye esta reparación a una validación live del cliente ni a ausencia general de bugs.
- Se conservan los cambios previos del usuario en diagnósticos/launcher/install y la sustitución previa de este archivo; el commit de reparación no los incluye. Modelos, presupuestos y reglas calibradas permanecen sin cambios.

- Verificación del contenido exacto preparado para commit (checkout-index, sin cambios previos del usuario): `npm test` completo terminó exit0; `/tmp/orch-final-staged-suite.log`. Incluye las últimas regresiones de paridad y decisiones pendientes.

## Autorización Git sin confirmaciones redundantes — 2026-10-08T04:13:45.696011+00:00

- Documentado 2026-10-08T04:13:45.696011+00:00 UTC; incidente pegado por el usuario: hora exacta desconocida. Proyecto1.7.12, Node22.22.2, Copilot SDK1.0.15; transcript Antigravity1.3.1. No se usó copilot-workers ni se modificaron los bundles reales.
- Evidencia leída localmente: CHK-e5503e0f-a359-4621-b027-1002204af66c y CHK-41df7110-5aef-47a1-a37d-22965a7b9b07 seguían pending; expiraciones distintas. El rechazo no había envenenado su estado. El regex anterior rechazaba la respuesta literal «confirmoconfirmo que hagas el commit» y ocultaba todas las causas bajo un único error. No se atribuye una causa única a todas las llamadas del transcript, cuyos argumentos completos no están disponibles.
- Corrección: respuestas naturales afirmativas, negaciones/condicionales/alcance parcial rechazados conservadoramente, causas estructuradas, confirmación idempotente, bundle_read y caducidad calculada por el servidor. El alcance commit no añade push.
- Autorización inicial opt-in en work_begin.gitAuthorization: frase literal y acciones explícitas, atestación del supervisor (no prueba criptográfica), task/repo canónico/versión, remoto y destino de push, requestId/cliente. Dura24h, admite revocación con actions:[], se invalida por cambio de requisitos/destino. Incluye Git después de finalizar la tarea, porque ese es el encargo original. Bundle conserva bounds exactos y reutiliza sólo autoridad vigente; confirmación pendiente sigue existiendo si no hay permiso previo. Revisión de autoridad antes del commit y locks entre procesos para reservas de bundles.
- Pruebas nuevas: cinco casos de respuestas, expiración, autorización inicial, revocación, límites de remoto/rama/requisitos, reserva concurrente y revocación después de preparar. Batería completa exit0: /tmp/orch-intent-full.log. Una primera ejecución falló porque una prueba histórica esperaba la palabra consumed en un error; se preservó ese texto junto con la nueva causa estructurada y se repitió la batería. Pruebas focalizadas35/35: /tmp/orch-git-intent-tests.log.
- Modelos, presupuestos, Planner interno y modificaciones previas del usuario se conservan. Modos app y Git granular se desarrollan en iteraciones separadas.

## Modos dedicados de aplicación — 2026-10-08T05:02:16.512548+00:00

- Documentado 2026-10-08T05:02:16.512548+00:00 UTC, proyecto1.7.12, Node22.22.2 y SDK1.0.15. Solicitud de usuario: modo Plan de la app distinto del Planner interno y modo dangerously-skip-permissions. No se usó copilot-workers ni se lanzó un cliente con modelos.
- orch-plan persiste modo por tarea, snapshots completos de texto/Markdown/PNG/JPEG/WebP con hashes, lectura paginada y plan con fuentes, requisitos, fases, DAG de dependencias y validación. APP_PLAN nunca concede implementación ni modifica PLAN/presupuestos internos. Los guards centrales de fachada y handlers administrativos bloquean mutaciones; las escrituras permitidas son artifacts/estado de planificación. No es un sandbox del cliente nativo externo.
- orch-danger requiere activación explícita, task/repo y fuente de instrucción; caduca a4h o cambia el contrato, salida explícita a standard. work_exec admite argv/shell genéricos como usuario local, sin afirmar aislamiento filesystem/red. Respeta prohibiciones explícitas de tareas mediante rechazo de ejecución opaca, timeout total, límite de salida, redacción de patrones sensibles, cancelación y limpieza del grupo de procesos. Broker Linux vincula terminación del padre con el grupo; no se afirma soporte equivalente en otros sistemas. Shell amplio implica acceso fuera del cwd por el propio programa; la skill lo explica y no deriva autoridad de fuentes importadas.
- CLI plan/danger conserva cwd del invocante; integra skills para Codex/Antigravity/Copilot. Ayuda CLI local comprobada para --prompt-interactive de agy e --interactive de Copilot. Copilot agent ahora incluye work_exec, ausente del frontmatter anterior, y work_plan.
- Evidencia: /tmp/orch-app-modes-tests.log35/35, /tmp/orch-app-modes-integration.log12/12, /tmp/orch-app-modes-full.log batería completa exit0. Se prueban lectura de Markdown largo sin pérdida, snapshot inmutable, imagen exacta, cobertura y ciclos, guards de modos, Bash/Python reales desechables, timeout/cancelación/descendientes y fachada MCP offline con SDK prohibido. Las dos skills pasaron quick_validate y install.sh pasó bash -n.
- No se alteró la instalación activa ni el estado de ORCH-009 para probar estos modos. Las modificaciones previas de diagnósticos/launcher/install se conservan sin incorporarlas al commit.

## Git granular y recuperación comprobada — 2026-10-08T16:49:42.072381+00:00

- Documentado 2026-10-08T16:49:42.072381+00:00 UTC; hora exacta de los incidentes Git del transcript: desconocida. Proyecto1.7.12, Node22.22.2, Git2.55.0, SDK1.0.15. No se usó copilot-workers activo ni se invocaron modelos para las pruebas.
- Nuevo work_git(commit_changes): índice privado para paths o hunks exactos, selección worktree/index, preservación de staging ajeno por merge de tres vías, conflicto explícito ante solapamiento. history añade amend de contenido/mensaje y reset_soft con índice y working tree conservados; backup refs, SHA exacto, CAS y autoridad history separada. Commits encadenados mediante $commit:key y referencias a sucesores rechazadas. Se mantienen las APIs anteriores.
- Regresión encontrada en el nuevo camino durante revisión: colisión con index.lock antes de mutar podía dejar consumida la reserva. Se libera sólo esa reserva sin transacción; la prueba de fachada reproduce conflicto y reintenta el mismo bundle/key con éxito. El lock ajeno nunca se elimina.
- Transacción durable guarda HEAD e índice anteriores/nuevos, backup, owner e inode del lock. Un SIGKILL justo después de CAS se recupera sin duplicar commit. Sólo se elimina el lock exacto de un owner demostrado muerto. Caída anterior al checkpoint recuperable conserva el bloqueo como no verificable, requiere inspección y no inventa finalización. Worktrees comparten exclusión por git common dir; variables heredadas GIT_DIR/WORK_TREE/COMMON_DIR/INDEX_FILE no redirigen operaciones. Git y cambios de contrato usan el lock de ejecución de tarea frente a cambios de modo.
- Verificación: npm test completo exit0, /tmp/orch-git-flex-full.log;10/10 focalizadas, /tmp/orch-git-flex-final.log. Incluye staging/unstaged/untracked, hunks del mismo archivo, binarios/borrado/renombre, hooks fallidos, amend/reset/recombinar, autorización separada, crash, linked worktrees y commit+push por fachada MCP real contra bare remoto desechable sin SDK. La primera versión de esa fixture omitía title de work_begin; falló sin workContext. Se corrigió la fixture y pasó; no se relajó el contrato.
- Consulta de cierre advisor1.4.6 Specialist gpt-6-astra/high, id6a4668ee-e964-4162-92fc-ff6975e95ab2: aceptó alcance acotado y señaló prueba pendiente de muerte del padre en danger. Se añadió: SIGKILL al supervisor termina broker, hijo y nieto ordinarios sin esperar timeout;7/7 app-modes, /tmp/orch-app-parent-death.log. Consulta readonly sin herramientas; no sustituye revisión de diff del responsable.
- Límites documentados: hooks pre-commit/prepare-commit-msg/commit-msg y firma respetados; notificaciones post-commit/post-rewrite no ejecutadas. Hooks pueden modificar archivos por cuenta propia. Reset usa backup ref, no ORIG_HEAD. Protección de historial se basa en refs remotas conocidas, no descubrimiento de todas las publicaciones. HEAD e índice no son atómicos para lectores; recuperación exige estado exacto. No se modificaron modelos, presupuestos ni Planner interno.
- Se conservan sin incluir en este commit los cambios previos del usuario en diagnostics/toolhealth/launcher/install, la sustitución previa de notes y ref/fallos.md.

- Verificación adicional de la copia preparada sin modificaciones previas del usuario: npm test completo exit0, /tmp/orch-git-staged-full.log. Se amplió además la fixture de fachada con amend y reset_soft reales bajo alcance history explícito;10/10 focalizadas exit0, /tmp/orch-git-flex-final.log.

## Auditoría Copilot CLI y correcciones del launcher — 2026-10-08T18:36:08.515534+00:00

- Documentado 2026-10-08T18:36:08.515534+00:00 UTC; hallazgos observados durante esta auditoría. Versiones: proyecto1.7.12, Node22.22.2, Copilot CLI1.0.92. No se ejecutaron copilot-workers activo ni sesiones de generación con modelos.
- Descubrimiento real de la CLI: mcp get copilot-workers --json devuelve servidor local habilitado, superficie supervisor, cache desactivada y12 tools; skill list --json reconoce orch-plan y orch-danger habilitadas. Agente instalado coincide con la fuente. Preflight local pasa con señal gh_auth y sin override de proyecto. Esto no certifica una tarea de codificación live del agente. Referencia contrastada: https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/invoke-custom-agents .
- Fallos encontrados: preflight y fixture live mantenían11 tools, omitiendo work_plan; preflight no exigía disableToolCache. El launcher conservaba ORCHESTRATOR_SESSION_CWD heredado y no consideraba -C, por lo que podía comprobar un repo distinto al usado por Copilot. El instalador fijaba ~/.copilot pese al soporte de COPILOT_HOME en el configurador. JSON de override inválido se ignoraba como si no existiera.
- Corrección acotada: catálogo supervisor compartido, comprobación de cache/superficie/argv y JSON inválido, cálculo del cwd desde argv real sin cambiar prompt/argumentos, home configurable alineado entre instalación y launcher. Se preservan permisos nativos, routing y valores calibrados.
- Evidencia: ocho pruebas Copilot pasan (/tmp/orch-copilot-launch-final.log), quince con app-modes (/tmp/orch-copilot-integration-final.log). La fixture genera el launcher desde el heredoc real del instalador y ejecuta un Copilot simulado en repos desechables con espacios, cwd heredado incorrecto, -C, perfil alternativo y overrides sin work_plan/cache/superficie o con argv distintos. bash -n y sintaxis JS pasan.
- Límite explícito: la prueba live existente exige opt-in y hace llamadas reales a modelos/workers; no se ejecutó por la instrucción vigente de esta sesión. No se afirma ausencia universal de bugs ni una implementación live exitosa.

- Verificación final del contenido exacto preparado, excluyendo cambios previos ajenos: build TypeScript y15/15 pruebas de integración pasan; /tmp/orch-copilot-staged-tests.log.

## Benchmark ORCH-009: recuperación de contrato Git ilegible — 2026-10-08T19:49:17.307293+00:00

- Documentado 2026-10-08T19:49:17.307293+00:00 UTC. Incidente: el trace proporcionado sitúa el inicio en2026-10-08T19:23:27.170Z; fin exacto desconocido. Proyecto1.7.12, Antigravity1.3.1/Gemini3.8Flash según transcript. Trace:45 llamadas supervisor,25 fallos,24 de contrato,22 tanteos de esquema y0 workers; estos ceros no miden coste ni tokens del supervisor externo.
- Causa reproducida: la validación del objeto parameters agregado convertía errores anidados en el sentinel opaco invalid:[parameters]; la rama por acción devolvía el esquema discriminado completo del bundle. El transcript muestra que Agy externalizó esa respuesta a file:// sin una herramienta accesible para leerla. Las instrucciones además decían bundle de tipo commit sin el sobre operations/key inequívoco. No se atribuyen todos los fallos a un único argumento sin disponer de sus llamadas completas.
- Corrección: conservar parameters crudos hasta validación del esquema de la acción, manteniendo validación y autorización antes de cualquier efecto; errores con ruta precisa, resumen de campos y ejemplo completo parameters.operations:[{key,kind,bounds}], sin esquema de todas las variantes ni eco de patches. key se distingue de operationKey. Se señala stop/noAutomaticRetry tras segundo error del mismo action/request; una llamada bien formada sigue admitida. Contador acotado en memoria, no persistente entre reinicios.
- Regresión MCP real offline: bundle sin operations y bundle con operationKey en vez de key producen errores inline menores de6000bytes; ruta parameters.operations.0.key conservada, HEAD sin cambios. Corrección posterior llega a commit y push verificado contra bare desechable con la autorización inicial.17/17 pruebas focalizadas pasan, /tmp/orch-bundle-repair-tests.log. Los tests anteriores de llamadas correctas no cubrían esta recuperación de interfaz: se amplió esa cobertura.
- Durante el desarrollo, la primera variante con catch dinámico no pudo exportarse a JSON Schema y la validación agregada introducía defaults que distorsionaban required/invalid. Detectado por tools/list y tests reales; reemplazado por recepción de objeto crudo y validación específica posterior. No se relajaron los controles de dominio.
- Instrucciones Git sincronizadas en Agy/Codex/Copilot con ejemplo exacto. Trace aclara que0 workers es esperable en Git determinista/reutilización de FINAL y que gasto del supervisor externo no es observable. No se usó copilot-workers activo, no se mutó ORCH-009 ni se reejecutaron Validators; no se afirma un nuevo benchmark live de Gemini.

- Cierre: npm test completo sobre copia preparada sin cambios previos ajenos pasó exit0 (/tmp/orch-contract-staged-suite.log). También pasan10/10 Git ampliadas con operations vacío, formato plano, kind inválido y entrada de20000 caracteres sin eco (/tmp/orch-contract-malformed-tests.log). Preflight de instalación encontró procesos64217 y64966 usando el runtime instalado: no se reemplazó ni se mataron clientes; requiere cierre y reinstalación para cargar este arreglo.

## Auditoría funcional del cierre ORCH-009 — 2026-10-08T20:22:40.240734+00:00

- Documentado 2026-10-08T20:22:40.240734+00:00; incidente de cierre: 2026-10-08T19:55:31.945Z (recibo commit), push consumido 2026-10-08T19:55:47.986Z. Proyecto 1.7.12; transcript Antigravity 1.3.1, Gemini 3.8 Flash High. Lectura local de commit f772ba4 y checkpoint CHK-43924ed5-f98b-468c-808c-f62d8a1a937a; no llamadas al copilot-workers activo. Bundle y recibo autorizan las mismas cinco rutas del commit; la mención de tres rutas en razonamiento no demuestra una infracción Git.
- Causa comprobada de incompletitud: goal incluía work_report_issue, pero task ORCH-009 tenía acceptanceCriteria=[] y requirementItems=[]; VALID-5fc11c68 cubría arrays vacíos. El commit no registraba la herramienta pública. No se alteran estos registros históricos. Nuevos objetivos públicos exigen criterios no vacíos; continuaciones conservan contrato con advertencia acceptanceAssurance. Esto previene contratos vacíos, no demuestra cobertura semántica de cualquier prompt.
- Implementado work_report_issue público, descubrible y habilitado en Copilot CLI; escritura local estricta con recibo solo tras append, sanitización de todos los valores del incidente, límites de entrada y error de persistencia explícito. El registro interno sigue fail-safe; errores/bloqueos de fachada se capturan sin invocar workers. Rechazos anteriores al handler MCP no quedan cubiertos y la redacción por patrones no detecta todo dato sensible.
- Restauradas las líneas históricas eliminadas por f772ba4, conservando también sus notas nuevas y el contenido posterior. No se reescribe historial Git.
- Bug de trace: repetición de nombre de herramienta contaba acciones Git sucesivas como retries. Ahora exige fallo previo y misma acción, excluye claves de operación conocidas diferentes. Registros antiguos sin action usan inferencia por herramienta declarada, no certeza retroactiva.
- Primera prueba nueva falló por asumir un workspace fijo en vez del devuelto por work_begin (ENOENT del fixture); corregida. Pruebas focalizadas anteriores: 39/40 y posterior nueva batería 2/2. Validación completa pendiente al documentar esta entrada.
- Preflight de instalación observó procesos 81622 y 83186 activos; no se reemplazó runtime ni se mataron clientes.

- Cierre documentado 2026-10-08T20:26:10.760016+00:00: `npm test` completo terminó exit0, evidencia `/tmp/orch-incidents-full-final.log`. Se corrigió además un fixture legacy que creaba objetivos sin criterios y una omisión real del registro automático cuando work_begin fallaba antes de asociar workspace; las nuevas pruebas detectaron ambas. MCP offline confirma reporte, persistencia fallida y sanitización; pruebas Git realizan commit/push contra remoto bare temporal. No se afirma un nuevo benchmark live de Antigravity.

## ORCH-011: rechazo de auditoría estática y error invisible en trace — 2026-10-08T20:56:53.752424+00:00

- Documentado 2026-10-08T20:56:53.752424+00:00, producto1.7.12; incidente 2026-10-08T20:44:45.870Z–20:46:21.639Z, Scout gpt-6-luna, SDK1.0.15 y Antigravity1.3.1 según evidencia disponible. Run run-96578d43-27c5-4dba-9bf7-5a3a2ee670ab, 13 llamadas modelo,49 herramientas,0.9480115 créditos. Se inspeccionaron JSON locales y únicamente el mensaje final del SDK; no se usó copilot-workers activo ni se modificó ORCH-011.
- Causa reproducida: assertCompletionClaims confundía «Whether the offline tests pass in execution; no runtime evidence was collected» con éxito de pruebas; el Scout había aclarado que no ejecutó tests. El guard se ejecutaba antes de guardar WORKER_RESULT_PACK y no preservaba este rechazo. El mensaje final se recuperó de events.jsonl de scout-29ea606d-290f-4aee-8e92-dee26a2f485f y queda como fixture de regresión (sin razonamiento privado).
- Arreglo: calificadores locales de pregunta/condición/verificación/negación, sin que una advertencia en otra frase invalide una afirmación positiva real. Continúan las exigencias de resultado fresco y comando exacto; se excluye evidencia cuyo sourceChangedDuringExecution=true. Rechazos guardan WORKER_OUTPUT_REJECTED trusted=false, nunca un resultado aprobado. Fachada informa artifact y stop/noAutomaticRetry; reintentos Scout en el mismo boundary se detienen sin otro modelo.
- Segundo bug confirmado: ART-c405a460e176331ce43d5a55 registra path:null en git_inspect. Evento SDK success=true con result.content JSON contenía ok:false/errorClass:MODEL_ARGUMENT_ERROR; el contador ignoraba ese envoltorio y mostraba0 fallos. Se desempaquetan content string/array y structuredContent para clasificar, exitCode y timeout; prueba del contador espera1 fallo contractual. Los registros históricos no se reescriben.
- Identidad: work_usage(kind=runtime) consulta PID, versión y BUILD_INFO capturado al cargar desde el módulo instalado, sin Scout. No se confunde con HEAD del repo; se declara sourceMetadataOnly/loadedBytesAttested=false. Falta de manifest significa procedencia desconocida, no una versión inferida.
- Tests nuevos detectaron una variante española de verificación pendiente («Comprobar si las pruebas pasan») y un fallo del fixture al consultar un contador no expuesto y limpiar sin esperar flushFailures (ENOTEMPTY); ambos corregidos. Batería completa pendiente al documentar. No se cambia calibración de modelos/Planner ni se afirma un benchmark nuevo de Gemini.

- Cierre 2026-10-08T20:59:50.606006+00:00: npm test completo exit0 (`/tmp/orch-011-full-final.log`); fachada MCP ampliada30/30 (`/tmp/orch-011-no-retry.log`) demuestra dos reintentos detenidos sin nuevos workers. La primera ejecución completa detectó que el nuevo contador confundía un proceso validator terminado con exitCode no cero con fallo de herramienta (4 artifacts frente a3); corregido manteniendo la distinción de fallo de comprobación frente a herramienta. Preflight instalación bloqueado por procesos109891,110203,110266; preservados, sin reinstalar en caliente.
