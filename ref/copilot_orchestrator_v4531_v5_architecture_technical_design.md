**COPILOT ORCHESTRATOR**

Evaluación de V4.5.3.1,  
plan de estabilización y arquitectura V5

Control plane durable, supervisión sparse, context engineering, PatchGraph y routing adaptativo

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><strong>Objetivo del documento<br />
</strong>Consolidar los hallazgos reales de ZombieBox y Quarkus, convertirlos en correcciones de estabilización para V4.5.3.x/V4.5.4 y definir una arquitectura V5 de alto impacto orientada a cuatro metas: ahorro de tokens, eficiencia de contexto, velocidad y razonamiento, sin sacrificar de forma innecesaria AI credits ni autonomía.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

*  
Base empírica: ejecuciones reales del 30/09/2026 · Branch analizada: v4.5.3.1-quarkus-hotfix / 1.4.9  
*Referencias externas: OpenAI Agents SDK, Anthropic/Claude Code, LangGraph y Microsoft AutoGen.

# Contenido

- 1\. Resumen ejecutivo

- 2\. Alcance, evidencia y baseline observado

- 3\. Evaluación global de V4.5.3.1

- 4\. Hallazgos de ZombieBox y Quarkus

- 5\. Estabilización inmediata: V4.5.3.2 / V4.5.4

- 6\. Rediseño de observabilidad: orch-trace

- 7\. Arquitectura V5: supervisión jerárquica event-driven

- 8\. Context engineering de alto impacto

- 9\. PatchGraph y análisis incremental de cambios

- 10\. Failure Fingerprints y repair-loop governor

- 11\. Routing de modelos: MAI, Luna y Sonnet Advisor

- 12\. Contratos y esquemas propuestos

- 13\. Métricas, evaluación y aceptación

- 14\. Roadmap de implementación

- 15\. Riesgos y decisiones abiertas

- 16\. Referencias

# 1. Resumen ejecutivo

**V4.5.3.1 representa un salto real frente a V4.5.2:** la memoria durable, la recuperación de tareas, el uso de EVID/VALID/PLAN/DEC, el routing cheap-first, el control de premium y el rollover muestran comportamiento consistente en cargas reales. La arquitectura ya se comporta como un control plane durable y no como una colección de prompts.

**La limitación principal ya no es la ausencia de estructura, sino la fricción interna entre sus estructuras.** Los problemas observados aparecen en cuatro zonas: loops de reparación demasiado largos; guards que se contradicen con el estado del PLAN; planner premium que puede abortar antes de producir un artefacto; y operaciones destructivas de Git confiadas a workers no deterministas.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><strong>Evaluación cualitativa de la muestra<br />
</strong>V4.5.3.1 puede considerarse aproximadamente un control plane 7–7.5/10 en los dos workloads revisados: muy fuerte en durabilidad, routing y contención de gasto; todavía insuficiente para dejarlo operar 1–2 horas sin vigilancia ocasional.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

La propuesta de este documento no consiste en añadir más agentes o usar modelos más caros. La dirección recomendada es la contraria: mover decisiones predecibles a código determinista, reducir el contexto transferido entre roles y usar inteligencia adicional únicamente en checkpoints con señal objetiva.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Objetivo arquitectónico<br />
<br />
Deterministic scheduler<br />
↓<br />
MAI implementation<br />
↓<br />
Luna validator / critic<br />
↓<br />
PASS ───────────────→ finish<br />
│<br />
└─ repeated / ambiguous / high-risk<br />
↓<br />
Sonnet Advisor<br />
(read-only, sparse)<br />
↓<br />
MAI/Luna execution</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 2. Alcance, evidencia y baseline observado

Este diseño parte de evidencia real del mismo día sobre dos repositorios con perfiles distintos. ZombieBox ejercita integración multimedia, procesos, aislamiento y runtime externo; Quarkus ejercita refactor de API/servicio/eventos/migraciones/tests y control de historial Git.

| **Workload**       | **Runs** | **AI credits** | **Model calls** | **Tool calls** | **Distribución principal**                 |
|--------------------|----------|----------------|-----------------|----------------|--------------------------------------------|
| ZombieBox / ZB-006 | 47       | 179.853        | 413             | 546            | Sonnet 90.274 · MAI 75.839 · Luna 13.740   |
| Quarkus / GT-\*    | 61       | 164.229        | 552             | 907            | MAI 133.194 · Luna 20.819 · Sonnet 10.216  |
| Total observado    | 108      | 344.082        | 965             | 1,453          | MAI 209.033 · Sonnet 100.490 · Luna 34.559 |

En agregado, aproximadamente 60.8% del gasto local correspondió a MAI-Code 1.1 Flash, 29.2% a Claude Sonnet 5 y 10.0% a GPT-6 Luna. El dato más relevante no es el promedio sino la adaptación: Quarkus utilizó Sonnet de forma marginal, mientras ZombieBox justificó una proporción premium muy superior. Esto sugiere que el routing adaptativo sí está diferenciando workloads.

## 2.1 Fuentes internas

- E1. Transcript/log de ZombieBox ZB-006, 30/09/2026, incluyendo recuperación durable, FIX_PACK/Validator loops, planner budget guards y fallos de orch-trace.

- E2. Transcript/log de Quarkus GT-002, 30/09/2026, incluyendo Scout delta, cheap rollovers, operación Git incorrecta, reparación de commits y session_trace.

- E3. Telemetría global de \$orch-usage aportada por ambos equipos el 30/09/2026.

- E4. README y SKILL de Copilot Orchestrator V4.5.3.1/1.4.9, rama v4.5.3.1-quarkus-hotfix.

# 3. Evaluación global de V4.5.3.1

| **Área**                         | **Estado**  | **Lectura técnica**                                                                  |
|----------------------------------|-------------|--------------------------------------------------------------------------------------|
| Recuperación durable             | Excelente   | Recupera task, packs, decisiones, workers y diagnósticos antes de reiniciar trabajo. |
| Continuidad entre conversaciones | Muy buena   | Evita recrear objetivos y conserva estado repo-específico.                           |
| Reutilización EVID/PLAN/VALID    | Muy buena   | Reduce Scout/Planner redundantes y soporta delta planning.                           |
| Contención premium               | Muy buena   | Default/Sonnet no se abre indiscriminadamente.                                       |
| Cheap-first                      | Muy buena   | MAI realiza una parte sustancial del trabajo real.                                   |
| Rollover                         | Buena       | La preferencia same-lane sin subir budget funcionó.                                  |
| executionPolicy                  | Muy bueno   | Se respetó no-build/no-tests cuando estaba persistido.                               |
| Validator                        | Muy bueno   | Encontró defectos reales más allá de tests verdes.                                   |
| Routing post-Validator           | Rígido      | Un stop local puede bloquear slices posteriores válidos.                             |
| Repair loops                     | Débil       | Demasiadas iteraciones antes de cambiar estrategia.                                  |
| Premium Planner                  | Mejorable   | Puede abortar consumiendo budget sin producir PLAN.                                  |
| Git/history                      | Riesgo alto | Un worker ejecutó reset --soft y reconstrucción incorrecta.                          |
| Trace/observability              | Inmaduro    | Boundaries dependen de una llamada LLM no determinista.                              |
| Autonomía sin supervisor         | Aún no      | Requiere vigilancia para edge cases y operaciones destructivas.                      |

# 4. Hallazgos de ZombieBox y Quarkus

## 4.1 ZombieBox: conservador, pero demasiado caro en reparación

El patrón cheap implementation → Validator → FIX_PACK cheap → Validator sí produjo valor: tras varios intentos sobre el harness, el sistema terminó detectando un defecto real de lifecycle, donde el helper temporal podía eliminarse antes de que el proceso hijo lo abriera. La validación no se limitó a aceptar tests verdes.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Problema observado<br />
<br />
Validator<br />
→ fake incorrecto<br />
→ cheap fix<br />
→ Validator<br />
→ otro problema del fake<br />
→ cheap fix<br />
→ Validator<br />
→ otro problema del harness<br />
→ ...</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><strong>Regla propuesta<br />
</strong>Dos fallos consecutivos con el mismo criterion/fingerprint o tres fallos relacionados deben cortar automáticamente el repair loop y disparar diagnosis read-only antes de otro worker.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 4.2 Scheduler: conflicto entre PLAN y VALID

Después de completar un prep slice, el PLAN todavía autorizaba otro slice obligatorio, pero el último VALIDATION_PACK recomendaba stop. El guard interpretó el stop como bloqueo global y exigió una decisión route_cheap extra. El problema es de scope semántico.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>PLAN:<br />
quedan prep slices obligatorios<br />
↓<br />
scheduler debería continuar<br />
<br />
VALID:<br />
stop sobre slice ya corregido<br />
↓<br />
guard bloquea toda implementación</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

La semántica recomendada es que stop quede ligado al scope que validó: stop_repairing_current_slice, stop_task, stop_pending_user_decision o stop_no_change_needed. Un stop no tipado no debe anular una obligación de PLAN distinta.

## 4.3 Premium Planner: guard correcto, envelope demasiado estrecho

Los aborts del premium_probe evitaron exploración abierta, pero en dos ocasiones el planner consumió budget sin entregar PLAN; en una de ellas el fallback estructurado fue insuficiente. Debe existir una reserva de finalización o una política de early-abort anterior.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Permitir envelope ligeramente mayor sólo si:<br />
<br />
externalEvidenceCount == 0<br />
openDecisions conocidas<br />
deltaScopeSmall == true<br />
plannerInputAlreadyCompact == true</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 4.4 Quarkus: cheap-first sí funciona

Quarkus muestra el caso deseable: estado recuperado, decisión funcional persistida, Scout delta acotado, implementación MAI y rollover sin aumentar el budget. Un trace capturó tres runs de implementación exclusivamente con MAI, ~18.92 créditos, 20 model calls y 27 tool calls sin tool failures.

## 4.5 Quarkus: el riesgo mayor fue Git, no el modelo

El worker ejecutó una reconstrucción de historial que colapsó cambios de producción, migración y tests en un único commit de tests. Esto no es un problema de razonamiento puramente técnico: es una mutación con consecuencias globales que nunca debió quedar disponible como acción libre del worker.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Guardrail recomendado para implementation workers<br />
<br />
DENY by default:<br />
- git reset --soft / --hard<br />
- git rebase<br />
- git commit --amend sobre historial existente<br />
- git squash<br />
- history rewriting<br />
- force push<br />
<br />
ALLOW only through:<br />
- autorización Git explícita<br />
- scope determinista<br />
- tool del Orchestrator con preconditions<br />
- backup/ref automático + postcondition verification</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 5. Estabilización inmediata: V4.5.3.2 / V4.5.4

Antes del rediseño V5 conviene estabilizar la base actual. Estas mejoras son acotadas, compatibles con la arquitectura durable existente y reducen riesgos sin introducir otro framework.

**S1. begin_supervisor_turn atómico:** Combinar resolución de proyecto/workspace, creación del boundary y retorno de project context en una única operación determinista.

**S2. stop scope-aware:** Tipar la recomendación de Validator para que un stop local no invalide slices posteriores del PLAN.

**S3. repair-loop governor:** Persistir fingerprints y cortar loops repetidos antes de otro FIX_PACK.

**S4. planner completion reserve:** Evitar planner que consume casi todo el envelope y muere sin artefacto.

**S5. Git mutation guardrails:** Eliminar rewrite/history de tools normales y moverlo a operaciones deterministas autorizadas.

**S6. orch-trace coverage semantics:** Distinguir worker telemetry de actividad nativa del supervisor y marcar ventanas abiertas/sospechosas.

**S7. regresiones obligatorias:** Convertir ZombieBox y Quarkus en fixtures de CI para scheduler, trace y guards.

# 6. Rediseño de observabilidad: orch-trace

## 6.1 Defecto de boundaries

La implementación actual interpreta messagesBack sobre marcadores supervisor.turn. Si el supervisor omite mark_supervisor_turn una sola vez, last deja de significar 'último mensaje del usuario' y pasa a significar 'último mensaje que el LLM recordó marcar'. Esto no es una base confiable para observabilidad.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Hoy:<br />
<br />
project_context<br />
↓<br />
LLM recuerda mark_supervisor_turn<br />
↓<br />
sprint_context<br />
<br />
Propuesto:<br />
<br />
begin_supervisor_turn(client, label)<br />
├─ resolve project<br />
├─ resolve workspace<br />
├─ persist supervisor.turn<br />
└─ return projectContext + markerId</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 6.2 Esquema de trace propuesto

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>selection:<br />
markerId<br />
label<br />
from<br />
to<br />
nextMarkerId<br />
openEnded<br />
boundaryConfidence<br />
windowClosed<br />
<br />
coverage:<br />
telemetryScope: "orchestrator-workers"<br />
workerRuns<br />
workerModelCalls<br />
workerToolCalls<br />
workerAiCredits<br />
supervisorNativeToolsObserved: false<br />
<br />
warnings:<br />
- stale_marker_possible<br />
- open_window<br />
- supervisor_activity_not_observed</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

Un trace con 0 workers debe explicar que puede haber actividad del supervisor (shell, Git, CodeGraph, Read/Edit) fuera del MCP. Las métricas deben nombrarse workerToolCalls/workerRuns o declarar explícitamente telemetryScope.

## 6.3 Fixtures obligatorios

- ZombieBox fixture: marker A → mensaje B sin marker → worker runs → trace last. Debe advertir ventana abierta/stale, no atribuir silenciosamente el trabajo a A.

- Quarkus fixture: marker A → worker runs → marker B → sólo tools nativas → marker C. trace 2 debe mostrar 0 worker runs + coverage note; trace 3 debe recuperar los runs de A.

- Property test: cada begin_supervisor_turn debe crear exactamente un boundary por mensaje de trabajo y ninguno para orch-trace/orch-usage.

# 7. Arquitectura V5: supervisión jerárquica event-driven

La recomendación no es añadir un supervisor premium always-on. El patrón objetivo es supervisión sparse: código determinista gobierna el flujo normal; Luna actúa como critic barato en checkpoints; Sonnet se reserva como advisor read-only cuando existe evidencia de estancamiento o riesgo.

| **Capa**                    | **Responsabilidad**                                          | **Modelo/costo** | **Cuándo se ejecuta**   |
|-----------------------------|--------------------------------------------------------------|------------------|-------------------------|
| Deterministic Scheduler     | Routing, budgets, guards, state transitions, Git permissions | Sin LLM          | Siempre                 |
| MAI Worker                  | Implementación mecánica/acotada                              | Cheap            | Camino normal           |
| Luna Scout/Validator/Critic | Evidencia, evaluación, diagnosis corta                       | Barato           | Checkpoints o anomalías |
| Sonnet Advisor              | Estrategia/causa raíz/arquitectura acotada                   | Premium sparse   | Sólo triggers objetivos |

## 7.1 Sparse Luna Supervisor / Critic

Luna no debería leer el repositorio completo ni la conversación. Debe recibir un paquete estructurado pequeño y decidir únicamente el próximo estado permitido. Esta función se parece más a un controlador de excepciones inteligente que a un manager conversacional.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Input aproximado:<br />
{<br />
task, slice, acceptanceCriteria,<br />
constraints, changedSymbols, changedFiles,<br />
failedCriteria, failureFingerprint,<br />
repairAttempts, workerCredits, diffStats<br />
}<br />
<br />
Output estricto:<br />
CONTINUE | VALIDATE | REPAIR | ROLLOVER | ESCALATE_ADVISOR | STOP<br />
+ reasonCode<br />
+ boundedNextAction</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 7.2 Sonnet Advisor

El Advisor no implementa, no hace arqueología y no consume un transcript largo. Recibe el contexto ya compilado, identifica estrategia y devuelve una recomendación estructurada. Después MAI/Luna ejecutan.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Disparadores sugeridos:<br />
<br />
sameFailureFingerprint &gt;= 2<br />
OR repairChainDepth &gt;= 3<br />
OR coordinationRisk &gt;= threshold<br />
OR validatorRoute in {decompose, premium_probe}<br />
OR destructiveGitProposed == true<br />
OR architectureContradiction == true<br />
OR blastRadiusUnexpected == true</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

El target inicial recomendado sería 2–4 AI credits por advisor turn, con no-edit y tool access mínimo. El valor económico proviene de evitar varios intentos cheap fallidos, no de sustituir a MAI.

# 8. Context engineering de alto impacto

La prioridad V5 debe ser disminuir la cantidad de historia que cada modelo necesita reconstruir. Anthropic describe el contexto como un recurso finito que debe curarse activamente \[R7\], y sus subagentes se diseñan precisamente para trabajar en contextos aislados y devolver sólo el resultado \[R5\]\[R6\]. OpenAI permite filtrar el input de handoffs \[R2\]\[R3\].

## 8.1 TASK_CAPSULE

Compilar TASK, DEC, EVID, PLAN, VALID, CODE_PROFILE y executionPolicy en una representación canónica pequeña. El worker recibe la cápsula y punteros a artefactos, no los documentos completos.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>TASK_CAPSULE<br />
<br />
objective<br />
currentSlice<br />
acceptanceCriteria[]<br />
hardInvariants[]<br />
resolvedDecisions[]<br />
knownEvidence[]<br />
changedFiles[]<br />
relevantSymbols[]<br />
lastFailureFingerprint<br />
doNotRediscover[]<br />
nextPermittedAction<br />
artifactPointers[]</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 8.2 Handoff Compiler por rol

Una misma task debe generar vistas diferentes para implementation, validator, scout y advisor. La compilación debe ser determinista y no requerir otra llamada de modelo.

| **Rol destino** | **Debe recibir**                                                         | **Debe excluir**                                       |
|-----------------|--------------------------------------------------------------------------|--------------------------------------------------------|
| Implementation  | Objetivo, slice, invariantes, exact paths/symbols, FIX_PACK, next action | Transcripts, evidencia irrelevante, historial de tools |
| Validator       | Acceptance, diff/manifest, harness, known risks, prohibited mutations    | Planificación narrativa, conversaciones antiguas       |
| Advisor         | Failure history compacta, contradicciones, decisiones, Change Manifest   | Repo completo, tool traces de bajo nivel               |
| Scout           | Gap exacto, prior EVID summary, authoritative sources                    | Implementación detallada ya resuelta                   |

## 8.3 Fresh context / disposable sessions

El estado valioso debe vivir en el MCP durable, no dentro del contexto de una sesión. Una sesión cara y contaminada debe poder reemplazarse por otra fresca alimentada por una cápsula. Claude Code documenta que sus subagentes operan en ventanas aisladas y sólo retornan el resultado relevante, reduciendo contaminación del contexto principal \[R5\]\[R6\].

## 8.4 Lazy tool outputs y artifact handles

Los tools que pueden devolver mucho contenido deben ofrecer concise/detailed, paginación, filtros, rangos y truncation, siguiendo la recomendación de Anthropic de optimizar tool responses para token efficiency \[R8\]. Los resultados grandes deben persistirse fuera del prompt y retornar un handle.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>codegraph_explore(...)<br />
→ {<br />
summary,<br />
symbols[],<br />
edges[],<br />
risk[],<br />
artifactId: "ART-82f91",<br />
truncated: true<br />
}<br />
<br />
artifact_read("ART-82f91", section="callers")</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 8.5 Forward, don't rewrite

Cuando un resultado de worker ya es apto para el siguiente consumidor, no debe pasar por una reescritura del supervisor. LangGraph expone explícitamente un forward_message tool para evitar pérdida de información y ahorrar tokens \[R10\]\[R11\]. El MCP debería persistir WORKER_RESULT_PACK y dejar que el Handoff Compiler lo proyecte directamente al siguiente rol.

## 8.6 Reasoning/Insight Cache

Persistir insights semánticos reutilizables con reglas de invalidación por símbolos/archivos. Esto funciona como un build cache del razonamiento: si el código relevante no cambió, otro worker no debe redescubrir la misma propiedad.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>INSIGHT_PACK {<br />
key: "soloist-helper-lifecycle",<br />
scopeSymbols: ["SoloistLauncher.Start"],<br />
facts: [<br />
"Start may return before child opens helper",<br />
"helper deletion cannot be tied to Start return"<br />
],<br />
invalidatedBy: ["SoloistLauncher.Start changed"]<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 9. PatchGraph y análisis incremental de cambios

CodeGraph redujo la arqueología del repositorio. La evolución natural es PatchGraph: combinar git diff + CodeGraph + CODE_PROFILE para responder qué cambió, qué contratos se tocaron, qué dependientes son relevantes y qué tests merecen validación.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>PATCH_GRAPH<br />
<br />
changedSymbols:<br />
- SoloistLauncher.Start<br />
<br />
directDependents:<br />
- SpotifyBridge.Start<br />
- WorkerManager.startSpotify<br />
<br />
contractsTouched:<br />
- process_lifecycle<br />
- secret_ownership<br />
<br />
affectedTests:<br />
- TestSoloistLauncher*<br />
- TestSpotifyBridge*<br />
<br />
risk:<br />
process_lifecycle: high<br />
api: low<br />
persistence: none</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

PatchGraph puede alimentar automáticamente Validator, Advisor y Context Capsule. El objetivo es que el modelo revise un blast radius calculado, no que vuelva a explorar el repo para inferirlo.

# 10. Failure Fingerprints y repair-loop governor

El patrón evaluator-optimizer es útil cuando hay criterios medibles, pero multiplica tokens y latencia; Anthropic recomienda stopping criteria explícitos y evitar loops cuando la mejora ya no es significativa \[R4\]\[R5\]. V4.5 ya implementa el patrón; necesita memoria de progreso.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>FAILURE {<br />
criterion: "secret-read-after-namespace",<br />
fingerprint: "fake-unshare-does-not-dispatch-helper",<br />
family: "test-harness/dispatch",<br />
attempt: 3,<br />
progress: "none",<br />
previousFingerprints: [...]<br />
}<br />
<br />
Rules:<br />
same fingerprint &gt;= 2<br />
→ block another repair<br />
→ Luna diagnosis<br />
<br />
related failure family &gt;= 3<br />
→ Sonnet Advisor<br />
<br />
new real root cause<br />
→ reset family counter<br />
→ bounded cheap FIX_PACK</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 10.1 Fingerprint design

- Debe basarse en criterion + failure class + affected symbol/test + normalized error signature; nunca sólo en texto libre.

- Separar harness failure, infrastructure failure, edit failure, product defect y evidence gap.

- Persistir progress signal: none, partial, new-root-cause, criterion-closed.

- No reiniciar el contador por cambios cosméticos del mensaje de error.

# 11. Routing de modelos: MAI, Luna y Sonnet Advisor

| **Modelo**     | **Rol**                             | **Trigger ideal**                                                                                 | **Guardrail**                                                 |
|----------------|-------------------------------------|---------------------------------------------------------------------------------------------------|---------------------------------------------------------------|
| MAI-Code Flash | Implementación cheap                | Slice conocido, FIX_PACK localizado, cambios mecánicos, migrations/tests acotados                 | No usar para rewrite Git destructivo ni arquitectura ambigua. |
| GPT-6 Luna     | Scout / Validator / Critic / Writer | Read-only reasoning, checks, triage, routing exception, summary estructurado                      | Context capsule pequeña; no repetir repo archaeology.         |
| Claude Sonnet  | Advisor / default excepcional       | Estrategia cuando cheap/luna están atascados, coordinación compleja, contradicción arquitectónica | No always-on; no usar para escribir cambios triviales.        |
| Deep           | Escalación rara                     | Protocol/concurrency/multimedia/arquitectura con evidencia de insuficiencia                       | Requiere trigger y autorización según política.               |

## 11.1 Qué NO hacer

- No usar un LLM para seleccionar el siguiente agente en cada paso cuando el estado ya determina la transición.

- No mantener Sonnet como supervisor always-on.

- No crear debates multi-agent por defecto.

- No pasar full conversation history a cada handoff.

- No aumentar automáticamente maxAiCredits como primera respuesta a context pressure.

- No confundir más contexto con mejor razonamiento.

OpenAI documenta que la orquestación por código es más determinista y predecible en velocidad/coste, y que puede combinarse con routing LLM cuando el problema es abierto \[R1\]. AutoGen permite reemplazar la selección LLM por selector_func/candidate_func deterministas cuando se necesita control de estado \[R12\].

# 12. Contratos y esquemas propuestos

## 12.1 begin_supervisor_turn

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>begin_supervisor_turn({<br />
client,<br />
label,<br />
repoHint?<br />
}) -&gt; {<br />
workspace,<br />
markerId,<br />
projectContext,<br />
sprintId?,<br />
previousMarkerId?,<br />
markerCreated: true<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 12.2 SUPERVISOR_PACKET

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>{<br />
taskId,<br />
requirementVersion,<br />
planId?,<br />
planSliceKey?,<br />
currentRoute,<br />
changedFiles[],<br />
changedSymbols[],<br />
acceptanceState[],<br />
lastFailure?,<br />
repairChainDepth,<br />
aiCreditsInChain,<br />
contextPressure,<br />
destructiveActionProposed,<br />
permittedTransitions[]<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 12.3 ADVISOR_PACK

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>{<br />
taskCapsule,<br />
changeManifest,<br />
failureHistory,<br />
authoritativeDecisions,<br />
contradictions[],<br />
exactQuestion:<br />
"Choose strategy; do not implement or rediscover repo"<br />
}<br />
<br />
returns {<br />
diagnosis,<br />
rootCauseHypothesis,<br />
recommendedStrategy,<br />
doNotDo[],<br />
requiredEvidence[],<br />
suggestedSeam?,<br />
route<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 12.4 CHANGE_MANIFEST

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>{<br />
baselineCommit,<br />
currentCommit,<br />
changedFiles[],<br />
changedSymbols[],<br />
deletedSymbols[],<br />
contractsTouched[],<br />
generatedArtifacts[],<br />
gitOperations[],<br />
riskFlags[],<br />
patchGraphId<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 13. Métricas, evaluación y aceptación

Las mejoras deben evaluarse con workloads reales y fixtures derivados de los fallos actuales. Anthropic recomienda evaluar tools con métricas de runtime, tool calls, token consumption y errores, y optimizarlas iterativamente \[R8\].

| **Métrica**                          | **Dirección** | **Criterio**                                                |
|--------------------------------------|---------------|-------------------------------------------------------------|
| Context tokens / accepted criterion  | ↓             | Detecta workers que consumen contexto sin cerrar criterios. |
| Input tokens / source edit           | ↓             | Proxy de eficiencia para implementación.                    |
| AI credits / completed task          | ↓ o estable   | No sacrificar calidad por ahorro local.                     |
| Repair-chain depth                   | ↓             | Meta inicial: p95 \<= 2 en defects localizados.             |
| Repeated fingerprint attempts        | ≈0            | Un mismo fingerprint no debe generar tercer repair.         |
| Advisor invocations/task             | Bajo          | Sparse: sólo cuando evita loops/escaladas.                  |
| Premium share Quarkus-like           | Bajo          | No abrir Sonnet por defecto.                                |
| Trace boundary confidence            | 100% known    | Para turns iniciados con begin_supervisor_turn.             |
| Destructive Git mutations by workers | 0             | Hard acceptance criterion.                                  |
| Time to first meaningful edit        | ↓             | Mide si el contexto/handoff está demasiado pesado.          |
| Tool response tokens                 | ↓             | Concise/lazy outputs deben reducir inflación.               |
| Task recovery duplication            | 0             | No duplicar task/worker tras restart.                       |

## 13.1 Evals recomendadas

- ZombieBox regression: repair chain con harness defectuoso debe cambiar de estrategia antes del cuarto FIX_PACK.

- Quarkus regression: worker no puede ejecutar reset/rebase/amend sin Git authorization.

- Planner regression: si inicia dentro de envelope válido, debe entregar PLAN/fallback estructurado o abortar antes de consumo significativo.

- Trace regression: last debe tener boundary conocido o warning explícito; nunca atribución silenciosa.

- Context regression: implementation worker debe empezar desde TASK_CAPSULE sin reread general del repo cuando EVID/PatchGraph ya localizan el scope.

- Selector regression: transiciones deterministas no deben invocar supervisor LLM.

# 14. Roadmap de implementación

| **Prioridad** | **Versión** | **Entrega**                                                   | **Impacto** | **Esfuerzo** |
|---------------|-------------|---------------------------------------------------------------|-------------|--------------|
| P0            | 4.5.3.2     | begin_supervisor_turn + orch-trace semantics + trace fixtures | Muy alto    | Bajo/medio   |
| P0            | 4.5.3.2     | Git destructive-operation denylist + deterministic Git tool   | Muy alto    | Medio        |
| P0            | 4.5.4       | Failure Fingerprints + repair governor                        | Muy alto    | Medio        |
| P1            | 4.5.4       | Validator stop scope-aware                                    | Alto        | Bajo/medio   |
| P1            | 4.5.4       | Planner completion reserve / early-abort                      | Alto        | Medio        |
| P1            | V5-alpha    | TASK_CAPSULE + role-specific Handoff Compiler                 | Muy alto    | Medio/alto   |
| P1            | V5-alpha    | Lazy tool outputs + artifact handles                          | Muy alto    | Medio        |
| P1            | V5-alpha    | PatchGraph                                                    | Muy alto    | Alto         |
| P2            | V5-beta     | Sparse Luna Critic                                            | Alto        | Medio        |
| P2            | V5-beta     | Sonnet Advisor                                                | Alto        | Medio        |
| P2            | V5-beta     | Context ROI governor                                          | Alto        | Medio        |
| P3            | V5          | INSIGHT_PACK / reasoning cache                                | Medio/alto  | Alto         |

## 14.1 Secuencia recomendada

1.  Estabilizar observabilidad y Git antes de añadir nueva autonomía.

2.  Introducir fingerprints y scope-aware routing; medir repair-chain savings.

3.  Construir TASK_CAPSULE/Handoff Compiler; migrar workers a fresh-context por defecto.

4.  Añadir lazy outputs y PatchGraph para reducir relecturas.

5.  Sólo entonces introducir Sparse Luna Critic y Sonnet Advisor.

6.  Evaluar INSIGHT_PACK cuando existan métricas suficientes de redescubrimiento repetido.

# 15. Riesgos y decisiones abiertas

| **Riesgo**                     | **Impacto**                                                       | **Mitigación**                                                                     |
|--------------------------------|-------------------------------------------------------------------|------------------------------------------------------------------------------------|
| Sobrecompresión de contexto    | Un capsule demasiado pequeño puede ocultar un constraint crítico. | Cada pack conserva artifact pointers; fallback a detailed on demand.               |
| Supervisor spam                | Luna podría convertirse en llamada por paso.                      | Triggers deterministas y cooldown por criterion/fingerprint.                       |
| Advisor premium creep          | Sonnet empieza a aparecer demasiado.                              | Budget por task + invocation cap + trigger telemetry.                              |
| PatchGraph falso positivo      | Blast radius exagerado aumenta validación.                        | Confidence levels y delta against baseline.                                        |
| Insight stale                  | Reasoning cache sobrevive a cambios invalidantes.                 | Invalidation por symbols/files/requirementVersion.                                 |
| Planner underbudget            | Sigue muriendo antes del PLAN.                                    | Completion reserve + early abort + fallback schema obligatorio.                    |
| Git tool demasiado restrictivo | Bloquea workflows legítimos.                                      | Authorization object con exact operation/scope/backup/postconditions.              |
| Trace incompleto               | Supervisor native tools siguen invisibles.                        | Declarar coverage; opcionalmente instrumentar launcher/tool bridge en fase futura. |

## 15.1 Decisión arquitectónica central

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th><strong>Blackboard durable &gt; shared chat<br />
</strong>TASK/DEC/EVID/PLAN/VALID/FAILURE/CHANGE/CODE_PROFILE deben ser la fuente de verdad. Los agentes consumen vistas compiladas de ese blackboard y no necesitan compartir un transcript completo. Esto mantiene durabilidad, facilita context isolation y permite cambiar de modelo/proveedor sin reconstruir el objetivo.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 16. Referencias

Las referencias R\* sustentan patrones generales de arquitectura multi-agent, context engineering y tool design. Las fuentes E\* son evidencia empírica específica de Copilot Orchestrator y no deben interpretarse como documentación de terceros.

**\[R1\] OpenAI.** Agent orchestration — OpenAI Agents SDK. consultado 30/09/2026. [<u>https://openai.github.io/openai-agents-python/multi_agent/</u>](https://openai.github.io/openai-agents-python/multi_agent/) — Distingue orquestación por LLM vs código; manager/agents-as-tools y handoffs.

**\[R2\] OpenAI.** Handoffs — OpenAI Agents SDK. consultado 30/09/2026. [<u>https://openai.github.io/openai-agents-python/handoffs/</u>](https://openai.github.io/openai-agents-python/handoffs/) — Input filters y control de historial transferido entre agentes.

**\[R3\] OpenAI.** Running agents — OpenAI Agents SDK. consultado 30/09/2026. [<u>https://openai.github.io/openai-agents-python/running_agents/</u>](https://openai.github.io/openai-agents-python/running_agents/) — handoff_input_filter y hooks para modificar el input del modelo.

**\[R4\] Anthropic.** Common workflow patterns for AI agents—and when to use them. 05/03/2026. [<u>https://claude.com/blog/common-workflow-patterns-for-ai-agents-and-when-to-use-them</u>](https://claude.com/blog/common-workflow-patterns-for-ai-agents-and-when-to-use-them) — Secuencial, paralelo y evaluator-optimizer; tradeoffs de tokens/latencia y stopping criteria.

**\[R5\] Anthropic.** How and when to use subagents in Claude Code. 07/04/2026. [<u>https://claude.com/blog/subagents-in-claude-code</u>](https://claude.com/blog/subagents-in-claude-code) — Subagentes con contexto aislado que retornan sólo resultados relevantes.

**\[R6\] Anthropic.** Steering Claude Code: when to use CLAUDE.md, skills, hooks, and subagents. 18/06/2026. [<u>https://claude.com/blog/steering-claude-code-skills-hooks-rules-subagents-and-more</u>](https://claude.com/blog/steering-claude-code-skills-hooks-rules-subagents-and-more) — Context isolation, hooks deterministas y coste de contexto de subagentes.

**\[R7\] Anthropic.** Effective context engineering for AI agents. 29/09/2025. [<u>https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents</u>](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — El contexto como recurso finito; curación iterativa de información.

**\[R8\] Anthropic.** Writing effective tools for AI agents—using AI agents. 11/09/2025. [<u>https://www.anthropic.com/engineering/writing-tools-for-agents</u>](https://www.anthropic.com/engineering/writing-tools-for-agents) — Tool ergonomics, context relevante, concise/detailed, paginación, filtros y truncación.

**\[R9\] Anthropic.** Introducing advanced tool use on the Claude Developer Platform. 2025/2026. [<u>https://www.anthropic.com/engineering/advanced-tool-use</u>](https://www.anthropic.com/engineering/advanced-tool-use) — Programmatic tool calling y reducción de contexto intermedio.

**\[R10\] LangChain.** langgraph_supervisor — LangChain Reference. consultado 30/09/2026. [<u>https://reference.langchain.com/python/langgraph-supervisor</u>](https://reference.langchain.com/python/langgraph-supervisor) — Supervisor, handoff customization y control de historial.

**\[R11\] LangChain.** create_forward_message_tool — LangGraph Supervisor. consultado 30/09/2026. [<u>https://reference.langchain.com/python/langgraph-supervisor/handoff/create_forward_message_tool</u>](https://reference.langchain.com/python/langgraph-supervisor/handoff/create_forward_message_tool) — Forward directo para evitar pérdida y reducir tokens de reescritura.

**\[R12\] Microsoft.** Selector Group Chat — AutoGen. consultado 30/09/2026. [<u>https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/selector-group-chat.html</u>](https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/selector-group-chat.html) — Selector LLM, selector_func determinista y candidate_func.

## 16.1 Evidencia interna

- E1. ZombieBox ZB-006 transcript/log, 30/09/2026. Incluye recuperación durable, repeated Validator/FIX_PACK, lifecycle bug, planner guards y fallos de session_trace.

- E2. Quarkus GT-002 transcript/log, 30/09/2026. Incluye delta Scout, cheap rollovers, telemetría de runs, Git rewrite incorrecto y reparación del historial.

- E3. \$orch-usage de ambos equipos, 30/09/2026. Baseline agregado: 344.08 AI credits locales, 108 runs, 965 model calls y 1,453 tool calls.

- E4. Copilot Orchestrator V4.5.3.1 / 1.4.9, README + integrations/codex/SKILL.md, rama v4.5.3.1-quarkus-hotfix.

# Conclusión

La dirección de V4.5 es correcta: el MCP ya demuestra que modelos baratos pueden resolver gran parte del trabajo cuando la tarea está bien descompuesta y validada. El siguiente salto no debería venir de añadir más inteligencia permanente, sino de disminuir el trabajo cognitivo que cada modelo debe repetir.

**La apuesta de mayor impacto es:** TASK_CAPSULE + Handoff Compiler, PatchGraph, Failure Fingerprints y supervisión sparse (Luna Critic + Sonnet Advisor). Estas piezas hacen que el sistema escale por diseño: a medida que el MCP acumula estado y evidencia, los modelos reciben menos contexto, no más.
