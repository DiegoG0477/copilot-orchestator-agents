Sí. Después de ver este run, **yo cambiaría la filosofía de seguridad del MCP**.

No porque los guardrails sean mala idea, sino porque ahora mismo tienes demasiados guardrails en el nivel equivocado. El worker está dedicando una parte absurda de su razonamiento a aprender **cómo hablar con el Orchestrator**, en vez de resolver el problema.

El log lo demuestra bastante brutalmente: el Scout muere por un `CLAIM_CONFIDENCE_GUARD: malformed claim`; después el implementation worker cae por rutas absolutas en `context_read`; vuelve a caer intentando `bash`, `sed`, `node -e` y `python3 -c`; incluso pide 200 resultados cuando `code_search` acepta 100; y cuando por fin consigue ejecutar `npm test`, el build no puede escribir `dist/*.js` porque el filesystem de salida quedó read-only. Texto pegado Texto pegado Texto pegado

Al final el usuario literalmente concluye que el workflow es “inusable”. Texto pegado

Y creo que tiene razón.

# La filosofía actual está demasiado invertida

Ahora tienes aproximadamente:

```text
SEGURIDAD ACTUAL

worker intenta hacer algo
        ↓
¿tool correcta?
        ↓
¿argumentos exactamente correctos?
        ↓
¿ruta relativa?
        ↓
¿operación permitida?
        ↓
¿número <= límite?
        ↓
¿command family permitida?
        ↓
¿filesystem permite escribir justo ahí?
        ↓
¿claim tiene schema correcto?
        ↓
¿policy permite la acción?
        ↓
por fin ejecuta
```

Es **seguridad por micro-protocolo**.

El resultado es que:

> el modelo necesita conocer detalles de implementación del sandbox para ser productivo.

Ese es precisamente el tipo de acoplamiento que deberíamos evitar.

---

# Codex sigue casi la filosofía opuesta

OpenAI describe explícitamente su principio para Codex así:

> mantener al agente dentro de límites técnicos claros, hacer fluidas las acciones cotidianas de bajo riesgo y detener únicamente las acciones de mayor riesgo. [OpenAI](https://openai.com/index/running-codex-safely/?utm_source=chatgpt.com)

El diseño es esencialmente:

```text
          SANDBOX
┌──────────────────────────┐
│ workspace                │
│                          │
│ bash                     │
│ python                   │
│ node                     │
│ sed                      │
│ npm test                 │
│ mvn test                 │
│ editar archivos          │
│ crear archivos           │
│ ejecutar procesos        │
│                          │
└──────────────────────────┘
             │
             │ cruzar boundary
             ▼
        APPROVAL / REVIEW
```

La restricción fuerte está en:

```text
dónde puede escribir
qué red tiene
qué rutas están protegidas
qué secretos puede alcanzar
```

no en:

> “puedes usar Node pero no `node -e`”.

En el sandbox de Codex, las restricciones se propagan por **todo el árbol de procesos**. Eso significa que puedes darle Bash sin tener que intentar clasificar cada comando que Bash podría ejecutar: los hijos continúan dentro del mismo límite técnico. [OpenAI](https://openai.com/index/building-codex-windows-sandbox/?utm_source=chatgpt.com)

Esto es extremadamente importante para tu diseño.

---

# Y OpenAI llegó a esta conclusión precisamente por UX

El artículo sobre el sandbox de Windows describe las dos opciones iniciales como malas:

1. aprobar prácticamente cada comando;
2. Full Access sin límites.

Y dice explícitamente que aprobar continuamente cosas normales es “ineficiente y molesto”, porque el beneficio de un coding agent es precisamente que haga el trabajo tedioso sin interrumpirte. [OpenAI](https://openai.com/index/building-codex-windows-sandbox/?utm_source=chatgpt.com)

Eso describe bastante bien lo que acaba de ocurrir con tu MCP.

---

# Claude Code también da bastante más libertad a sus subagentes

Claude Code permite que un subagent:

- herede prácticamente las tools del padre;
- tenga Bash;
- Read/Grep/Glob;
- Edit/Write;
- MCP tools;
- o un subconjunto específico cuando el rol realmente lo requiere. [Claude Centro de Ayuda](https://support.claude.com/en/articles/12386420-claude-code-faq?utm_source=chatgpt.com)

De hecho, si no declaras `tools`, un custom subagent **hereda las herramientas disponibles**. La restricción es opt-in según el rol.

Por ejemplo:

```text
Explore
→ read-only

Code reviewer
→ Read/Grep/Bash
→ no Edit

Implementation
→ tool pool mucho más amplio
```

No es:

```text
implementation
→ no bash
→ no sed
→ no python
→ no node
→ writes sólo por una RPC propia
```

Claude también tiene reglas `allow`, `deny`, `ask`, hooks y permission modes. Pero se aplican principalmente a **clases relevantes de operaciones**, no obligan a reemplazar cada primitive normal del entorno. [GitHub](https://github.com/thevibeworks/claude-code-docs/blob/main/content/en/docs/claude-code/agent-sdk/permissions.md?utm_source=chatgpt.com)

---

# Y hay algo particularmente revelador en Codex: Auto-review

OpenAI está usando incluso un **subagente de autorización** para reducir todavía más interrupciones.

Reportan que con Auto-review:

- las sesiones piden aprobación humana aproximadamente **200× menos**;
- el auto-reviewer aprueba alrededor del **99%** de las acciones que llegan a revisión. [OpenAI Alignment](https://alignment.openai.com/auto-review?utm_source=chatgpt.com)

Eso refleja perfectamente la filosofía:

> **las acciones normales deben fluir; sólo hay que pensar de verdad en los boundaries.**

Creo que tu Sparse Supervisor podría hacer algo similar más adelante.

---

# OpenAI Agents SDK también usa guardrails, pero hay una diferencia clave

Tiene tool guardrails por llamada, sí. [OpenAI GitHub Pages](https://openai.github.io/openai-agents-python/guardrails/?from=20421\&utm_source=chatgpt.com)

Pero un guardrail puede:

```text
ALLOW
REJECT_CONTENT
RAISE_EXCEPTION
```

Y `reject_content` permite que el agente **siga ejecutándose** y reciba una explicación útil.

Eso contrasta con varios puntos de tu MCP donde:

```text
invalid argument
        ↓
exception
        ↓
tool failure
        ↓
failure fingerprint
        ↓
circuit breaker
        ↓
turn dead
```

Además el SDK permite devolver un error al modelo cuando intenta usar una tool inexistente, en vez de matar toda la ejecución. [OpenAI GitHub Pages](https://openai.github.io/openai-agents-python/running_agents/?utm_source=chatgpt.com)

Ahí también podemos aprender algo.

---

# El run que compartiste muestra 5 clases diferentes de fricción

## 1. Error del modelo convertido en fallo del sistema

```text
CLAIM_CONFIDENCE_GUARD:
malformed claim
```

mata Scout.

Esto no debería matar Scout.

Debería ser:

```text
Scout output
    ↓
claim parser
    ↓
malformed
    ↓
repair structured output once
```

o, en el peor caso:

```text
claims = untrusted/unparsed
```

y continuar.

El epistemic guard debe impedir una afirmación incorrecta **hacia afuera**, no volver imposible explorar un repo.

---

# 2. Tool API demasiado quisquillosa

El worker usa:

```text
context_read("/absolute/path")
```

cuando espera relativo.

Eso no es una violación de seguridad.

El servidor sabe:

```text
root = /foo/bar
requested = /foo/bar/src/A.ts
```

Puede canonicalizar:

```text
requested inside root?
       ↓ yes
convert to "src/A.ts"
```

y ejecutar.

No hay razón para castigar al modelo.

---

# 3. Límites seguros tratados como errores

El agente pide:

```text
maxResults = 200
```

el máximo es:

```text
100
```

La respuesta correcta es:

```text
clampedTo = 100
```

no:

```text
TOOL FAILURE
```

Este es otro principio importante:

# Safe coercion > rejection

Siempre que exista una transformación segura y no ambigua.

---

# 4. Prohibimos las herramientas que los coding models conocen mejor

Esto:

```text
bash
sed
python3 -c
node -e
```

es exactamente lo que un coding model sabe usar extraordinariamente bien.

Y nosotros le decimos:

```text
No.
Aprende mi custom MCP protocol.
```

Eso tiene un coste enorme.

No sólo de UX.

También de **capacidad efectiva del modelo**.

MAI/Luna/Sonnet/Codex han visto millones de ejemplos de:

```bash
rg ...
sed ...
python ...
npm test
mvn ...
cat ...
jq ...
```

pero cero ejemplos pretraining de:

```text
source_edit(expectedHash, writeScope...)
context_read(rootId...)
```

hasta que se lo explicamos.

Estamos convirtiendo modelos fuertes en operadores novatos.

---

# 5. El filesystem sandbox es demasiado estrecho para un build real

El punto definitivo:

```text
npm test
    ↓
TypeScript
    ↓
quiere escribir dist/
    ↓
read-only
```

Esto demuestra que estamos intentando predecir **cada output posible del toolchain**.

Es prácticamente imposible.

Un Maven build puede escribir:

```text
target/
.mvn/
generated-sources/
surefire-reports/
```

Gradle:

```text
build/
.gradle/
```

Next:

```text
.next/
node_modules/.cache/
```

Rust:

```text
target/
```

Android:

```text
build/
.gradle/
.cxx/
```

No deberíamos mantener una enciclopedia de output dirs.

---

# Yo cambiaría la filosofía a esto

# **Broad sandbox, narrow boundaries**

```text
┌──────────────────────────────────────┐
│          WORKER SANDBOX              │
│                                      │
│  workspace: READ + WRITE             │
│                                      │
│  bash        ✓                       │
│  python      ✓                       │
│  node        ✓                       │
│  sed         ✓                       │
│  rg          ✓                       │
│  npm         ✓                       │
│  Maven       ✓                       │
│  Gradle      ✓                       │
│  compilers   ✓                       │
│  tests       ✓                       │
│  build       ✓                       │
│  create dirs ✓                       │
│                                      │
│  HOME: private                       │
│  secrets: absent                     │
│  outside workspace: RO/hidden        │
│  network: disabled/controlled        │
│                                      │
└──────────────────┬───────────────────┘
                   │
             CROSS BOUNDARY
                   │
                   ▼
            CONTROL PLANE
```

Y el Control Plane sólo controla realmente cosas importantes.

---

# Lo dividiría en tres niveles

## GREEN — completamente autónomo

No approvals.

```text
read workspace
search workspace
create/edit/delete workspace source
bash
sed
awk
python
node
javac
mvn test
npm test
npm build
go test
cargo test
formatters
linters
start localhost service
read logs
create build output
temporary files
```

Todo dentro de sandbox.

---

## AMBER — control-plane / auto-review

Puede necesitar política, pero **no preguntarle al usuario normalmente**.

```text
install dependency from known registry
network to allowlisted domains
local Git branch
local Git commit
local daemon
Docker local
access sibling repo explicitly attached
large filesystem operation inside workspace
```

Puedes usar:

```text
deterministic rules
       ↓
Sparse Luna reviewer if uncertain
```

Esto sería tu equivalente a Codex Auto-review.

---

## RED — confirmación/authority fuerte

Estas sí deben seguir siendo estrictas:

```text
read secrets
use credentials
push
force push
create PR
deploy
production DB
external write APIs
filesystem outside workspace
sudo/root
change auth/security policy
send data to arbitrary internet host
destructive host operations
```

Aquí sí:

```text
exact DEC
exact bounds
fresh user authorization
audit trail
```

---

# Especialmente: secrets

Coincido contigo completamente.

Ni siquiera se los daría al worker.

Mejor:

```text
worker
  │
  ├── no ~/.ssh
  ├── no ~/.aws
  ├── no GH_TOKEN
  ├── no API keys
  │
  ▼
credential broker / control plane
```

Si necesita:

```text
GitHub API
```

el Orchestrator hace la acción por él.

OpenAI también recomienda separar las credenciales de aplicación del sandbox y dar al executor sólo una clave restringida con el mínimo permiso necesario. [OpenAI Developers](https://developers.openai.com/api/docs/guides/agents-api/environments/self-hosted?utm_source=chatgpt.com)

Ese es el nivel donde sí vale la pena ser paranoico.

---

# Yo eliminaría `source_edit` como único camino de escritura

Ésta es quizá la propuesta más importante.

Hoy:

```text
model
 ↓
source_edit
 ↓
CAS
 ↓
repo
```

parece seguro, pero obliga al modelo a usar una API especializada para cada cambio.

Yo haría que el worker trabaje en un:

# **Shadow Workspace**

```text
REAL REPO
   │
   ├── baseline snapshot
   │
   ▼
SHADOW WORKSPACE
   │
   ├── fully writable
   ├── bash
   ├── tests
   ├── build
   ├── any normal tooling
   │
   ▼
PATCH
   │
   ▼
ORCHESTRATOR
   │
   ├── inspect scope
   ├── PatchGraph
   ├── Validator
   ├── policy check
   │
   ▼
APPLY TO REAL REPO
```

Eso es muchísimo más natural.

---

# Ahí CAS vuelve a tener sentido

No en cada keystroke.

Sino:

```text
baseline real repo hash
      ↓
worker produces patch in shadow
      ↓
before apply:
real repo still baseline?
      ↓
YES → apply patch
NO  → reconcile/conflict
```

Es decir:

> **optimistic concurrency at commit boundary, not every edit.**

Muchísimo más parecido a cómo funcionan:

- Git;
- IDEs;
- databases;
- CI systems.

---

# Y además simplifica WRITE_SCOPE

Ahora intentas impedir que el worker toque un archivo fuera de scope.

Podemos dejarlo trabajar normalmente en el shadow workspace y después comprobar:

```text
actualChangedFiles
        ⊆
allowedPaths
```

Si no:

```text
PATCH_SCOPE_VIOLATION
```

No aplicar.

Esto es un principio muy potente:

# Precondition less, verify postconditions more

Para cosas reversibles dentro de un sandbox.

---

# Ejemplo del run con esta filosofía

La sesión que acabas de mostrar habría sido:

```text
spawn worker
     ↓
sandbox workspace writable
     ↓
rg
cat
sed
node
python
npm test
     ↓
edits
     ↓
npm test
     ↓
patch produced
     ↓
Validator
```

No:

```text
context_read absolute path fail
↓
circuit
↓
continue
↓
bash denied
sed denied
node denied
python denied
code_search 200 denied
↓
circuit
↓
continue
↓
npm test
↓
dist read-only
↓
partial handoff
```

La diferencia es enorme.

---

# Tool APIs también deberían ser tolerantes

Incluso manteniendo MCP tools, aplicaría estas reglas:

| Situación | Ahora | Propuesto |
|---|---|---|
| absolute path dentro del root | error | normalize |
| maxResults=200, max=100 | error | clamp=100 |
| path opcional inexistente | error | empty/not-found result |
| unknown search mode seguro | error | auto |
| malformed output schema | turn fails | one repair attempt |
| tool unavailable | run fails | model-readable error |
| safe alias | error | canonicalize |
| duplicate harmless request | failure | idempotent/reuse |

Esto reduce radicalmente la cantidad de errores que el modelo tiene que resolver.

---

# Y cambiaría el circuit breaker

Actualmente muchas cosas terminan convertidas en:

```text
tool failure
```

y luego:

```text
same fingerprint
→ circuit open
```

Pero hay que distinguir:

```text
MODEL_ARGUMENT_ERROR
POLICY_DENIAL
TOOL_INFRA_FAILURE
PRODUCT_COMMAND_FAILURE
```

Sólo:

```text
TOOL_INFRA_FAILURE
```

debería abrir el circuit automáticamente.

Un:

```text
maxResults=200
```

jamás debería contar hacia infra health.

Ni:

```text
absolute path but safely canonicalizable
```

Ni:

```text
unknown operation
```

Esos son errores del protocolo/modelo.

---

# Y el CLAIM_CONFIDENCE guard debe moverse al boundary de salida

Que Scout haya investigado bien y después escriba mal:

```text
CLAIMS_JSON
```

no debería borrar su trabajo.

Actualmente ocurrió exactamente eso. Texto pegado

Mejor:

```text
Scout internal result
      ↓
claim extraction
      ↓
malformed
      ↓
attempt deterministic repair
      ↓
if still malformed:
  mark epistemic metadata unavailable
```

y preservas:

```text
EVID
files
symbols
findings
```

Sólo bloquearía:

> presentar una root cause al usuario como confirmada

si no tiene evidencia.

No bloquearía búsqueda.

---

# Qué restricciones de V6 mantendría

No estoy proponiendo tirar todo.

Mantendría muy firmemente:

### Mantener

```text
private HOME
secret isolation
network default-off
external filesystem isolation
turnToken
requirementVersion
fresh DEC
Git remote authorization
deploy authorization
scope/user authority
tool telemetry
failure artifacts
PatchGraph
claim confidence at final boundaries
completion verification
premium budgets
```

Son muy buenas.

---

# Qué relajaría

### Relajar/eliminar

```text
source_edit-only mutation
per-file writable mounts
bash deny
sed deny
python -c deny
node -e deny
build output dir enumeration
exact relative-path requirement
hard failures for safely clampable args
claim-schema killing Scout
tool-argument errors counting as infra
validator read/write protocol micromanagement
```

---

# Qué movería de worker a sandbox

Ahora mucha seguridad vive en:

```text
MCP TypeScript checks
```

Movería a:

```text
OS sandbox / container
```

todo lo posible.

Porque:

```text
bash
  ↓
python
  ↓
subprocess
  ↓
node
```

siguen todos en el mismo sandbox.

Codex enfatiza precisamente que las restricciones deben propagarse por todo el árbol de procesos. [OpenAI](https://openai.com/index/building-codex-windows-sandbox/?utm_source=chatgpt.com)

Eso es mucho más robusto que intentar adivinar qué ejecutable puede lanzar cuál.

---

# Y haría una segunda capa: Auto Reviewer

Aquí tu Sparse Luna tiene un uso espectacular.

Cuando el worker quiere cruzar AMBER:

```text
install package
network domain
local Docker
unusual filesystem action
```

podríamos hacer:

```text
boundary request
      ↓
deterministic rules
      ↓
clear?
 ┌────┴────┐
 yes       uncertain
 │             │
 allow      Luna Auto Reviewer
               │
          allow / deny
```

Sin usuario.

Sólo RED llega a ti.

Sería muy parecido a la filosofía que OpenAI describe con Auto-review. [OpenAI Alignment](https://alignment.openai.com/auto-review?utm_source=chatgpt.com)

---

# Incluso OpenAI Agents SDK recomienda no matar todo por defecto

Sus tool guardrails pueden simplemente:

```text
reject_content
```

enviar un error al modelo y continuar, en vez de lanzar una excepción fatal. [OpenAI GitHub Pages](https://openai.github.io/openai-agents-python/ref/tool_guardrails/?utm_source=chatgpt.com)

Eso debería inspirar tu protocolo:

```text
safe/recoverable violation
→ TOOL_RESULT {
    ok:false,
    reason,
    correctedSuggestion
  }
```

no:

```text
throw
→ session dead
```

---

# Qué haría con tus roles

## Scout

```text
full read
full search
git read
bash read-only commands
NO source write
NO external network
```

Muy parecido a Explore de Claude Code, que es deliberadamente read-only. [WebFiddle](https://webfiddle.net/cats-d8c4vu/code.claude.com/docs/en/sub-agents?utm_source=chatgpt.com)

---

## Validator

```text
full read
shell
tests
builds
local servers
NO source write
NO remote Git
```

---

## Implementation

```text
full read/write in shadow workspace
full shell
tests/build
localhost
no host secrets
no outside filesystem
network none by default
```

---

## Planner/Critic/Advisor

```text
artifacts
search/read
no source writes
```

---

# Esto es más parecido a Claude

Claude recomienda limitar tools **por rol**:

```text
reviewer
→ no writes

researcher
→ Read/Grep/Glob/Bash

implementation
→ broader tools
```

No limitar cada combinación de argumentos de cada tool. [WebFiddle](https://webfiddle.net/cats-d8c4vu/code.claude.com/docs/en/sub-agents?utm_source=chatgpt.com)

Eso me parece un excelente modelo para tu MCP.

---

# Y reduce muchísimo la cantidad de código

Paradójicamente V6 puede terminar siendo **más segura** eliminando checks.

Porque tienes menos combinaciones:

### Hoy

```text
command policy
write scope
source-edit CAS
output dirs
cache mounts
program aliases
bash wrappers
path schema
tool-specific argument rules
...
```

### Nuevo

```text
sandbox filesystem boundary
sandbox network boundary
role capability set
secrets broker
boundary authorization
postcondition validator
```

Mucho más fácil de razonar y testear.

---

# Mi propuesta de V6.1 sería

## **Agent-Native Sandbox Model**

### P0 — Shadow Workspace

```text
per-worker writable workspace
real repo protected
post-run diff
CAS apply
```

### P0 — Full local toolchain

```text
bash
python
node
sed
awk
jq
rg
npm
mvn
gradle
go
cargo
```

dentro del sandbox.

### P0 — Boundary policy

```text
GREEN
AMBER
RED
```

### P0 — Secrets broker

Nunca exponer secrets al worker salvo capability específica.

### P0 — Recoverable tool errors

```text
reject + feedback
not throw + kill
```

### P1 — Safe argument normalization

```text
absolute → relative
200 → clamp 100
aliases → canonical
missing optional → empty
```

### P1 — Auto Reviewer

Luna decide AMBER ambiguo.

### P1 — Guardrails at output boundary

Claims, completion, publication.

---

# Lo resumiría con una regla

> **Dentro del sandbox, confía en el agente.  
> En los límites del sandbox, confía en el control plane.**

Creo que ésa debería ser la nueva filosofía.

Ahora mismo el MCP intenta no confiar en el agente **ni siquiera dentro de un entorno que ya controlamos**, y eso te está costando muchísima autonomía.

---

# ¿Estamos perdiendo seguridad?

No necesariamente.

Incluso creo que puede mejorar.

Porque puedes concentrar la seguridad en cinco invariantes que sí puedes demostrar:

```text
1. Worker cannot read secrets.
2. Worker cannot write outside shadow workspace.
3. Worker cannot access network unless granted.
4. Worker cannot publish externally without authorization.
5. Worker patch cannot reach real repo unless postconditions pass.
```

Eso es mucho más verificable que:

```text
¿hemos bloqueado todas las variantes posibles
de bash/node/python/sed que podrían hacer algo malo?
```

Nunca vas a ganar esa batalla.

---

# Mi lectura de este run

Esta sesión no demuestra que:

> MAI/Luna no sirven.

Ni que:

> los subagentes son malos.

Demuestra que:

> **el sandbox actual no está diseñado para cómo realmente trabajan los coding agents.**

Y el dato más convincente es que el worker no llegó siquiera a la implementación: estuvo peleándose con el harness hasta que consiguió `npm test`, y entonces el propio sandbox volvió a bloquear el output de TypeScript. Texto pegado

Eso es exactamente el punto donde yo **dejaría de añadir excepciones individuales**.

No arreglaría:

```text
allow bash
allow sed
allow node
allow python
allow dist/
...
```

uno por uno.

Cambiaría el modelo.

**Sandbox amplio por dentro; boundaries pequeños y duros por fuera.**

Y creo que, después de todo el hardening que ya hiciste en V5/V6, ahora sí tienes los componentes necesarios para hacerlo sin volver al laissez-faire de V4.4.
