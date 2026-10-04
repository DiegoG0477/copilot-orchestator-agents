# Copilot Orchestrator — Adaptive Capability Layer

## Auditoría técnica, requisitos de implementación y estrategia de integración de skills/plugins especializados

**Baseline revisado:** `master` tras merge de PR #18, runtime/package `1.5.2`  
**Repositorio:** `DiegoG0477/copilot-orchestator-agents`  
**Objetivo:** incorporar capacidades especializadas de Claude Code, Codex/OpenAI, Vercel, Superpowers, MassGen, Taste Skill y ecosistemas de `DESIGN.md` sin duplicar lógica ya existente, degradar contexto ni romper los invariantes de V5.

---

# 1. Resumen ejecutivo

Copilot Orchestrator ya contiene internamente una parte importante de las capacidades que otros ecosistemas empaquetan como *skills*:

- `TASK_CAPSULE` por rol;
- handoffs frescos y rollovers;
- artifacts paginados;
- `WORKER_RESULT_PACK`;
- `CHANGE_MANIFEST` y PatchGraph;
- `INSIGHT_PACK` / reasoning cache;
- CodeGraph;
- failure fingerprints;
- repair governor;
- sparse Critic/Advisor;
- telemetría de contexto y ROI;
- `CODE_PROFILE` y `repo-style`;
- plugins de UI, seguridad, performance, DRY, functional y SOLID.

Por ello, **no debe copiarse el modelo de Claude Code de “todo es una skill”**. La arquitectura recomendada divide las nuevas capacidades en cuatro clases:

```text
BUILT-IN PRIMITIVE
    Estado, enforcement, herramientas deterministas,
    routing y mecanismos que deben funcionar aunque el modelo se equivoque.

PLUGIN / OVERLAY
    Criterios especializados que cambian cómo un worker razona,
    implementa o revisa una tarea, sin crear un workflow independiente.

WORKFLOW SKILL
    Procedimiento especializado multi-etapa que necesita fases,
    artefactos o transiciones propias.

RESOURCE
    Conocimiento, diseños, reglas, themes, referencias o assets
    que se cargan bajo demanda.
```

La regla principal del diseño debe ser:

> **No cargar conocimiento o instrucciones hasta que el router haya demostrado que son relevantes.**

El MCP debe evolucionar de una lista manual de plugins hacia una **Adaptive Capability Layer** que seleccione automáticamente capacidades por contexto, rol y fase.

---

# 2. Fuentes externas estudiadas

La propuesta se basa en la revisión de los siguientes proyectos y patrones:

1. **obra/superpowers** — systematic debugging, verification-before-completion, TDD y workflows de desarrollo. MIT.
   - https://github.com/obra/superpowers
   - https://github.com/obra/superpowers/blob/main/skills/systematic-debugging/SKILL.md
   - https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md

2. **MassGen File Search** — integración de `ripgrep` y `ast-grep`. Apache-2.0.
   - https://github.com/massgen/MassGen/blob/main/massgen/skills/file-search/SKILL.md

3. **Agent Skills for Context Engineering** — context optimization, compression, masking, caching, partitioning y evaluation. MIT.
   - https://github.com/muratcankoylan/Agent-Skills-for-Context-Engineering
   - https://github.com/muratcankoylan/Agent-Skills-for-Context-Engineering/blob/main/skills/context-optimization/SKILL.md

4. **Vercel Agent Skills** — Web Interface Guidelines y React/Next.js Best Practices.
   - https://github.com/vercel-labs/agent-skills
   - https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines
   - https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices
   - https://github.com/vercel-labs/web-interface-guidelines

5. **Taste Skill** — `design-taste-frontend`, `gpt-taste`, redesign e image-to-code. MIT.
   - https://github.com/Leonxlnx/taste-skill

6. **VoltAgent Awesome DESIGN.md / Official DESIGN.md** — design systems legibles por agentes. MIT para el catálogo.
   - https://github.com/VoltAgent/awesome-design-md
   - https://github.com/VoltAgent/official-design-md

7. **Anthropic Skill Creator** — skill evals, benchmark with/without, descripción/trigger optimization. Apache-2.0 para el plugin Skill Creator revisado.
   - https://github.com/anthropics/claude-plugins-official/tree/main/plugins/skill-creator

8. **Anthropic frontend-design / theme-factory** — referencia conceptual especializada de diseño. Sus skills del repositorio `anthropics/skills` tienen términos restrictivos; **no deben copiarse literalmente al MCP** sin una licencia compatible.
   - https://github.com/anthropics/skills/tree/main/skills/frontend-design
   - https://github.com/anthropics/skills/tree/main/skills/theme-factory

9. **OpenAI Codex Plugins — Build Web Apps / Product Design**.
   - `build-web-apps` declara licencia MIT y ofrece un workflow de frontend/image-first/browser QA muy adecuado para Codex.
   - `product-design` actual declara licencia Proprietary; debe usarse como referencia arquitectónica, no copiarse literalmente.
   - https://github.com/openai/plugins/tree/main/plugins/build-web-apps
   - https://github.com/openai/plugins/tree/main/plugins/product-design

---

# 3. Auditoría de capacidades ya existentes

## 3.1 Context Optimization

### Estado actual

El MCP ya implementa correctamente varias de las tácticas más importantes:

```text
TASK_CAPSULE
    → handoff específico por rol

ARTIFACT pointers
    → outputs grandes fuera del prompt

artifact_read(offset/limit)
    → lazy retrieval

freshContext=true
    → sesiones limpias en rollover

INSIGHT_PACK
    → no redescubrir hechos todavía válidos

PatchGraph / CHANGE_MANIFEST
    → acotar revisión a cambios

context ROI
    → detectar turnos caros sin progreso
```

`src/context.ts` ya compila una cápsula diferenciada para implementation, Validator, Scout, Writer, Critic, Advisor y Planner. El mecanismo evita reinyectar transcript completo y limita contenido de EVID/CODE_PROFILE/resultados previos.

`src/artifacts.ts` también implementa correctamente el principio de *filesystem context*: metadata index, latest pointers, artifact handles, lectura por secciones/rangos y aislamiento por tarea.

### Valoración

**8/10 — bien implementado, pero todavía no completo.**

### Qué falta comparado con Context Engineering

El repositorio de Context Engineering aporta mecanismos que todavía no están formalizados como política del MCP:

#### A. Observation masking presupuestado

Hoy muchos tools ya responden de forma acotada, pero no existe un **budget manager global** que diga cuánto contexto puede ocupar cada categoría.

Agregar:

```ts
interface ContextBudget {
  systemAndPolicyPct: number;
  taskCapsulePct: number;
  retrievedEvidencePct: number;
  toolObservationPct: number;
  historyPct: number;
  reservePct: number;
}
```

Configuración inicial sugerida:

```text
stable policy / tools        25%
TASK_CAPSULE                 15%
retrieved evidence           20%
tool observations            20%
recent turn state            10%
reserved buffer              10%
```

Cuando una categoría exceda presupuesto:

```text
tool output large
    ↓
persist ART
    ↓
return summary + handle
```

No esperar a que el contexto alcance 75% para actuar.

#### B. Prefix / KV-cache stability

El MCP **mide** `cacheReadShare`, pero no existe todavía una política explícita para mantener estable la parte cacheable del prompt.

Crear un `PROMPT_FRAME` canónico:

```text
[STABLE]
role contract
safety/capabilities
plugin headers in canonical order
output schema

[DURABLE TASK]
objective
invariants
current requirements

[DYNAMIC]
current slice
latest delta
exact next action
```

Reglas:

- ordenar plugins por `priority,id`, nunca por orden accidental del supervisor;
- mantener wording estable de contracts;
- evitar timestamps/UUIDs en la zona inicial si no son necesarios;
- mover datos altamente variables al final;
- no reserializar estructuras equivalentes con orden distinto;
- medir `cacheReadShare` antes/después.

**Hipótesis a benchmarkear:** mayor prefix stability debe aumentar el cache hit y reducir latencia/input cost. No debe declararse ahorro hasta medirlo con workloads reales.

#### C. Revalidation después de compaction / rollover

El repo externo advierte que una compaction puede volver autoritativa una summary obsoleta.

Tu arquitectura durable reduce mucho ese riesgo, pero debe formalizarse:

```text
new/fresh session
      ↓
TASK_CAPSULE generated FROM durable current state
      ↓
never trust old narrative handoff as authority
```

Añadir un invariant:

```text
HANDOFF_SUMMARY NEVER outranks current TASK/DEC/EVID/PLAN/VALID.
```

#### D. Context degradation detector

Actualmente `contextRoi()` detecta presión y falta de progreso, pero no distingue:

- context distraction;
- stale-context clash;
- repeated forgotten constraint;
- lost-in-middle behavior.

Añadir señales deterministas/proxy:

```text
same user constraint restated >= 2 times
current requirement contradicted by worker result
old DEC referenced after requirementVersion changed
repeated reread of same ART/source without new evidence
high input tokens + zero new blobs/EVID/DEC/criteria
```

Producir:

```json
{
  "kind": "CONTEXT_HEALTH",
  "state": "healthy|bloated|stale-clash|low-roi",
  "recommendedAction": "continue|mask|fresh-rollover|rebuild-capsule"
}
```

### Recomendación

**No agregar `context-optimization` como skill al worker.**  
Extraer sus mecanismos y fortalecer el core.

---

# 3.2 Systematic Debugging

## Estado actual

V5 ya tiene:

```text
Validator failure
    ↓
failureIdentity()
    ↓
stable fingerprint
    ↓
repairGovernor
    ↓
same >= 2 → Critic
related >= 3 → Advisor
```

Esto es excelente para **detener repair loops**.

Además V5.0.2 ya plantea:

- `CLAIM_CONFIDENCE_GUARD`;
- `BLOCKER_EVIDENCE_GUARD`;
- no declarar root cause sin reproducción discriminante.

### Valoración

**7/10 — excelente control reactivo; falta gobernar la fase previa al primer fix.**

### Qué aporta Superpowers que falta

Superpowers fuerza cuatro fases:

```text
1. Root Cause Investigation
2. Compare / identify pattern
3. Single hypothesis + minimal test
4. Implement root-cause fix + verify
```

Tu MCP empieza a ser estricto principalmente después de que Validator ya encontró un failure.

### Mejora propuesta: `DEBUG_PACK`

Añadir artifact durable:

```ts
type DebugPhase =
  | "OBSERVE"
  | "REPRODUCE"
  | "ISOLATE"
  | "HYPOTHESIS"
  | "FIX"
  | "VERIFY"
  | "ARCHITECTURE_REVIEW";

interface DebugPack {
  taskId: string;
  requirementVersion: number;
  symptom: string;
  phase: DebugPhase;
  observations: EvidenceRef[];
  reproduction: {
    status: "not-attempted" | "reproduced" | "not-reproducible" | "blocked";
    commandOrSteps?: string[];
    evidence?: string[];
  };
  recentChangesChecked: boolean;
  componentBoundariesChecked: string[];
  hypotheses: Array<{
    id: string;
    statement: string;
    status: "active" | "rejected" | "confirmed";
    evidence: string[];
  }>;
  fixAttempts: number;
  confirmedRootCause?: string;
}
```

### Gates

```text
BUG / TEST FAILURE
      ↓
No edit allowed until one of:
  A) deterministic compiler/runtime evidence already localizes root cause
  B) DEBUG_PACK phase >= HYPOTHESIS with bounded test
```

Excepción necesaria:

```text
syntax error / type error with exact compiler location
→ deterministic localized fix may skip broad reproduce workflow
```

### Regla de 3 fixes

Superpowers tiene un detalle muy valioso: tras tres fixes fallidos, deja de asumir que falta “otro parche” y cuestiona arquitectura.

Integración:

```text
fixAttempts >= 3
AND rootCause changes repeatedly
    ↓
DEBUG_ARCHITECTURE_REVIEW
    ↓
Critic/Advisor packet
```

Esto complementa tu repair governor. No lo reemplaza.

### Multi-component debugging

Agregar un helper para tasks con varias capas:

```text
UI → API → service → DB
CI → build → deploy
Gateway → subprocess → PipeWire → TV
```

El DEBUG_PACK debe registrar evidencia por boundary:

```text
input observed
output observed
config/env observed
failure boundary
```

Esto habría sido especialmente útil en los casos históricos donde se declararon blockers antes de inspeccionar `.env`, DB o proceso real.

### Verification Before Completion

Superpowers posee otra regla especialmente útil:

> no claim de éxito sin evidencia fresca.

Convertirla en core:

```text
COMPLETION_CLAIM_GUARD
```

Ejemplos:

```text
"tests pass"
requires current process result exitCode=0

"build passes"
requires current build result exitCode=0

"bug fixed"
requires reproduced failure + post-fix verification,
or explicit static-only qualification
```

Esto debe integrarse con `FINAL_VALIDATION_PACK`, no como plugin narrativo.

---

# 3.3 File Search / CodeGraph

## Estado actual

CodeGraph es uno de los mejores cambios introducidos en versiones anteriores. Resuelve bien:

- callers/callees;
- blast radius;
- flujos cross-file;
- relaciones estructurales;
- búsqueda semántica de símbolos.

Sin embargo, V5 deshabilita `grep/glob` nativos en implementation por motivos de seguridad y confía principalmente en `repo_read` + `codegraph_explore`.

Esto deja un hueco:

```text
exact text search
structural AST search
```

no son el mismo problema que graph traversal.

### Valoración

**7.5/10 — CodeGraph excelente, búsqueda complementaria insuficiente.**

## Mejora propuesta: `code_search`

Inspirada en MassGen, pero implementada como primitive built-in.

```ts
code_search({
  query,
  mode: "auto" | "text" | "ast" | "graph",
  paths?,
  language?,
  maxResults?,
  contextLines?
})
```

### Engines

```text
text
→ ripgrep

ast
→ ast-grep

graph
→ CodeGraph
```

### Router determinista

```text
literal/string/regex query
→ rg

syntax shape / anti-pattern / construct
→ ast-grep

callers / affected / dependency flow
→ CodeGraph
```

Ejemplos:

```text
"PAUSA_INICIADA"
→ rg

"catch ($E) {}"
→ ast-grep

"who calls SoloistLauncher.Start"
→ CodeGraph
```

### Output contract

```json
{
  "engine": "text|ast|graph",
  "matches": [
    {
      "path": "...",
      "line": 123,
      "symbol": "...",
      "excerpt": "..."
    }
  ],
  "totalMatches": 100,
  "returned": 25,
  "truncated": true,
  "artifactId": "ART-SEARCH-..."
}
```

### Seguridad

- read-only;
- respetar repo/support roots;
- no shell strings;
- argv directos;
- bounded result count;
- output grande → artifact handle;
- ast-grep sólo si binario verificado/instalado de confianza;
- ninguna inicialización automática de índices.

### Métricas

Registrar:

```text
searchCallsByEngine
searchResultCount
searchCharactersReturned
searchArtifactizedBytes
timeToFirstRelevantSymbol
```

### Resultado esperado

Menos:

- `repo_read` exploratorios;
- CodeGraph queries para cosas triviales;
- model/tool round trips.

**Esto probablemente tiene uno de los ROI más altos de toda esta propuesta.**

---

# 3.4 Sparse supervision / handoffs

## Estado actual

Esta es la parte más madura de V5.

Ya existe:

```text
deterministicRoute()
      ↓
normal path = zero LLM supervisor calls

exceptions
      ↓
Critic / Advisor sparse
```

con:

- permitted transitions;
- invocation caps;
- credit caps;
- checkpoint deduplication;
- packet-only access;
- no shell/edit;
- TASK_CAPSULE;
- role-specific projections;
- durable artifacts;
- fresh-context rollovers.

### Valoración

**9/10 — no recomiendo importar un framework supervisor externo.**

Superpowers, LangGraph-like managers o peer-agent frameworks duplicarían routing, aumentarían fan-out y consumirían más contexto.

### Mejoras restantes

#### A. Canonical Prompt Frame

El handoff debe tener orden estable:

```text
1. ROLE + invariant contract        [stable]
2. capability/tool contract         [stable]
3. selected plugins                 [stable for role/task]
4. TASK identity + hard invariants  [durable]
5. slice/current evidence           [dynamic]
6. NEXT ACTION / output schema      [high-attention end]
```

#### B. `CAPSULE_HASH`

Persistir:

```text
capsuleHash
stablePrefixHash
dynamicSectionHash
```

para medir si dos turnos supuestamente equivalentes destruyen cache por serialización distinta.

#### C. Continuation delta

Para la misma sesión:

```text
continue_worker
→ no reinject full capsule if unchanged
→ inject CAPSULE_DELTA
```

Para rollover/fresh session:

```text
full current capsule
```

#### D. Plugin list stable order

Nunca dejar el orden al supervisor.

```text
plugins.sort(priority, id)
```

---

# 4. Estrategia correcta para UI

## 4.1 Problema del plugin `ui` actual

El plugin actual es correcto pero demasiado pequeño:

```text
preserve design system
accessibility
states
responsive
TV focus
```

Sirve como **UI safety baseline**, pero no como sistema especializado de diseño.

No debería expandirse manualmente intentando resumir en 20 líneas el conocimiento de Vercel, Taste u otros especialistas.

---

# 4.2 Regla: upstream fidelity

Para UI, las reglas de especialistas deben conservarse mucho más fielmente.

Hay tres estrategias según licencia:

## A. Vendor exacto / casi exacto

Cuando la licencia lo permite:

- Taste Skill — MIT;
- Superpowers — MIT;
- MassGen File Search — Apache-2.0;
- Anthropic Skill Creator — Apache-2.0;
- VoltAgent Awesome DESIGN.md — MIT;
- OpenAI `build-web-apps` — MIT;
- Vercel Web Interface Guidelines / Agent Skills — mantener atribución y licencia aplicable.

Guardar:

```text
third_party/<source>/<skill>/
  UPSTREAM.md
  LICENSE
  SOURCE.json
```

`SOURCE.json`:

```json
{
  "repository": "...",
  "commit": "SHA",
  "path": "...",
  "fetchedAt": "...",
  "license": "MIT"
}
```

## B. Reference-only

No copiar literalmente si los términos no son compatibles.

Ejemplos:

- Anthropic `frontend-design` del repo `anthropics/skills`;
- Anthropic `theme-factory` de ese mismo repositorio;
- OpenAI `product-design` actual, cuyo manifest revisado declara `Proprietary`.

Se pueden estudiar sus mecanismos y diseñar una implementación propia, pero no vendorizar texto protegido.

---

# 4.3 Diseño de plugins UI recomendado

Reemplazar el concepto único `ui` por capas diferentes.

```text
ui-core
    baseline siempre ligero

frontend-quality
    workflow de implementación visual de alta calidad

design-driver
    exactamente uno por tarea visual

web-design-audit
    Validator

react-best-practices
    implementation / Validator condicionado a React/Next
```

---

# 4.4 `ui-core`

Mantener tu plugin actual como baseline, renombrado conceptualmente.

Responsabilidad:

- accessibility básica;
- focus/keyboard;
- responsive;
- loading/empty/error/disabled;
- no romper design system existente;
- D-pad/TV ergonomics cuando aplique.

**Context cost:** tiny.

Se autoactiva para cualquier cambio user-facing.

---

# 4.5 Frontend quality workflow

## Fuente principal recomendada para Codex

Usar como principal referencia el skill MIT de OpenAI `build-web-apps/frontend-app-builder`.

Razones:

- está diseñado específicamente para Codex;
- separa design → design system → implementation → browser verification;
- evita UI genérica, card spam y layouts repetitivos;
- trata una imagen aprobada como spec de producción;
- exige design QA/fidelity antes del handoff;
- prioriza section-specific visual references en diseños extensos.

### Adaptación al Orchestrator

No copiar el workflow 1:1 donde depende de ImageGen/browser inexistente dentro del Copilot worker.

Separarlo así:

```text
Supervisor / design workflow
    → produce VISUAL_SPEC / DESIGN_PROFILE

Implementation worker
    → implement from selected visual spec

Visual Validator
    → browser screenshot if available
    → compare against reference
```

Cuando no exista vision/browser disponible:

```text
fallback = repo DESIGN_PROFILE + specialist design overlay
```

Nunca afirmar visual fidelity si no se pudo renderizar/comparar.

---

# 4.6 Design Driver slot

No apilar varias filosofías visuales simultáneamente.

```ts
type DesignDriver =
  | "repo-design"
  | "taste"
  | "gpt-taste"
  | "visual-reference"
  | "none";
```

Jerarquía:

```text
explicit user visual direction
        >
accepted screenshot/mockup
        >
repo DESIGN.md / DESIGN_PROFILE
        >
selected design driver
        >
generic fallback
```

### Taste

Taste Skill aporta un mecanismo excelente que sí conviene conservar casi tal cual: los tres dials.

```text
DESIGN_VARIANCE
MOTION_INTENSITY
VISUAL_DENSITY
```

Para tasks de alto valor visual esto permite parametrizar diseño sin inventar instrucciones ad-hoc.

### `gpt-taste`

Está explícitamente dirigido a GPT/Codex, pero tiene una estética fuerte y motion-heavy.

**No debe ser default universal.**

Activar sólo cuando:

- marketing/landing/portfolio;
- el usuario pide creatividad/impacto;
- no existe DESIGN.md incompatible;
- no se trata de dashboard regulado/enterprise conservador.

### `design-taste-frontend`

Mejor default de Taste cuando se desea calidad visual pero no la agresividad de `gpt-taste`.

---

# 4.7 Web Design Guidelines — Validator upstream

Este skill debe mantenerse muy próximo al upstream de Vercel.

Rol:

```text
Validator ONLY
```

No usarlo como design driver.

Debe revisar:

- accessibility;
- focus;
- forms;
- animation/reduced motion;
- typography;
- images;
- UX wording;
- performance-related UI patterns.

### Diferencia respecto al upstream

El upstream obtiene las reglas frescas desde GitHub en cada review.

En Copilot Orchestrator no conviene permitir actualización silenciosa de supply-chain durante un worker.

Usar:

```text
pinned snapshot
+ explicit updater
```

Ejemplo:

```text
orchestrator vendor update vercel-web-guidelines
```

El updater:

1. descarga upstream;
2. muestra diff;
3. actualiza SHA;
4. corre tests;
5. requiere commit explícito.

---

# 4.8 React / Next Best Practices

Vercel contiene decenas de reglas priorizadas en categorías:

```text
async waterfalls       CRITICAL
bundle size            CRITICAL
server performance     HIGH
client fetching        MEDIUM-HIGH
rerender               MEDIUM
rendering              MEDIUM
javascript             LOW-MEDIUM
advanced               LOW
```

No inyectar las ~70 reglas completas en cada worker.

Crear index local:

```json
{
  "async": ["..."],
  "bundle": ["..."],
  "server": ["..."],
  "client": ["..."],
  "rerender": ["..."],
  "rendering": ["..."],
  "js": ["..."]
}
```

El router selecciona categorías según task y PatchGraph.

Ejemplos:

```text
server component / fetch task
→ async + server

component performance
→ rerender + rendering

large imports / client bundle
→ bundle
```

Validator puede cargar las categorías tocadas + CRITICAL globales.

---

# 4.9 DESIGN_PROFILE

Crear un equivalente visual de CODE_PROFILE.

```ts
interface DesignProfile {
  source: "repo-design-md" | "derived" | "selected-reference";
  sourceHash: string;
  atmosphere: string[];
  palette: Array<{ token: string; value: string; role: string }>;
  typography: {
    families: string[];
    scale?: Record<string,string>;
    rules: string[];
  };
  spacing: string[];
  radii: string[];
  elevation: string[];
  componentRules: string[];
  layoutRules: string[];
  responsiveRules: string[];
  motionRules: string[];
  do: string[];
  dont: string[];
  pathOverrides?: Record<string,unknown>;
  confidence: "high" | "medium" | "low";
}
```

### Discovery order

```text
repo DESIGN.md
    ↓ yes
parse + persist

no DESIGN.md
    ↓
existing visual tokens/components
    ↓
optional design profile scan
```

### Awesome DESIGN.md

Usarlo como catálogo opcional, no como contexto global.

```text
design_catalog search "Vercel"
      ↓
select DESIGN.md snapshot
      ↓
compile DESIGN_PROFILE
```

No cargar el catálogo entero.

---

# 4.10 Image-to-Code

Workflow skill real.

Fuentes útiles:

- Taste `image-to-code` — MIT;
- OpenAI Product Design `image-to-code` — referencia arquitectónica propietaria;
- OpenAI `build-web-apps` — referencia MIT de design-first + browser verification.

## Nuevo artifact

```ts
interface VisualSpec {
  sourceId: string;
  viewport: { width:number; height:number };
  sections: Array<{
    id: string;
    bounds?: unknown;
    hierarchy: string[];
    copy: string[];
    layout: string;
    spacing: string[];
    colors: string[];
    typography: string[];
    assets: string[];
    interactions: string[];
  }>;
  globalTokens: Record<string,unknown>;
  ambiguities: string[];
}
```

Workflow:

```text
image/screenshot/mockup
      ↓
vision analysis
      ↓
VISUAL_SPEC
      ↓
DESIGN_PROFILE merge
      ↓
implementation worker
      ↓
render screenshot
      ↓
VISUAL_DIFF_PACK
      ↓
Validator
```

Si browser/vision no están disponibles:

```text
validation status = DEFERRED_VISUAL
```

No claim de fidelity.

---

# 5. Auto Capability Router

## 5.1 Objetivo

Actualmente el supervisor pasa manualmente:

```text
plugins=["ui","solid","repo-style"]
```

Esto debe convertirse en routing mayormente determinista.

## 5.2 Manifest

```yaml
id: react-best-practices
kind: overlay
version: 1.0.0
source:
  repository: vercel-labs/agent-skills
  commit: <pinned-sha>
  license: MIT
roles:
  - implementation
  - validator
triggers:
  frameworks:
    - react
    - next
  fileGlobs:
    - "**/*.tsx"
    - "**/*.jsx"
conflicts: []
priority: 60
contextCost: medium
autoApply: high-confidence
```

## 5.3 Tipos

```ts
type CapabilityKind =
  | "builtin"
  | "overlay"
  | "workflow"
  | "resource";
```

## 5.4 Router inputs

```text
ExecutionMode
Task intent
Role
PLAN slice
CODE_PROFILE
DESIGN_PROFILE
package.json / detected frameworks
changed files / target files
PatchGraph
DEBUG_PACK state
validation state
```

## 5.5 Resultado

```json
{
  "builtins": ["code-search", "debug-pack"],
  "workflows": [],
  "overlays": ["repo-style", "react-best-practices"],
  "resources": ["DESIGN_PROFILE"],
  "confidence": 0.94,
  "reasons": {
    "react-best-practices": "Next.js + TSX implementation"
  }
}
```

## 5.6 Zero-model path

La mayoría de decisiones deben resolverse por reglas.

Sólo cuando:

```text
confidence < 0.60
AND >=2 semantically conflicting candidates
```

permitir un classifier Luna muy pequeño.

No repo archaeology.

---

# 6. Phase-specific activation

No aplicar plugins a toda la task.

Ejemplo frontend:

```text
SCOUT
  repo-style

DESIGN
  DESIGN_PROFILE
  design-driver

IMPLEMENTATION
  ui-core
  repo-style
  react-best-practices
  selected design-driver

VALIDATOR
  ui-core
  web-design-guidelines
  relevant React rules
```

Ejemplo debugging:

```text
SCOUT / VALIDATOR
  DEBUG_PACK built-in

IMPLEMENTATION
  repo-style
  no debugging prose unless needed
```

---

# 7. Skill Creator / Skill Workbench

Anthropic Skill Creator contiene varias ideas que encajan excepcionalmente bien con la telemetría del Orchestrator:

- `with_skill` vs `without_skill`;
- varias ejecuciones por configuración;
- pass rate;
- tiempo;
- tokens;
- varianza;
- evals diferenciadores;
- optimización de descripción/trigger con train/holdout.

La licencia Apache-2.0 permite adaptar el plugin respetando atribución/licencia.

## 7.1 No permitir auto-promoción

```text
repeated workflow
      ↓
SKILL_CANDIDATE
      ↓
evals
      ↓
benchmark
      ↓
human approval
      ↓
promote
```

Nunca:

```text
agent writes skill
→ immediately enabled globally
```

## 7.2 Artifact

```ts
interface SkillCandidate {
  id: string;
  repeatedPattern: string;
  sourceTasks: string[];
  proposedKind: "overlay" | "workflow" | "resource";
  triggerExamples: string[];
  negativeTriggerExamples: string[];
  expectedBenefit: string;
}
```

## 7.3 Evals

```json
{
  "skill": "frontend-design",
  "cases": [
    {
      "id": "landing-01",
      "prompt": "...",
      "expectations": [
        "no repeated card-grid layout",
        "design profile followed",
        "mobile viewport valid"
      ]
    }
  ]
}
```

## 7.4 Benchmark

```text
WITH capability
vs
WITHOUT capability
```

Métricas nativas del Orchestrator:

```text
passRate
AI credits
input tokens
wall clock
tool calls
repair depth
Validator findings
context compactions
cacheReadShare
```

## 7.5 Trigger evaluation

Crear should-trigger / should-not-trigger set.

El router debe probarse contra holdout para evitar que una skill se active en todo.

---

# 8. Source and supply-chain policy

Toda capability externa debe estar pinned.

```ts
interface UpstreamSource {
  repository: string;
  path: string;
  commit: string;
  license: string;
  sha256?: string;
  importedAt: string;
}
```

## Prohibido

```text
worker normal
→ fetch latest SKILL.md from Internet
→ execute immediately
```

## Permitido

```text
explicit vendor update
→ fetch
→ license check
→ diff
→ tests/evals
→ human merge
```

Esto modifica ligeramente el workflow de Vercel Web Guidelines, que upstream refresca en cada review; el Orchestrator debe preferir reproducibilidad/supply-chain safety.

---

# 9. Arquitectura de archivos propuesta

```text
copilot-orchestator-agents/
│
├── capabilities/
│   ├── manifests/
│   │   ├── ui-core.yaml
│   │   ├── taste.yaml
│   │   ├── web-design-guidelines.yaml
│   │   └── react-best-practices.yaml
│   │
│   ├── overlays/
│   │   ├── ui-core/
│   │   ├── taste/
│   │   ├── web-design-guidelines/
│   │   ├── react-best-practices/
│   │   ├── security-owasp/
│   │   └── repo-style/
│   │
│   ├── workflows/
│   │   ├── systematic-debugging/
│   │   ├── image-to-code/
│   │   └── skill-workbench/
│   │
│   └── resources/
│       ├── design-catalog/
│       └── themes/
│
├── third_party/
│   ├── taste-skill/
│   ├── vercel-agent-skills/
│   ├── superpowers/
│   ├── massgen-file-search/
│   └── skill-creator/
│
├── src/
│   ├── capability-registry.ts
│   ├── capability-router.ts
│   ├── context-budget.ts
│   ├── code-search.ts
│   ├── debug.ts
│   ├── design-profile.ts
│   ├── visual-spec.ts
│   ├── capability-evals.ts
│   └── prompt-frame.ts
```

`plugins/` legacy puede mantenerse como compatibilidad durante transición.

---

# 10. Compatibilidad con el sistema actual de plugins

Actualmente `src/plugins.ts` tiene IDs estáticos:

```text
ui
security-owasp
performance
dry
functional
solid
repo-style
```

Migración gradual:

## Fase 1

Mantener API:

```ts
plugins: string[]
```

pero resolver contra `CapabilityRegistry`.

## Fase 2

Agregar:

```ts
capabilityMode: "auto" | "manual" | "off"
capabilities?: string[]
```

Default:

```text
capabilityMode = auto
```

## Fase 3

`plugins` queda alias deprecated de overlays.

---

# 11. Context Optimization — requisitos concretos

## CO-1 Context category telemetry

Cada worker run debe poder estimar:

```text
stablePromptTokens
capsuleTokens
retrievalTokens
toolObservationTokens
historyTokens
reservedTokens
```

No necesita exactitud perfecta inicialmente; sí consistencia.

## CO-2 Observation masking

Tool output > threshold:

```text
persist full
return bounded observation
```

Configuración:

```text
maxInlineToolChars = 4000
maxInlineSearchMatches = 25
```

## CO-3 Prefix stability

`PromptFrame` debe producir serialización determinista.

Test:

```text
same capability/task state
→ stablePrefixHash equal
```

## CO-4 Context health

Agregar:

```text
healthy
bloated
stale-clash
low-roi
```

## CO-5 Benchmark

Comparar:

```text
baseline V5.0.1
vs
Adaptive Context
```

ZombieBox y Quarkus.

Medir:

```text
input tokens
cacheReadShare
wall clock
AI credits
rollovers
accepted criteria
```

---

# 12. Debugging — requisitos concretos

## DBG-1 Create DEBUG_PACK on bug intent

Triggers:

- bug/failure;
- failing test;
- unexpected runtime;
- performance regression;
- integration failure.

No activar para:

- known mechanical change;
- docs;
- pure feature implementation.

## DBG-2 Reproduction gate

Antes de first edit:

```text
reproduced
OR
root cause deterministically evidenced
OR
reproduction blocked with BLOCKER_PACK
```

## DBG-3 Single active hypothesis

Sólo una hipótesis activa por test discriminante.

## DBG-4 Recent-change check

Si Git disponible, registrar si se inspeccionaron cambios recientes relevantes.

## DBG-5 Three-fix architecture gate

Tras >=3 attempts no exitosos:

```text
ARCHITECTURE_REVIEW required
```

## DBG-6 Completion claim guard

Claim → exact evidence mapping.

---

# 13. Search — requisitos concretos

## SRCH-1 `code_search`

Implementar `text|ast|graph|auto`.

## SRCH-2 no shell

No exponer `rg`/`ast-grep` como shell al worker.

## SRCH-3 bounded outputs

Max paths, matches y chars configurables.

## SRCH-4 path scope

Respeta support roots y task repo.

## SRCH-5 artifactization

Resultados completos en ART si exceden límite.

## SRCH-6 CodeGraph untouched

No eliminar ni degradar CodeGraph.

---

# 14. UI — requisitos concretos

## UI-1 Upstream fidelity

Las capacidades especialistas vendorizadas deben mantener su contenido upstream salvo adaptaciones obligatorias por:

- tool names;
- security model;
- unavailable browser/ImageGen;
- role/phase integration.

Toda modificación debe documentarse en `PATCHES.md`.

## UI-2 Exactly one design driver

```text
0..1 design driver
```

Nunca Taste + gpt-taste + otro visual philosophy simultáneamente.

## UI-3 Existing design wins

Si existe `DESIGN.md`, accepted screenshot o design system claro:

```text
generic taste overlays cannot override it
```

## UI-4 Web guidelines Validator-only

No usar Vercel audit rules como creatividad de implementation.

## UI-5 React rules selected by category

No cargar 70 reglas indiscriminadamente.

## UI-6 Visual fidelity claims require visual evidence

No screenshot/browser comparison → no claim de faithful match.

---

# 15. Automatic routing examples

## Case A — Quarkus bug

```text
intent = debug
framework = Quarkus
```

Capabilities:

```text
built-in: DEBUG_PACK, code_search
plugins: repo-style
```

No UI skills.

## Case B — Next.js performance bug

```text
built-in: DEBUG_PACK, code_search
plugins: repo-style, react-best-practices(perf categories), performance
```

## Case C — New Next.js landing page

```text
workflow: frontend-quality
resources: DESIGN_PROFILE if available
plugins: ui-core, repo-style, react-best-practices
selected designDriver: design-taste-frontend OR visual-reference
Validator: web-design-guidelines
```

## Case D — Screenshot to code

```text
workflow: image-to-code
→ VISUAL_SPEC
→ DESIGN_PROFILE
→ implementation
→ design QA
```

## Case E — tiny CSS overflow fix

```text
ui-core
repo-style
```

No Taste.
No image generation.
No full design workflow.

---

# 16. Priority roadmap

| Priority | Deliverable | Impact | Effort |
|---|---|---:|---:|
| P0 | `code_search` rg + ast-grep + CodeGraph router | Very High | Medium |
| P0 | `CapabilityRegistry` + deterministic auto router | Very High | Medium |
| P0 | `DEBUG_PACK` + reproduce/hypothesis gates | Very High | Medium |
| P0 | Completion Claim Guard | Very High | Low/Medium |
| P1 | Context Budget Manager + observation masking | Very High | Medium |
| P1 | PromptFrame / KV-cache stability | High | Medium |
| P1 | `ui-core` split + upstream UI overlays | High | Medium |
| P1 | Vercel React rule selector | High | Medium |
| P1 | DESIGN_PROFILE | Very High for UI | Medium |
| P1 | Taste design-driver integration | High | Low/Medium |
| P2 | Image-to-Code / VISUAL_SPEC | High | High |
| P2 | Visual QA loop | High | High |
| P2 | Skill Workbench / eval harness | High | High |
| P3 | DESIGN catalog updater | Medium | Medium |
| P3 | Theme resources | Medium | Low |

---

# 17. Recommended implementation order

## Iteration 1 — Search + Router

```text
CapabilityRegistry
code_search
manifest schema
auto routing telemetry
```

Rationale: low risk, immediately measurable, helps every coding workload.

## Iteration 2 — Debug Discipline

```text
DEBUG_PACK
reproduction gate
single hypothesis
completion claim guard
architecture gate after repeated failed fixes
```

Rationale: directly attacks observed ZombieBox/Quarkus rework.

## Iteration 3 — Context Optimization delta

```text
ContextBudgetManager
observation masking
PromptFrame
stablePrefixHash
context-health signals
```

Rationale: optimize tokens/latency after routing/tool contracts are stable.

## Iteration 4 — UI Specialist Layer

```text
ui-core
Vercel Web Guidelines snapshot
Vercel React rules
Taste design driver
DESIGN_PROFILE
```

## Iteration 5 — Visual workflows

```text
image-to-code
VISUAL_SPEC
visual comparison
```

## Iteration 6 — Skill Workbench

Only once enough real tasks exist to benchmark capability value.

---

# 18. Capability evaluation

Every new capability must prove it pays for itself.

## Required configurations

```text
WITH capability
WITHOUT capability
```

Minimum 3 runs when stochasticity matters.

## Metrics

```text
pass rate
Validator findings
AI credits
input tokens
output tokens
cache read share
tool calls
wall clock
repair chain depth
rollovers
compactions
avoidable user actions
```

## Promotion gate

A capability is default-auto only if:

```text
quality improves materially
AND
cost/latency increase is acceptable
AND
false-trigger rate below threshold
```

Otherwise:

```text
explicit-only
or
high-confidence-only
```

---

# 19. Proposed commands / tools

```text
list_capabilities
capability_route
capability_explain
code_search
design_profile
visual_spec
skill_candidate
skill_benchmark
vendor_status
```

Diagnostics:

```text
$orch-capabilities
$orch-capabilities explain
$orch-skill-bench <id>
```

---

# 20. Definition of Done

La Adaptive Capability Layer se considera lista cuando:

1. Una task normal no carga bodies de capabilities no seleccionadas.
2. El router decide >=90% de casos sin llamada LLM en el benchmark interno.
3. `code_search(auto)` elige rg/AST/graph y retorna resultados bounded.
4. Bug tasks generan DEBUG_PACK antes de fixes no determinísticos.
5. Tras tres fixes fallidos no se permite un cuarto parche ciego.
6. Claims de success requieren evidencia fresca compatible con el claim.
7. Context-heavy workloads muestran métricas de budget/masking/prefix stability.
8. UI implementation activa `ui-core` pero no un design driver para cambios triviales.
9. Tareas React/Next cargan sólo las categorías Vercel relevantes.
10. Web Design Guidelines se ejecuta en Validator, no se mezcla con creative design.
11. Exactamente un design driver está activo por task visual.
12. `DESIGN.md`/visual reference tiene prioridad sobre generic taste.
13. Capabilities externas están pinneadas con repo/path/SHA/license.
14. Ningún worker hace live-fetch de instrucciones upstream durante ejecución normal.
15. Skill Workbench puede comparar WITH/WITHOUT usando telemetría nativa.
16. Ninguna capability nueva se promueve automáticamente sin eval/approval.

---

# 21. Conclusión

La arquitectura existente no necesita convertirse en un “Claude Skills clone”.

El MCP ya supera a un sistema de skills puro en las áreas donde importan estado y enforcement:

```text
context isolation
failure memory
repair governance
capabilities
routing
artifacts
telemetry
sparse supervision
```

El valor de los repos externos está en **mecanismos concretos y conocimiento especializado**:

```text
Context Engineering
→ masking, cache stability, category budgets

Superpowers
→ reproduce-before-fix, hypothesis discipline, fresh verification

MassGen
→ rg + ast-grep as first-class search

Vercel
→ specialist UI/React review rules

Taste
→ high-agency design drivers and visual dials

VoltAgent DESIGN.md
→ durable visual system resource

Anthropic Skill Creator
→ WITH/WITHOUT evals, trigger evaluation, iteration discipline

OpenAI Build Web Apps
→ Codex-native design-first + fidelity/QA workflow
```

La estrategia correcta es:

> **Built-ins para mechanisms; upstream-faithful overlays para expertise; workflow skills para procedimientos multi-etapa; resources para conocimiento visual; deterministic routing para cargar sólo lo necesario.**

Este enfoque conserva lo mejor de V5 —control, ahorro, trazabilidad y seguridad— mientras incorpora conocimiento especializado sin volver a inflar el contexto ni añadir otro supervisor permanente.

