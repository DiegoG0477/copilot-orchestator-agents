Sí. Hice la review de las **dos PR actuales**, no sólo de la descripción:

```text
PR #19 — V5.0.2
base: master
head: 7336f40b97185ed32b9bc984c50c6adac3d42d11
36 archivos
+1380 / -154
CI #621 ✅

PR #20 — V6
base: feat/v5.0.2-implementation
head: d1d8543ad420fcb3924d312fccb93b4246cf7752
170 archivos
+13976 / -40
CI #623 ✅
```

Mi conclusión general es buena: **V5.0.2 quedó mucho más sólida de lo que era la primera especificación, y V6 ya es realmente una plataforma de capabilities, no una colección de prompts.** Pero encontré varios puntos que sí corregiría antes de mergear definitivamente, especialmente en V6.

# Resumen

| PR | Estado que le daría |
|---|---|
| **#19 V5.0.2** | **Casi merge-ready; ~9.3/10** |
| **#20 V6** | **Arquitectura muy prometedora; ~8.8–9/10, pero necesita un alpha.1 pequeño** |

No encontré nada comparable a los problemas graves de V4.5.x de runaway premium, Git arbitrario o workers sin boundaries.

Los problemas actuales son mucho más finos: **clasificación, autoridad entre capabilities, coherencia del registry y versionado de release**.

---

# PR #19 — V5.0.2

## Lo que quedó especialmente bien

El viejo problema:

```text
CSV
↓
project_context
↓
sprint
↓
Scout
↓
git init (!)
```

sí está realmente cubierto ahora.

El nuevo flujo es:

```text
execution_mode
      ↓
ARTIFACT_TRANSFORM / ADHOC_UTILITY
      ↓
utility_run
      ↓
utility_validate
```

y el smoke comprueba explícitamente:

```text
no .git
no sprint
no task
no worker
no planner
```

Además el CSV fast-path no usa modelo, lo cual me gusta muchísimo:

```text
csvSplit
→ parser RFC4180
→ groups
→ CAS publication
→ validation
→ 0 AI credits
```

Ese cambio por sí solo elimina una clase entera de `orchestrationTax`.

También considero acertados:

- `USER_ACTION_REQUIRED`;
- `BLOCKER_PACK`;
- Claim Confidence;
- Requirement Items;
- deferral authority;
- automatic cheap rollover;
- Validator > historical Scout;
- GITOP receipts;
- Authorization Bundle;
- timeout vs validation vs infrastructure;
- circuit breaker por fingerprint;
- Planner completion reserve.

V5.0.2 resuelve bastante fielmente lo que habíamos diseñado.

---

# P1 — `classifyExecution()` todavía puede mandar ingeniería real al fast-path utility

Éste es el principal finding de #19.

La clasificación actual contiene algo equivalente a:

```ts
if (
  /\b(csv|json|pdf|txt|archive|zip)\b/.test(text)
  &&
  /separa|convert|transform|split|merge|extract|.../.test(text)
)
    ARTIFACT_TRANSFORM
```

Esto puede clasificar incorrectamente:

> `split the JSON parser into smaller functions`

porque contiene:

```text
JSON
split
```

aunque claramente es una tarea de código.

También la negación de repo incluye:

```text
proyecto
```

de una forma que puede interpretar:

> “No necesito un proyecto nuevo, sólo corrige el endpoint existente”

como:

```text
repoRequired=false
→ ADHOC_UTILITY
```

cuando realmente quiere editar un repo existente.

### Haría precedencia de intención de ingeniería

Antes de artifact transform:

```text
engineeringSignals =
  function
  class
  endpoint
  service
  repository
  refactor
  implementation
  source
  test
  migration
  package
  module
  bug
  compiler
  stacktrace
```

Entonces:

```text
engineering signal + artifact word
→ REPO_ENGINEERING

artifact as input/output object
→ ARTIFACT_TRANSFORM
```

Mejor aún, diferenciar:

```text
"split orders.csv"
```

de:

```text
"split the CSV parser function"
```

---

## Regression que añadiría

```text
"Split orders.csv by customer"
→ ARTIFACT_TRANSFORM

"Split the JSON parser into smaller functions"
→ REPO_ENGINEERING

"No necesito un proyecto nuevo; corrige el endpoint actual"
→ REPO_ENGINEERING

"No necesito repo ni proyecto, separa este CSV"
→ ADHOC_UTILITY
```

No bloquearía toda la arquitectura por esto, pero sí lo arreglaría antes de merge.

---

# P1 — V5.0.2 sigue reportándose como 1.5.2 / V5-alpha

El HEAD de #19 todavía tiene:

```json
"version": "1.5.2"
```

y el instalador:

```text
VERSION="1.5.2"
Installing Copilot Orchestrator V5-alpha
```

Pero esta release se está llamando:

```text
V5.0.2
```

Eso vuelve a crear ambigüedad operativa.

Tus propias notas dependen mucho de poder decir:

> estaba ejecutando exactamente X versión.

Yo pondría:

```text
V5.0.2 → package 1.5.3
```

o el número que prefieras, pero **distinto de alpha.2 / V5.0.1**.

Si #19 sólo fuera una rama intermedia nunca distribuida y V6 reemplazara inmediatamente todo, sería menos importante; pero como PR/release V5.0.2, sí lo corregiría.

---

# Sobre #19: merge recommendation

Con esos dos ajustes:

```text
execution classifier
version identity
```

**yo mergearía PR #19.**

La parte de runtime/autonomía está bastante sólida.

---

# PR #20 — V6

Aquí el trabajo es impresionante en alcance.

Ya tienes de verdad:

```text
Capability Registry
Capability Router
code_search
DEBUG_PACK
Completion Claim Guard
ContextBudgetManager
PromptFrame
DESIGN_PROFILE
Visual Spec
Visual Compare
Skill Workbench
Vendor pinning
React rule subsets
Taste
Frontend quality
Web guidelines
workspace skill profiles
```

Y varias decisiones están especialmente bien.

---

# V6 acierto #1: body loading después del routing

Esto quedó exactamente como queríamos.

Primero:

```text
metadata
↓
routeCapabilities()
↓
selected IDs
↓
body loading
```

No:

```text
load 20 skill bodies
↓
ask model what matters
```

Eso es fundamental.

El benchmark también confirma:

```text
32 / 32 routing fixtures
0 model calls
```

Aunque sigue siendo un fixture controlado, la arquitectura es correcta.

---

# V6 acierto #2: `code_search`

Me parece uno de los mejores componentes nuevos.

El routing:

```text
text
→ rg

structural
→ AST

semantic relationship
→ CodeGraph
```

es justamente lo que faltaba entre:

```text
repo_read
```

y:

```text
CodeGraph
```

Además:

- staging privado;
- bounded files;
- 32 MiB aggregate;
- 10 s;
- symlinks denegados;
- protected metadata;
- artifactization de resultados grandes;
- Java AST pinneado;
- no index creation.

Ésta sí puede acabar siendo una mejora del nivel de CodeGraph.

No cambiaría el diseño general.

---

# V6 acierto #3: DEBUG_PACK

El diseño es bastante robusto:

```text
OBSERVE
REPRODUCE
ISOLATE
HYPOTHESIS
FIX
VERIFY
ARCHITECTURE_REVIEW
```

Y especialmente:

```text
same source fix
↓
failed verification
↓
attempt +1

3 failed fixes
↓
no fourth blind patch
↓
Critic / architecture review
```

Eso es exactamente lo que necesitábamos después de ZombieBox.

La integración con:

```text
PROCESS_RESULT
sourceHash
recent Git evidence
bounded hypothesis
```

es bastante mejor que una simple skill de debugging.

---

# P0 operativo — PR #20 todavía apunta a la rama de #19

Ahora mismo:

```text
PR #20
base = feat/v5.0.2-implementation
```

Eso está bien **mientras #19 siga abierto**.

Pero cuando merges #19:

### antes de mergear #20

debes retarget:

```text
feat/v5.0.2-implementation
        ↓
master
```

y volver a ejecutar CI.

Si simplemente haces merge de #20 con esa base, estarías mergeando V6 hacia la branch de V5.0.2, no hacia `master`.

Éste es un requisito operativo de la stack.

---

# P0/P1 — V6 tiene version skew real

Éste sí lo considero blocker antes del merge.

`package.json`:

```text
1.6.0
```

MCP:

```text
copilot-workers MCP v1.6.0 ready
```

pero:

`install.sh`:

```text
VERSION="1.5.2"
Installing Copilot Orchestrator V5-alpha
```

y `bin/orchestrator-cli.mjs`:

```text
copilot-orchestrator 1.5.2
```

El README además todavía empieza:

```text
# Copilot Orchestrator V5-alpha.2
```

aunque inmediatamente después tenga:

```text
## V6 / 1.6.0
```

Esto debe alinearse:

```text
package.json      1.6.0
MCP banner        1.6.0
CLI               1.6.0
install.sh        1.6.0
doctor            1.6.0
README title      V6
```

Esto ya nos ha causado debugging innecesario antes. No lo dejaría entrar otra vez.

---

# P1 — ahora mismo hay DOS design drivers en landing pages

Éste es el principal finding arquitectónico de V6.

Para:

```text
create new landing page
```

el router hace:

```text
creative=true
↓
frontend-quality
```

y después:

```text
designDriver=taste
↓
taste
```

Resultado:

```text
frontend-quality
+
taste
```

El problema es que `frontend-quality` no es un workflow neutral.

El snapshot upstream dice cosas muy fuertes:

> “Act first as a senior front-end designer”

y:

> “The two priorities of this skill outrank everything else”

y define su propio:

```text
clean
airy
7/10 creativity
Image Gen first
specific visual defaults
```

Taste también define su propia dirección visual.

Así que aunque tu estructura diga:

```text
designDriver = taste
```

el prompt realmente contiene **dos autoridades de diseño**.

Eso contradice la regla que justamente queríamos:

> one design driver.

---

## Lo solucionaría así

Convertir `frontend-quality` en uno de los posibles drivers:

```text
DesignDriver =
  explicit-user
  visual-reference
  repo-design
  openai-frontend
  taste
  gpt-taste
  none
```

Y hacer mutuamente exclusivos:

```text
frontend-quality
taste
gpt-taste
```

### Default para Codex

Yo escogería:

```text
new creative frontend
→ openai-frontend
```

porque está específicamente construido para Codex.

Taste quedaría:

```text
explicitly selected
OR
creative/high-style request
```

Ejemplo:

```text
"haz landing visualmente impactante / premium / editorial"
→ taste

"crea dashboard SaaS profesional"
→ openai-frontend
```

Esto preserva mucho mejor el expertise upstream.

---

# P1 — el Capability Registry todavía no es realmente declarativo

Los manifests tienen:

```text
autoApply
triggers
fileGlobs
frameworks
languages
signals
contextCost
requires
conflicts
```

pero `routeCapabilities()` en realidad decide casi todo mediante código hardcoded:

```ts
if (bugIntent(...))
if (ui)
if (react)
if (creative)
if (/security/)
...
```

Es decir:

```text
manifest.triggers
```

todavía son principalmente metadata/documentación.

Si mañana añades:

```text
capabilities/manifests/quarkus-jpa.json
```

no se autoactivará sólo porque el manifest diga:

```json
"frameworks": ["quarkus"]
```

hasta cambiar `capability-router.ts`.

Esto reduce bastante el valor de tener un registry declarativo.

---

## Haría un Generic Trigger Engine

Algo como:

```text
manifest.triggers
       ↓
matchIntent()
matchGlob()
matchFramework()
matchLanguage()
matchSignal()
       ↓
score
```

Y sólo conservar hardcoded policies para:

```text
design-driver exclusivity
TDD constraints
security gates
debug gates
role authority
```

Entonces añadir capabilities nuevas no exige editar el router.

---

# P1 — `confidence: 1` siempre es incorrecto

`routeCapabilities()` termina con:

```ts
confidence: 1
```

para todas las decisiones.

Pero los triggers son regex heurísticos.

Ejemplo:

```text
"professional dashboard"
```

no tiene la misma certeza que:

```text
files=["app/page.tsx"]
frameworks=["next"]
intent="redesign landing page"
```

Yo calcularía score:

```text
explicit capability      1.00
framework + path + intent 0.95
framework + intent        0.85
intent only               0.70
weak keyword              0.55
```

Y:

```text
medium/large context capability
```

sólo auto-load con:

```text
confidence >= 0.8
```

Esto importa particularmente para Taste/frontend expertise porque son bodies relativamente grandes y con opiniones fuertes.

---

# P1 — `capabilityMode=off` no describe la realidad

Los docs dicen correctamente:

> off disables overlays/custom profiles; safety/evidence gates remain active.

Pero el route actual devuelve con `off`:

```text
builtins=[]
overlays=[]
workflows=[]
resources=[]
```

aunque el runtime sigue utilizando:

```text
ContextBudgetManager
code_search tool
DEBUG_PACK when applicable
completion guards
```

Entonces:

```text
capability_route(mode=off)
```

no describe realmente qué está activo.

Yo devolvería:

```json
{
  "enforcedBuiltins": [
    "context-budget",
    "debug-pack"
  ],
  "selectedOverlays": [],
  "selectedWorkflows": [],
  "selectedResources": []
}
```

o mantendría built-ins siempre en `builtins`.

Esto es especialmente importante para telemetría y Skill Workbench.

---

# P1 — policy-limited DEBUG_PACK rompe tu propio contrato de BLOCKER_PACK

Éste es sutil pero importante.

Cuando tests **y** builds están prohibidos, `ensureDebugPack()` crea directamente:

```json
{
  "kind": "BLOCKER_PACK",
  "confidence": "confirmed",
  "policyLimited": true,
  "attemptedExecution": false
}
```

Pero V5.0.2 definió:

```text
confirmed BLOCKER
requires attemptedExecution=true
+ observed failure
```

Así que tienes dos definiciones distintas de `BLOCKER_PACK`.

Una creada por:

```text
record_blocker
```

no aceptaría ese objeto.

Pero `debug.ts` lo escribe directamente y evita el guard.

---

## Mejor solución

No llamarlo blocker técnico.

Crear:

```text
EXECUTION_POLICY_LIMIT
```

o:

```text
DEBUG_REPRODUCTION_LIMIT
```

Ejemplo:

```json
{
  "reason": "USER_POLICY",
  "testsAllowed": false,
  "buildAllowed": false,
  "runtimeVerification": "unavailable"
}
```

Y:

```text
reproduction.status = blocked
```

referencia ese artifact.

Eso preserva:

> no se pudo reproducir porque está prohibido

sin afirmar:

> existe un blocker técnico confirmado.

---

# P1 — cuando reproducción está bloqueada, DEBUG_PACK permite editar demasiado rápido

Relacionado con lo anterior.

`assertDebugEdit()` hace básicamente:

```text
reproduction blocked by policy
       ↓
return
       ↓
allow source edit
```

Eso significa que desaparecen requisitos como:

```text
recent changes
one active hypothesis
source observations
```

Justamente cuando no podemos ejecutar tests, deberíamos ser **más conservadores**, no menos.

Yo haría:

```text
runtime reproduction blocked
       ↓
waive PROCESS_RESULT
       ↓
BUT REQUIRE
- source evidence
- recent change check when relevant
- one bounded hypothesis
```

Y el resultado final sólo puede ser:

```text
static-only
unverified
```

---

# P1 — Skill Workbench sólo mantiene el último skill promovido

`promoteSkill()` crea:

```json
SKILL_PROFILE {
  preferred: [newSkill],
  custom: [newSkill]
}
```

Y `workspaceCapabilities()` carga:

```text
latestArtifact("SKILL_PROFILE")
```

Por tanto:

```text
promote skill A
↓
SKILL_PROFILE A

promote skill B
↓
SKILL_PROFILE B
```

y A deja de estar activo.

Por los nombres:

```text
preferred[]
custom[]
disabled[]
```

parece claro que se pretende soportar varios.

### Deberías hacer merge

```text
existing profile
+
new capability
```

y crear un nuevo immutable snapshot:

```text
SKILL_PROFILE v2
```

con ambos.

Añadir regression:

```text
promote A
promote B
→ workspaceCapabilities includes A+B
```

---

# P1 — custom Workbench bodies no pasan por el mismo context-budget pipeline

Los vendored bodies grandes hacen:

```text
>6000 chars
↓
CAPABILITY_RESOURCE artifact
↓
1800-char preview
```

Excelente.

Pero custom candidates hacen:

```ts
sections.push({
  text: c.body
})
```

directamente.

El tool permite:

```text
body <= 12,000 chars
```

y hasta:

```text
4 evaluation candidates
```

Así que una evaluación puede introducir:

```text
~48,000 chars
≈ 12k tokens
```

directamente al stable prefix.

Eso puede romper precisamente:

```text
ContextBudgetManager
```

que acabas de introducir.

Solución:

**toda capability, upstream o custom, debe atravesar el mismo `materializeCapabilityBody()`**:

```text
body <= inline threshold
→ inline

body > threshold
→ CAPABILITY_RESOURCE
→ preview + handle
```

---

# P1 — IDs custom pueden colisionar con IDs built-in

`skill_candidate` valida:

```text
^[a-z0-9-]+$
```

pero no:

```text
ID not in capabilityRegistry()
```

Entonces alguien podría crear:

```text
id="security-owasp"
```

o:

```text
id="taste"
```

como candidate custom.

No obtiene más permisos, pero puedes terminar con dos secciones del mismo ID, routing ambiguo y resource lookup inesperado.

Añadir:

```text
CUSTOM_CAPABILITY_ID_CONFLICT
```

si ya existe en registry.

---

# P2 — `systematic-debugging` está listado pero actualmente es casi un no-op

Tienes:

```text
systematic-debugging
kind = workflow
```

pero el router para bugs añade:

```text
debug-pack
```

no:

```text
systematic-debugging
```

Y el manifest de `systematic-debugging` no tiene body ni `requires:["debug-pack"]`.

Así que aparece en:

```text
list_capabilities
```

pero seleccionarlo no añade realmente comportamiento distinto.

Yo haría una de dos:

### Opción A — simplificar

Eliminar `systematic-debugging` del catálogo.

Y presentar:

```text
DEBUG_PACK
```

como la implementación built-in de Systematic Debugging.

Me gusta más.

### Opción B

```json
systematic-debugging:
  requires: ["debug-pack"]
  body: bounded methodology overlay
```

Pero no necesitas duplicar conceptos.

---

# P2 — ContextBudgetManager todavía tiene budgets “soft”

Me gusta muchísimo la dirección, pero actualmente sólo enforces masking fuerte en:

```text
retrieval
tool observations
```

Los porcentajes:

```text
policy 25
capsule 15
history 10
reserve 10
```

se registran, pero no impiden que esos componentes excedan su cuota.

Además, después de superar retrieval/tool budget sigues devolviendo un resumen de ~600 chars por observation.

Muchas observations enmascaradas pueden seguir acumulándose.

Yo evolucionaría:

```text
category at 100%
→ 600-char summary

category at 125%
→ 200-char summary

category at 150%
→ handle only + essential status/hash
```

Y:

```text
stable prefix > stable budget
→ refuse additional medium/large overlay
OR artifactize more aggressively
```

No es blocker de V6, pero es la siguiente optimización lógica.

---

# P2 — visual comparison es correcto pero muy estricto

Tu `visual_compare()` usa pixel RMSE.

Esto es bueno como evidencia determinista, pero en browser real:

```text
fonts
antialiasing
subpixel layout
platform rendering
```

pueden producir diferencias grandes aunque el diseño sea perceptualmente correcto.

Como primera versión está perfectamente bien porque documentas la limitación.

Posteriormente añadiría:

```text
layout similarity
color histogram
SSIM/perceptual metric
OCR/copy geometry
```

además del RMSE.

No reemplazaría RMSE; lo complementaría.

---

# Sobre las notas

`ref/notas_v5.0.2.md` y `ref/notas_v6.md` me parecen **muy buenas**.

Especialmente me gusta que distingan:

```text
observed
unknown cause
corrected
limitation
synthetic fixture
real local process
paid model not executed
browser not executed
```

Eso evita exactamente el problema que tuvimos antes de interpretar telemetría como hechos que no demostraba.

Mantendría este patrón.

---

# Merge order que recomiendo

## 1. Corregir #19

Antes del merge:

```text
execution classifier false positives
version identity V5.0.2
```

Después:

```text
merge PR #19 → master
```

## 2. Retarget #20

```text
base:
feat/v5.0.2-implementation
        ↓
master
```

Después:

```text
rebase/update
CI completo otra vez
```

## 3. Patch pequeño de V6

Antes del merge de #20 corregiría como mínimo:

```text
1. 1.6.0 consistency installer/CLI/README
2. frontend-quality vs Taste exclusivity
3. policy-limit != confirmed BLOCKER_PACK
4. Workbench profile merges instead of replaces
5. custom skill body → normal capability resource pipeline
6. custom capability ID collision
```

Y, si quieres dejar V6 especialmente limpia:

```text
7. generic manifest trigger engine
8. real confidence score
9. enforcedBuiltins in capability_route
10. remove/fix systematic-debugging no-op
```

---

# Estado que les daría

### V5.0.2

```text
Architecture       9.5
Safety             9.3
Autonomy           9.5
Utility fast path  9.5
Evidence           9.4
Routing            8.5  ← classifier edge cases
Observability      9.5
```

**~9.3/10**

---

### V6

```text
Capability model       9.4
Search                  9.6
Debugging               9.2
Context engineering     9.0
UI expertise            8.4  ← dual design authority
Skill Workbench         8.4  ← profile/custom-body issues
Supply chain            9.5
Vision foundation       8.8
Routing extensibility   7.8  ← manifests not yet truly declarative
Release hygiene         6.5  ← 1.6.0 vs 1.5.2
```

**~8.8–9/10 como primera V6.**

Lo más importante es que **no veo un error de concepto en V6**. Los findings son de integración entre subsistemas que individualmente están bien diseñados.

Y eso es exactamente lo que esperaría de una rama que de golpe pasó de 36 a 170 archivos.

Después de ese patch yo ya no añadiría más arquitectura. Haría lo que venimos posponiendo desde V5:

```text
Quarkus
ZombieBox
Next.js / UI
```

con modelos reales y mediría:

```text
credits
tokens
cacheReadShare
time-to-first-edit
wall clock
repair depth
context masks
search calls
capabilities selected
false capability triggers
Advisor/Critic calls
visual deferred/pass
```

Ahí sabremos si V6 no sólo es más elegante que V5, sino **materialmente más barata, rápida y consistente en trabajo real**.
