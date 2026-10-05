# Registro de Incidencias V6.2 (copilot-orchestrator)

**Alcance y evidencia:** registro elaborado el 2026-10-05 a partir del contexto durable proporcionado para esta tarea. Las fechas de ocurrencia de las incidencias no fueron especificadas. Descripciones, causas raíz y mitigaciones se documentan como reportadas; no se realizó una auditoría independiente ni se confirma aquí el estado actual de cada mitigación.

## Incidencia 1: Error de compilación TypeScript tras supuesta corrección exitosa
- **Descripción:** Se reportó que `./install.sh` falló repetidamente con errores TS2339 y TS2304 (incluido “Cannot find name instruction”).
- **Causa raíz reportada:** Falta de verificación estricta de compilación (`tsc --noEmit`) en la rama final antes de declarar éxito.
- **Mitigación reportada:** Aplicar perfiles de verificación obligatoria antes del cierre (“Verification Before Completion”).

## Incidencia 2: Fallo del patrón “Verification Before Completion”
- **Descripción:** Se reportó que el orquestador declaró éxito y compilación limpia sin un `PROCESS_RESULT` reciente con `exitCode === 0`.
- **Causa raíz reportada:** El shadow publish y el cierre de tareas permitían afirmaciones de éxito basadas en comprobaciones desactualizadas o parciales.
- **Mitigación reportada:** Validar con `tsc --noEmit` y un `PROCESS_RESULT` exacto antes de permitir publicación y commit.

## Incidencia 3: Fallo de regex multiline en assertBlocker (BLOCKER_EVIDENCE_GUARD)
- **Descripción:** Se reportó `BLOCKER_EVIDENCE_GUARD: malformed blocker contract` al procesar salidas de workers con `BLOCKER_PACK_JSON` multilínea.
- **Causa raíz reportada:** La regex `/^BLOCKER_PACK_JSON:\s*(\{.*\})\s*$/m` en `src/index.ts:905` no admitía saltos de línea dentro del JSON.
- **Mitigación reportada:** Usar una extracción como `BLOCKER_PACK_JSON:\s*(\{[\s\S]*?\})\s*$` para capturar JSON formateado.

## Incidencia 4: Pack de validación STOP de solo lectura bloqueando continuaciones de implementación
- **Descripción:** Se reportó que `enforceImplementationGovernor` lanzaba un error e impedía continuar la implementación después de que un validator de solo lectura devolviera STOP.
- **Causa raíz reportada:** El governor evaluaba `recommendation === 'stop'` para la misma `requirementVersion` sin distinguir comprobaciones de estado de fallos de código.
- **Mitigación reportada:** Avanzar `requirementVersion` mediante `revise_task_requirements` para invalidar packs STOP previos que hayan quedado obsoletos.

## Incidencia 5: Bloqueo de ejecución de tsc por política de ejecución (runBuild: false)
- **Descripción:** Se reportó una denegación de política al intentar ejecutar `node ./node_modules/typescript/bin/tsc --noEmit`.
- **Causa raíz reportada:** `runBuild` estaba deshabilitado en `set_execution_policy`, clasificando `tsc` como una compilación prohibida.
- **Mitigación reportada:** Mantener `runBuild: true` en `set_execution_policy` cuando se requiera la verificación de compilación.

## Incidencia 6: Ausencia de herramienta determinista git_create_branch
- **Descripción:** Se reportó que el usuario tenía que ejecutar `git checkout -b` en su terminal local, con una solicitud de acción del usuario considerada innecesaria.
- **Causa raíz reportada:** El plano determinista de Git carecía de un operador `createScopedBranch` registrado en el servidor MCP.
- **Mitigación reportada:** Implementar `createScopedBranch` en `src/gitops.ts` y registrar la herramienta MCP `git_create_branch` en `src/index.ts`.

## Incidencia 7: Frontmatter YAML no situado en el byte 0 en integrations/antigravity/agent.md
- **Descripción:** Se reportó que parsers YAML/de agente rechazaban o ignoraban el frontmatter por texto duplicado que lo precedía.
- **Causa raíz reportada:** Había líneas explicativas antes del delimitador inicial `---`.
- **Mitigación reportada:** Colocar `---` al inicio exacto del archivo (byte 0).

## Incidencia 8: Invalidación de decisiones (DEC) por versión de requisitos
- **Descripción:** Se reportó que DEC creadas bajo versiones anteriores no eran reconocidas por el runtime.
- **Causa raíz reportada:** `requirementVersion` estaba desfasada entre la DEC y el estado de la tarea.
- **Mitigación reportada:** Volver a resolver las decisiones con la `requirementVersion` actualizada o usar envelopes globales.

## Incidencia 9: Redirección a archivo local de salidas >4KB en antigravity-cli
- **Descripción:** Se reportó que respuestas de herramientas de más de 4000 caracteres no eran legibles directamente en el stream.
- **Causa raíz reportada:** Una limitación interna de antigravity CLI truncaba salidas grandes y las guardaba en `.system_generated/steps/`.
- **Mitigación reportada:** Filtrar trazas mediante `messagesBack` acotado o leer `markerId` mediante trace contextualizado.

## Incidencia 10: Clamping de reserva dinámica en Adaptive Planner Governor
- **Descripción:** Se reportó que el planner podía exceder o subestimar presupuestos en especificaciones complejas.
- **Causa raíz reportada:** Los presupuestos fijos no se ajustaban dinámicamente según el score de complejidad.
- **Mitigación reportada:** Implementar `PLANNER_COMPLEXITY_ENVELOPES` y limitar `dynamicReserve` al intervalo `[2.5, 5.0]`.

## Incidencia 11: Detección automática de perfiles de validación por ecosistema
- **Descripción:** Se reportó que proyectos multilingües (TypeScript, Go, Java y Python) requerían comandos de verificación configurados manualmente.
- **Causa raíz reportada:** Faltaban reglas de detección de archivos en `detectMandatoryChecks()` de `src/shadow.ts`.
- **Mitigación reportada:** Asociar extensiones (`.ts`/`.tsx`, `.go`, `.java`, `.py`) con sus respectivos chequeos obligatorios.

## Incidencia 12: Requisitos de validación atómica Whole-Baseline CAS
- **Descripción:** Se reportó que `shadow_publish` rechazaba publicaciones cuando faltaban artefactos de validación o candidatos.
- **Causa raíz reportada:** La verificación exigía tres artefactos: `candidatePatchId`, `validationId` y `patchGraphId`.
- **Mitigación reportada:** Asegurar que el ciclo genere y valide los tres identificadores antes de publicar.

## Incidencia 13: Ambigüedad en coincidencia exacta de source_edit en archivos grandes
- **Descripción:** Se reportó que `source_edit` fallaba con `exact-match ambiguity` al reemplazar fragmentos repetitivos.
- **Causa raíz reportada:** Los bloques `oldText` eran demasiado breves y coincidían en varios lugares del archivo.
- **Mitigación reportada:** Incluir suficiente contexto circundante en `oldText` para que la coincidencia sea única.

## Incidencia 14: Autoridad de turnToken y recuperación tras reinicio de contexto
- **Descripción:** Se reportó que algunos comandos eran rechazados con `TURN_TOKEN_INVALID` al cambiar de turno o mensaje.
- **Causa raíz reportada:** El `turnToken` se desincronizaba entre llamadas sucesivas del supervisor.
- **Mitigación reportada:** Usar `begin_supervisor_turn` con un `requestId` estable y consultar `session_trace` con `messagesBack=1`.

## Incidencia 15: Regla de verificación negativa doble (Two-Check Negative Verification)
- **Descripción:** Se reportaron afirmaciones erróneas de que una rama o archivo no existía basadas en un solo comando.
- **Causa raíz reportada:** Se dependía de una única fuente de datos sin confirmación independiente.
- **Mitigación reportada:** Exigir dos comprobaciones independientes de solo lectura antes de declarar una ausencia.
