Sí. Revisé **PR #21 / V6.1 / 1.7.0**, HEAD `88d02289595bea8d3c3301ebc4c2562d5a7d171c`, además del log completo de ZombieBox. El CI **#629 está verde** y `npm test` ya incluye `smoke:v61`, `smoke:v61:mcp`, autorización y todas las regresiones anteriores.

La conclusión importante es esta:

> **El nuevo sandbox V6.1 está mucho mejor diseñado que V6.0.x, pero la ejecución de ZombieBox no llegó a probar realmente sus ventajas. El workflow colapsó antes, en la capa supervisor/control-plane.**

En otras palabras: arreglamos la “cárcel del worker”, pero ahora el cuello de botella está un nivel arriba.

## Lo que V6.1 hizo bien

El rediseño de shadow workspace me parece correcto. Implementation ahora obtiene un repo privado completamente writable con shell/toolchain, tests/builds, outputs arbitrarios y localhost; el repo real queda fuera, y la publicación exige candidate + Validator + PatchGraph + CAS. Eso es muchísimo más parecido a cómo deberían trabajar los coding agents.

También me gustan especialmente el modelo:

```text
GREEN
→ trabajo normal dentro del shadow

AMBER
→ broker/control plane

RED
→ autoridad humana exacta
```

y que las credenciales nunca entren al worker.

El flujo:

```text
real repo
   ↓ snapshot
shadow writable
   ↓
worker
   ↓
SHADOW_PATCH
   ↓
Validator
   ↓
PatchGraph
   ↓
shadow_publish
   ↓
real repo
```

es, arquitectónicamente, claramente superior al antiguo `source_edit` como única vía.

Los tests además son serios: bubblewrap real, writable shadow, readonly Scout/Validator, filesystem/network/secret isolation, npm offline con integridad, publicación CAS y stdio MCP real. No tengo una objeción fundamental al diseño V6.1.

---

# Pero ZombieBox encontró tres blockers P0

| Severidad | Hallazgo | Consecuencia |
|---|---|---|
| **P0** | Las skills/agent instructions siguen siendo V6.0.1 | El supervisor desconoce el workflow V6.1 |
| **P0** | El repo seleccionado no queda ligado al `turnToken` | `start_objective` puede crear la task contra el root equivocado |
| **P0** | `planRevisionRequired` puede crear un deadlock sin existir PLAN previo | Scout dice “cheap”, Planner dice “no me necesitas”, pero worker queda bloqueado |

Los tres aparecen directamente en el run.

---

# P0 #1 — El runtime es V6.1, pero los supervisores siguen leyendo V6.0.1

Esto es probablemente lo primero que arreglaría.

Revisé:

```text
SUPERVISOR.md
integrations/antigravity/agent.md
integrations/antigravity/SKILL.md
integrations/codex/SKILL.md
```

y **ninguno contiene V6.1, `shadow_publish` ni `boundary_request`**.

Peor aún, Antigravity todavía recibe instrucciones como:

```text
Implementation usa repo_read y source_edit
replace/delete exigen SHA
no shell nativo
```

y Codex todavía dice:

```text
Implementation uses worker_exec/source_edit/repo_read...
Native bash is disabled
```

Eso describe la arquitectura vieja.

Pero V6.1 realmente funciona así:

```text
Implementation
→ fully writable shadow
→ shell/toolchain
→ arbitrary outputs
→ shadow_status
→ Validator
→ shadow_publish
```

Por tanto tienes:

```text
V6.1 runtime
+
V6.0.1 supervisor instructions
```

Ésa es una receta para comportamiento extraño.

Y el log lo refleja.

Antigravity empieza a explorar tools, probar schemas, llamar tools inexistentes y adivinar contratos. Llega a probar `non_existent_tool`, `system/test`, `read_file`, `foo/bar`, `utility_run` y varias llamadas deliberadamente incompletas. Texto pegado

Esto no es un fallo del shadow sandbox.

Es **client/runtime contract skew**.

### Debes añadir una sección V6.1 al principio de ambas integrations

Explicando sólo el flujo nuevo:

```text
begin work
→ exact repo
→ objective
→ Scout if needed
→ implementation in shadow
→ shadow_status
→ Validator exact candidate
→ shadow_publish
→ Git publication
```

Y eliminar o marcar como legacy las instrucciones contradictorias de V5/V6.0.

---

# P0 #2 — `begin_supervisor_turn` resuelve un repo, pero ese repo se pierde

Este sí es un bug de runtime.

`beginSupervisorTurn()` persiste correctamente:

```text
projectContext
workspace
turnToken
```

pero el `AsyncLocalStorage` usado por las work tools sólo conserva:

```ts
{
  workspace,
  turnToken,
  client
}
```

No conserva:

```text
repo
```

Después `start_objective()` hace:

```ts
repo:
  input.repo
  ? resolveRepoPath(input.repo)
  : resolveRepoPath()
```

Es decir: si el supervisor omite `repo`, se vuelve a resolver desde el contexto global/startup, no desde el repo seleccionado por el turno.

Y eso ocurrió literalmente en ZombieBox.

Antigravity seleccionó `zombie-client`, pero la primera task terminó asociada al root multi-repo. El propio modelo lo detectó después: “the initial assignment of the repository path seems incorrect”. El Scout falló con `SHADOW_COPY_DENIED: hardlink in input tree`; después tuvo que crear `TASK-002` pasando el repo explícito. Texto pegado

Eso produjo:

```text
TASK-001  ← incorrecta
TASK-002  ← correcta
```

para el mismo objetivo.

### La solución no debería ser “recuérdale al LLM pasar repo”

La solución debe ser estructural.

Ampliaría:

```ts
type WorkTurn = {
  workspace: string;
  turnToken: string;
  client: string;

  repo: string | null;
  executionMode: ExecutionMode;
}
```

Y:

```text
start_objective(repo omitted)
        ↓
currentWorkTurn.repo
```

Lo mismo para `create_task`.

Si el turno fue iniciado sobre:

```text
/home/diego/zombie-tv-project/zombie-client
```

no debe existir ningún camino para crear accidentalmente la task en:

```text
/home/diego/zombie-tv-project
```

---

# P0 #3 — Hay un deadlock Planner / planRevisionRequired

Este es el otro hallazgo importante del run.

La secuencia real fue:

```text
TASK-002 correcta
↓
revise_task_requirements
↓
Scout
↓
coordination risk = 1
↓
no Planner necesario
↓
spawn_worker
↓
PLAN revision required before implementation
```

Entonces Antigravity intenta Planner:

```text
spawn_premium_probe
```

y Planner responde:

```text
preimplementation planner is reserved for high coordination risk
current risk = 1
route directly from evidence
```

Eso aparece explícitamente en el log. Texto pegado

Así que tienes:

```text
Implementation Governor
→ necesitas PLAN

Planner Governor
→ NO debes crear PLAN
```

Eso es un deadlock determinista.

La causa está en `revise_task_requirements`.

Actualmente:

```ts
planRevisionRequired:
    planImpact === "structural"
```

aunque **nunca haya existido un PLAN**.

Para una task recién creada:

```text
PLAN = null
```

no tiene sentido exigir:

```text
PLAN revision
```

No hay nada que revisar.

### Cambiaría a

```ts
planRevisionRequired =
    planImpact === "structural"
    &&
    (
      prior.latestPremiumProbePackId != null
      ||
      prior.planningRequired === true
    );
```

Si después el Scout nuevo determina:

```text
requiresPlanning=false
```

la implementación debe poder avanzar directamente.

Éste debería tener una regression específica:

```text
create task
→ revise requirements structural
→ no prior PLAN
→ Scout risk 1
→ spawn cheap
→ ALLOWED
```

---

# ZombieBox reveló además un problema enorme de UX del supervisor

El servidor expone actualmente **72 tools sólo desde `src/index.ts`**, sin contar parte de la capa Adaptive.

Eso es demasiado para un supervisor pequeño.

El comportamiento de Gemini 3.8 Flash High lo demuestra.

En vez de usar el workflow, empezó a usar las tools como si fueran introspección:

```text
artifact_read(undefined)
begin_supervisor_turn(number,...)
task_capsule(undefined)
utility_run(undefined)
project_context(number)
request_decision(invalid category)
start_objective(empty)
spawn_scout(empty)
spawn_premium_probe(empty)
...
```

Muchos de esos fallos aparecen consecutivamente en el run. Texto pegado Texto pegado

Éste no es un problema del worker MAI.

Es:

> **el supervisor tiene una API demasiado grande y de bajo nivel.**

---

# Yo introduciría un “Supervisor Facade”

No eliminaría las 72 tools internas.

Las conservaría para:

- tests;
- debugging;
- administración;
- workflows avanzados.

Pero Antigravity/Codex deberían ver una superficie mucho menor.

Algo del orden de:

```text
begin_work
resume_work
investigate
implement
validate
publish
wait
status
decide
usage
diagnose
```

Internamente esas tools pueden llamar:

```text
begin_supervisor_turn
project_context
ensure_sprint
start_objective
spawn_scout
spawn_worker
shadow_status
spawn_validator
shadow_publish
...
```

El modelo no necesita conocer 72 operaciones.

Esto sería una mejora **enorme** para Luna/Flash.

---

# Otro P1 importante — los outputs de control plane son demasiado grandes para Antigravity

El primer `project_context` no aparece como JSON para el modelo.

Aparece como:

```text
file:///home/diego/.gemini/antigravity-cli/brain/.../output.txt
```

Y el modelo inmediatamente dice:

> “the previous step's output is saved to a file, which needs to be examined”

pero no tiene `read_file`.

Intenta `artifact_read`, falla porque ese file no es un artifact del Orchestrator, y empieza una espiral de introspección. Texto pegado

El problema es especialmente serio en `begin_supervisor_turn`.

Actualmente devuelve:

```text
workspace
turnToken
markerId
projectContext
full sprintContext
...
```

Pero lo realmente imprescindible es:

```text
workspace
repo
turnToken
sprintId
activeTask summary
pendingDecision IDs
```

### Haría los control-plane responses compactos por defecto

Por ejemplo:

```json
{
  "workspace": "...",
  "repo": "...",
  "turnToken": "...",
  "sprintId": "...",
  "activeTasks": [
    {
      "id": "ZB-...",
      "objectiveKey": "youtube-playback",
      "status": "active"
    }
  ],
  "contextArtifactId": "ART-..."
}
```

El contenido largo va al artifact.

Esto evitaría que Antigravity externalice **justo el token que necesita para seguir trabajando**.

---

# Esto también afecta `project_context`

Actualmente incluye:

```text
project data
CodeGraph
CODE_PROFILE metadata
plugin catalog
sprint
active tasks
worker status
...
```

para cada llamada.

Yo tendría:

```text
project_context(detail="compact")  ← default
project_context(detail="full")     ← diagnóstico
```

Y lo mismo para:

```text
worker_registry
sprint_context
task_capsule
evidence_pack
```

---

# P1 — El nuevo shadow todavía copia demasiado filesystem

`copyTree()` actualmente usa `fs.cp()` sobre todo el repo salvo:

```text
.git
.orchestrator
secrets
...
```

Eso significa que también intenta copiar:

```text
node_modules
build/
dist/
.gradle/
target/
caches
otros ignored files
```

Y rechaza:

```ts
st.nlink !== 1
```

por seguridad contra hardlink aliases.

La intención de seguridad es buena.

Pero así un proyecto con pnpm o algún cache con hardlinks puede resultar completamente imposible de snapshottear.

ZombieBox ya produjo un:

```text
SHADOW_COPY_DENIED: hardlink in input tree
```

aunque en ese caso el desencadenante real fuera haber seleccionado el root incorrecto. Texto pegado

### Haría el snapshot Git-aware

En vez de:

```text
cp entire tree
```

usar:

```bash
git ls-files --cached --others --exclude-standard -z
```

Eso incluye:

- tracked;
- dirty tracked;
- untracked no-ignored;

pero excluye normalmente:

- node_modules;
- build;
- dist;
- Gradle caches;
- outputs temporales.

Los tracked ignored siguen estando porque son tracked.

Después copias **sólo ese manifest**.

Resultado:

```text
menos I/O
menos disco
menos hardlinks
menos leaks
más reproducible
```

Para mí es P1.

---

# P2 — `.config` es demasiado genérico como secret path

En `shadow.ts`, `secretPath()` considera secreto cualquier:

```text
.config/
```

dentro del repo.

Eso puede romper repos perfectamente legítimos.

Ejemplo común:

```text
.config/dotnet-tools.json
```

u otras configuraciones propias del proyecto.

La política debería distinguir:

```text
host HOME/.config
```

de:

```text
repo/.config
```

No son equivalentes.

Yo tendría:

```text
hostSecretPath()
repoSecretPath()
```

con políticas distintas.

---

# P2 — whole-baseline CAS va a chocar con paralelismo real

La publicación actualmente exige:

```text
TODO el visible host baseline
==
baseline original
```

aunque el cambio externo ocurra en un archivo completamente ajeno.

Es extremadamente seguro.

Pero en un proyecto como ZombieBox, donde puedes tener varios agentes/subtareas trabajando al mismo tiempo, hará:

```text
Agent A changes foo
Agent B shadow changes bar

A publishes
↓
B publish
↓
SHADOW_CONFLICT
```

aunque:

```text
foo ∩ bar = ∅
```

No cambiaría esto antes del merge porque es un buen default conservador.

Pero en V6.2 consideraría:

```text
changed-path CAS
+
three-way merge for disjoint host changes
```

y mantener conflicto sólo cuando hay overlap real.

---

# Sobre `wait_worker`

El log termina con muchas llamadas:

```text
wait_worker
wait_worker
wait_worker
...
```

hasta que el usuario interrumpe. Texto pegado

Esto no es tan grave como parece: `wait_worker` es local y no consume modelo.

Pero sería mejor que el supervisor usara:

```text
timeoutSeconds=300
```

una vez, en vez del default 60 varias veces.

O que el resultado incluyera:

```text
lastProgressAt
toolCallsSinceStart
elapsedMs
```

para saber si está vivo o colgado.

P2.

---

# Qué sí mejoró respecto a V6.0.2

Hay algo importante: **no vimos volver la pesadilla de `bash`/`sed`/`node -e` bloqueados ni el build read-only**.

Porque esta ejecución nunca llegó realmente a una implementation lane exitosa.

Por eso no podemos afirmar todavía:

> “V6.1 resolvió ZombieBox”.

Pero tampoco hay evidencia de que el nuevo shadow haya fallado en eso.

La prueba real se quedó atrapada antes:

```text
supervisor/client
→ repo binding
→ task initialization
→ planning gate
```

No llegó a:

```text
implementation shadow
→ build
→ edit
→ validate
→ publish
```

Ésa es una distinción esencial.

---

# El estado funcional de ZombieBox que aporta el log

Antes de entrar al workflow V6.1, la evidencia física era:

```text
IPTV        ✅ imagen + audio
Pairing     ✅ Vizio emparejado
D-pad       ✅ funciona

Screen mirroring  ❌ sigue en Connecting
QR pairing        ❌ no avanza
YouTube           ❌ quality options / playback
Spotify           ❌ disconnect + sin audio
AirPlay           ❌ sin audio/artwork o delay extremo
```

El usuario describe YouTube, Spotify y AirPlay como regresiones graves y confirma que el pairing/D-pad sí mejoraron. Texto pegado

V6.1 eligió finalmente YouTube como objetivo y consiguió un Scout correcto sobre `zombie-client`, pero **no llegó a implementar ni validar una corrección**.

Por tanto el resultado de esta sesión es:

```text
ZombieBox product progress under V6.1:
diagnosis started
implementation not reached
fix not produced
physical regression unchanged
```

No debe contarse como una prueba de calidad de MAI o del shadow executor.

---

# Mi valoración de PR #21

| Área | Nota |
|---|---:|
| Shadow architecture | **9.5/10** |
| Worker freedom | **9.5/10** |
| Secret isolation | **9.4/10** |
| Publication/CAS | **9.3/10** |
| Boundary model | **9.2/10** |
| Regression suite | **9.6/10** |
| Supervisor integration | **5.5/10** |
| Multi-repo UX | **6/10** |
| Control-plane API ergonomics | **5/10** |
| End-to-end ZombieBox | **4/10 en esta sesión** |

La paradoja es que **la parte más difícil de V6.1 —el sandbox— me parece buena**.

La parte que lo hizo parecer inusable fue la más aburrida:

```text
tool surface
repo selection
response size
task creation
plan state
```

---

# Mi recomendación de merge

**No mergearía PR #21 todavía.**

Haría un patch V6.1.1 pequeño, no otro rediseño.

En este orden:

1. **Actualizar `SUPERVISOR.md` + Codex/Antigravity agent/skills a V6.1.**
2. **Bind del repo al `WorkTurn`; task creation usa automáticamente el repo del turno.**
3. **Corregir `planRevisionRequired` cuando no existe PLAN previo.**
4. **Compactar `begin_supervisor_turn` / `project_context` / `sprint_context` para que Antigravity no externalice los identifiers críticos.**
5. **Snapshot Git-aware en vez de copiar ignored trees completos.**
6. Después, repetir exactamente ZombieBox.

La mejora de facade de 72 → ~10–15 supervisor tools la pondría inmediatamente después; puede ser incluso la mejora de UX más importante de V6.2.

Si esos primeros cuatro puntos quedan corregidos, **sí creo que V6.1 merece otra prueba real antes de tocar más seguridad o arquitectura**, porque hasta ahora el worker nuevo prácticamente no tuvo oportunidad de demostrar lo que diseñaste.
