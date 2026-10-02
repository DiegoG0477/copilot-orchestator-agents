# V5-alpha.2 / 1.5.2: implementación del diseño técnico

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

Para cada nuevo mensaje de **trabajo**, llamar `begin_supervisor_turn(client, label, repoHint?, requestId)` y usar el workspace y `turnToken` devueltos. Codex/Antigravity requieren requestId. Toda herramienta de trabajo/mutación requiere `client` y `turnToken`; un token ajeno o anterior falla antes de invocar el SDK. Un retry antiguo conserva su ID pero no recupera autoridad. Si falta seleccionar repo, devuelve `requiresRepoSelection` sin crear un marker. En un directorio multiservicio, seleccionar únicamente el repo indicado por el usuario y repetir con `repoHint`.

No llamar `begin_supervisor_turn` ni `mark_supervisor_turn` para trace/usage. `project_context` queda disponible para discovery, selección y diagnóstico; el marcador legacy se conserva por compatibilidad.

Los workers reciben TASK_CAPSULE automáticamente. `task_capsule` permite inspeccionar la proyección. `artifact_read` acepta ART, CHK, EVID, VALID, PLAN y CODE_PROFILE; soporta `section`, offset y hasta 12,000 caracteres por página. `evidence_pack`, `validation_pack` y `premium_probe_pack` usan `detail=concise` por defecto; `detailed` conserva acceso al contenido completo.

`patch_graph` se actualiza tras resultados de implementación. Puede ejecutarse antes de validar. `supervisor_packet` presenta la transición y el motivo. Cuando el repair governor bloquea, ejecutar `run_sparse_supervision(role=critic)` o Advisor según el trigger; obtener evidencia nueva con Validator antes de permitir otra reparación. Advice no elimina el bloqueo, no cambia permisos y no incrementa presupuestos.

Advisor admite una decisión fresh `route_advisor` de una sola invocación o un envelope persistido con `authorize_sparse_supervision`. El envelope deriva exclusivamente de una decisión fresh `authorize_advisor_envelope`, con answer JSON estricto `{maxInvocations,maxTaskAiCredits,until}` idéntico a los límites solicitados y vinculado a la versión de requisitos actual. `route_advisor` nunca se transforma en envelope. La autorización consumida se conserva en el ledger y no permite ampliar sus límites. El envelope permite reutilizarse hasta expiry, máximo 2 invocaciones y 8 créditos por tarea. Critic tiene máximo 4 invocaciones/6 créditos. Un checkpoint reservado/completado/fallido no se vuelve a pagar tras restart. Los profiles `critic` y `advisor` son opcionales: configuraciones anteriores usan `validator` y `premium_probe` respectivamente.

## Git y ejecución

`worker_exec(program, args, cwd?, timeoutMs?)` usa bubblewrap en Linux, con un root nuevo. Expone `/usr`, bibliotecas, configuración filtrada de `/etc`, repo asignado y support roots explícitos en readonly; no monta `/` del host. `/tmp`, `/run`, HOME y `/dev` son privados; no hereda secrets/env. La red se aísla por defecto (`none`/`localhost` usan una namespace privada; localhost no alcanza servicios del host). Sólo `networkPolicy=unrestricted` conserva la red del host, tras autorización explícita del supervisor.

`set_execution_policy` impone permisos independientes de edición de producción/tests, tests/builds y commit. Bajo cualquier prohibición de tests/builds se deniegan runners opacos, incluso si parecen tests permitidos que podrían compilar transitivamente. Git de workers pasa por herramientas readonly acotadas o por operadores deterministas del supervisor. CodeGraph de workers sólo consulta un índice existente dentro del sandbox, sin sync/init ni fallback host; un CLI fuera del sistema montado puede quedar unavailable.

`set_write_scope` fija paths exactos/directorios y permisos create/delete; se intersecta con allowedPaths/ownedPaths del PLAN vigente. Hooks y handlers recargan policy/scope; cambios de policy/requisitos paran los exec activos antes de confirmarse. Sourceio serializa cambios y usa SHA esperado/NOFOLLOW para reemplazo/borrado. Todo source en exec permanece readonly; ninguna WRITE_SCOPE lo vuelve escribible. Replace/create/delete se publican atómicamente por `source_edit`; el writer usa la misma guarda. Native edit/view/grep/glob/shell están deshabilitados para todos los roles.

Builds/tests pueden generar outputs en `outputDirs` privados autorizados y en `/tmp`; escribir, crear o renombrar source del repo sigue fallando cerrado. No se habilita una carpeta source writable global para sortear un fallo. Bubblewrap ausente, permisos de namespace insuficientes o archivos alias inseguros producen fallo cerrado. Docker readonly sigue siendo una capability explícita de Validator, con entorno filtrado y sin mounts/privilegios; el worker genérico no recibe sockets del host. Captura de comandos limitada a 8 MiB; timeout/overflow se declaran por handle.

Commits, tags y push usan los operadores scoped existentes. `git_history_operation` ofrece únicamente `reset_soft` y `amend_message`, con worktree limpio, backup ref, autorización exacta que expira y consumo antes de mutar para impedir replay después de un crash. Hard reset, rebase arbitrario y force push no se exponen.

El `answer` JSON de una decisión Git fresh debe coincidir exactamente con la operación:

```json
{
  "repo": "/ruta/absoluta/repo",
  "operation": "reset_soft",
  "expectedHead": "SHA_COMPLETA_ACTUAL",
  "target": "SHA_COMPLETA_ANCESTRO",
  "message": null,
  "until": "2027-01-01T00:00:00Z"
}
```

Resolverla con `resolutionCode=authorize_git_history`. Para `amend_message`, usar `target=null` y el mensaje exacto. Se verifican HEAD, árbol/index/worktree y, para amend, parents. Los recibos conservan backupRef, identidad del branch, index/worktree hashes y resultado/reserva. Amend crea el commit sin tocar index/worktree y publica el ref con CAS. Una postcondición fallida intenta restaurar sólo el ref capturado, con SHA esperada, y verifica bytes/identidad. Si una edición o ref ajeno impide verificarlo, conserva los datos y emite HARD_ERROR_REPO_REQUIRES_MANUAL_RECOVERY. Nunca hace reset --hard ni restaura el index sobre trabajo ajeno. Una reserva interrumpida no se reejecuta automáticamente tras crash.

## Alcance de evidencia y límites medibles

- Trace observa **orchestrator-workers**. No mide shell/Git/Read/Edit nativos del supervisor. Una ventana abierta advierte `open_window`/`stale_marker_possible`; `last` selecciona el último boundary persistido. Los work tools exigen el token del último begin para su workspace/client. El MCP no puede saber si un cliente mal implementado omitió un nuevo mensaje y siguió presentando el token aún activo; la integración oficial debe crear una boundary por mensaje de trabajo.
- PatchGraph identifica archivos con Git; símbolos y contratos son candidatos heurísticos. Con un índice existente y refresh exitoso, utiliza `query`, `callers` y `affected` JSON de CodeGraph y conserva la evidencia estructurada por handle. Rechaza nombres ambiguos, declara símbolos sin resolver y acota las consultas a 12 símbolos/64 archivos. Sin índice o con refresh fallido, los dependents quedan unresolved; no se inventa un blast radius completo ni se inicializa CodeGraph. Archivos nuevos de más de 1 MiB se hashean completos, pero su contenido no se expande en el diff.
- Snapshots nuevos guardan hashes/type/mode de archivos tracked y untracked. CHANGE_MANIFEST distingue changedFiles (diff acumulativo del repo) de workerChangedFiles (delta desde worktree capturado). Legacy sin hashes reporta workerDeltaCoverage desconocida. Escritores externos durante la ventana pueden estar incluidos; no se atribuye todo el diff a un modelo.
- Los límites bajos de créditos son governors observados; una llamada puede exceder el target antes del siguiente muestreo. El SDK conserva su mínimo de 30 para sessionLimits. Telemetría ausente no se interpreta como gasto conocido cero.
- ROI usa el mismo window de runs para tokens/créditos y deltas de blobs, criterios cerrados, evidencia y decisiones. acceptedCriteriaTotal es un histórico separado y no elimina la detección de estancamiento. Sin observación de progreso suficiente no diagnostica stagnation como hecho. Cada campo de trace/métricas declara runs observados y partialidad. Los ratios de telemetría parcial describen únicamente los runs observados; no son límites del coste completo. Procesos de build no pueden editar source; las ediciones externas durante un turno pueden aparecer en su delta. Mutaciones Git destructivas no instrumentadas quedan como measurement unavailable, no como cero inventado.
- ART nuevos son inmutables y verifican su hash; CHK usa UUID y permite updates de estado. latestArtifact consulta un pointer/index después de warmup y carga sólo el payload seleccionado; la reconciliación legacy puede leer una vez metadata/result packs antiguos. Se conservan sesiones para continuaciones sanas; context pressure dirige rollover. Las sesiones nuevas, rollovers y recovery no reciben transcripts completos. Locks de tareas/registry/operaciones son locales al proceso, no transacciones distribuidas entre varios escritores independientes.

## Validación y activación

Ejecutar `npm test`: typecheck, build, regresiones históricas, estabilización, context/PatchGraph/supervisión y protocolo MCP. Incluye continuation fallida que libera el estado running, recovery, envelope reutilizable y caps. Los tests de modelos y de schemas CodeGraph usan backends simulados: no ejecutan workloads pagados ni prueban disponibilidad comercial de un modelo o la calidad de extracción de un índice real. Git y bubblewrap se verifican con procesos reales.

Después de cambiar el código, `npm run build` actualiza `dist`. Instalar/distribuir el código y las skills 1.5.2 y reiniciar/reconectar carga la nueva versión; un proceso que ya estaba abierto conserva el código anterior. `install.sh` distribuye las skills actualizadas si se requiere refrescar las copias de Codex/Antigravity.

[Cobertura de los hallazgos de mejoras.md](V5_ALPHA1_REVIEW.md).

El ahorro real de créditos, p95 de repairs y premium share debe medirse después con ZombieBox/Quarkus. Los fixtures verifican contratos y guards; no sustituyen ese benchmark.

`source_edit(operation="replace", edits=[{oldText,newText}], expectedHash=...)` permite modificar archivos grandes sin expandir todo el contenido al modelo. Cada oldText debe coincidir una sola vez; una coincidencia ausente/ambigua falla sin escribir. Mantiene el SHA previo y las mismas guardas de policy/scope; los textos no tocados se conservan.

La transición de mounts a comando pasa por Python3 de sistema con `-I -S`, que cierra todos los FD >2 antes de exec. Esto evita descriptores conservados por versiones antiguas de bubblewrap; no cambia la policy del comando ni habilita intérpretes solicitados por el worker bajo restricciones.

## Segunda revisión: V5-alpha.2

[Cobertura de ref/2_mejoras.md](V5_ALPHA2_REVIEW.md) documenta el contrato actualizado. `worker_exec` exige ejecutables instalados de confianza con argv directos: shells/intérpretes genéricos, wrappers, binarios del repo y modos exec/eval están denegados aun con tests/builds habilitados. Los toolchains autorizados ejecutan código del proyecto; esta allowlist controla entry points, no todos los procesos hijos ni sus efectos de red. `networkPolicy=unrestricted` concede red a dichos hijos.

`set_execution_policy` admite `outputDirs` (máximo 8; target/build/dist/.next/coverage/.pytest_cache y rutas anidadas con esos nombres) y `caches` (maven/gradle/npm/go/cargo). Los outputs tmpfs son privados por comando y descartables; una namespace skeleton permite targets ausentes sin crear directorios en source. No se ocultan source tracked/untracked, aliases o metadata; se rechazan solapamientos. Cachés privadas 0700 por tarea viven en el state root del Orchestrator y se montan en HOME privado; ningún cache del usuario se hereda. Los workflows que necesiten outputs de una invocación anterior deben agrupar build/check en el mismo comando o evolucionar un contrato de outputs persistentes; no ampliar source RW.

Toda DEC task-scoped se filtra por versión para pending/resolved/context/planner/routing/rollover/budget y se valida antes de resolver/persistir scope. Dedup incluye versión. `planningRequired` es monotónico: risk/PLAN lo materializan y una revisión local no lo elimina. Records legacy infieren esa propiedad desde los pointers históricos antes de revisar requisitos.

`source_edit` publica un temp sibling fsync con mode/owner preservado, revalida bytes/inode y hace rename atómico para replace, link exclusivo para create, unlink revalidado para delete y fsync del directorio. Errores anteriores conservan source; errores tras publicar reportan `SOURCE_PUBLICATION_INDETERMINATE`. Un crash puede dejar temps `.orchestrator-source-*.tmp`, que no se promueven ni se borran automáticamente; conservarlos para diagnóstico. El CAS es optimista y serializa escritores de este proceso; la ventana check/rename contra editores externos del mismo UID sigue existiendo.

Capture en progreso/PatchGraph reutiliza hashes sólo con dev/inode/size/mode/nlink/mtimeNs/ctimeNs idénticos en un cache acotado, nunca sólo por mtime. `ORCHESTRATOR_REUSE_WORKTREE_HASHES=0` deshabilita la reutilización en filesystems no adecuados. Mantiene el escaneo de todos los paths y detecta deltas externos; snapshots/Git recovery hacen hash completo. Cada run informa captureMetrics; `orchestration_metrics` agrega muestras/coste observado. Sandbox retorna setupMs/descriptorCount/sourceWritableMounts, con cero mounts source RW. El escaneo de hardlinks/sockets sigue completo por seguridad; no se cachea como validación del siguiente comando.
