Sí. Hice una segunda revisión del **PR #16** directamente sobre el HEAD actual:

```text
PR:   #16
HEAD: 63ba47f178635adb965016af883131b462c2dcc8
Base: v4.5.3.1-quarkus-hotfix
Versión: 1.5.1 / V5-alpha.1
Cambios: 50 archivos
+2537 / -634
CI #606: SUCCESS
```

No hay reviews ni threads existentes en el PR. Y la primera conclusión importante es: **los fixes de la review anterior sí están implementados de verdad**. Esta versión está considerablemente más madura que el HEAD `19cb275` que revisamos antes.

## Lo que ya considero resuelto

La diferencia frente a la primera review es grande:

| Hallazgo anterior | Segunda review |
|---|---|
| `executionPolicy` sólo prompt | ✅ Hard enforcement |
| PLAN `allowedPaths` sólo prompt | ✅ WRITE_SCOPE + intersección |
| Host filesystem expuesto | ✅ Root mínimo de bubblewrap |
| HOME/env secretos | ✅ Aislados |
| Red siempre host | ✅ `none/localhost/unrestricted` |
| EVID/VALID/PLAN stale | ✅ `requirementVersion` uniforme |
| ROI histórico incorrecto | ✅ Progreso delta por ventana |
| Boundary depende sólo del LLM | ✅ `turnToken` obligatorio |
| `route_advisor` → envelope | ✅ Separado correctamente |
| Artifacts pseudo-lazy | ✅ Metadata/latest index |
| ART hash mutable | ✅ ART immutable + CHK mutable |
| Dirty baseline atribuido al worker | ✅ Worker delta separado |
| Git postcondition sin recovery | ✅ CAS rollback |
| Partial telemetry confusa | ✅ Coverage por campo |

La arquitectura de `turnToken` me gusta especialmente. El monkey-patch central de `registerTool` hace que las tools de trabajo requieran:

```text
client
turnToken
```

y valida la autoridad **antes de entrar al handler**. Además, `workerSessionTools()` captura el turno y vuelve a comprobarlo en cada tool call del worker.

Eso termina de convertir:

> “acuérdate de marcar el turno”

en una propiedad del control plane.

También quedó muy bien que los tools nativos:

```text
edit
view
grep
glob
bash
shell
```

ya no formen parte de la superficie normal de implementation. Ahora el camino es:

```text
repo_read
source_edit
worker_exec
artifact_read
codegraph_explore
```

Es muchísimo más controlable.

---

# Pero encontré un P0: `bash -lc` rompe la hard command policy

Éste sí lo corregiría **antes de mergear**.

En `src/commandpolicy.ts`, la clasificación se hace sobre el ejecutable superior:

```ts
const name = path.basename(program).toLowerCase()
```

Así:

```text
program = git
```

se clasifica:

```text
git
```

y se bloquea correctamente.

Igual:

```text
program = kubectl
```

→ `deploy` → bloqueado.

Pero `worker_exec` continúa permitiendo:

```text
bash -lc ...
```

De hecho, los propios tests utilizan Bash cuando `runTests/runBuild=true`.

Entonces:

```text
worker_exec(
  program = "bash",
  args = ["-lc", "git push origin HEAD:foo"]
)
```

se clasifica como:

```text
generic
```

No como `git`.

Con:

```text
runTests=true
runBuild=true
networkPolicy=unrestricted
```

`generic` está permitido.

Y tu regex adicional en `protectedExec()` sólo bloquea Git destructivo local como:

```text
reset
rebase
--amend
force push
```

pero **no bloquea un `git push` normal**.

El `.git` read-only protege las mutaciones locales, pero un push remoto no necesariamente necesita modificar la metadata local.

También existe el mismo problema conceptualmente con:

```bash
bash -lc 'kubectl apply ...'
bash -lc 'ssh ...'
bash -lc 'curl ...'
```

o:

```bash
python3 -c 'import subprocess; subprocess.run(["git","push",...])'
```

El resultado es:

```text
policy:
    Git remoto sólo por deterministic Git tools
               ↓
worker_exec bash/python wrapper
               ↓
generic
               ↓
bypass
```

### Yo eliminaría los intérpretes genéricos de `worker_exec`

No intentaría parsear shell scripts. Es una guerra imposible.

Preferiría:

```text
worker_exec
    ↓
direct executable + argv ONLY
```

y negar como execution hosts:

```text
bash -c
bash -lc
sh -c
zsh -c
python -c
node -e
perl -e
ruby -e
```

cuando puedan ejecutar comandos arbitrarios.

Si hace falta composición:

```text
worker_exec_batch([
   {program, args},
   {program, args}
])
```

con cada comando pasando individualmente por `commandFamily`.

Para scripts del propio repo podrías introducir una capability explícita:

```text
runProjectScript
```

con su propio policy envelope.

Este es el único hallazgo que pondría claramente como **P0 capability bypass**.

---

# P1: DEC-* todavía no participa completamente en la freshness model

EVID/VALID/PLAN quedaron correctamente arreglados.

Pero las decisiones no.

`requestDecision()` ya guarda:

```ts
requirementVersion
```

Muy bien.

Sin embargo, en `TASK_CAPSULE`, las decisiones se recuperan así:

```ts
status === "resolved"
&& taskId coincide
```

pero no:

```ts
decision.requirementVersion === task.requirementVersion
```

Y ocurre lo mismo con `pendingDecisions`.

Eso genera un escenario:

```text
requirement v1
      ↓
DEC-v1 pendiente
      ↓
usuario cambia requirements
      ↓
requirement v2
      ↓
DEC-v1 sigue pending
      ↓
TASK_CAPSULE.pendingDecisions
      ↓
deterministicRoute = STOP
```

aunque la pregunta de v1 ya no exista.

Hay otro bug relacionado en `requestDecision()`.

La deduplicación actual compara aproximadamente:

```text
status=pending
taskId igual
question igual
```

pero no `requirementVersion`.

Por tanto:

```text
DEC v1: "¿permitir X?"
      ↓
requirements → v2
      ↓
requestDecision("¿permitir X?")
```

puede devolver la DEC de v1.

## Más importante: routing decisions

En `spawn_worker`, un `routingDecisionId` verifica:

```text
resolved
taskId correcto
```

pero no vi verificación de:

```text
routingDecision.requirementVersion
 ===
durableTask.requirementVersion
```

Así que un `route_cheap`, `route_default` o equivalente resuelto bajo requisitos antiguos puede potencialmente reutilizarse.

Git y Advisor **sí** tienen esta protección.

Yo aplicaría la misma regla global:

```text
task-scoped DEC authority
    requires
DEC.requirementVersion === TASK.requirementVersion
```

con una excepción explícita para preferencias realmente durables que ya se materializaron como:

```text
constraint
preference
executionPolicy
```

Las DEC históricas pueden conservarse para auditoría, pero no como autoridad activa.

---

# P1: requirement revision local puede perder el planning requirement

Hay un caso más sutil.

Ahora EVID/VALID/PLAN v1 se vuelven correctamente stale tras pasar a v2.

Eso está perfecto.

Pero `revise_task_requirements` sigue haciendo:

```ts
planRevisionRequired:
  planImpact === "structural"
```

Para:

```text
planImpact = local
```

queda:

```text
planRevisionRequired = false
```

Al mismo tiempo:

```text
PLAN-v1
EVID-v1
```

ya no son current.

Entonces una tarea que antes tenía:

```text
coordinationRisk >= threshold
PLAN obligatorio
```

puede quedar tras una modificación local:

```text
EVID current = null
PLAN current = null
planRevisionRequired = false
```

y caer accidentalmente al camino:

```text
cheap implementation normal
```

sin conservar el hecho de que originalmente era una tarea que requería planificación.

No reutiliza el PLAN viejo —eso está bien— pero puede **perder la obligación de tener plan**.

Yo persistiría una propiedad independiente:

```text
planningRequired
```

o:

```text
coordinationClass
```

en la task.

Entonces:

```text
requirements revised
       ↓
old PLAN invalid
       ↓
planningRequired still true
       ↓
delta Scout / delta PLAN required
```

La evidencia detallada puede caducar sin perder la clasificación estructural de la task.

---

# P1: `worker_exec` todavía puede escribir source sin CAS

`source_edit` está muy bien diseñado ahora.

Para replace/delete:

```text
repo_read
   ↓
sha256
   ↓
source_edit(expectedHash)
```

y si cambian los bytes:

```text
SOURCE_CONFLICT
```

Excelente.

Pero `worker_exec` monta archivos autorizados individualmente como RW.

Tus propios tests comprueban que esto funciona:

```bash
echo shell > source.txt
```

Eso significa que un command puede modificar un archivo de source **sin expectedHash**.

Entonces:

```text
repo source v1
     ↓
usuario modifica archivo externamente → v2
     ↓
worker_exec formatter/script escribe
     ↓
v3
```

y no existe CAS contra v2.

`finishRunProgress()` comprobará que el path estaba permitido, pero no puede saber que el worker pisó trabajo concurrente.

Por eso esta afirmación de la arquitectura:

> preservar conflictos externos

es completamente cierta para `source_edit`, pero no para write-through mediante `worker_exec`.

## Hay una solución que además arregla otro problema

Haría el source tree **RO también para worker_exec**.

Todo cambio de código:

```text
source_edit ONLY
```

Los comandos:

```text
worker_exec
```

pueden:

```text
leer
validar
ejecutar
generar output temporal
```

pero no modificar source.

Un formatter:

```bash
gofmt file.go
```

puede emitir stdout.

Luego:

```text
source_edit(expectedHash)
```

aplica el resultado.

Eso preserva CAS.

---

# P1: el sandbox actual puede ser caro en repos grandes

Este es probablemente el mayor riesgo de rendimiento antes de ZombieBox.

Cada `protectedExec()` actualmente termina haciendo cosas equivalentes a:

```text
assertUnaliasedTree(repo)
```

que recorre recursivamente el árbol.

Después:

```text
sourceFiles(repo)
```

vuelve a recorrerlo.

Y por cada archivo writable:

```text
open FD
--bind-fd
```

Los FDs permanecen abiertos hasta lanzar bubblewrap.

En una task sin WRITE_SCOPE explícito:

```text
caps.writeScope = null
```

y con `editProduction=true`, potencialmente **muchísimos archivos del repo** son candidatos RW.

Por cada:

```text
worker_exec
```

puedes terminar haciendo:

```text
O(N files) scan
+
O(N writable files) open()
+
O(N writable files) bind mounts
```

Esto puede provocar dos problemas reales:

```text
latencia elevada
EMFILE / ARG_MAX / límites bubblewrap
```

sobre repos grandes.

Además `captureWorktree()`:

```text
git ls-files
↓
abre cada archivo
↓
SHA-256 completo
```

al inicio y final de cada worker run.

Eso significa:

```text
worker turn
  → hash repo
  → work
  → hash repo
```

Una y otra vez.

Funcionalmente es muy sólido.

Pero puede comerse una parte importante de las ganancias que buscamos con:

```text
TASK_CAPSULE
PatchGraph
fresh context
```

### Otra razón para hacer worker_exec source-RO

Si `worker_exec` no escribe source:

```text
no necesitas un bind RW por archivo
```

Puedes:

```text
repo RO
/tmp RW
output dirs RW
```

y dejar el tracking preciso a `source_edit`.

Para postconditions, tampoco necesitas hash de todo el repo en cada turno.

Puedes combinar:

```text
git status --porcelain=v2
+
hash de WRITE_SCOPE
+
source_edit ledger
```

y hash completo sólo cuando haga falta.

Creo que esto puede ser un ahorro importante de wall-clock.

---

# P1/P2: el sandbox seguro actualmente dificulta builds reales

Esto lo documentaste correctamente, por lo que no lo considero bug oculto.

Pero sí lo considero un **blocker para benchmark funcional**.

Las carpetas del repo quedan RO.

Por tanto:

```text
mvn test     → quiere target/
gradle test  → quiere build/
npm build    → quiere dist/.next/
```

pueden fallar aunque:

```text
runTests=true
runBuild=true
```

La política dice “permitido”, pero el filesystem dice “imposible”.

Para Quarkus esto es bastante importante.

La solución que implementaría no es hacer el repo writable.

Añadiría:

```text
ephemeralOutputDirs
```

por ejemplo:

```json
{
  "outputDirs": [
    "target",
    "build"
  ]
}
```

que se monten como tmpfs/directorios privados descartables.

Y algo similar para caches:

```text
~/.m2
~/.gradle
npm cache
GOCACHE
Cargo cache
```

pero en storage **controlado por el Orchestrator**, no montando el HOME real.

Algo tipo:

```text
~/.cache/copilot-orchestrator/tasks/<task>/m2
~/.cache/copilot-orchestrator/tasks/<task>/gradle
```

Esto mejoraría muchísimo velocidad sin volver a abrir el host.

---

# P2: `artifact_read` todavía no está aislado por task

`artifactRead()` ya soporta:

```ts
taskId
```

y puede comprobar:

```text
artifact belongs to another task
```

Pero `makeArtifactReadTool(workspace)` no fija ningún `taskId`.

Y `workerSessionTools()` lo crea así para workers, Critic y Advisor.

Por tanto, conceptualmente:

```text
worker task A
   ↓
artifact_read("ART-from-task-B")
```

funciona si conoce el ID.

No tiene una herramienta para enumerar arbitrariamente IDs y muchos son difíciles de adivinar, por lo que no es una explotación trivial.

Pero el contrato deseado es:

```text
task-isolated blackboard views
```

así que yo lo cerraría.

Algo como:

```ts
makeArtifactReadTool(
  workspace,
  taskId,
  {
    allowGlobalKinds: ["CODE_PROFILE"]
  }
)
```

También pondría `taskId` en metadata de:

```text
COMMAND_OUTPUT
VALIDATOR_OUTPUT
CodeGraph artifacts
```

cuando corresponda.

Es pequeño y deja mucho más limpio el modelo de aislamiento.

---

# P2: `source_edit` no es crash-atomic

Tiene un buen CAS antes de escribir:

```text
expectedHash
```

pero después escribe **in-place**:

```ts
file.write(...)
file.truncate(...)
file.sync()
```

Si MCP/proceso/máquina muere entre esas operaciones, puede quedar un archivo parcialmente actualizado.

No lo considero blocker del alpha, pero dado lo fuerte que ya es tu diseño, terminaría usando:

```text
temp file en mismo directorio
↓
fsync temp
↓
revalidar inode/hash target
↓
atomic rename
↓
fsync directory
```

preservando mode/permissions.

Entonces `source_edit` tendría:

```text
optimistic concurrency
+
crash atomicity
```

---

# El bug de decisiones stale merece tests específicos

Añadiría a `smoke:v5:alpha1` algo equivalente a:

```text
1. DEC v1 pending
   → requirements v2
   → capsule.pendingDecisions MUST NOT contain DEC-v1

2. DEC v1 resolved route_default
   → requirements v2
   → spawn_worker(routingDecisionId=DEC-v1) MUST FAIL

3. DEC v1 pending "same question"
   → requirements v2
   → request_decision(same question)
   → MUST create DEC-v2, not reuse DEC-v1

4. route_advisor v1
   → requirements v2
   → advisor MUST reject

5. scope_approval DEC-v1
   → requirements v2
   → stale resolution MUST NOT mutate current approvedScopeChanges
```

Los puntos 4 ya están parcialmente cubiertos para Advisor; generalizaría esa semántica a todas las DEC task-scoped.

---

# Y añadiría una regression para el shell bypass

Ésta debería ser obligatoria:

```text
runTests=true
runBuild=true
networkPolicy=unrestricted

worker_exec("git", ["push", ...])
→ DENIED

worker_exec("bash", ["-lc", "git push ..."])
→ DENIED

worker_exec("python3", ["-c", "subprocess.run(['git','push',...])"])
→ DENIED

worker_exec("bash", ["-lc", "kubectl apply ..."])
→ DENIED

worker_exec("bash", ["-lc", "ssh host ..."])
→ DENIED
```

La forma más segura de hacer pasar ese test es no permitir intérpretes arbitrarios como command wrappers.

---

# Comparación de la segunda review

Mi lectura ahora sería:

| Área | Primera V5 | V5-alpha.1 |
|---|---:|---:|
| Durable state | 9.3 | **9.4** |
| Repair governor | 9 | **9.3** |
| Context engineering | 8.5 | **9.2** |
| executionPolicy | 6 | **9** |
| Write scope | 5.5 | **9** |
| Trace/boundaries | 7.5 | **9** |
| Advisor authority | 8 | **9.5** |
| Git local safety | 9 | **9.5** |
| Host isolation | 5.5 | **8.5** |
| Concurrency safety | 6 | **7.5** |
| Long-run scaling | 8 | **7.5?** |
| Real build compatibility | 6 | **6.5** |
| Regression suite | 9 | **9.5** |

El signo de interrogación en **long-run scaling** es intencional.

La arquitectura de contexto es muchísimo mejor, pero ahora necesitamos comprobar que el coste del hard sandbox + full-tree hashing no se convierta en el nuevo cuello de botella.

---

# Mi estado del PR #16

Yo lo pondría ahora en:

**V5-alpha.1: ~9/10 como arquitectura alpha.**

Frente a la primera review, la mayoría de los problemas importantes están efectivamente cerrados.

Pero **todavía no lo mergearía tal cual** principalmente por dos cosas:

**P0:** wrapper bypass de `commandpolicy` (`bash/python → git push/deploy`).  
**P1:** freshness incompleta de task-scoped `DEC-*` / routing decisions.

Después de esos dos, sí me sentiría cómodo **mergeando V5-alpha.1 para empezar benchmark real**.

Los problemas de:

```text
worker_exec writes without CAS
full-tree scans
build output/cache sandbox
artifact task isolation
```

los corregiría idealmente antes del benchmark o en un `alpha.2`, porque van a afectar especialmente la comparación de velocidad.

Y una vez corregidos, **no seguiría añadiendo arquitectura**. Pasaría directamente a la prueba que realmente importa:

```text
V4.5.3.1
vs
V5-alpha.1/alpha.2

ZombieBox
Quarkus
```

midiendo exactamente:

```text
AI credits/task
input tokens/task
wall-clock
time-to-first-edit
repair depth p50/p95
rollovers
compactions
premium share
Critic/Advisor calls
worker_exec overhead
PatchGraph overhead
```

Ahí finalmente sabremos cuánto de la mejora arquitectónica se convierte en ahorro real y cuánto se pierde en enforcement/sandbox.
