Sí. Revisé el **HEAD real `6af08c337fdd951567596a34a2b54e9698b7e2fd` de PR #20**, el delta contra `d1d8543`, `docs/v6.0.1.md`, `ref/notas_v6.0.1.md`, los módulos modificados y el CI.

La impresión es bastante buena: **V6.0.1 cierra correctamente casi todos los findings de la review anterior**. Ya no veo el tipo de problemas estructurales que tenía la primera V6. Los hallazgos nuevos son bastante más específicos.

El HEAD tiene **CI #625 verde**; el job ejecutó `npm test` con toda la cadena de regresiones. PR #20 sigue correctamente apilada sobre `feat/v5.0.2-implementation` porque #19 continúa abierta.

## Resultado de la review anterior

| Finding anterior | V6.0.1 |
|---|---|
| classifier CSV/JSON ambiguo | ✅ corregido |
| 1.6.0 vs 1.5.2 | ✅ corregido → 1.6.1 |
| dos design drivers | ✅ corregido |
| manifests decorativos | ✅ motor genérico |
| `confidence=1` falso | ✅ scores reales |
| `mode=off` ocultaba built-ins | ✅ corregido |
| policy-limit fingía blocker | ✅ `EXECUTION_POLICY_LIMIT` |
| static debug demasiado permisivo | ✅ endurecido |
| promotion reemplazaba skills | ✅ acumulativo |
| custom body sin budget | ✅ materializador común |
| custom ID collisions | ✅ bloqueadas |
| systematic-debugging no-op | ✅ eliminado + alias |
| context masking débil | ✅ progresivo |
| visual diff sólo RMSE | ✅ diagnósticos perceptuales |
| version del installer/CLI | ✅ unificada |

Es decir: **la implementación responde directamente a la review**, no sólo a nivel documental.

---

# Lo que quedó especialmente bien

## 1. El classifier está mucho mejor

La nueva precedencia:

```text
engineering intent
      >
artifact words
```

corrige precisamente:

```text
"split orders.csv"
→ ARTIFACT_TRANSFORM

"split the JSON parser into functions"
→ REPO_ENGINEERING
```

y además distingue:

```text
"No necesito un proyecto nuevo; corrige el endpoint"
→ REPO_ENGINEERING
```

de:

```text
"No necesito repo ni proyecto; separa este CSV"
→ ADHOC_UTILITY
```

Eso era el comportamiento que buscábamos.

---

# 2. Release identity quedó bien resuelta

Ahora:

```text
package.json       1.6.1
MCP banner         1.6.1
CLI                1.6.1
install.sh         package.json → 1.6.1
doctor             package.json → 1.6.1
BUILD_INFO         1.6.1
README             V6.0.1
```

Muchísimo mejor que mantener versiones duplicadas como literals.

`src/version.ts`:

```ts
PACKAGE_VERSION = package.json.version
```

es una solución sencilla y correcta.

---

# 3. El design driver único ya sí es realmente único

El cambio es bueno.

Ahora:

```text
explicit user direction
        >
visual reference
        >
repo DESIGN_PROFILE
        >
generic design driver
```

y entre los drivers genéricos sólo queda uno:

```text
openai-frontend
OR
taste
OR
gpt-taste
```

Además el comportamiento por defecto me parece razonable:

```text
new landing
→ openai-frontend

premium/editorial landing
→ taste

explicit gpt-taste
→ gpt-taste
```

Esto elimina el “style soup” de la versión anterior.

---

# 4. El registry ahora sí empieza a ser declarativo

Este cambio me gusta bastante.

Añadiste:

```text
matchCapabilityTriggers()
```

para:

```text
intent
fileGlobs
frameworks
languages
signals
```

y el fixture:

```text
quarkus-jpa.json
```

demuestra que una capability nueva puede entrar al catálogo y activarse sin modificar `capability-router.ts`.

Ese era precisamente el objetivo del registry.

El router todavía conserva policies hardcoded donde **sí conviene**:

```text
design-driver exclusivity
TDD constraints
debug gate
creative UI policy
```

Eso me parece correcto. No intentaría volver absolutamente todo “data-driven”.

---

# 5. Confidence ahora tiene significado

Mucho mejor esto:

```text
weak intent             .55
strong phrase           .70
path/framework          .70
signal/multiple dims    .85
intent+framework+path   .95
explicit               1.00
```

junto con:

```text
medium/large
→ auto only >= .80
```

Esto evita cargar un skill enorme porque apareció una palabra casual.

---

# 6. El debugging está notablemente mejor

La separación:

```text
EXECUTION_POLICY_LIMIT
```

frente a:

```text
BLOCKER_PACK
```

es conceptualmente correcta.

Además, cuando no se pueden ejecutar tests/build:

```text
PROCESS_RESULT requirement waived
```

pero **no** se eliminan:

```text
SOURCE_INSPECTION
recent Git inspection
single hypothesis
bounded test/argument
```

Éste es exactamente el equilibrio que queríamos.

---

# 7. Skill Workbench mejoró mucho

Ahora:

```text
promote A
↓
profile [A]

promote B
↓
profile [A,B]
```

y mantienes:

- owner;
- requirementVersion;
- decisionId;
- repo;
- revision;
- prior profile;
- disabled.

La serialización por repo también evita dos promociones concurrentes pisándose.

Bien hecho.

---

# 8. Body materialization quedó mucho más consistente

Ahora upstream y custom pasan por:

```text
materializeCapabilityBody()
```

y eso da:

```text
small body
→ inline

large body
→ preview
+ ART handle
```

en lugar de permitir que una custom skill de 12k caracteres se coma el stable prefix.

Esta corrección va directamente en la dirección de ahorro de tokens que buscábamos.

---

# 9. ContextBudgetManager progresivo es una mejora real

Ahora no siempre tienes resumen de 600 chars.

```text
<100% budget
→ inline / summary

>=100%
→ 600

>=125%
→ 200

>=150%
→ handle only
```

Esto sí empieza a parecer **context pressure management**, no sólo truncation.

Además conservar:

```text
sha256
sourceHash
exitCode
timedOut
evidenceArtifactId
```

incluso cuando se mascara el contenido es una muy buena decisión.

---

# Pero encontré dos P1 que sí corregiría

## P1 — Los `phases` declarativos todavía NO llegan al routing real de workers

Éste es probablemente el bug más claro que queda.

`routeCapabilities()` ya soporta correctamente:

```ts
input.phase
```

y el matcher hace:

```ts
allowed =
  role matches
  &&
  phase matches
```

El smoke incluso prueba:

```text
phase=planning
```

para el manifest dinámico.

El problema es que `adaptiveContext()` —el camino que realmente usa un worker— llama:

```ts
routeCapabilities({
    intent,
    role,
    executionMode,
    files,
    frameworks,
    ...
})
```

pero **no pasa `phase`**.

Por tanto:

```text
manifest.phases
```

se ignora en las sesiones reales.

---

## Caso concreto

`brainstorming.json` dice:

```json
{
  "roles": [
    "implementation",
    "planner",
    "scout"
  ],
  "phases": [
    "planning"
  ]
}
```

Pero una implementation task:

```text
goal = "greenfield unspecified behavior"
role = implementation
```

puede obtener:

```text
brainstorming
```

porque:

```text
phase = undefined
```

y `allowed()` no filtra.

Así que algo que declarativamente significa:

> sólo planning

puede entrar al **implementation prompt**.

Eso contradice justamente:

> phase-specific capability routing.

### Solución

Yo estandarizaría las phases:

```ts
type CapabilityPhase =
  | "discovery"
  | "planning"
  | "implementation"
  | "validation"
  | "documentation"
  | "supervision";
```

y haría:

```text
adaptiveContext(
  workspace,
  task,
  role,
  files,
  explicit,
  maxChars,
  phase
)
```

Con mapping:

```text
scout       → discovery
planner     → planning
implementation → implementation
validator   → validation
reviewer    → validation
writer      → documentation
critic      → supervision
advisor     → supervision
```

### Regression

```text
greenfield + implementation
→ NO brainstorming

greenfield + planner/planning
→ brainstorming

same manifest, wrong phase
→ skipped: phase mismatch
```

Este es **P1 antes del merge**, porque afecta la promesa central de V6.

---

# P1 — Una custom skill evaluada para Implementation puede activarse después en Validator/Reviewer

Éste es más sutil.

`skillBenchmark()` sí compara:

```text
role
model
profile
source
policy
task
```

entre WITH/WITHOUT.

Muy bien.

Pero después de promover la capability, el `SKILL_PROFILE` guarda:

```text
id
kind
body
triggers
owner
requirementVersion
decision
```

pero no:

```text
approvedRoles
```

Y `workspaceCapabilities()` hace:

```ts
if (![
  "implementation",
  "validator",
  "reviewer"
].includes(role))
    return [];
```

pero una vez dentro **no filtra cada capability por el rol en el que fue evaluada**.

Por tanto:

```text
skill A
benchmarked only as implementation
       ↓
promoted
       ↓
goal matches trigger
       ↓
validator also receives skill A
```

aunque jamás se evaluó como Validator skill.

Eso es especialmente importante porque un prompt pensado para implementar podría decir:

> modifica X / aplica Y

dentro de un Validator read-only.

Las tools impedirán la mutación, pero tendrás:

- prompt conflict;
- tokens desperdiciados;
- peor validación.

---

## Solución

Persistir en benchmark:

```json
{
  "evaluatedRoles": [
    "implementation"
  ],
  "evaluatedModels": [...],
  "evaluatedProfiles": [...]
}
```

Y en promotion:

```json
{
  "approvedRoles": [
    "implementation"
  ]
}
```

Entonces:

```ts
workspaceCapabilities(..., role)
```

sólo devuelve:

```text
approvedRoles.includes(role)
```

No necesariamente restringiría por **modelo** todavía; sí lo registraría para telemetry.

Pero **role sí debería ser hard scope**.

### Regression

```text
candidate evaluated:
implementation only

after promotion:
workspaceCapabilities(task,"implementation")
→ [candidate]

workspaceCapabilities(task,"validator")
→ []

workspaceCapabilities(task,"reviewer")
→ []
```

Hasta que esos roles tengan sus propios trials.

Éste también lo pondría como **P1 pre-merge**.

---

# Hay además un riesgo práctico importante para UI

No es todavía un bug demostrado porque, correctamente, documentaste:

> no browser real / no paid model.

Pero debería ser el **primer test real de V6**.

`openai-frontend` ahora es el driver default.

El upstream que vendorizaste dice explícitamente:

```text
Use Image Gen before coding
```

y:

```text
final handoff blocked until Browser + view_image comparison
```

Pero un implementation worker del Orchestrator no dispone actualmente de:

```text
Image Gen
Browser
view_image
```

como worker tools.

Tu adapter añade:

```text
Browser/vision unavailable
→ DEFERRED_VISUAL
```

pero no veo una declaración igual de explícita para **Image Gen**, y el upstream dice que su Core Standard:

> outranks everything else.

`PATCHES.md` sí explica correctamente que ImageGen/Browser dependen de disponibilidad, pero ese archivo **no se inyecta como instrucciones**.

---

## Riesgo

Primer workload real:

```text
"crea una landing page"
```

→ `openai-frontend`

El modelo puede interpretar:

> debo usar Image Gen antes de escribir código.

Pero no tiene Image Gen.

Y puede:

- intentar una tool inexistente;
- bloquearse;
- pedirle acción al usuario;
- o ignorar arbitrariamente el upstream.

---

## Antes de considerar el UI path production-ready

Añadiría un adapter explícito de runtime:

```text
RUNTIME CAPABILITY CONTRACT

imageGenAvailable: false
browserAvailable: false
visionAvailable: true/false

Runtime availability overrides capability-body instructions
that depend on unavailable tools.

If Image Gen is unavailable:
- do not request installation;
- do not invent generated assets;
- use current explicit design / DESIGN_PROFILE / visual reference;
- continue bounded implementation where possible.

If Browser/render evidence is unavailable:
- implement normally;
- mark visual verification DEFERRED_VISUAL;
- never claim fidelity.
```

Ese adapter debe aparecer **después del upstream body y con autoridad explícita de runtime**.

Otra alternativa es:

```text
openai-frontend
auto-select only when required visual facilities exist
```

pero creo que sería demasiado restrictivo; muchas de sus reglas siguen siendo útiles sin ImageGen.

No bloquearía el merge por esto si mantienes V6 como experimental, pero sí lo marcaría como **P1 antes de declarar UI fully validated**.

---

# P2 — `resource` custom todavía se comporta como overlay parcial

El patch arregló el tamaño, pero queda una inconsistencia semántica.

Para custom capabilities haces:

```ts
kind =
  workflow ? workflows :
  resource ? resources :
  overlays
```

correctamente.

Pero después:

```ts
for (const c of custom)
    if (c.body)
        appendBody(...)
```

sin distinguir `resource`.

Entonces una capability:

```text
kind=resource
```

también inyecta un preview en el prompt.

En cambio los resources built-in, por ejemplo:

```text
design-profile
theme-factory
```

no se inyectan automáticamente como body.

Eso rompe un poco la idea:

```text
resource
→ available on demand
```

---

## Yo lo dejaría así

```text
overlay
workflow
→ prompt materialization

resource
→ metadata/pointer only
→ capability_resource on demand
```

Para resource puedes poner en el stable prefix sólo:

```text
AVAILABLE RESOURCE:
fixture-resource → ART-...
```

no 1800 caracteres del cuerpo.

Eso ahorrará todavía más tokens.

P2, no blocker.

---

# P2 — Context health puede dejar de detectar low-ROI demasiado pronto

`ContextBudgetManager` mantiene:

```ts
progress++
```

cuando:

```text
PROCESS_RESULT exists
```

aunque sea un proceso que falla.

También:

```text
source_edit
→ progress++
```

`health()` dice:

```text
tokens >= 30000
AND !progress
→ low-roi
```

El problema es que `progress` es **acumulativo durante toda la sesión**.

Una vez que hubo:

```text
1 process
```

o:

```text
1 edit
```

el valor queda >0.

Entonces 40 minutos después:

```text
100k tokens
0 progreso nuevo
```

ya no puede producir:

```text
low-roi
```

porque hubo progreso alguna vez.

Además:

```text
resetAfterCompaction()
```

limpia observations/reads/history, pero no `progress`.

---

## No es grave porque

Tu supervisor todavía tiene el `contextRoi()` durable basado en:

```text
criteriaClosedInWindow
changedBlobCountDelta
newEvidenceDelta
newDecisionDelta
```

que es mucho más fiable.

Así que esto afecta principalmente:

```text
CONTEXT_HEALTH telemetry
```

no el repair/routing principal.

Pero lo corregiría con:

```text
progressSinceLastHealthCheck
```

o:

```text
progressEpoch
```

y reset después de:

- health sample;
- compaction;
- turn boundary.

P2.

---

# P2 — El generic trigger engine todavía no entiende negaciones

Ahora es declarativo y scoreado, lo cual es mucho mejor.

Pero:

```text
"this is not a performance issue"
```

contiene:

```text
performance
```

y el overlay `performance` es small:

```text
threshold = .55
```

por lo que puede cargarse.

También:

```text
"do not touch auth"
```

puede activar:

```text
security-owasp
```

Eso no concede permisos ni rompe seguridad.

Pero sí añade:

```text
context cost
specialist bias
```

que V6 precisamente intenta evitar.

Una futura mejora sencilla:

```json
"triggers": {
  "intents": [...],
  "negativeIntents": [...]
}
```

o hacer `phraseMatches` negation-aware en una ventana corta:

```text
not/no/without/do not
within N tokens before trigger
```

P2.

---

# P2 — `smoke:authz` sigue fuera del CI real

Confirmé `.github/workflows/ci.yml`.

El único step de regresiones ejecuta:

```bash
npm test
```

Y en `package.json`:

```text
smoke:authz
```

sigue siendo un script independiente; **no forma parte de `npm test`**.

Tú lo ejecutaste localmente y pasó, lo cual está documentado.

Pero un PR futuro podría romper authorization y seguir teniendo CI verde.

Considerando que ya tienes:

- Git exact auth;
- network auth;
- Advisor auth;
- Skill Workbench promotion;
- scope auth;

yo lo haría obligatorio:

```yaml
- run: npm test
- run: npm run smoke:authz
```

o incluirlo al final de `npm test`.

Éste es un cambio pequeño y con muy buen ROI.

---

# Dos detalles menores de documentación

`doctor` todavía dice:

```text
CodeGraph not found.
Workers will fall back to grep/view.
```

Pero en V6:

```text
native grep/view
```

ya no es la arquitectura.

La descripción correcta sería aproximadamente:

```text
CodeGraph unavailable:
text and AST code_search remain available;
graph relationship queries will be unavailable.
```

Y en `install.sh` todavía hay comentarios/mensajes históricos como:

```text
V4.5.3.1 is rediscovered
```

No rompe nada, pero después del esfuerzo que hiciste con version identity, yo limpiaría esos textos.

P3.

---

# Algo que NO tocaría

## Generic trigger confidence

La estrategia general me parece correcta.

No intentaría meter un LLM classifier ahora.

```text
manifest triggers
+
hard policies
+
confidence threshold
```

es mucho más barato y auditable.

---

## Context authority overruns

También estoy de acuerdo con esta decisión:

```text
mandatory task authority
> context budget
```

Si:

```text
TASK/DEC/PLAN
```

excede su 15%, no deberías truncarlo para “respetar el presupuesto”.

Reportar:

```text
categoryOverruns
```

es lo correcto.

---

## SSIM/histogram

Me gusta que sigas usando:

```text
RMSE
```

como PASS/FAIL determinista y:

```text
SSIM
histogram intersection
```

sólo como diagnóstico.

No intentaría crear un fuzzy visual pass todavía.

---

# Estado actualizado de V6

Yo lo evaluaría así:

| Área | V6 inicial | V6.0.1 |
|---|---:|---:|
| Capability architecture | 9.4 | **9.5** |
| Search | 9.6 | **9.6** |
| Debugging | 9.2 | **9.5** |
| Context engineering | 9.0 | **9.3** |
| Design routing | 8.4 | **9.3** |
| Registry extensibility | 7.8 | **9.1** |
| Workbench | 8.4 | **9.0** |
| Supply chain | 9.5 | **9.5** |
| Visual foundation | 8.8 | **9.0** |
| Release hygiene | 6.5 | **9.7** |
| Phase isolation | ~8 | **8** ← pendiente |
| Runtime UI compatibility | ? | **sin validar aún** |

Globalmente:

> **V6.0.1 está alrededor de 9.3/10 como arquitectura experimental.**

Eso es un salto importante frente al primer V6.

---

# Qué considero pre-merge

Yo arreglaría tres cosas antes de integrar #20:

1. **Propagar/enforce `phase` en `adaptiveContext`.**
2. **Scope por rol de custom skills promovidas.**
3. **Meter `smoke:authz` en CI.**

Son cambios pequeños y cierran invariantes reales.

Después:

```text
merge #19
↓
retarget #20 → master
↓
sync/rebase según método de merge
↓
CI completo nuevamente
↓
merge #20
```

El procedimiento que ya documentaste en `docs/v6.0.1.md` es correcto.

---

# Qué dejaría para V6.0.2 o benchmark

No frenaría el merge por:

- resource custom on-demand semantics;
- windowed context-health progress;
- negation-aware triggers;
- doctor wording;
- perceptual visual metrics adicionales.

Y el **primer workload real después de estos tres fixes debería ser UI**, precisamente porque es donde todavía tenemos el mayor gap entre tests y runtime real:

```text
Next.js project
+
new landing/dashboard
+
real MAI/Luna
+
openai-frontend
+
React rules
+
Validator web guidelines
```

Ahí mediría especialmente:

```text
selected capabilities
body chars actually injected
stablePrefixHash reuse
cacheReadShare
input tokens
AI credits
time to first edit
repairs
false triggers
DEFERRED_VISUAL
```

Después haría:

```text
Quarkus bug
→ DEBUG_PACK + AST search

ZombieBox bug
→ DEBUG_PACK + graph + Critic
```

Eso nos dará por primera vez evidencia de si **V6 no sólo está mejor diseñada, sino que realmente consigue que MAI/Luna trabajen con menos contexto y menos intentos**.
