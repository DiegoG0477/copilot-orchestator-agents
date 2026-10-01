Sí. Revisé directamente `feat/v5-alpha-orchestration` contra `v4.5.3.1-quarkus-hotfix`, incluyendo implementación, smokes, integración MCP y CI. El HEAD que revisé es **`19cb275c3cd66bfd87d05efe00873846348fc201`** y el workflow CI **#604 está verde**, incluido `npm test` con regresiones 4.5.1 → V5, bubblewrap y el smoke MCP offline completo.

Mi impresión global: **V5-alpha es un salto arquitectónico real**. No parece una capa de prompts pegada encima de 4.5; moviste buena parte del control hacia código determinista y módulos especializados. Yo la veo aproximadamente **8–8.5/10 como alpha**. Sin embargo, encontré varios puntos que corregiría antes de convertirla en la rama estable.

## Lo que quedó especialmente bien

La modularización es mucho mejor. `index.ts` perdió bastante lógica y ahora tienes responsabilidades bastante claras:

```text
turns.ts        → boundaries
failures.ts     → fingerprints + repair governor
policy.ts       → implementation gates
context.ts      → TASK_CAPSULE / handoff
patchgraph.ts   → diff-aware context
artifacts.ts    → lazy-ish durable artifacts
insights.ts     → reasoning cache
workerexec.ts   → protected execution
gitops.ts       → deterministic Git
supervision.ts  → deterministic routing / critic / advisor
v5metrics.ts    → ROI / orchestration metrics
v5tools.ts      → V5 MCP surface
```

Eso era exactamente la dirección que buscábamos.

También considero muy buenos estos puntos:

- `begin_supervisor_turn` tiene idempotencia por `requestId`.
- Failure Fingerprints **ya no confían en el fingerprint textual producido por el modelo**; calculas identidad a partir de criterion/family/affected/signature.
- El governor corta en segundo fingerprint igual / tercera familia relacionada.
- El repair gate está conectado a `spawn_worker`, `continue_worker` y `rollover_worker`.
- `stop_repairing_current_slice` ya no cancela automáticamente el siguiente slice.
- Git history tiene autorización exacta, SHA, expiry, backup ref, consumo previo a mutación y verificación postcondición.
- Critic/Advisor no tienen shell/edit y reciben packet en lugar de repo abierto.
- Advice no desbloquea directamente el repair governor.
- TASK_CAPSULE ya separa vistas según rol.
- PatchGraph declara explícitamente qué es exacto, heurístico o unresolved.
- El trace ahora declara que mide **orchestrator-workers** y no inventa cobertura del supervisor.
- La telemetría ausente ya no se convierte silenciosamente en “0 créditos”.

Y los tests nuevos no son decorativos. El smoke V4.5.4 usa Git real y bubblewrap; el V5 MCP arranca un servidor MCP por stdio, simula restart y comprueba recovery de sesión. Eso está bastante por encima de un smoke superficial.

---

# Hallazgos que corregiría

## P0/P1 — `executionPolicy` todavía es una instrucción al modelo, no una capacidad real

Éste es probablemente el más importante funcionalmente.

Tienes:

```text
editProduction
editTests
runTests
runBuild
commit
```

persistidos de forma estructurada.

Pero `worker_exec` no recibe esa policy.

En `src/index.ts`, la sesión implementation obtiene:

```ts
workerSessionTools(
    "implementation",
    resolvedRepo,
    [],
    [],
    resolvedAllowShell,
    ...
)
```

y `workerSessionTools()` devuelve:

```ts
worker_exec
edit
view
grep
glob
codegraph_explore
```

sin consultar `executionPolicy`.

En `src/workerexec.ts:42`:

```ts
makeWorkerExecTool(repo, workspace)
```

tampoco recibe policy.

Por tanto, con:

```json
{
  "runTests": false,
  "runBuild": false
}
```

MAI **puede técnicamente ejecutar**:

```bash
mvn test
npm test
gradle build
go test ./...
```

mediante `worker_exec`.

Simplemente le pedimos por prompt que no lo haga.

Lo mismo ocurre con:

```text
editProduction=false
editTests=false
```

porque el tool `edit` sigue disponible.

Esto contradice un poco la intención de:

> “structured task capabilities”

### Lo arreglaría convirtiendo executionPolicy en capability enforcement

Algo así:

```ts
makeWorkerExecTool({
    repo,
    workspace,
    executionPolicy
})
```

y:

```text
runTests=false
    → deny test command classification

runBuild=false
    → deny build/package command classification

editProduction=false
    → edit hook rechaza production paths

editTests=false
    → edit hook rechaza test paths

commit=false
    → no Git commit tools
```

Para tecnología agnóstica no necesitas clasificar perfectamente todos los comandos inicialmente.

Puedes empezar con una capa:

```text
policy command families:

test
build
package
deploy
git
generic
```

más el prompt como segunda defensa.

Este cambio convertiría `executionPolicy` en una **capability system real**.

---

# P1 — Los `allowedPaths` de un PLAN slice tampoco son hard boundaries

Relacionado con lo anterior.

El Planner puede producir:

```json
{
  "allowedPaths": [
    "gateway/internal/worker/spotify_bridge.go",
    "gateway/internal/worker/spotify_bridge_test.go"
  ]
}
```

pero cuando creas la implementation session esos `allowedPaths` no llegan al write guard.

De hecho, en `spawn_worker` no encontré ninguna aplicación de `allowedPaths` a las capabilities de implementation.

Así que MAI recibe:

> sólo modifica X e Y

pero técnicamente puede editar:

```text
cualquier archivo dentro del repo
```

con `edit` o `worker_exec`.

Esto es especialmente importante porque una de las grandes ventajas de V5 es precisamente:

```text
bounded slice
```

Yo convertiría el PLAN slice en un write manifest:

```text
WRITE_SCOPE

exactPaths:
  - foo.ts
  - foo.test.ts

allowedDirectories: []
allowCreate: false
allowDelete: false
```

y se lo pasaría tanto a:

```text
edit hook
worker_exec
PatchGraph postcondition
```

Entonces:

```text
worker intent
        ↓
hard write scope
        ↓
PatchGraph verifies actual scope
```

Mucho más robusto.

---

# P0 de seguridad si se usan repos no totalmente confiables — bubblewrap protege Git, pero no protege secretos del host

Este punto merece atención.

`src/workerexec.ts:21` hace:

```ts
"--ro-bind", "/", "/"
```

Eso significa que **todo el filesystem del host se expone read-only dentro del worker**.

Luego en `src/workerexec.ts:35`:

```ts
env: {
  ...process.env,
  ...
}
```

Además:

- la red permanece activa;
- haces `--dev-bind /dev /dev`.

Por tanto, un worker puede potencialmente leer:

```text
~/.ssh/*
~/.config/gh/*
~/.aws/*
~/.npmrc
~/otros-proyectos/*
~/ai-sprints/*
variables de entorno
tokens/API keys en env
```

y tiene red para enviarlos fuera.

La documentación es honesta al decir que el objetivo del sandbox actual es proteger metadata Git y que **no es un sandbox remoto completo**.

Pero si quieres que V5 sea realmente robusta frente a prompt injection desde repositorios, éste debería ser un siguiente paso.

Yo sustituiría:

```text
ro-bind / /
```

por una sandbox más mínima:

```text
/usr       RO
/bin       RO
/lib*      RO
/etc       RO filtrado
repo       RW
supportRoots RO
/tmp       private
/run       private
HOME       empty/private
```

y sanitizaría el environment:

```text
PATH
LANG
TERM
HOME=fake-home
project-specific safe vars
```

no:

```ts
...process.env
```

Además ofrecería:

```text
networkPolicy:
  none
  localhost
  unrestricted
```

por task.

Para ZombieBox podrías autorizar red cuando haga falta.

Para una migration Java normal:

```text
network=none
```

sería suficiente muchas veces.

Este cambio sería enorme para seguridad y reproducibilidad.

---

# P1 — EVID / VALID / PLAN no tienen una política uniforme de freshness

Aquí sí encontré un bug arquitectónico concreto.

En `src/context.ts:12` haces correctamente:

```ts
const validation =
  persistedValidation &&
  persistedValidation.requirementVersion === task.requirementVersion
    ? persistedValidation
    : null;
```

Perfecto.

Pero inmediatamente:

```ts
const slice =
  plan?.plan?.slices?.find(...)
```

sin comprobar `plan.requirementVersion`.

Y en `context.ts:30`:

```ts
knownEvidence: evidence
  ? {
      id: evidence.id,
      route: evidence.recommendedAction,
      ...
    }
  : null
```

sin freshness.

Peor aún, `saveEvidencePack()` **ni siquiera guarda `requirementVersion`** actualmente.

Y `context.ts:34` puede usar:

```ts
evidence?.recommendedAction
```

como:

```text
nextPermittedAction
```

aunque la task haya cambiado de requirements.

### En `spawn_worker` hay otro caso

El routing carga directamente:

```ts
const scoutEvidence = await latestEvidencePackForTask(...)
const validationPack = await latestValidationPackForTask(...)
```

y calcula:

```ts
evidenceAction
validationAction
routeAction
```

sin filtrar primero ambos contra `durableTask.requirementVersion`.

El `enforceImplementationGovernor()` sí filtra VALID actual, pero llega **después** de parte del routing.

### Esto puede producir

```text
requirement v1
  ↓
EVID-v1 → "stop"

usuario cambia requirements
  ↓
requirement v2

TASK_CAPSULE
  ↓
hereda EVID-v1
  ↓
nextPermittedAction = stop
```

o un route antiguo.

Tu test de invalidación actualmente comprueba:

```text
old fixPack == null
```

pero no:

```text
old EVID route absent
old PLAN slice absent
old VALID route absent everywhere
```

### Haría todos los durable packs versionados

```text
EVID.requirementVersion
VALID.requirementVersion
PLAN.requirementVersion
INSIGHT.requirementVersion
```

y una API común:

```ts
latestCurrentPackForTask(kind, task)
```

En vez de que cada consumidor recuerde filtrar.

---

# P1 — Context ROI tiene un bug conceptual importante

Este me interesa especialmente porque afecta directamente a la optimización de tokens.

En `supervision.ts:56` calculas:

```ts
accepted =
  validation.finalCoverage.criteria
    .filter(c => c.status === "pass")
    .length
```

Es decir:

**criterios aceptados acumulados de la task**.

Pero después haces:

```ts
contextRoi(runs.slice(-3), accepted)
```

Y dentro, `supervision.ts:41`:

```ts
const noProgress =
  acceptedCriteria === 0 &&
  edits === 0 &&
  tokens >= 30000;
```

Eso tiene un problema.

Supón:

```text
criterios ya aprobados históricamente: 7

últimos 3 runs:
  90k input tokens
  0 edits
  0 nuevos criterios
```

Como:

```text
acceptedCriteria = 7
```

entonces:

```text
noProgress = false
```

y la sesión no se diagnostica como estancada.

Exactamente lo contrario de lo que queríamos medir.

### Necesitas delta progress

No:

```text
acceptedCriteriaTotal
```

sino:

```text
criteriaClosedInWindow
```

o algo similar.

Entonces:

```text
ROI(window) =
  inputTokens(window)
  /
  acceptedCriteriaDelta(window)
```

También hay otro detalle:

```ts
edits =
  edit +
  apply_patch
```

pero un cheap worker puede modificar archivos usando:

```text
worker_exec
```

con Python, sed, formatter, generator, etc.

Esas ediciones aparecen como `0 edits`.

Eso puede provocar un falso:

```text
low_context_roi
```

aunque realmente haya producido cambios.

### Mejor fuente

PatchGraph.

Por ejemplo:

```text
progress(window):

changedBlobCountDelta
changedSymbolCountDelta
closedCriteriaDelta
newEvidenceDelta
newDecisionDelta
```

Entonces Context ROI deja de depender del nombre del tool.

Creo que esto podría ser una mejora bastante importante de V5.1.

---

# P1 — `begin_supervisor_turn` mejora mucho el trace, pero no elimina todavía el bug original

Tu solución arregla:

```text
context + boundary atomicity
```

pero todavía depende de que Codex/Antigravity **llame el tool**.

`project_context` sigue disponible.

`spawn_worker` sigue disponible.

Así que el supervisor aún puede hacer:

```text
project_context
sprint_context
spawn_worker
```

y olvidarse de:

```text
begin_supervisor_turn
```

Exactamente el tipo de fallo que originó ZombieBox.

La documentación incluso lo reconoce:

> el MCP no puede detectar todos los mensajes que un cliente omita instrumentar.

Eso está bien como alpha, pero significa que **el defecto original no está eliminado, sólo reducido**.

### Yo cerraría el circuito con un turn token

```text
begin_supervisor_turn()
    ↓
turnToken = TURN-123
```

Y cualquier operación de trabajo:

```text
spawn_worker
continue_worker
rollover_worker
spawn_scout
spawn_validator
spawn_premium_probe
revise_task_requirements
...
```

debería recibir:

```text
turnToken
```

y verificar:

```text
token.workspace == workspace
token.client == client
token.active == true
token not diagnostics-only
```

Entonces el MCP puede imponer:

> **no work without boundary**

en vez de pedírselo al LLM.

Ése sería el cierre definitivo de `orch-trace`.

También haría `requestId` obligatorio para las integrations oficiales. Ahora sigue siendo opcional.

---

# P1/P2 — Una autorización one-shot de Advisor se puede convertir en envelope

Aquí encontré un problema de alcance de autorización.

`authorize_sparse_supervision` acepta:

```text
maxInvocations
maxTaskAiCredits
until
```

desde el supervisor.

Pero en `v5tools.ts:17` acepta como fuente:

```ts
resolutionCode === "route_advisor"
```

**o**

```ts
resolutionCode === "authorize_advisor_envelope"
```

Eso significa que una respuesta del usuario equivalente a:

> sí, usa Advisor esta vez

puede convertirse posteriormente en:

```text
hasta 2 invocaciones
hasta 8 créditos
hasta una fecha elegida por el supervisor
```

sin que esos bounds estén contenidos en la decisión del usuario.

Tu propio smoke incluso hace:

```text
route_advisor
→ primera invocation
→ authorize_sparse_supervision con la misma decisión
```

Así que el test está codificando este comportamiento.

Yo separaría estrictamente:

```text
route_advisor
  = exactamente 1 invocation

authorize_advisor_envelope
  = reusable
```

Y el `answer` de la DEC debería contener los límites:

```json
{
  "maxInvocations": 2,
  "maxTaskAiCredits": 6,
  "until": "..."
}
```

La tool sólo debe aceptar exactamente esos valores, igual que ya haces brillantemente con `git_history_operation`.

Es la misma filosofía:

> autorización estructurada exacta, no interpretación posterior.

---

# P2 — El sistema de artifacts todavía no es realmente lazy internamente

La interfaz al modelo sí lo es.

Eso está bien.

Pero en `src/artifacts.ts:47`:

```ts
return Promise.all(
  selected.map(a =>
    loadArtifact(workspace, a.artifactId)
  )
)
```

Así que `listArtifacts()`:

1. usa el índice para encontrar los artifacts;
2. pero después carga **todos sus payloads completos**.

Luego `compileTaskCapsule()` hace:

```text
listArtifacts(WORKER_RESULT_PACK)
listArtifacts(CHANGE_MANIFEST)
```

y sólo utiliza:

```ts
.at(-1)
```

Por tanto una task de ocho horas con:

```text
100 result packs
100 manifests
```

lee los 200 archivos completos para obtener los dos últimos.

No cuesta tokens, pero sí:

```text
disk IO
JSON parse
memory
latency
```

y crecerá linealmente con la duración.

### Cambiaría la API a

```text
listArtifactMetadata()
latestArtifact(kind, taskId)
loadArtifact(id)
```

Entonces capsule compilation queda O(1)/O(log n) respecto al historial.

Dado el tipo de workloads que quieres —horas—, lo haría pronto.

---

# P2 — IDs content-addressed pero artifacts mutables

`saveArtifact()` genera:

```ts
ART-${sha256(kind, metadata, payload)}
```

Eso sugiere un objeto content-addressed.

Pero luego tienes:

```ts
updateArtifact(id, payload)
```

que cambia el payload **sin cambiar el ID**.

Es decir:

```text
ART-abc
```

ya no representa necesariamente el hash del contenido que contiene.

En los supervision checkpoints lo usas como estado mutable:

```text
reserved
→ completed
```

Funciona operativamente, pero conceptualmente tienes dos modelos mezclados:

```text
immutable content-addressed artifact

vs

mutable durable record
```

Yo elegiría uno:

### Artifacts

```text
immutable
content-addressed
```

### Checkpoints/state

```text
random UUID
mutable record
```

No es urgente, pero te evita bugs extraños futuros si empiezas a usar artifact IDs para cache/integridad.

---

# P2 — PatchGraph es muy prometedor, pero aún no distingue “cambio del worker” de “dirty preexistente”

Tu documentación ya admite esta limitación, lo cual es bueno.

Actualmente se calcula básicamente:

```text
git diff baselineCommit..worktree
```

Si el repo estaba dirty antes del worker:

```text
usuario había cambiado A
worker cambia B
```

PatchGraph puede reportar:

```text
A + B
```

como `changedFiles`.

Tienes:

```text
baselineSnapshotId
preexistingDirtyBaseline
```

pero todavía no restas el dirty snapshot inicial.

Para usar PatchGraph como enforcement de:

```text
allowedPaths
```

necesitarías:

```text
workerDelta =
 currentWorktree
 -
 baselineWorktreeSnapshot
```

no sólo:

```text
currentWorktree
-
baselineCommit
```

No bloquearía V5-alpha por esto, pero sí antes de convertir PatchGraph en una autoridad de scope.

---

# P2 — Git history debería intentar rollback automático si falla la postcondición

`authorizedHistoryOperation()` tiene un diseño muy bueno.

Pero si:

```text
mutation succeeds
postcondition fails
```

haces:

```ts
throw new Error(
  `Git postcondition failed; restore from ${backupRef}.`
)
```

La restauración queda manual.

Dado que ya tienes:

```text
backupRef
previousHead
previousTree
```

yo intentaría:

```text
rollback automatically
verify rollback
```

y sólo si el rollback falla:

```text
HARD_ERROR_REPO_REQUIRES_MANUAL_RECOVERY
```

Eso convertiría la operación prácticamente en una mini-transacción.

---

# P3 — Algunas métricas de trace deberían marcar explícitamente parcialidad por campo

Por ejemplo:

```ts
workerModelCalls
```

devuelve aggregate si **algún** run tiene modelCalls.

Lo mismo ocurre con credits/tool calls.

Tienes:

```text
telemetryCompleteness = partial
```

así que no es incorrecto, pero sería más claro retornar:

```json
{
  "workerModelCalls": 32,
  "workerModelCallsCoverage": "4/6 runs"
}
```

en vez de dar la suma parcial con el consumidor obligado a mirar otro campo.

No es bloqueo.

---

# Algo que NO cambiaría: Failure Fingerprints

Esta parte quedó bastante bien.

En particular me gustó:

```ts
const fingerprint =
 sha256([
   criteria,
   family,
   affected,
   normalizedSignature
 ])
```

ignorando el fingerprint escrito por el modelo.

También:

```text
new-root-cause
```

sólo resetea si:

```text
rootCause cambia realmente
```

y normalizas diferencias cosméticas.

Eso aborda directamente el problema ZombieBox que vimos.

Yo sí añadiría después canonicalización de criterion:

```text
criterion-4
→ durable acceptanceCriterionId
```

porque los nombres producidos por el LLM aún pueden variar, pero la base está bien diseñada.

---

# Algo que tampoco cambiaría: Sparse Supervisor

La implementación concreta me agrada.

El flujo actual es esencialmente:

```text
deterministicRoute(packet)

normal
  ↓
0 model calls

exception
  ↓
supervisionEligibility()
  ↓
one-shot Luna/Sonnet
  ↓
strict JSON
  ↓
transition must be in permittedTransitions
```

Eso está muchísimo mejor que:

```text
LLM supervisor after every worker action
```

Además:

- Critic target ≈1.5;
- Advisor ≈3;
- caps por task;
- checkpoint cooldown;
- artifact-only access;
- no shell;
- no edit;
- JSON strict;
- una salida fuera de permittedTransitions falla.

Es muy cercano a lo que propusimos.

---

# Algo especialmente bueno: V5 no le dio más autoridad a Sonnet

Esto es importante.

Advisor produce:

```text
diagnosis
rootCauseHypothesis
recommendedStrategy
requiredEvidence
route
```

pero:

```text
no budget grant
no Git grant
no scope grant
no repair-governor bypass
```

Eso es exactamente lo correcto.

El modelo caro **piensa**, el control plane **autoriza**.

---

# Sobre CI y tests

El HEAD revisado tiene CI verde:

```text
CI #604
typecheck-and-build: success
```

y el job ejecutó:

```text
npm test
```

que ahora incluye:

```text
check
build

smoke:v451
smoke:v452
smoke:v453
smoke:v4531
smoke:v454
smoke:v5
smoke:v5:mcp
smoke:multirepo
```

Me gusta mucho que mantuvieras todas las regresiones anteriores.

Pero añadiría inmediatamente tests para mis cuatro findings principales:

```text
1. runBuild=false
   → worker_exec("mvn package") DENIED

2. editTests=false
   → edit src/test/... DENIED

3. requirement v1 EVID says stop
   revise requirements → v2
   → capsule MUST NOT route from EVID-v1

4. route_advisor one-shot
   → authorize_sparse_supervision MUST FAIL

5. sandbox
   → HOME secret is not readable
   → secret env variable absent
```

---

# Mi clasificación de readiness

Ahora mismo la vería así:

| Área | V4.5.3.1 | V5-alpha actual |
|---|---:|---:|
| Durable state | 9 | **9.3** |
| Cheap-first routing | 8 | **9** |
| Repair control | 5.5 | **9** |
| Context engineering | 5 | **8.5** |
| Trace | 5 | **7.5** |
| Planner containment | 7 | **8.5** |
| Sparse supervision | — | **9** |
| Git safety | 5 | **9** |
| executionPolicy enforcement | 6 | **6** |
| Write-scope enforcement | 5 | **5.5** |
| Host sandbox/security | 4 | **5.5** |
| Long-run scaling | 6.5 | **8** |
| Tests/regressions | 7 | **9** |

La arquitectura global ya la considero **claramente superior a 4.5.x**.

---

# Orden en que yo corregiría esto

No haría otro rediseño. Haría un `v5-alpha.1` bastante enfocado:

1. **Hard executionPolicy + hard slice write scope.**
2. **Freshness uniforme EVID/VALID/PLAN por `requirementVersion`.**
3. **Cerrar boundaries con `turnToken` requerido por work tools.**
4. **Corregir Context ROI para medir progreso delta.**
5. **Separar `route_advisor` de `authorize_advisor_envelope`.**
6. **Sandbox HOME/env/network más estricta.**
7. **Hacer realmente lazy `latestArtifact` y metadata indexes.**
8. Después, benchmark real ZombieBox + Quarkus.

Y entonces sí haría lo que más nos interesa: comparar V4.5.3.1 contra V5 con métricas reales:

```text
AI credits/task
input tokens/task
time to first edit
repair chain p50/p95
premium share
rollovers
context compactions
Validator→cheap cycles
Advisor invocations
wall-clock task duration
```

Mi expectativa por cómo está construido V5 es que **el mayor ahorro no va a aparecer necesariamente en AI credits por llamada**, sino en tres sitios:

```text
menos redescubrimiento
+
menos repair loops
+
contextos frescos mucho más pequeños
```

Eso puede hacer que MAI y Luna mejoren bastante sin cambiar de modelo.

La rama que revisé es ésta: [feat/v5-alpha-orchestration](https://github.com/DiegoG0477/copilot-orchestator-agents/tree/feat/v5-alpha-orchestration), HEAD `19cb275`.

Si quieres, el siguiente paso que haría es convertir esta review en un **plan de patch V5-alpha.1 exacto, archivo por archivo y con tests de regresión concretos**, antes de tocar ZombieBox con ella.
