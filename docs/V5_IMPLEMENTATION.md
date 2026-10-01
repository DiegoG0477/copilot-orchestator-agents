# V5-alpha / 1.5.0: implementación del diseño técnico

El diseño de `ref/copilot_orchestrator_v4531_v5_architecture_technical_design.md` se integra sobre el blackboard existente. TASK, DEC, EVID, PLAN, VALID, CODE_PROFILE, workers y runs siguen siendo la fuente de verdad. No se migra ni se descarta estado anterior.

## Entregas, en el orden del diseño

| Diseño | Implementación | Verificación |
| --- | --- | --- |
| S1, S6; §6, §12.1 | `begin_supervisor_turn`: resuelve repo/branch/workspace y persiste el boundary con ese contexto. `requestId` permite reintentos idempotentes; labels iguales no fusionan mensajes. Trace v4 declara cobertura y ventanas abiertas. | Protocolo MCP, retries, restart, fixtures ZombieBox/Quarkus. |
| S2 | `VALIDATION_STOP_JSON` tipa el stop y lo vincula a PLAN/slice. Un stop local o legacy no cancela otra obligación del PLAN. Stop de tarea y decisión pendiente siguen bloqueando. | Un prep validado permite el siguiente slice a través del MCP, sin una decisión de tier adicional. |
| S3; §10 | Fingerprint canónico de criterion + clase/familia + símbolo/check + firma normalizada. Ledger durable de progreso; segundo fingerprint igual o tercera familia relacionada bloquean otro repair. | Guards ejercitados en spawn, continue y rollover; cambios cosméticos, root cause nueva y criterio cerrado. |
| S4 | Reserva de 1.5 créditos para cierre; límites de discovery y steering anterior al abort. La ampliación de envelope exige las cuatro condiciones del diseño. Todo fallo del Planner persiste `PLANNER_FALLBACK`, fuente, versión, decisiones y gaps existentes. | Fixtures de envelope y fallback; ningún fallback autoriza default automáticamente. |
| S5 | Workers usan `worker_exec`; `.git`, git common-dir/worktree-dir y metadata del MCP se protegen. Hooks rechazan shell nativo y edits de metadata. Git autorizado pasa por herramientas deterministas, SHA exacta y recibos. | Reset/amend/rebase, alias, escritura directa y Python contra repositorios Git reales. |
| §8.1–8.3 | Compiler determinista de `TASK_CAPSULE` por rol; restricciones y executionPolicy completas, decisiones resueltas, slice, evidencia acotada y pointers. Los nuevos workers y rollovers reciben contexto fresco. Recovery conserva scope y gasto previo. | Cápsulas por rol; flujo completo y recuperación por protocolo MCP. |
| §8.4–8.5 | Artifacts paginados por section/offset/limit; outputs concisos; `WORKER_RESULT_PACK` conserva el resultado completo y lo proyecta al siguiente consumidor. Índice de metadata evita cargar logs irrelevantes. | Lectura paginada, aislamiento de handles, persistencia y reapertura. |
| §8.6 | `INSIGHT_PACK` con key, facts, scopeFiles/scopeSymbols y hashes. Cambio de repo, requisitos o archivos invalida su reutilización. | Invalidation por edición y requirementVersion. |
| §9, §12.4 | `patch_graph` produce PATCH_GRAPH, CHANGE_MANIFEST y diff handle desde baseline/HEAD/worktree/untracked, CodeGraph opcional y CODE_PROFILE. Incluye hashes de blobs nuevos y sus declaraciones. | Git diff real; ejecución sin índice; CLI JSON para callers/tests; refresh fallido sin edges; unión de edges suministrados. |
| §7, §11, §12.2–12.3 | `supervisor_packet` decide transiciones normales sin LLM. Critic/Advisor son one-shot, packet-only, sin shell/edit; respuesta estricta, cooldown durable y caps. `ADVISOR_PACK` preserva decisiones, contradicciones y manifest. | Transiciones sin modelo, respuestas inválidas, no-edit, cooldown y autorización. |
| §13 | `orchestration_metrics` expone ROI, loops, invocaciones, premium share, cobertura, edición, outputs y recuperación. Datos ausentes y denominadores no observados se reportan explícitamente. | Fixtures con telemetría parcial, criterios y resultados durables. |

## Flujo de uso

Para cada nuevo mensaje de **trabajo**, llamar `begin_supervisor_turn(client, label, repoHint?, requestId?)` y usar el workspace devuelto. Si falta seleccionar repo, devuelve `requiresRepoSelection` sin crear un marker. En un directorio multiservicio, seleccionar únicamente el repo indicado por el usuario y repetir con `repoHint`.

No llamar `begin_supervisor_turn` ni `mark_supervisor_turn` para trace/usage. `project_context` queda disponible para discovery, selección y diagnóstico; el marcador legacy se conserva por compatibilidad.

Los workers reciben TASK_CAPSULE automáticamente. `task_capsule` permite inspeccionar la proyección. `artifact_read` acepta ART, EVID, VALID, PLAN y CODE_PROFILE; soporta `section`, offset y hasta 12,000 caracteres por página. `evidence_pack`, `validation_pack` y `premium_probe_pack` usan `detail=concise` por defecto; `detailed` conserva acceso al contenido completo.

`patch_graph` se actualiza tras resultados de implementación. Puede ejecutarse antes de validar. `supervisor_packet` presenta la transición y el motivo. Cuando el repair governor bloquea, ejecutar `run_sparse_supervision(role=critic)` o Advisor según el trigger; obtener evidencia nueva con Validator antes de permitir otra reparación. Advice no elimina el bloqueo, no cambia permisos y no incrementa presupuestos.

Advisor admite una decisión fresh `route_advisor` de una sola invocación o un envelope persistido con `authorize_sparse_supervision`. El envelope deriva de una decisión fresh `route_advisor`/`authorize_advisor_envelope` y permite reutilizarla hasta expiry, máximo 2 invocaciones y 8 créditos por tarea. Critic tiene máximo 4 invocaciones/6 créditos. Un checkpoint reservado/completado/fallido no se vuelve a pagar tras restart. Los profiles `critic` y `advisor` son opcionales: configuraciones anteriores usan `validator` y `premium_probe` respectivamente.

## Git y ejecución

`worker_exec(program, args, cwd?, timeoutMs?)` usa bubblewrap en Linux. Monta el repo para editar source y los metadatos Git en solo lectura; el resto del filesystem se mantiene readonly, `/tmp` y `/run` son privados, se aíslan procesos y se eliminan capabilities. No hay fallback a shell sin protección. Si bubblewrap no está instalado o no puede crear namespaces, la ejecución de comandos falla cerrada; edición nativa acotada y herramientas de control plane siguen disponibles.

La red se conserva. La protección descrita es del acceso local a metadata Git y del conjunto de tools, no una garantía de aislamiento de servicios remotos. Docker se reserva para el executor de Validator con la capability y restricciones existentes; el worker no accede a sockets host en `/run`. Captura de comandos limitada a 8 MiB; timeout/overflow se declaran, y los logs disponibles se leen por handle.

Commits, tags y push usan los operadores scoped existentes. `git_history_operation` ofrece únicamente `reset_soft` y `amend_message`, con worktree limpio, backup ref, autorización exacta que expira y consumo antes de mutar para impedir replay después de un crash. Hard reset, rebase arbitrario y force push no se exponen.

El `answer` JSON de una decisión Git fresh debe coincidir exactamente con la operación:

```json
{
  "repo": "/ruta/absoluta/repo",
  "operation": "reset_soft",
  "expectedHead": "SHA_COMPLETA_ACTUAL",
  "target": "SHA_COMPLETA_ANCESTRO",
  "message": null,
  "until": "2026-10-01T00:00:00Z"
}
```

Resolverla con `resolutionCode=authorize_git_history`. Para `amend_message`, usar `target=null` y el mensaje exacto. Se verifican HEAD, árbol/index/worktree y, para amend, parents. Los recibos conservan backupRef y resultado/reserva.

## Alcance de evidencia y límites medibles

- Trace observa **orchestrator-workers**. No mide shell/Git/Read/Edit nativos del supervisor. Una ventana abierta advierte `open_window`/`stale_marker_possible`; `last` selecciona el último boundary persistido. Un boundary iniciado por begin tiene procedencia conocida, pero el MCP no puede detectar todos los mensajes que un cliente omita instrumentar.
- PatchGraph identifica archivos con Git; símbolos y contratos son candidatos heurísticos. Con un índice existente y refresh exitoso, utiliza `query`, `callers` y `affected` JSON de CodeGraph y conserva la evidencia estructurada por handle. Rechaza nombres ambiguos, declara símbolos sin resolver y acota las consultas a 12 símbolos/64 archivos. Sin índice o con refresh fallido, los dependents quedan unresolved; no se inventa un blast radius completo ni se inicializa CodeGraph. Archivos nuevos de más de 1 MiB se hashean completos, pero su contenido no se expande en el diff.
- El baseline puede incluir trabajo sucio preexistente. CHANGE_MANIFEST preserva el pointer al snapshot; un diff desde su commit no atribuye toda modificación a un worker.
- Los límites bajos de créditos son governors observados; una llamada puede exceder el target antes del siguiente muestreo. El SDK conserva su mínimo de 30 para sessionLimits. Telemetría ausente no se interpreta como gasto conocido cero.
- ROI usa input tokens y llamadas de edición observadas como proxies. Los ratios de telemetría parcial describen únicamente los runs observados; no son límites del coste completo. Ediciones hechas por shell no tienen timestamp de edición atribuible. Mutaciones Git destructivas no instrumentadas quedan como measurement unavailable, no como cero inventado.
- Se conservan sesiones para continuaciones sanas; context pressure dirige rollover. Las sesiones nuevas, rollovers y recovery no reciben transcripts completos. Locks de tareas/registry/operaciones son locales al proceso, no transacciones distribuidas entre varios escritores independientes.

## Validación y activación

Ejecutar `npm test`: typecheck, build, regresiones históricas, estabilización, context/PatchGraph/supervisión y protocolo MCP. Incluye continuation fallida que libera el estado running, recovery, envelope reutilizable y caps. Los tests de modelos y de schemas CodeGraph usan backends simulados: no ejecutan workloads pagados ni prueban disponibilidad comercial de un modelo o la calidad de extracción de un índice real. Git y bubblewrap se verifican con procesos reales.

Después de cambiar el código, `npm run build` actualiza `dist`. Reiniciar/reconectar el proceso MCP carga 1.5.0; un proceso que ya estaba abierto conserva el código anterior. `install.sh` distribuye las skills actualizadas si se requiere refrescar las copias de Codex/Antigravity.

El ahorro real de créditos, p95 de repairs y premium share debe medirse después con ZombieBox/Quarkus. Los fixtures verifican contratos y guards; no sustituyen ese benchmark.
