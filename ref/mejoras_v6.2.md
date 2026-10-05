Sí. **Con la evidencia que ya tenemos, el Planner está subpresupuestado.** Y no creo que la solución correcta sea simplemente cambiar `8 → 12` y ya; tu intuición de introducir un **governor dinámico** es mejor.

En la sesión más reciente vuelve a ocurrir exactamente el patrón: Scout detecta riesgo de coordinación, se lee bastante evidencia y la especificación por fragmentos, entra Premium Planner y éste aborta por presupuesto antes de producir PLAN. Texto pegado Después el supervisor tiene que intentar fallback, delta Scout, worker, otro probe y recuperar el estado. Texto pegado

Si dices que aproximadamente **70% de los intentos de planning mueren por budget**, eso ya no es protección contra outliers: es una **calibración incorrecta del presupuesto normal**.

## Y en realidad el límite actual es todavía más agresivo de lo que parece

Revisé la rama actual. Hoy tienes:

```ts
PREMIUM_PROBE_TARGET_AI_CREDITS = 5
PREMIUM_PROBE_ABORT_AI_CREDITS  = 6
```

y `plannerEnvelope()` hace:

```ts
reserve = 2

discoveryCeiling =
    min(target, ceiling - reserve)
```

Con los defaults:

```text
ceiling = 6
reserve = 2

discoveryCeiling = 4
```

Es decir, conceptualmente el Planner tiene:

```text
~4 créditos discovery
+ ~2 créditos completion
= ~6 abort-watch
```

Los ~8 créditos que has visto no son realmente “su presupuesto”; son **overshoot**, porque una llamada ya iniciada puede pasarse del threshold antes de que la telemetría permita abortar.

Por eso la documentación actual ya dice correctamente que es un `abort-watch`, no un hard cap.

Pero eso significa algo todavía peor:

> para una especificación grande, el Planner puede entrar a su primera o segunda llamada pesada habiendo consumido prácticamente todo su margen de discovery.

---

# Por qué 4–6 créditos son muy pocos para el Planner

El Planner recibe una tarea bastante distinta de un worker barato.

Debe integrar simultáneamente:

```text
TASK authority
requirements
acceptance criteria
Scout EVID
current source facts
coordination risk
previous PLAN if delta
open decisions
external evidence
slice dependencies
allowed paths
target symbols
requirement coverage
```

Y además producir un JSON bastante grande:

```text
PREMIUM_PROBE_JSON
├── decision
├── coordinationRisk
├── openDecisions[]
├── externalEvidence[]
├── slices[]
│   ├── dependencies[]
│   ├── allowedPaths[]
│   ├── targetSymbols[]
│   ├── acceptanceCriteria[]
│   └── doNotChange[]
├── requirementCoverage[]
├── invalidatedSlices[]
├── unchangedSlices[]
└── defaultWork
```

Si tienes una especificación de 15–30 requisitos, el **output final mismo** puede ser una porción significativa del gasto.

Y actualmente reservas exactamente:

```text
2 credits
```

independientemente de que el PLAN tenga:

```text
2 requirements
```

o:

```text
25 requirements + 8 slices
```

Eso no tiene demasiado sentido.

---

# Además, un budget demasiado bajo puede salir más caro

Supón únicamente como ilustración:

```text
Planner cap efectivo ≈ 8
70% necesita otro intento
```

Con un solo retry:

```text
8
+ 70% × 8
≈ 13.6 créditos
```

sin contar:

- otro Scout;
- artifact reads;
- otra inicialización;
- otro prompt;
- supervisor;
- mayor latencia.

Un Planner que tuviera, por ejemplo:

```text
target 10–12
ceiling 14
```

y terminara normalmente en un único pass podría ser **más barato**, aunque su presupuesto nominal sea mayor.

Es el clásico caso de:

> optimizar el máximo por llamada empeora el coste por tarea terminada.

---

# Yo sustituiría el límite fijo por un `Adaptive Planner Governor`

No usaría otro LLM para decidir el budget inicial.

Lo haría **determinísticamente**.

```text
                     PLANNER REQUEST
                           │
                           ▼
                Planner Complexity Score
                           │
             ┌─────────────┼─────────────┐
             ▼             ▼             ▼
          SMALL         STANDARD        LARGE
         6–8 cr         10–14 cr       14–18 cr
                           │
                           ▼
                  runtime progress
                           │
                    nearing ceiling
                           │
             ┌─────────────┴─────────────┐
             ▼                           ▼
       making progress               no progress
             │                           │
        + bounded                    FALLBACK
         extension                    / STOP
```

Eso me parece mucho más correcto.

---

# Qué debe determinar el presupuesto

No usaría “repo grande” como señal. Eso ya aprendimos que es peligroso.

Usaría información que ya tienes:

| Señal | Efecto |
|---|---:|
| `mode=delta` pequeño | ↓ fuerte |
| PLAN previo reusable | ↓ |
| pocas requirements | ↓ |
| EVID muy preciso | ↓ |
| requirement count alto | ↑ |
| coordination risk alto | ↑ |
| varios subsistemas | ↑ |
| muchos acceptance criteria | ↑ |
| especificación fuente grande | ↑ |
| varios slices previsibles | ↑ |
| contradictory sources | ↑ |
| open decisions conocidos | ↓ discovery |
| external evidence pendiente | **STOP temprano**, no ↑ budget |

Particularmente importante el último.

Si falta una prueba externa:

```text
"hay que probarlo en Vizio"
```

darle otros 10 créditos al Planner no lo arregla.

Debe producir:

```text
external_evidence_required
```

y salir.

---

# Yo usaría cuatro envelopes

### DELTA_SMALL

Cambio localizado de requisitos o PLAN existente:

```text
target        5–6
abort-watch   8
reserve       2.5
```

### STANDARD

Tarea normal multi-file:

```text
target        9–10
abort-watch   13–14
reserve       3
```

### HIGH_COORDINATION

Muchos contratos/requisitos:

```text
target        12–14
abort-watch   17–18
reserve       4
```

### LARGE_SPEC

Documento largo / muchos requirements:

```text
target        14–16
abort-watch   20
reserve       4–5
```

Yo no pasaría inicialmente de unos **20 créditos de abort-watch** para Planner.

El SDK sigue teniendo su ceiling técnico de 30, pero el governor no tendría por qué dejar que llegue normalmente ahí.

---

# El reserve también debe ser dinámico

Ahora:

```ts
const reserve = 2;
```

Yo lo eliminaría.

Algo como:

```ts
completionReserve =
  clamp(
    estimatedPlanOutputCost,
    2.5,
    5
  );
```

El cálculo puede considerar:

```text
requirements
expected slices
open decisions
externalEvidence
delta/full
```

Por ejemplo:

```ts
reserve =
  2.5
  + requirementCount * 0.08
  + expectedSlices * 0.25;
```

con cap de 5.

No porque esa fórmula vaya a ser perfecta, sino porque es inmediatamente mejor que:

```text
todos los PLAN cuestan 2
```

---

# Pero haría algo todavía más importante: distinguir discovery de synthesis

Creo que aquí está parte del problema arquitectónico.

El Planner **no debería volver a investigar demasiado el repo**.

Idealmente:

```text
Scout
  ↓
EVIDENCE_PACK

Requirements compiler
  ↓
REQUIREMENT_ITEMS

PatchGraph / CodeProfile
  ↓
known scope

             ↓
       PLANNER_PACKET
             ↓
          Planner
```

El Planner debería principalmente:

> **componer un PLAN de información ya conocida.**

No volver a hacer arqueología.

---

# `PLANNER_PACKET`

Le daría algo explícito:

```json
{
  "task": {},
  "requirements": [],
  "acceptanceCriteria": [],
  "coordinationRisk": {},
  "evidenceSummary": [],
  "knownFiles": [],
  "knownSymbols": [],
  "externalUnknowns": [],
  "priorPlan": {},
  "requirementVersion": 3
}
```

Y los documentos enormes quedan como:

```text
ART-* handles
```

para lecturas puntuales.

Eso reduce:

```text
Planner read
Planner read
Planner read
Planner read
Planner JSON
```

a algo más parecido a:

```text
Planner packet
Planner 1–2 exact reads
Planner JSON
```

---

# Tu log muestra que actualmente todavía paga bastante por ingestión

Antes del primer planner, hubo:

```text
EVID chunk 1
EVID chunk 2
...
EVID chunk 6

Patch chunk 1
...
Patch chunk 6
```

y luego el Planner. Texto pegado

Eso es una señal de que probablemente el Planner está entrando en una tarea que ya tiene **demasiada información dispersa**, en vez de recibir un paquete listo para sintetizar.

---

# También introduciría progress-aware extension

Ésta es la parte de tu idea del **árbitro/governor dinámico** que más me gusta.

Supón:

```text
ceiling actual = 14
Planner está en 11.8
```

No abortaría automáticamente.

Miraría progreso.

## Ejemplo A

```text
requirements covered: 17 / 20
slices produced:       5
open decisions:        1
repeated reads:        0
new facts last call:   yes
```

Aquí:

```text
+4 credits
```

es totalmente razonable.

Está acabando.

---

## Ejemplo B

```text
requirements covered: 3 / 20
slices produced:       0
repeated reads:        5
same files reread:     yes
new facts:             no
```

Aquí aunque tenga:

```text
10 credits remaining
```

yo abortaría.

Porque está haciendo:

```text
low ROI discovery
```

---

# La idea esencial

No:

```text
credits spent >= X
→ kill
```

sino:

```text
credits spent
÷
planning progress
→ decision
```

Ya tienes la filosofía de **Context ROI**.

Yo haría lo mismo:

# `Planner ROI`

Por ejemplo:

```text
progress =
  requirementCoverageDelta
+ slicesDefinedDelta
+ decisionsResolvedDelta
+ externalEvidenceClassifiedDelta
```

Entonces:

```text
creditsDelta > threshold
AND
progress == 0
→ steer / abort
```

Pero:

```text
creditsDelta high
AND
progress substantial
→ extend
```

---

# ¿Usaría Luna como árbitro?

**Sólo como último nivel.**

No me gustaría hacer:

```text
Sonnet Planner
→ Luna asks whether Sonnet deserves 4 more credits
```

cada vez.

Sería otro gasto y otra fuente de latencia.

Haría:

```text
Level 1
deterministic governor

Level 2
deterministic bounded auto-extension

Level 3
Luna arbiter only when ambiguous
```

Por ejemplo:

```text
Planner reaches 80% envelope

IF progress >= 70%
→ auto +4

IF progress <= 30%
→ stop

IF 30–70%
→ Luna arbitration
```

Luna recibiría únicamente:

```json
{
  "spent": 11.2,
  "currentEnvelope": 14,
  "requirements": 18,
  "covered": 10,
  "slices": 3,
  "newCoverageLastCall": 2,
  "repeatedReads": 0,
  "externalUnknowns": 0
}
```

No repo.

Una llamada tiny.

Respuesta:

```json
{
  "decision": "EXTEND",
  "additionalCredits": 4,
  "reason": "..."
}
```

Eso sí podría tener buen ROI.

---

# Pondría además un máximo por task, no sólo por Planner run

Esto evita otro problema.

No quieres:

```text
Planner run 1 → 14
Planner run 2 → 14
Planner run 3 → 14
```

silenciosamente.

Tendría:

```text
plannerTaskBudget
```

por `requirementVersion`.

Por ejemplo:

```text
normal          18
high complexity 24
absolute watch  28
```

Entonces un delta Planner reutiliza el saldo.

---

# Y el budget debe cambiar entre `preimplementation` y `delta`

Esto es fundamental.

Actualmente comparten demasiado comportamiento.

Yo esperaría:

```text
preimplementation
→ 10–18

delta
→ 4–8
```

Porque un delta Planner debería tener:

```text
prior PLAN
+
changed requirements
+
changed evidence
```

No volver a planificar todo.

Si un delta cuesta 15 créditos, probablemente la implementación de delta planning está fallando.

---

# También cambiaría `maxDiscoveryCalls`

Ahora tienes esencialmente:

```text
3 calls
o
4 si relaxed
```

Esto es arbitrario.

Una sola llamada muy pesada puede consumir mucho; cuatro pequeñas pueden consumir poco.

Lo dejaría como **secondary circuit breaker**, no como budget primario.

Por ejemplo:

```text
maxDiscoveryCalls:
small     3
standard  5
large     7
```

pero siempre gobernado primero por ROI.

---

# Qué objetivo pondría en producción

No optimizaría por:

> planner average credits.

Optimizaría por:

# `PLAN success rate / task`

Objetivo:

```text
valid PLAN first attempt      >= 90%
budget aborts                 < 10%
same-envelope retry           ~0%
requirements coverage        100%
default escalation accuracy  monitored
```

Si hoy estás aproximadamente en:

```text
30% completion
70% budget failure
```

el sistema está claramente en el lado equivocado de la curva.

---

# Incluso aceptaría que el Planner cueste 12–15 créditos

Porque Planner no se ejecuta en cada tarea.

Recuerda la arquitectura:

```text
simple task
→ NO Planner

localized bug
→ NO Planner

mechanical change
→ NO Planner

coordination risk >= threshold
→ Planner
```

Es decir:

> precisamente porque Planner ya es **sparse**, podemos permitirle ser competente cuando sí aparece.

No tiene demasiado sentido invocarlo sólo en las tareas complejas y luego darle **menos recursos de los que necesita para las tareas complejas**.

---

# Ésta es la contradicción actual

```text
Planner only when:
task is coordination-heavy
```

pero:

```text
Planner budget:
optimized for a tiny planning task
```

Eso es lo que corregiría.

---

# Mi propuesta concreta para V6.2

Lo llamaría:

## `AdaptivePlannerGovernor`

Con este flujo:

```text
Scout
   ↓
coordinationRisk
   ↓
build PLANNER_PACKET
   ↓
estimate complexity
   ↓
┌─────────────────────────────────┐
│ Planner envelope                │
│                                 │
│ delta-small       6 / 8         │
│ standard         10 / 14        │
│ high             14 / 18        │
│ large-spec       16 / 20        │
└─────────────────────────────────┘
   ↓
Planner
   ↓
75–80% budget
   ↓
PlannerROI
   │
   ├─ good progress  → +4 bounded
   ├─ low progress   → fallback
   └─ ambiguous      → Luna arbiter
   ↓
PLAN
```

Donde las parejas son aproximadamente:

```text
target / abort-watch
```

y con un total por requirementVersion de quizá:

```text
24 credits
```

como primera calibración.

---

# Y agregaría telemetría específica

```text
plannerComplexityBand
plannerInitialEnvelope
plannerExtensions
plannerCredits
plannerModelCalls
plannerDiscoveryTools
requirementsAtStart
requirementsCovered
slicesProduced
plannerProgressEvents
plannerFallbackReason
plannerBudgetAbort
plannerSuccess
```

Después de 20–30 tasks reales podremos calibrar los thresholds con datos.

No tendremos que adivinarlos.

---

# Mi cambio inmediato incluso antes de V6.2

Si quieres hacer una modificación mínima ya:

```text
target: 5 → 10
abort-watch: 6 → 14
reserve: 2 → 3
```

y:

```text
discoveryCeiling ≈ 10–11
```

sería mucho más razonable que lo actual.

Pero lo consideraría una **medida provisional**.

La solución que merece tu arquitectura es el governor adaptativo.

---

Y hay una razón adicional por la que creo que vale la pena: tu sesión reciente consiguió que **cheap + rollover + shadow** hicieran bastante trabajo, mientras Planner siguió siendo uno de los principales puntos de atasco. Texto pegado El siguiente gran ahorro probablemente ya no está en apretar más a MAI; está en lograr que **las pocas llamadas premium que sí decidimos hacer tengan presupuesto suficiente para terminar su trabajo a la primera**.


SUPER IMPORTANTE *PLAN ROLLOVER IMPLEMENTATION*

Sí. Y aquí creo que encontramos **el verdadero problema del Planner**, más importante incluso que subirle el budget:

> **un plan grande no debería tener que caber entero en una sola ejecución del Planner.**

Ahora mismo el sistema trata el PLAN casi como una transacción atómica:

```text
entra Planner
   ↓
investiga
   ↓
produce PREMIUM_PROBE_JSON completo
   ↓
si se acaba budget antes
   ↓
PLANNER_FALLBACK
   ↓
implementationReady=false
```

Para planes amplios esto es una mala arquitectura.

Y tu ejecución lo demuestra: el Planner se queda sin presupuesto, no produce PLAN, después aparecen fallback, otro Scout, nuevos intentos de worker y otro Premium Probe. Texto pegado En las incidencias de la misma sesión incluso quedó registrado que el probe podía consumir alrededor de 8 créditos y abortar dejando una tarea que seguía necesitando PLAN. Texto pegado

Eso no debería ocurrir aunque el plan necesitara **25 créditos**.

## El problema no es que el governor aborte

Un governor siempre necesita algún límite.

El problema es que:

```text
Planner abort
=
planning lost / unusable
```

Debería ser:

```text
Planner reaches checkpoint
=
persist progress
→ fresh context
→ continue planning
```

Exactamente igual que ya hacemos con implementation.

---

# El Planner necesita rollovers también

Ya resolviste esto para cheap workers:

```text
MAI
↓
context/cost pressure
↓
persist shadow
↓
rollover
↓
continue exact remainder
```

Pero el Planner todavía funciona prácticamente como:

```text
Sonnet
↓
budget pressure
↓
abort
↓
¯\_(ツ)_/¯
```

Yo le aplicaría **la misma filosofía durable**.

```text
Planner turn 1
     ↓
PLAN_CHECKPOINT
     ↓
fresh Planner
     ↓
PLAN_CHECKPOINT
     ↓
fresh Planner
     ↓
FINAL PLAN
```

Y el usuario no debería enterarse.

---

# La solución correcta no es un PLAN monolítico

Para una especificación enorme, ni siquiera intentaría que el Planner produzca de una sola vez:

- todas las slices;
- todos los paths;
- todos los symbols;
- todos los AC;
- toda la requirement coverage;
- todas las dependencies;
- todas las decisiones;
- todos los do-not-change.

Eso crece aproximadamente con el tamaño del requerimiento.

Llegará un momento en el que **el propio output estructurado** sea demasiado caro.

En vez de eso haría un:

# Hierarchical Plan

Primero:

```text
PLAN_ROOT
```

muy compacto.

Ejemplo:

```json
{
  "decision": "cheap_slices",
  "domains": [
    "supervisor-contract",
    "planner-governor",
    "shadow-validation",
    "git-publication"
  ],
  "sliceGroups": [
    {
      "id": "G1",
      "goal": "Supervisor compatibility",
      "requirements": ["REQ-1", "REQ-2", "REQ-4"]
    },
    {
      "id": "G2",
      "goal": "Planner resilience",
      "requirements": ["REQ-3", "REQ-7"]
    }
  ]
}
```

Eso puede salir relativamente barato.

Después sólo expandes:

```text
G1
```

cuando vas a implementarlo.

---

# Quedaría así

```text
                   REQUIREMENTS
                        │
                        ▼
                 MACRO PLANNER
                        │
                    PLAN_ROOT
                 /      |      \
               G1       G2      G3
               │
               ▼
        expand group G1
               │
          PLAN_SLICE_SET
               │
        implementation
               │
          validation
               │
               ▼
        expand group G2
```

Esto tiene una ventaja enorme:

> **Nunca necesitas planear con máxima resolución trabajo que quizá cambiará después de implementar los primeros slices.**

---

# De hecho es mejor ingeniería

Imagina una tarea de 30 requerimientos.

Hoy quieres:

```text
Planner
→ conoce los 30
→ diseña 12 slices exactos
```

Pero después de implementar los primeros dos:

```text
source changed
tests reveal something
architecture becomes clearer
```

Los slices 8–12 pueden quedar obsoletos.

Entonces pagaste Sonnet para crear detalle que nunca utilizarás.

Con planning jerárquico:

```text
30 requirements
↓
macro structure
↓
detail only next 2–3 slices
```

es más barato y más adaptable.

---

# Yo tendría tres niveles

## L0 — `PLAN_ROOT`

Siempre obligatorio para coordinación alta.

Muy compacto:

```text
objective
requirement groups
dependency DAG
open decisions
external evidence
implementation strategy
```

Target quizás:

```text
4–6 credits
```

---

## L1 — `PLAN_GROUP`

Expande una zona.

```text
G1
├── slices
├── paths
├── target symbols
├── invariants
└── acceptance mappings
```

Otros:

```text
4–8 credits
```

---

## L2 — `SLICE_CAPSULE`

Determinista, sin Planner fuerte si es posible.

```text
exact files
exact symbols
exact criterion
exact next action
```

Y esto va a MAI.

---

# Esto resuelve el caso “el PLAN requiere 30 créditos”

En vez de:

```text
Planner budget = 18
plan needs = 30
→ FAIL
```

tienes:

```text
ROOT = 5
GROUP 1 = 6
GROUP 2 = 5
GROUP 3 = 7
GROUP 4 = 4

total = 27
```

pero **nunca 27 en una sola context window/turn**.

Y quizá:

```text
G3 changes after G1 implementation
```

por lo que regeneras sólo G3.

---

# El governor debería gobernar una etapa, no toda la planificación

Ésta es la distinción fundamental.

No:

```text
Planner budget per complete PLAN = 14
```

sino:

```text
Planner budget per planning epoch = 10–14
```

con:

```text
taskPlannerBudget = 30–40
```

como límite acumulado muy superior.

Por ejemplo:

```text
epoch target     10
epoch ceiling    14

task soft total  24
task hard watch  36
```

Cada epoch tiene que producir **un checkpoint útil**.

---

# `PLAN_CHECKPOINT`

Crearía un artifact explícito.

```json
{
  "kind": "PLAN_CHECKPOINT",
  "requirementVersion": 4,
  "planningEpoch": 2,

  "requirements": {
    "total": 24,
    "classified": 24,
    "covered": 17
  },

  "completed": {
    "groups": ["G1", "G2"]
  },

  "inProgress": {
    "group": "G3"
  },

  "knownDecisions": [],
  "externalEvidence": [],

  "remaining": [
    "REQ-18",
    "REQ-19",
    "REQ-20"
  ]
}
```

El siguiente Planner recibe **esto**, no toda la conversación.

---

# Cuando se acerca al budget

No pediría PLAN final inmediatamente siempre.

Hoy el steering básicamente dice:

> stop discovery, emit `PREMIUM_PROBE_JSON` now.

Eso está bien para planes pequeños.

Para grandes:

```text
80% epoch budget
       ↓
can finalize current planning unit?
   ┌───────┴────────┐
  yes               no
   │                 │
finalize        PLAN_CHECKPOINT
                     │
                 fresh context
```

Nunca:

```text
budget exceeded
→ throw
→ supervisor has to figure out what to do
```

---

# Y el rollover debe ser automático

No le preguntaría al usuario:

> “¿quieres darle otros 5 créditos al Planner?”

si:

- mismo task;
- misma requirementVersion;
- mismo role Planner;
- mismo scope;
- no cambia de modelo/profile;
- total planning budget sigue dentro del task envelope.

Eso es mecánica interna.

Sería:

```text
Planner epoch 1
→ checkpoint
→ auto rollover

Planner epoch 2
→ checkpoint
→ auto rollover
```

Hasta:

```text
taskPlannerSoftLimit
```

---

# ¿Cuándo sí parar?

Tres casos.

## 1. ROI bajo

```text
last 5 credits
→ 0 new requirement coverage
→ 0 slices/groups
→ repeated reads
```

Entonces:

```text
STOP
```

No importa que queden 20 créditos.

---

## 2. External unknown

Ejemplo:

```text
Spotify API behavior unknown
Vizio hardware behavior unknown
```

Más Planner no ayuda.

```text
external_evidence_required
```

---

## 3. Total task budget excesivo

Por ejemplo:

```text
plannerTaskCredits >= 30
```

sin convergencia.

Aquí sí:

```text
Luna Critic
```

o usuario si hay una decisión material.

---

# Aquí sí usaría un árbitro

Pero no para cada extensión.

Haría:

```text
Planner epoch reaches limit
        ↓
deterministic ROI
        │
  ┌─────┼──────────┐
  │     │          │
high   low      ambiguous
  │     │          │
roll   stop      Luna Arbiter
```

El árbitro recibe sólo métricas y checkpoint.

No repo.

---

# Incluso Luna podría detectar un Planner enfermo

Ejemplo:

```json
{
  "creditsSpent": 17.4,
  "epochs": 2,

  "requirements": {
    "total": 25,
    "covered": 9
  },

  "newCoverageLastEpoch": 0,
  "repeatedReads": 7,
  "groupsProduced": 1
}
```

Luna:

```text
STOP_AND_RESCOUT
```

vs:

```json
{
  "covered": 22,
  "newCoverageLastEpoch": 7,
  "groupsProduced": 4
}
```

→

```text
EXTEND_ONE_EPOCH
```

---

# Y hay otro patrón que creo que te conviene: progressive planning

No necesitas tener 100% del PLAN para empezar siempre.

Supón:

```text
Requirements 1–8
→ completely understood
→ independent

Requirements 9–18
→ planning still ongoing
```

¿Por qué bloquear toda implementación?

Puedes declarar:

```text
PLAN_ROOT
├── G1 READY
├── G2 READY
└── G3 PLANNING
```

Entonces:

```text
MAI implements G1
          │
          ├───────── Planner continues G3
          │
          ▼
Validator G1
```

Esto introduce **planning pipelining**.

---

# Pero con una regla estricta

Sólo implementar grupos cuya dependencia esté cerrada.

```text
group.status = READY
openDecisions = 0
externalEvidence blockers = 0
requirements covered = 100% for that group
```

Entonces es seguro.

No necesitas esperar al resto.

---

# Esto haría el sistema mucho más rápido en tasks enormes

Hoy:

```text
Scout
→ Planner huge
→ wait
→ Planner fail
→ recover
→ implementation
```

Podría ser:

```text
Scout
→ PLAN_ROOT

             ┌→ Planner G2
             │
MAI G1 ──────┤
             │
Validator G1 │
             └→ Planner G3
```

Y ahí el multi-agent system **sí empieza a justificar su complejidad**.

---

# De hecho V6 ya tiene muchas piezas para hacerlo

No tendrías que reconstruir todo.

Ya tienes:

```text
RequirementItems
PLAN artifacts
slices
dependencies
completedPlanSlices
Validator
TASK_CAPSULE
fresh rollover
durable artifacts
planner delta
```

Falta principalmente cambiar:

```text
PLAN = one atomic artifact
```

por:

```text
PLAN_ROOT
+
PLAN_GROUP[]
+
PLAN_CHECKPOINT[]
```

---

# Compatibilidad

Incluso puedes mantener:

```text
PLAN-xxx
```

como vista materializada.

Ejemplo:

```text
PLAN_ROOT + current PLAN_GROUPS
          ↓
materializeCurrentPlan()
          ↓
legacy PLAN shape
```

Así no tienes que reescribir todo el scheduler inmediatamente.

---

# Yo cambiaría también la semántica de fallback

Hoy `PLANNER_FALLBACK` es básicamente:

```text
planning failed
implementationReady=false
```

Yo lo separaría.

### `PLAN_CHECKPOINT`

Trabajo válido, no terminado.

```text
continue_planning
```

### `PLANNER_BLOCKED`

Falta información externa/decisión.

```text
external action required
```

### `PLANNER_FAILED`

Error real / low ROI.

```text
rescout / critic
```

No son lo mismo.

---

# Y jamás convertiría “budget reached” en `FAILED`

Budget reaching should normally be:

```text
YIELD
```

como un scheduler.

Ésta es quizás la mejor palabra conceptual:

# **Planner cooperative yielding**

```text
Planner
  ↓
budget quantum exhausted
  ↓
persist
  ↓
yield
  ↓
scheduler decides next epoch
```

No:

```text
throw PREMIUM_PROBE_BUDGET_GUARD
```

para la situación normal.

`PREMIUM_PROBE_BUDGET_GUARD` debería significar:

> el Planner ignoró el yield / runaway.

No:

> utilizó su quantum normalmente.

---

# Esto es prácticamente cómo tratarías un proceso

No matas un proceso porque agotó su time slice.

Lo preemptas y reanudas.

Actualmente haces:

```text
planning quantum exhausted
→ exception
```

Yo haría:

```text
planning quantum exhausted
→ checkpoint + yield
```

Ése es el cambio arquitectónico.

---

# Propuesta concreta para V6.2

```text
ADAPTIVE PLANNING

Task
 │
 ▼
Scout
 │
 ▼
PLAN_ROOT
 │
 ├──── G1 READY ─────→ MAI
 │
 ├──── G2 READY
 │
 └──── G3 PLANNING
             │
             ▼
       Planner Epoch
             │
      ┌──────┴──────┐
      │             │
    finish        quantum
      │           exhausted
      │             │
      │       PLAN_CHECKPOINT
      │             │
      │         ROI Governor
      │        /     |      \
      │     resume  stop   critic
      │
      ▼
 PLAN_GROUP READY
```

---

# Presupuestos que probaría

No los tomaría como definitivos, pero partiría de:

```text
ROOT:
target 6
watch 9

GROUP epoch:
target 8
watch 12

delta:
target 5
watch 8

task planning:
soft 24
watch 36
```

Y extensión automática basada en ROI.

Eso permite una tarea grande gastar:

```text
6 + 8 + 8 = 22
```

sin que parezca un error.

---

# Lo más importante

Tienes razón en que la app actual **maneja fatal el caso de plan mayor que budget**.

Porque mezcla dos conceptos:

```text
budget exhausted
```

y:

```text
planning failed
```

No deberían ser equivalentes.

La semántica correcta debería ser:

```text
budget quantum exhausted
→ checkpoint
→ yield
→ resume
```

y sólo:

```text
no progress / contradiction / external dependency
```

debe transformarse en un verdadero bloqueo.

Si haces este cambio, el budget deja de ser una apuesta del tipo:

> “espero que Sonnet termine antes de 14 créditos”

y pasa a ser un **scheduler de planificación durable**, que encaja muchísimo mejor con todo lo que ya construiste en V5/V6.
