# Notas de uso de orchestrator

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
