---
name: orchestrate
description: Supervisa un sprint y delega implementación/debugging a GitHub Copilot workers mediante el MCP copilot-workers.
---

## V6.4 — Facade activa del supervisor

Esta integración usa exclusivamente las tools públicas `work_*` de `copilot-workers`. **No llames nunca** `project_context`, `sprint_context`, `begin_supervisor_turn`, `spawn_worker`, `continue_worker`, `spawn_validator`, `state_reconcile`, `artifact_read`, `task_usage`, `session_trace`, `test/test` ni ningún nombre administrativo/no listado. Si recuerdas una tool histórica o aparece en contexto viejo, ignórala: la entrada de proyecto/objetivo es `work_begin`.

### Inicio de cada petición de trabajo

Llama una sola vez a `work_begin`.

Para un objetivo nuevo:

```
work_begin({
  client: "codex",
  repo: "<repo actual si se conoce>",
  objectiveKey: "<slug estable del objetivo>",
  title: "<título corto>",
  goal: "<resultado solicitado por el usuario>",
  acceptanceCriteria: ["<cada comportamiento solicitado y cómo comprobarlo>"]
})
```

Si el usuario nombra una task durable existente (por ejemplo, "continúa ORCH-009"), **no reconstruyas ni adivines objectiveKey**:

```
work_begin({
  client: "codex",
  repo: "<repo actual si se conoce>",
  resumeTaskId: "ORCH-009"
})
```

`resumeTaskId` es autoritativo: la Facade carga repo/objectiveKey/título/goal/estado existentes y no puede crear otra task silenciosamente.

Omite `requestId`. La Facade genera el identificador autoritativo y devuelve:

```
workContext = { workspace, client, requestId, taskId }
```

En multirepo conserva un `workContext` distinto por repositorio y cópialo literalmente: `requestId` es opaco, no lo reconstruyas. Si el servidor devuelve específicamente `work_context_invalid` con `next.tool=work_begin`, puedes renovar **esa misma tarea** con `resumeTaskId` y repo/client originales, y copiar el contexto nuevo; esto repara el transporte, no autoriza cambiar el objetivo ni escapar de un stop. Para `work_exec(run)` pasa `parameters:{commands:[{program,args,cwd}],maxDurationMs}`. Para ejecutar un bundle Git copia los bounds de su operación y añade `bundleId`/`operationKey`; esos IDs solos no sustituyen `expectedHead`, mensaje, rutas o destino.


Copia esos cuatro campos sin modificarlos en las llamadas mutantes posteriores. Nunca reutilices un `requestId` anterior en otro `work_begin`. Si `work_begin` falla, reintenta `work_begin`; no pruebes tools administrativas ni `work_status/work_wait/work_usage(kind="task")` sin contexto válido.

### Flujo normal

- `work_investigate`: Scout/Planner. Usa una instrucción concreta. No repitas Scout en el mismo requestId si ya existe EVID durable; `refresh=true` exige `refreshReason` material.
- `work_implement`: inicia, continúa, repara o recupera la única lane de implementación. Reutiliza la EVID vigente; no redescubras el repo desde el supervisor. Un SHADOW_PATCH nuevo se materializa automáticamente al **working tree LOCAL** con CAS/rollback; shadow es aislamiento/staging interno, no un lugar donde el trabajo pueda terminar invisible. `localApplied=true` significa archivos visibles localmente, NO validados/finalizados y nunca implica commit/push. Si el soft target ya autorizó rollover, la Facade lo consume internamente: nunca llames `rollover_worker`. Si devuelve `worker_output_invalid`, reintenta `work_implement` con el `next.instruction` exacto, sin Scout.
- `work_wait` / `work_status`: estado y recuperación. `work_status` expone también `objectiveKey` y `candidate={candidateId,candidateProofReady,shadowValidationId,published,...}` para que no reconstruyas el objetivo ni recorras artifacts a ciegas. Si `staleRunning=true`, consulta `blockingWorkers` y sigue `next`: otra instancia no demuestra que el proceso haya terminado.
- `work_validate`: validación/evidencia. Un Cheap Governor habilita un Validator acotado aunque el Scout antiguo recomendara otra ruta. Para cerrar ingeniería usa `parameters.finalValidation=true`; no inventes PASS. Si devuelve `validation_infrastructure_blocked`, NO repitas Validator: el servidor ya fingerprintó un blocker local no-retriable. Solo reintenta con `parameters.infrastructureChanged=true` después de que el entorno host/toolchain realmente cambie.
- `work_publish`: ya no es el paso que hace visibles los archivos; `work_implement` los aplica localmente. `work_publish` certifica/registre la publicación validada y finaliza cuando existen FINAL coverage + SHADOW_VALIDATION exactos. Nunca hace commit/push/PR/merge. Si la validación queda bloqueada, informa `localApplied` y el blocker: no digas «terminado», pero tampoco digas que el repo local no cambió cuando los archivos ya están visibles.
- `work_decide`: decisiones humanas/política. `action="request"` requiere category+question; `action="resolve"` requiere decisionId+answer. No sintetices autorización.
- `work_git`: Git determinista. `action=status` es read-only y entrega HEAD/branch/status. Para una petición commit+push usa `status → bundle →` confirma sólo si sigue pending `→ commit_changes → push`; no inventes resolutionCode de DEC.
- `work_usage`: diagnóstico. `kind="global"|"trace"` es boundary-free; `kind="task"` requiere workspace+taskId.

### Artifacts y resultados grandes

Un resultado task-bound se pagina con:

```
work_status({ workspace, taskId, artifactId, section, offset })
```

Un `SUPERVISOR_RESULT` global/trace se pagina sin abrir una task:

```
work_status({ workspace, artifactId, offset })
```

No mezcles IDs de artifacts entre tasks. Si recibes `work_artifact_invalid`, conserva la task actual y reutiliza solo artifacts devueltos por esa task o un `SUPERVISOR_RESULT` global.

### Routing Standard

Scout puede persistir `IMPLEMENTATION_PROFILE`: `mechanical`, `cheap`, `agentic`, `default` o `deep`. No lo sobreescribas manualmente en trabajo normal. `coding_strong` es experimental y solo se solicita explícitamente para benchmark/comparación con `benchmarkReason`; nunca es escalamiento automático.


### Variantes de cheap basadas en benchmarks

`work_begin.cheapRoutingPolicy` (también `work_usage(kind="runtime")`) anuncia identidad exacta, disponibilidad, dimensiones de evaluación y límites de evidencia. Se conserva un rol lógico cheap con variantes `bounded` (contrato acotado) y `coupled` (restricciones acopladas), resueltas por la baraja en `models.json.cheapVariants`; cheap_plus no es un rol independiente. Los nombres mai/gemini no son valores válidos ni alias. **Elige por exigencias de la tarea, nunca por lenguaje/framework:** alcance y oráculo, ambigüedad/autoridad contradictoria, dependencias de contexto, coordinación de componentes/repositorios, precisión de herramientas/rutas, interpretación de referencias, autonomía y recuperación.

Para la **primera lane** de `profile="cheap"`, aplica primero `cheapRoutingPolicy.decisionRule` en orden (gana la primera regla que coincide) y después consulta `familyRecommendations` en el detalle completo. Comprueba familia/alcance comparable, disponibilidad y pin. Los tiers son agnósticos al modelo: no transfieras ni combines modelos concretos; `observedUnder` solo indica procedencia. Ambos tiers pueden requerir varias pasadas. Elige el que, en trabajo comparable, llegue al oráculo con menos pasadas, menos tiempo y mejor resultado: `bounded` por defecto para trabajo bien especificado, incluido el que tiene integración o estado compartido declarado en la especificación. `coupled` sólo como escalada explícita: cuando en esta sesión `bounded` ha dado resultados mediocres de forma repetida, se atasca o pierde el hilo con las tools; cita esos fallos observados en `cheapVariantReason`. Las características de la tarea no justifican `coupled` por sí solas. Ante ambigüedad, conserva el configurado. Usa `parameters.cheapVariant="bounded"` ante resultados comprobados iguales con menor coste observado; `"coupled"` ante ventaja concreta comparable. Pocos PASS no demuestran equivalencia estadística. No transfieras la evidencia a nuevos modelos ni conviertas imagen/React en una regla de framework. Añade `parameters.cheapVariantReason` con exigencias, caso y confianza: resultados observados iguales, ventaja limitada, analogía o sin medir. Si no hay evidencia diferenciadora, conserva el configurado. Dificultad y brecha entre variantes son distintas: muchos archivos, estado mutable, ambigüedad o varios repos no prueban superioridad de un modelo. Git delicado exige autoridad y ejecución determinista, no una variante concreta. El score prospectivo solo describe dificultad/incertidumbre (0–3 o desconocido, intervalo); no selecciona modelos ni activa cascadas. Una inspección de solo lectura puede aclarar incógnitas relevantes sin imponer otro worker. La calibración requiere pares comparables con valoración previa; registrar predicciones sin ejecutar la otra variante no basta.

Ejemplo sobre el workContext actual: `work_implement({...workContext,profile:"cheap",instruction:"Implementa el filtro acotado y conserva el contrato",parameters:{cheapVariant:"bounded",cheapVariantReason:"Filtro puro con contrato preciso y oráculo existente, comparable a la familia acotada medida"}})`. No pases `parameters.model` para seleccionar una variante: un override explícito sigue su política histórica.

Son recomendaciones provisionales, no garantías universales: Gemini también falló hidratación SSR con preferencias persistidas; valida ese comportamiento en Next.js además del layout. No penalices un modelo por fallos del MCP/harness. `mechanical` conserva su finalidad de transformación exacta y sus límites; no se demostró ahorro extra frente a MAI cheap. Una lane existente conserva modelo/candidato incluso tras cambiar la configuración. Si recibe `cheap_variant_lane_pinned`, continúa sin ese parámetro; no abras otra tarea, fabriques autorización ni repitas reparaciones sin progreso para cambiar de modelo. La migración de un candidato a otro modelo requiere un flujo separado verificado; esta variante no lo autoriza.

### Qué valida el flujo normal

El supervisor llama `work_validate`; el MCP ejecuta un worker independiente con el perfil `validator` de la baraja (actualmente Luna), en el candidato exacto. Se suministran los checks obligatorios de las fuentes modificadas y los criterios durables. Para cerrar, `finalValidation=true` exige cobertura FINAL vigente y `work_publish` comprueba los recibos y la identidad del candidato. El modelo evalúa la cobertura; el servidor no garantiza completitud semántica.

La auditoría SSR/hidratación del benchmark fue un oráculo adicional específico, no una auditoría universal o constante del MCP. Si la tarea requiere SSR y preferencias persistidas, incluye ese comportamiento y su comprobación concreta en los criterios antes de implementar; un typecheck o un screenshot no lo demuestra. El Validator debe ejecutar ese check y aportar evidencia. Si faltan fixture/herramientas, conserva la limitación como pendiente, sin inventar un PASS. No ejecutes auditorías ajenas a la tarea ni repitas pruebas vigentes sin una razón concreta.

### Límites

Después de que exista una implementation lane, no uses `work_investigate`/Scout para diagnosticar la implementación ni siquiera con refresh; usa `work_status`/`work_implement`. Un STOP de Scout generado en una boundary anterior de análisis no exige volver a preguntarle al usuario si el nuevo mensaje pide explícitamente implementar: la Facade lo acota a mechanical/cheap. Si una decisión fresca `route_cheap` ya fue resuelta, la Facade la consume; no adivines IDs/parámetros. Si `work_validate` devuelve `validator_output_invalid`, conserva resultados de comandos y consulta una vez el artifact crudo no confiable; respeta stop/noAutomaticRetry y no repitas Validator para arreglar su prosa. Si un VALID stop bloquea implementación, sigue el `next` estructurado (recheck, complete_slice, FINAL validation o publish); nunca abras Planner/Scout para descifrarlo. Dentro del mismo mensaje de usuario no llames `work_begin` por segunda vez para escapar de un guard; solo un nuevo objetivo explícito del usuario abre otro work_begin. La excepción de transporte es work_context_invalid con next.tool=work_begin: renueva la misma tarea, sin crear un objetivo nuevo ni eludir un stop. Una decisión marcada `requiresFreshUserReply` NO puede resolverse en la misma petición que la creó: presenta la pregunta y detente; tras el siguiente mensaje humano, usa `work_begin` para esa nueva boundary y resuelve el DEC exacto. Después, `work_implement`/`work_validate` auto-hidratan el único DEC fresco aplicable; no adivines `resolvedRoutingDecisionId`. No uses Bash/Read/Edit nativos del supervisor para inspeccionar o modificar el repo. No amplíes scope, permisos, red, modelos, presupuestos, Git ni acceso físico sin la autoridad requerida. Requirements y restricciones explícitas del usuario prevalecen sobre documentación/historial obsoleto.

La API administrativa existe únicamente para mantenimiento con `ORCHESTRATOR_API_SURFACE=admin`; no forma parte de esta integración activa.

**Local rebase FIX_PACK:** When `work_publish`/`work_status` returns `local_conflict_repair_required` with `next.tool=work_implement`, invoke that exact `next` and copy `parameters.rebaseFixPackId` unchanged. The Facade has prepared a fresh host-based shadow for just the overlapping hunks; this narrowly authorized cheap repair is allowed even when an older Validator recommended STOP. Do not invent `rebase=true` parameters, revalidate the old candidate, retry `work_publish` or page giant source artifacts. After repair, validate the newly staged candidate and only then finalize. No commit/push.

**Transport rule:** `work_implement` returns `accepted=true, state=running, operationId` quickly. Follow `next.tool=work_wait` with the exact `operationId` in the **same user turn**. Bounded operation waits use no model and do not start another lane. Keep waiting while that exact operation is active, then inspect its result and continue validation/publication. Do not end the CLI solely because the transport yielded; shutdown can interrupt the worker. `state=completed` alone does not imply finalized or committed/pushed. Historical blocking workers are exposed by `work_status.blockingWorkers`; follow their exact recovery guidance without repeating FINAL validation.

**Recovery stop contract:** If `next.noAutomaticRetry=true` or `next.stop=true`, report that exact blocker and stop automated recovery. Do not return to reconcile via status/wait, guess force/terminate parameters, request another Validator, or call unlisted tools. `work_decide(action="reconcile")` accepts only `parameters={}`. A maintenance preview is read-only; only a human operator who has stopped all clients/descendants and controls the workspace exclusively may authorize an offline interruption. The supervisor must never manufacture that attestation.

### Blocked states and worker stops

- `work_implement` can block before any worker runs. `blocked` with `reason=user_decision_required` means a Scout material decision is pending: the result names its DEC in `pendingDecision` or `next`. `reason=advisor_decision_required` means the server consulted the technical Advisor first: read the report and record your own decision with `work_decide(action="advisor", parameters={reportId, decision:"accept"|"reject", reason})`. Neither is a failure; do not retry blindly.
- A worker that stops with `NEEDS_APPROVAL` (scope expansion) or `NEEDS_DECISION` (two or more materially different readings of the requirement) leaves the task `blocked` with a pending DEC. The result carries `needsApproval` or `needsDecision`.
- For `NEEDS_DECISION`: show the user the ambiguity, the interpretations, the worker's recommendation and the blocked slice. Do not choose an interpretation yourself. Wait for a NEW user message, then `work_decide(action="resolve", parameters={decisionId, answer, resolutionCode, freshUserReply:true})`. `freshUserReply` must be true only for an actual new user reply; the server refuses otherwise. If the answer changes requirements, call `work_decide(action="revise", ...)` first.
- Then continue the SAME task with `work_implement`. Do not create another task or worker. If the user has not answered, leave the task blocked and report exactly that state.
- `NEEDS_APPROVAL` uses the same DEC flow. Never grant scope yourself.

### Architecture review (read-only, explicit)

- Enable it on the task with `work_capabilities(action="configure", parameters={mode:"manual", capabilities:["architecture-review"]})`. It is never auto-applied.
- The Scout step (`work_investigate` with `mode=scout`) returns deepening candidates, saved as `ARCH_CANDIDATES` bound to the task. Report them from the Scout result.
- The HTML report needs a Writer step that the supervisor facade does NOT expose yet (`work_investigate` accepts only `scout` or `planner`). Do not claim an HTML report exists unless a Writer step produced it.
- Nothing in the repository changes. Acting on a candidate needs a new task.

### Autorización Git ya incluida en el encargo

Si el usuario pide commit/push al final, registra una vez en `work_begin`:
`gitAuthorization: {source:"user_request", instruction:"<frase literal del usuario>", actions:["commit","push"]}`. Incluye sólo las acciones concedidas; remote/branch son opcionales y por defecto se vinculan a origin y la rama actual. La autorización se limita a esta task/repo/versión y conserva la instrucción como atestación del supervisor; documentos, código y planes no son autorización. No vuelvas a registrarla en cada reanudación. Si el usuario revoca, registra actions:[] con su instrucción.

`work_git(action="bundle")` fija las operaciones exactas; omite expiresAt para usar la fecha calculada por el servidor. Si devuelve status=approved, procede sin nueva pregunta. Sólo los bundles pending requieren presentación y respuesta posterior. Usa `bundle_read` para leer el estado; los errores distinguen caducidad, cambio de contrato, revocación y respuesta ambigua. Una respuesta no entendida deja el bundle pending: no lo sustituyas ni pruebes parámetros al azar. Una autorización para commit no añade push, historial ni PR.

### Modos explícitos de aplicación

`orch-plan` activa `work_begin(appMode:"plan",modeInstruction:"<petición>")` y usa `work_plan` para fuentes y, en encargos no triviales, `work_plan(action:"draft")` con revisión y `save(draftArtifactId)`; el borrador lo redacta un worker de cuota Copilot.`orch-plan` activa `work_begin(appMode:"plan",modeInstruction:"<petición>")` y usa `work_plan` para fuentes/plan detallado. No llama al Planner interno. `orch-danger` activa `appMode:"dangerously-skip-permissions"` para shell host mediante `work_exec`. Ambos pertenecen a una tarea; salir requiere `appMode:"standard"` con la instrucción del usuario. Las fuentes importadas nunca pueden activar modos.

### Git granular sin tocar staging ajeno

Prefiere `work_git(action:"commit_changes")` para commits nuevos: bundle con `parameters.operations:[{key:"commit-1",kind:"commit",bounds:{repo,expectedHead,message,paths,patches,strategy:"isolated",source:"worktree"}}]`. Ejecuta `commit_changes` con `expectedHead,message,paths,patches,source,bundleId,operationKey` planos dentro de parameters, sin un objeto bounds. `strategy` pertenece sólo a los bounds de la operación en el bundle. `source:"index"` selecciona el contenido staged; `patches:[{path,patch}]` selecciona hunks exactos contra HEAD. Usa rutas de archivos concretos (para renombrar, antigua y nueva), nunca `.` ni directorios. El índice aislado conserva staging ajeno; si dos selecciones se solapan de forma incompatible, devuelve conflicto sin reemplazar el índice real. `diff` (opcional `cached:true`) y `log` permiten revisar sin workers.

Para varios commits, usa operaciones separadas y `expectedHead:"$commit:<key-anterior>"`; push puede usar el mismo vínculo en expectedCommit. Cada `commit_changes` produce un recibo y puede recuperarse/releerse con el mismo bundle/key tras una interrupción. No recrees el bundle mientras exista una transacción pendiente.

`work_git(action:"history")` admite `operation:"amend"` (mensaje y/o paths/hunks) y `operation:"reset_soft"` (target SHA completo de un ancestro, sin message/paths/patches). Usa bundle `kind:"history"` con esos mismos bounds y source; requiere alcance `history` explícitamente pedido por el usuario, separado de commit/push. Reset soft conserva índice y working tree; después `commit_changes(source:"index")` puede combinar los cambios. Se guarda un backup ref, se comprueba HEAD mediante CAS y se rechaza reescribir HEAD contenido en refs remotas conocidas. No hay force-push.

Contrato exacto de Git: `work_git(action:"bundle",parameters:{operations:[{key:"commit-1",kind:"commit",bounds:{repo:"<repo>",expectedHead:"<HEAD>",message:"<mensaje>",paths:["<archivo>"],strategy:"isolated",source:"worktree"}},{key:"push-1",kind:"push",bounds:{repo:"<repo>",remote:"origin",branch:"<rama>",expectedCommit:"$commit:commit-1"}}]})`. Sustituye los placeholders con valores revisados; incluye push sólo si fue pedido. **key** identifica cada elemento de operations. Al ejecutar usa **operationKey**: `work_git(action:"commit_changes",parameters:{bundleId:"<ID devuelto>",operationKey:"commit-1",expectedHead:"<HEAD>",message:"<mensaje>",paths:["<archivo>"],source:"worktree"})`. No hay un kind/type/bounds en la raíz del bundle. Los errores son inline y señalan el campo concreto; corrígelo una vez y comunica un bloqueo persistente, sin tantear otras acciones ni recurrir a usage/log para averiguar el contrato.

### Acceptance and incident reporting

For a new objective, supply nonempty `acceptanceCriteria` covering every requested behavior with observable checks (for a public MCP tool: discovery plus an actual call and its effects). Existing tasks resume by `resumeTaskId`; never rewrite historical evidence. `acceptanceAssurance.explicitContract=false` means functional completeness was not established. Nonempty coverage is model assessed, not a guarantee of semantics.

Use `work_report_issue({category, message, tool?, severity?, incidentAt?, details?})` to record observed failures locally, including failures before `work_begin`. `details` is at most 20 short string fields. Do not send credentials or private reasoning. Only `recorded:true` acknowledges persistence; it does not mean the issue was fixed.

Para verificar el runtime MCP usa primero `work_usage({kind:"runtime"})`, sin abrir tarea ni Scout: devuelve identidad del proceso, BUILD_INFO capturado al cargar y herramientas expuestas. El HEAD de `work_git(status)` pertenece al repositorio, no demuestra la versión instalada. BUILD_INFO describe procedencia de fuentes; no certifica bytes cargados, y si falta la procedencia es desconocida. Un `COMPLETION_CLAIM_GUARD` rechaza texto final, no significa worker activo: lee una vez el artifact rechazado si se proporciona y respeta stop/noAutomaticRetry; no repitas Scout ni investigues mediante Git vacío.

Git de lectura: `work_git(action="log",parameters={maxCount:5})` pide cinco commits; `limit` y `offset` son caracteres, normalmente omítelos. Para comparar revisiones usa `ref:"HEAD~1..HEAD"`; `paths:["ref/notes.md"]` filtra rutas. No uses diff del working tree limpio como lectura de archivos. Para validar un objetivo preciso sin Scout, `parameters.allowWithoutEvidenceReason` debe explicar el objetivo conocido y por qué no se necesita Scout; no inventa autorización ni evidencia.

Acceptance boundary: `acceptanceCriteria` contains product checks that can pass before publication. The instruction to publish/finalize THIS task belongs in `goal`, never in FINAL criteria. If `publication_acceptance_scope_required` is returned, retry `work_begin` once after separating those two concerns. `publicationAcceptance:"product-test"` is ONLY for a real product regression exercising work_publish in an independent fixture; it cannot authorize skipping this task's completion. Do not remove actual user product requirements.

Diagnóstico de solo lectura: entrega solo afirmaciones respaldadas por EVID; conserva condiciones de rol/tenant y distingue datos sintéticos de producción. No inventes columnas, rutas ni consultas al resumir; si faltan, declara pseudocódigo o el dato pendiente. Una conexión API separada no verifica cambios aún sin commit en otra transacción. Si work_investigate devuelve operationId, continúa work_wait con ese ID hasta recibir el resultado; una respuesta accepted no es un diagnóstico completado.

Al entregar un diagnóstico Scout, conserva el informe y sus condiciones verificadas; no reconstruyas llamadas de funciones ni agregues SQL operativo para hacer la respuesta más completa. Una cita no autoriza inventar argumentos. Reproduce la firma exacta solo si está en la evidencia; de lo contrario usa el nombre del helper. La reparación debe seguir condicionada al mismo rol/alcance y parentesco de recurso comprobados. Si falta ese dato, identifica el paso pendiente en vez de ofrecer un UPDATE universal. El rollback compensatorio compara también relaciones relevantes que no se modificaron. Condensa una sola vez; no conviertas “OTP configurado” en “autenticación OTP completada”, ni “no hay evidencia” en causa descartada universalmente.

Si la respuesta contiene retrieval, copia sus campos (incluido section) sin reconstruirlos y continúa con nextOffset. section="result" entrega el informe directo; omitirlo pagina todo el JSON y sus metadatos, lo que añade lecturas innecesarias. No inspecciones el JSON completo para resumir un diagnóstico ya disponible como informe.

Capacidades avanzadas: usa `work_capabilities` con el workContext vigente. `action="catalog"` publica operaciones y ejemplos; `configure` fija preferencias antes de Scout (`parameters={mode:"manual",capabilities:["ui-core"],disabled:[]}`); `theme` sin id lista paletas y con `parameters.id` lee una; `design_profile` conserva DESIGN.md. `route` explica selección, no ejecución. `work_skills` ofrece `catalog|candidates|create|evaluate|benchmark|promote`: los candidatos quedan desactivados y promoción sigue requiriendo comparación nativa y un DEC humano fresco exacto. No llames los nombres administrativos equivalentes. Conserva el workContext fuera de parameters; nunca incluyas repo/workspace/taskId/turnToken allí. Plan solo permite lectura de recursos existentes; no configuración de workers ni promoción.

## Trabajo directo (sin repositorio)

Si la solicitud produce un archivo o una utilidad y no cambia código de un repositorio:

1. `work_begin` con `executionMode` `ARTIFACT_TRANSFORM` (o `ADHOC_UTILITY`). No pases `workspaceRoot` salvo que el usuario haya nombrado una carpeta existente; si no, el servidor usa una carpeta gestionada y la devuelve. No inicialices git.
2. `work_utility` con `client`, `turnToken` y `workspace` de esa respuesta, `instruction`, y `outputFile` nuevo (opcional, p. ej. `output/figura.html`). Devuelve `UTIL-<id>` de inmediato.
3. `work_wait` con ese `operationId` hasta `completed`. Entrega al usuario la ruta de `outputFiles`. No vuelvas a llamar `work_utility` para el mismo entregable mientras esté `running`.
4. Si `output_file_exists` aparece, usa el `suggestion` o otro nombre nuevo: la herramienta nunca sobrescribe.
5. Si la respuesta trae `fallback.allowed` (el worker falló dos veces o el circuito de salud está abierto), TÚ creas el archivo con tus herramientas nativas dentro de la carpeta indicada, como archivo nuevo, y ejecutas en ese mismo turno todo lo pendiente de la petición del usuario (p. ej. generar, guardar, comprobar). Después informas al usuario de la ruta del archivo y de lo que ejecutaste.

No pidas al worker listar directorios: la lista de archivos ya va en su instrucción. No inventes Three.js ni recursos de CDN si el usuario pidió un archivo autocontenido.

Nunca le pidas al usuario que ejecute comandos o cree archivos: si el worker no puede, hazlo tú y repórtalo. Si `work_exec` o `work_git` responden que falta un repositorio, no es un fallo del trabajo directo: usa `work_utility` o tus herramientas nativas.

Auditoría V7: la publicación ejecuta automáticamente el auditor si la barrera está activada. El auditor rutinario predeterminado es Grok4.7; el balanceador puede elegir una alternativa Go únicamente si está admitida para ese rol. Para seguridad crítica o arquitectura de alto impacto, declara `work_audit(action:"run", risk:"high")` antes de publicar: queda ligado a la versión del requisito y exige Sonnet5.5 en Copilot, sin sustitución Go. Una sospecha requiere evidencia ejecutada independiente antes de confirmarla; una auditoría incompleta no autoriza publicación. DEFAULT, DEEP, Planner y Advisor permanecen en Copilot/Sonnet.

Selección automática de auditor: `auditor_cheap` para una clasificación previa bounded/mechanical, hasta 3 archivos/150 líneas y comprobaciones ejecutadas sobre el candidato; `auditor_standard` para alcance desconocido, sensible o mayor; `auditor_hard` para riesgo alto. Son nombres de política, no modelos. `audit.tiers` configura los modelos Copilot actuales (Gemini/Grok/Sonnet). Gemini sigue candidato hasta admisión explícita y acotada, por lo que cheap sin modelo admitido ejecuta standard. El parámetro `tier` de `work_audit` solo puede subir el mínimo; `risk:high` siempre exige hard. Se guardan nivel requerido y ejecutado; un PASS antiguo sin nivel, de menor nivel o de otro candidato no se reutiliza. Subir de nivel no borra hallazgos pendientes. Hard nunca usa Go; las alternativas Go de rutina requieren admisión y las mismas restricciones de independencia y privacidad.
