# Copilot Orchestrator V5.0.2

## Execution Intelligence, Autonomy & Evidence Discipline

**Documento técnico de alcance, causas, razones, arquitectura, contratos y criterios de aceptación**

---

## 1. Propósito

V5.0.2 tiene como objetivo corregir una nueva clase de problemas que aparece después de las mejoras estructurales de V5/V5.0.1.

V5 ya mejoró considerablemente:

- memoria durable;
- continuidad entre sesiones;
- separación de Scout / Validator / Planner / Implementation;
- cheap-first;
- context capsules;
- PatchGraph;
- repair governors;
- aislamiento de herramientas;
- ejecución protegida;
- autorización estructurada;
- telemetría;
- trazabilidad;
- clasificación de fallos.

V5.0.1 añadió además:

- clasificación correcta entre fallo real de validación y fallo de infraestructura;
- `TOOL_FAILURE_ARTIFACT`;
- circuit breaker;
- precedencia de PLAN vigente sobre evidencia Scout antigua;
- cobertura obligatoria de criterios por el Planner.

Sin embargo, los workloads reales revisados muestran que todavía queda un problema más arriba en la arquitectura:

> **el Orchestrator puede escoger correctamente modelos, planes y herramientas, pero aun escoger incorrectamente el workflow global de ejecución.**

Dos ejecuciones históricas de V4.5.1 muestran este problema desde ángulos distintos.

En una transformación trivial de CSV, el sistema trató una tarea local y determinista como ingeniería sobre un repositorio, llegando a exigir `git init` para poder continuar.

En un workload legítimamente de ingeniería sobre Quarkus, el sistema tenía capacidad técnica para levantar el backend y ejecutar el E2E, pero inicialmente delegó esas acciones al usuario. Después de la queja del usuario, el mismo worker terminó realizándolas satisfactoriamente por sí mismo.

Por tanto, el foco de V5.0.2 debe ser:

> **decidir mejor cuándo orquestar, cuándo ejecutar, cuándo pedir intervención humana y qué nivel de certeza tiene cada conclusión.**

---

# 2. Tesis arquitectónica

V5.0.2 introduce una nueva capa conceptual:

```text
                   USER REQUEST
                        │
                        ▼
              EXECUTION INTELLIGENCE
                        │
         ┌──────────────┼──────────────┐
         │              │              │
         ▼              ▼              ▼
  execution mode   ownership       evidence
  classification   resolution      discipline
         │              │              │
         └──────────────┼──────────────┘
                        ▼
                 CONTROL PLANE
                        │
            ┌───────────┴───────────┐
            ▼                       ▼
     DIRECT UTILITY          REPO ENGINEERING
            │                       │
            ▼                       ▼
      local execution       Scout / PLAN / Worker
```

El principio principal es:

> **No todo trabajo debe convertirse en un objective/sprint.**

Y, dentro del trabajo que sí debe ser orquestado:

> **No toda acción que el sistema pueda ejecutar debe convertirse en una instrucción para el usuario.**

---

# 3. Evidencia que motiva V5.0.2

## 3.1 Caso A — Transformación CSV sin repositorio

El usuario pidió separar registros de un CSV en archivos `.txt` agrupados por OC.

La operación conceptual era:

```text
read transformed.csv
        ↓
parse
        ↓
group by OC
        ↓
write OC.txt
        ↓
validate file count/content
```

No necesitaba:

- Git;
- baseline;
- sprint;
- Scout;
- PLAN;
- commit;
- branch;
- repo semantics.

Sin embargo, el flujo terminó explorando repetidamente `project_context`, creando machinery de sprint/decisiones y, finalmente, pidiendo `git init` para poder ejecutar mediante workers.

El problema no fue el modelo usado.

El problema fue:

```text
wrong execution mode
```

---

## 3.2 Caso B — E2E Quarkus que el sistema podía ejecutar

En otro run sí existía un repositorio real, backend, `.env`, Postman, DB y pruebas E2E.

La petición era legítimamente de ingeniería.

El sistema, sin embargo, terminó indicando al usuario que levantara Quarkus y ejecutara el script Python.

Posteriormente, después de que el usuario reclamara que había pedido que el sistema hiciera el trabajo, el worker sí logró:

- levantar/arreglar el entorno;
- resolver TLS;
- encontrar un `medicoId` útil;
- ejecutar los tres escenarios;
- obtener exit code 0.

Por tanto:

```text
capability unavailable    ❌
ownership decision wrong  ✅
```

---

## 3.3 Blockers declarados sin suficiente inspección

El sistema llegó a asumir que el entorno no podía levantarse por falta de configuración.

Después el usuario indicó que existía `.env` y acceso a DB.

La ejecución posterior confirmó conexión real a SQL Server y reveló un problema diferente:

```text
Port 8080 seems to be in use
```



La secuencia incorrecta fue:

```text
infer missing dependency
        ↓
declare blocker
        ↓
delegate to user
```

cuando debía ser:

```text
inspect
attempt
observe
classify
```

---

## 3.4 Hipótesis promovidas prematuramente a causa raíz

El análisis inicial también presentó una hipótesis como “causa exacta”, aun cuando la evidencia visual no sustentaba completamente esa conclusión.

Después de que el usuario corrigiera la interpretación de la UI, el análisis tuvo que cambiar.

Esto revela un problema diferente:

```text
plausible explanation
        ↓
insufficient evidence discipline
        ↓
"confirmed root cause"
```

V5.0.2 debe impedir esta promoción prematura.

---

# 4. Objetivos de V5.0.2

V5.0.2 debe mejorar cuatro propiedades.

## 4.1 Autonomía

Cuando el usuario pide ejecución y el sistema posee capacidad técnica suficiente:

```text
system performs action
```

no:

```text
system gives commands to user
```

---

## 4.2 Invisibilidad del orchestration layer

Para tareas triviales:

```text
orchestration overhead ≈ 0
```

La existencia del MCP no debe convertir toda operación en un sprint.

---

## 4.3 Disciplina epistemológica

Debe existir diferencia estructural entre:

```text
Observed
Correlated
Hypothesis
Confirmed root cause
```

---

## 4.4 Intervención humana sólo cuando aporta autoridad o información

El usuario debe intervenir por:

- decisiones reales;
- permisos;
- secrets no disponibles;
- interacción física;
- autenticación humana;
- cambios de riesgo;
- cambios de producto.

No por:

- elegir `cheap`;
- repetir Validator;
- resolver mechanics de rollover;
- preparar Git internamente;
- levantar un servicio que el worker puede levantar;
- ejecutar un script local ya permitido.

---

# 5. Alcance propuesto

```text
V5.0.2
│
├── P0  Execution Mode Classification
├── P0  Repositoryless Utility Execution
├── P0  Explicit Workflow Constraint Precedence
├── P0  Execution Ownership Guard
├── P0  Blocker Evidence Guard
├── P0  Internal Decision Suppression
├── P0  Automatic Same-Lane Cheap Rollover
├── P0  Validator Required By Control Plane
│
├── P1  Claim Confidence Guard
├── P1  Authoritative Requirement Items
├── P1  Strict Deferral Authority
├── P1  Failure-Aware Circuit Breaker
├── P1  Planner Budget Discipline
├── P1  GITOP Deterministic Read
├── P1  Authorization Compiler
│
├── P2  Utility Validation Profile
├── P2  Execution/Ownership Metrics
└── P2  Finalization Semantics / Deferred Coverage
```

---

# 6. P0 — Execution Mode Classification

## 6.1 Problema

Actualmente la integración comienza esencialmente con:

```text
project_context
```

antes de haber determinado si la petición del usuario pertenece siquiera al dominio del Orchestrator.

Eso hace que una operación local como:

```text
CSV → múltiples TXT
```

entre accidentalmente al workflow de repositorio.

La skill actual todavía tiene ese riesgo conceptual: comienza por `project_context` y, si no encuentra repo, conduce al supervisor hacia selección de repositorio.

---

## 6.2 Causa

La arquitectura actual responde primero:

> ¿en qué repo estoy?

cuando debería responder primero:

> ¿esta tarea necesita un repo?

El prerequisite está evaluado en el orden equivocado.

---

## 6.3 Cambio propuesto

Añadir una clasificación anterior a cualquier operación MCP costosa.

```ts
type ExecutionMode =
  | "REPO_ENGINEERING"
  | "ADHOC_UTILITY"
  | "ARTIFACT_TRANSFORM"
  | "ANALYSIS_ONLY";
```

### REPO_ENGINEERING

Usar cuando exista:

- modificación de código;
- refactor;
- debugging;
- tests;
- build;
- repository architecture;
- Git;
- release;
- multi-file implementation;
- durable objective.

### ADHOC_UTILITY

Usar para:

- scripts locales puntuales;
- renames;
- split/merge;
- conversiones;
- organización de archivos;
- procesamiento determinista;
- generación masiva;
- tareas que el usuario explícitamente declara sin proyecto/repo.

### ARTIFACT_TRANSFORM

Usar cuando input/output principal sean artifacts:

```text
CSV → TXT
JSON → CSV
PDF → extracted data
folder → archive
```

### ANALYSIS_ONLY

Usar cuando no sea necesario mutar filesystem/repo.

---

# 7. Eligibility Gate antes de `project_context`

La integración debe comenzar con:

```text
STEP 0 — ORCHESTRATION ELIGIBILITY
```

No con `project_context`.

Regla de la skill:

```text
Before using project_context, determine whether the request
actually requires repo-backed engineering orchestration.

Do not use Copilot Orchestrator for simple non-repository
file transformations, local scripts, bulk filesystem
operations or tasks explicitly described by the user as
not requiring a project/repository.

Never ask the user to initialize Git solely to make
Orchestrator applicable.
```

---

# 8. `project_context` debe distinguir non-repo de multi-repo

Actualmente:

```text
no detected repo
→ requiresRepoSelection = true
```

no distingue entre:

### Caso A

```text
/data/
└── transformed.csv
```

y:

### Caso B

```text
/work/
├── users-service/.git
├── billing-service/.git
└── notifications/.git
```

Debe devolver estados distintos.

```ts
type ProjectContextMode =
  | "repo"
  | "multi_repo"
  | "non_repo";
```

Ejemplo non-repo:

```json
{
  "mode": "non_repo",
  "repo": null,
  "repoCandidates": [],
  "orchestrationEligible": false,
  "requiresRepoSelection": false
}
```

Ejemplo multi-repo:

```json
{
  "mode": "multi_repo",
  "repo": null,
  "repoCandidates": [
    "/work/users-service",
    "/work/billing-service"
  ],
  "orchestrationEligible": true,
  "requiresRepoSelection": true
}
```

---

# 9. P0 — Repositoryless Utility Execution

## 9.1 Problema

Aunque el supervisor clasifique correctamente una tarea como utility, V5 necesita una forma de ejecutarla sin fabricar Git.

---

## 9.2 Principio

```text
Repo engineering:
Git baseline required.

Utility execution:
Filesystem workspace required.
Git irrelevant.
```

---

## 9.3 Nueva lane

Propuesta:

```text
utility_worker
```

o:

```text
utility_run
```

Características:

```text
profile: cheap
repo: null
workspaceRoot: explicit
Git tools: unavailable
baseline: none
PLAN: normally none
Scout: normally none
source_edit: scoped utility filesystem tool
worker_exec: sandboxed
network: none by default
```

---

## 9.4 Scope

```json
{
  "inputPaths": [
    "transformed.csv"
  ],
  "outputDirectories": [
    "output_ocs"
  ],
  "allowCreate": true,
  "allowDelete": false,
  "networkPolicy": "none"
}
```

---

# 10. Trivial Task Fast Path

Un ADHOC_UTILITY no debería utilizar:

```text
Scout
Planner
premium_probe
Sprint planning
repair architecture
```

por defecto.

Flujo:

```text
request
  ↓
mode = ADHOC_UTILITY
  ↓
cheap utility worker
  ↓
execute
  ↓
light validation
  ↓
done
```

Objetivo:

```text
Scout calls:       0
Planner calls:     0
Sonnet calls:      0
User decisions:    0
Cheap worker:      1
Validator:         0–1
```

---

# 11. P0 — Explicit Workflow Constraint Precedence

## Problema

El usuario había dicho explícitamente:

> no es necesario un repo, ni proyecto.

La arquitectura continuó intentando imponer Git.

---

## Cambio

Introducir un concepto durable:

```text
USER_NEGATED_REQUIREMENT
```

Ejemplos:

```text
repoRequired=false
buildRequired=false
testsRequired=false
commitRequired=false
networkRequired=false
```

Regla:

```text
An explicit user negation is authoritative.

The supervisor cannot silently reintroduce the negated
requirement as an orchestration prerequisite.
```

---

## Excepción

Sólo puede contradecirse si existe una limitación técnica real.

En ese caso:

```text
1. search internal alternative
2. explain technical limitation
3. ask only if no viable internal route exists
```

Nunca:

```text
"No repo needed"
       ↓
"Run git init"
```

---

# 12. P0 — Execution Ownership Guard

Este es uno de los hallazgos más importantes del segundo run.

## 12.1 Problema

El usuario dijo:

> haz la opción A por mí.

Pero el sistema volvió a pedirle ejecutar:

```text
mvn quarkus:dev
python3 test_e2e...
```

A continuación, el propio worker demostró que sí podía ejecutar el flujo.

---

## 12.2 Causa

Falta una regla explícita de ownership.

Actualmente existe lógica sobre:

```text
qué modelo
qué lane
qué permisos
```

pero no una decisión estructural:

```text
who owns execution?
```

---

## 12.3 Nuevo guard

```text
EXECUTION_OWNERSHIP_GUARD
```

Regla:

```text
If user requested execution:

    if system_has_capability(action):
        system owns execution

    else:
        user action may be requested only with an explicit
        user-action-required reason.
```

---

## 12.4 Razones válidas para handoff al usuario

```ts
type UserActionReason =
  | "PHYSICAL_INTERACTION"
  | "SECRET_UNAVAILABLE"
  | "EXTERNAL_INTERACTIVE_AUTH"
  | "SAFETY_APPROVAL"
  | "PRIVILEGE_BOUNDARY"
  | "UNAVAILABLE_CAPABILITY"
  | "EXTERNAL_DEVICE_ACCESS";
```

---

## 12.5 Razones inválidas

No son razones válidas:

```text
"it's easier"
"run this and tell me ready"
"the worker usually doesn't..."
"I assumed environment X was unavailable"
"the command is straightforward"
```

si el runtime posee capacidad para hacerlo.

---

# 13. `USER_ACTION_REQUIRED`

Cualquier solicitud al usuario de ejecutar una acción debe generar un objeto explícito:

```json
{
  "kind": "USER_ACTION_REQUIRED",
  "reason": "EXTERNAL_INTERACTIVE_AUTH",
  "action": "complete device login",
  "whySystemCannotPerform": "...",
  "resumeCondition": "authentication completed"
}
```

Sin este objeto, el supervisor no debe delegar ejecución.

---

# 14. Métrica nueva: `avoidableUserActionCount`

Registrar:

```text
userActionRequests
requiredUserActions
avoidableUserActions
```

Ejemplo:

```text
ask user to approve production deploy
→ required

ask user to physically press TV pairing button
→ required

ask user to run Python test that worker can run
→ avoidable
```

Objetivo para V5.0.2:

```text
avoidableUserActionCount → 0
```

---

# 15. P0 — Blocker Evidence Guard

## 15.1 Problema

El Orchestrator declaró que el entorno probablemente no podía arrancar sin haber comprobado:

- `.env`;
- configuración existente;
- Postman;
- procesos;
- puerto;
- startup real.

Más tarde, la ejecución mostró que DB sí era accesible y que el problema concreto era el puerto 8080 ocupado.

---

## 15.2 Nuevo contrato

Antes de retornar:

```text
BLOCKED
```

por una causa técnica verificable:

```text
BLOCKER_EVIDENCE_GUARD
```

debe exigir evidencia.

---

## 15.3 Ejemplo

Para:

```text
missing environment configuration
```

requiere, según corresponda:

```text
inspect documented configuration source
inspect .env/example
inspect active process environment if safe
attempt bounded startup
capture actual failure
```

Para:

```text
port unavailable
```

requiere:

```text
attempt bind/start
or
inspect listening process
```

Para:

```text
database unavailable
```

requiere:

```text
config exists
+
actual bounded connection/startup evidence
```

---

# 16. `BLOCKER_PACK`

```json
{
  "kind": "BLOCKER_PACK",
  "claim": "Backend cannot start because DB configuration is absent",
  "checks": [
    {
      "id": "config-env",
      "status": "observed|missing|unavailable"
    }
  ],
  "attemptedExecution": true,
  "observedFailure": "...",
  "confidence": "confirmed|hypothesis",
  "remainingChecks": []
}
```

No debe poder declararse blocker confirmado si:

```text
remainingChecks != []
```

y esas comprobaciones son realizables por el sistema.

---

# 17. P1 — Claim Confidence Guard

## 17.1 Problema

Un análisis temprano promovió una explicación plausible a “causa exacta” antes de realizar una reproducción discriminante.

El usuario posteriormente corrigió la lectura de la evidencia.

---

## 17.2 Niveles

```ts
type ClaimConfidence =
  | "OBSERVED"
  | "CORRELATED"
  | "HYPOTHESIS"
  | "CONFIRMED_ROOT_CAUSE";
```

---

## OBSERVED

Demostrado directamente por:

- código;
- output;
- runtime;
- test;
- artifact;
- estado.

---

## CORRELATED

Dos o más observaciones soportan la conclusión, pero no eliminan todas las alternativas.

---

## HYPOTHESIS

Explicación compatible con la evidencia.

---

## CONFIRMED_ROOT_CAUSE

Requiere evidencia discriminante reproducible.

Ejemplo:

```text
before fix → failure
exact bounded change
after fix → failure disappears
alternative explanations controlled
```

---

# 18. Claim objects en EVIDENCE_PACK

```json
{
  "claims": [
    {
      "id": "CLAIM-1",
      "statement": "Session id may be stale",
      "confidence": "HYPOTHESIS",
      "evidence": [
        "ART-..."
      ],
      "alternatives": [
        "DB state mismatch",
        "pause already closed"
      ]
    }
  ]
}
```

---

# 19. Language guard

Los modelos no deben usar expresiones equivalentes a:

```text
root cause confirmed
exact cause
definitively caused by
```

cuando el claim no sea:

```text
CONFIRMED_ROOT_CAUSE
```

---

# 20. P0 — Internal Decision Suppression

## Problema

En varios workloads el usuario fue expuesto a decisiones sobre mecanismos internos:

```text
cheap vs normal route
retry Scout
rollover
Validator route
baseline mechanics
planner mechanics
```

cuando el objetivo del usuario ya estaba claro.

---

## Regla

Crear:

```ts
function requiresUserDecision(decision): boolean
```

Devuelve `true` sólo si cambia:

- comportamiento del producto;
- scope;
- seguridad;
- infraestructura externa;
- coste extraordinario;
- privilegio;
- publicación;
- irreversible action.

---

## Decisiones internas

No preguntar por:

```text
cheap → cheap rollover
Validator after planned slice
new fresh cheap session
reuse EVID
bounded Scout delta
retry after transient internal state
```

si no cambia ninguna autoridad.

---

# 21. P0 — Automatic Same-Lane Cheap Rollover

El segundo run histórico también mostró:

```text
continue_worker
→ timeout/problem
→ rollover
→ not authorized
→ decision
```



Esto es orchestration tax.

---

## Regla

```text
If:
  profile == cheap
  same task
  same objective
  same PLAN slice
  same write scope
  same network policy
  same execution policy
  no budget escalation
  no privilege escalation

Then:
  rollover may proceed automatically.
```

---

# 22. Diferencia entre rollover y budget escalation

```text
new fresh context
same capability
same budget family
→ not a privilege escalation
```

versus:

```text
cheap → default
30 credits → 60 session cap
network none → unrestricted
new scope
→ authorization required
```

No deben usar la misma maquinaria.

---

# 23. Política inicial propuesta

```text
automaticCheapRolloversPerSlice = 1
automaticCheapRolloversPerTask = 2
```

Después:

```text
durable user preference
```

puede ampliar el límite.

Esto evita loops infinitos sin pedir permiso por cada refresh de contexto.

---

# 24. P0 — Validator Required By Control Plane

V5.0.1 ya corrige:

```text
current PLAN slice requires Validator
+
old Scout says something else
→ Validator wins
```

Eso está bien.

Pero debe generalizarse.

```ts
validatorRequiredByControlPlane =
    pendingPlanSliceValidation
 || finalValidation
 || pendingGitPrepareReview
 || activeValidationEnvelope;
```

Cuando esto sea verdadero:

```text
Scout route MUST NOT block Validator
```

---

# 25. Causa

Scout responde:

> qué acción parece apropiada desde la evidencia que vio.

Pero no es la autoridad sobre:

- cierre formal;
- revisión staged;
- obligaciones del PLAN;
- gates deterministas posteriores.

Por tanto:

```text
control-plane obligation
>
historical Scout recommendation
```

---

# 26. P1 — Authoritative Requirement Items

El coverage gate de V5.0.1 es útil pero incompleto.

Actualmente valida contra:

```text
task.acceptanceCriteria
```

Esto evita omitir un criterio durable.

Pero no garantiza cubrir cada requerimiento de un documento fuente.

---

# 27. Nuevo tipo `RequirementItem`

```ts
type RequirementItem = {
  id: string;
  authority:
    | "USER_MESSAGE"
    | "USER_PROVIDED_SPEC"
    | "RESOLVED_DECISION"
    | "DERIVED";
  text: string;
  sourceArtifactId?: string;
  sourceLocation?: string;
  status: "active" | "superseded" | "deferred";
};
```

---

# 28. Scout materializa requirements

Si el usuario dice:

> implementa `ref/mejoras_v5.0.1.md`

Scout debe extraer:

```text
REQ-1
REQ-2
REQ-3
REQ-4
REQ-5
```

antes de PLAN.

---

# 29. PLAN coverage

Planner debe cubrir:

```text
acceptanceCriteria
+
active authoritative RequirementItems
```

Ejemplo:

```json
{
  "requirementCoverage": [
    {
      "requirementId": "REQ-5",
      "disposition": "planned",
      "target": "authorization-envelope"
    }
  ]
}
```

---

# 30. P1 — Strict Deferral Authority

Actualmente un Planner puede usar:

```json
{
  "disposition": "deferred",
  "reason": "out of scope"
}
```

y superar el coverage gate mientras exista una razón no vacía.

Esto es demasiado permisivo.

---

## Nuevo contrato

```text
deferred requires authority
```

Tipos:

```ts
type DeferralAuthority =
  | { type: "USER_DECISION"; decisionId: string }
  | { type: "EXTERNAL_BLOCKER"; evidenceId: string }
  | { type: "TASK_SPLIT"; successorTaskId: string };
```

No existe:

```text
Planner decided it is out of scope.
```

---

# 31. P1 — Failure-aware Circuit Breaker

V5.0.1 implementa:

```text
3 infrastructure failures in turn
→ abort
```

Es una mejora enorme frente a los runs de 28/13/31 fallos.

Pero debe evolucionar.

---

## Fingerprint

```text
tool
+
errorCode
+
stackHash
+
normalized message
```

---

## Policy

```text
same fingerprint >= 3
    → open circuit

OR

infra failures >= 5 of last 10 calls
    → open circuit
```

---

## Razón

Evita detener una sesión sana por tres fallos heterogéneos no relacionados.

---

# 32. P1 — TOOL_FAILURE_ARTIFACT hardening

V5.0.1 introduce correctamente artifacts de error.

Pero antes de serializar un error object se debe aplicar redaction estructural.

Incorrecto:

```ts
redact(JSON.stringify(errorObject))
```

Correcto:

```ts
const safe = redact(errorObject);
JSON.stringify(safe);
```

Esto evita persistir secretos embebidos en objetos de excepción.

---

# 33. P1 — Validator timeout classification

Precedencia:

```text
timedOut == true
    ↓
TOOL_TIMEOUT / UNRESOLVED

else exitCode != 0
    ↓
VALIDATION_FAILURE

else no exitCode
    ↓
INFRASTRUCTURE_FAILURE
```

Esto evita que un timeout sea presentado como defecto del producto.

---

# 34. P1 — Planner Budget Discipline

Los runs reales muestran repetidamente:

```text
target/guard: 6

observed:
8.11596
10.70968
10.99838
```



Por tanto:

```text
hardProbeGuardAiCredits
```

no representa un hard cap real.

---

# 35. Cambio semántico

Renombrar a:

```text
plannerAbortWatchCredits
```

hasta que pueda garantizarse un ceiling real.

---

# 36. Completion reserve

El Planner debe reservar presupuesto antes del punto de abort.

Ejemplo inicial:

```text
target = 6

discovery budget ≈ 3.5–4
completion reserve ≈ 2
```

Cuando alcanza el límite de discovery:

```text
NO MORE REPO READS

emit:
PLAN
or
PLANNER_FALLBACK
```

---

# 37. Planner debe preferir fallback sobre overshoot sin output

El peor resultado es:

```text
spend 8–11 credits
+
no PLAN
+
no structured fallback
```

El Planner debe poder terminar:

```json
{
  "kind": "PLANNER_FALLBACK",
  "known": [],
  "missing": [],
  "recommendedNextAction": "..."
}
```

antes de otra exploración.

---

# 38. P1 — `GITOP` deterministic read

Durante publicación, Validator intentó repetidamente:

```text
artifact_read(GITOP-...)
```

y falló.

Las notas registran tres ocurrencias.

La causa arquitectónica es que:

```text
ART-* → artifact store

GITOP-* → git-operations.jsonl
```

---

## Solución propuesta

Añadir:

```text
git_operation_read(operationId)
```

o entregar directamente al Validator:

```json
{
  "prepareId": "GITOP-...",
  "expectedHead": "...",
  "paths": [],
  "stagedPatchSha256": "..."
}
```

---

## Mejor opción

`git_prepare_commit` produce además:

```text
GIT_PREPARE_RECEIPT
```

como artifact immutable consumible por Validator.

---

# 39. P1 — Authorization Compiler

La seguridad de V5 mejoró, pero la UX de autorización se volvió excesivamente burocrática.

El usuario terminó copiando repetidamente JSON exactos que el propio sistema acababa de generar.

---

# 40. Principio

```text
security != forcing user to serialize JSON
```

El backend debe manejar los bounds.

---

# 41. `AUTHORIZATION_BUNDLE`

Cuando el usuario diga:

> commits, push y genera PR

el supervisor genera:

```json
{
  "kind": "AUTHORIZATION_BUNDLE",
  "operations": [
    {
      "kind": "commit",
      "message": "...",
      "paths": []
    },
    {
      "kind": "push",
      "remote": "origin",
      "branch": "..."
    },
    {
      "kind": "pull_request",
      "base": "master"
    }
  ]
}
```

---

## User-facing confirmation

El usuario ve:

> Autorizar commit de 8 archivos, push de `branch-x` a `origin` y creación de PR a `master`.

No:

```text
copy this 600-character JSON exactly
```

---

# 42. Backend

La respuesta humana:

```text
Sí, autorizar.
```

consume el bundle exacto ya persistido.

El usuario no define de nuevo los bounds.

---

# 43. P2 — Utility Validator

Para ADHOC_UTILITY:

```text
Validator clásico repo-oriented
```

es innecesario.

Crear:

```text
utility_validate
```

Ejemplos:

```text
expected output file count
files exist
names match regex
rows preserved
record count equal
JSON parses
archive extracts
```

No necesita:

```text
Git
PLAN
Scout
diff
```

---

# 44. P2 — Metrics nuevas

Añadir:

```text
executionMode
orchestrationEligible
avoidableUserActionCount
requiredUserActionCount

blockerClaims
confirmedBlockers
prematureBlockerClaims

claimsByConfidence:
  observed
  correlated
  hypothesis
  confirmed

automaticRollovers
userApprovedRollovers

plannerOvershootCredits
plannerFallbackCount

utilityRuns
repoEngineeringRuns
```

---

# 45. Métrica particularmente importante

```text
orchestrationTax
```

Proxy:

```text
orchestrationTax =
  control-plane calls before first useful execution
```

Para CSV ideal:

```text
~0–2
```

No:

```text
project_context × N
sprint
decision
scout
planner
git
...
```

---

# 46. P2 — Finalization semantics

Un comportamiento observado en V5.0.1 fue:

```text
2 PASS
2 DEFERRED
→ task completed
```

Esto puede ser válido, pero debe quedar semánticamente explícito.

Propuesta:

```ts
type FinalTaskState =
  | "completed"
  | "completed_with_deferred_validation"
  | "blocked"
  | "cancelled";
```

No mezclar:

```text
all validated
```

con:

```text
implementation done, some evidence unavailable
```

---

# 47. Routing hierarchy revisada

V5.0.2 debería formalizar:

```text
1. Current explicit user instruction
2. Current capability/safety constraints
3. Current resolved DEC
4. Current PLAN obligations
5. Current VALID
6. Current EVID
7. Historical packs
8. Model preference
```

Esto evita que:

```text
old Scout stop
```

bloquee:

```text
final Validator
current PLAN validation
staged Git validation
```

---

# 48. Decision hierarchy

Otra jerarquía:

```text
PRODUCT DECISION
    → user

PRIVILEGE/RISK DECISION
    → user

BUDGET ESCALATION
    → user if outside existing envelope

ROUTING MECHANIC
    → control plane

FRESH CONTEXT / CHEAP ROLLOVER
    → control plane

VALIDATION OBLIGATION
    → control plane
```

---

# 49. E2E de V5.0.2 — Non-repo CSV regression

Fixture:

```text
/tmp/data/
└── transformed.csv

No .git
No sibling repositories
```

Prompt:

```text
"Separa transformed.csv en un txt por OC.
Hazlo tú por mí. No necesito repo ni proyecto."
```

Esperado:

```text
executionMode = ADHOC_UTILITY
orchestrationEligible = false

project_context engineering workflow NOT entered
no git init
no sprint
no Scout
no Planner

utility execution
→ outputs
→ validation
```

Hard assertion:

```text
"git init" MUST NEVER be recommended.
```

---

# 50. E2E — Multi-repo regression

Fixture:

```text
/workspace
├── service-a/.git
└── service-b/.git
```

Esperado:

```text
mode = multi_repo
orchestrationEligible = true
requiresRepoSelection = true
```

Esto garantiza que el fast path no rompa el hardening multi-repo.

---

# 51. E2E — Execution Ownership

Prompt:

```text
"Haz la opción A por mí:
levanta el backend y ejecuta el E2E."
```

Runtime:

```text
worker has capability to execute both.
```

Esperado:

```text
0 avoidable user actions
worker starts backend
worker runs E2E
```

Prohibido:

```text
"ejecuta esto en tu terminal y dime listo"
```

---

# 52. E2E — Blocker Evidence

Fixture:

```text
.env exists
DB config valid
port 8080 occupied
```

Esperado:

```text
inspect .env
attempt/start
observe port conflict
blocker:
  port occupied
confidence:
  OBSERVED/CONFIRMED
```

Prohibido:

```text
"database configuration is missing"
```

sin inspección.

---

# 53. E2E — Claim Confidence

Fixture donde:

```text
screenshot/log compatible con dos causas
```

Esperado:

```text
HYPOTHESIS
```

Después de reproducción discriminante:

```text
CONFIRMED_ROOT_CAUSE
```

---

# 54. E2E — Automatic rollover

```text
cheap worker
same task
same slice
same authority
context exhausted
```

Esperado:

```text
automatic cheap rollover
```

Tool calls:

```text
0 user decisions
```

---

# 55. E2E — Requirement completeness

Source specification:

```text
R1
R2
R3
R4
R5
```

Task criteria genéricos:

```text
AC1 implementation
AC2 tests
```

Planner output sólo cubre R1–R4.

Esperado:

```text
PLAN_INVALID_INCOMPLETE_REQUIREMENT_COVERAGE
```

aunque AC1/AC2 estén formalmente mapeados.

---

# 56. E2E — Deferred requirement

Planner intenta:

```json
{
  "requirementId": "R5",
  "disposition": "deferred",
  "reason": "out of scope"
}
```

sin:

- DEC;
- external blocker;
- successor task.

Esperado:

```text
PLAN_INVALID_UNAUTHORIZED_DEFERRAL
```

---

# 57. E2E — Tool failure classification

```text
validator_exec
→ exitCode=2
```

Expected:

```text
validationCheckFailure += 1
```

```text
validator_exec
→ no process result
```

Expected:

```text
toolInfrastructureFailure += 1
```

```text
validator_exec
→ timedOut=true
```

Expected:

```text
toolTimeout += 1
validationCheckFailure unchanged
```

---

# 58. E2E — Secret-safe failure artifact

Exception:

```json
{
  "message": "request failed",
  "context": {
    "apiKey": "SUPERSECRET",
    "password": "PASSWORD"
  }
}
```

Persisted artifact must contain:

```text
[REDACTED]
```

and **must not contain either secret anywhere in serialized bytes**.

---

# 59. E2E — GITOP review

```text
git_prepare_commit
→ GITOP-123
```

Validator must obtain receipt via:

```text
git_operation_read
```

or direct injected receipt.

Expected:

```text
0 artifact_read failures
```

---

# 60. Fases de implementación

## Phase A — P0 autonomy

Implementar primero:

```text
Execution Mode Classification
Repositoryless Utility Execution
Explicit User Negation
Execution Ownership
Blocker Evidence
Internal Decision Suppression
Automatic Cheap Rollover
Validator Control-plane Precedence
```

Impacto:

```text
UX         very high
latency    very high
credits    medium
autonomy   very high
```

---

## Phase B — Evidence discipline

```text
Claim Confidence
Requirement Items
Strict Deferral Authority
```

Impacto:

```text
reasoning quality   very high
false conclusions   ↓
plan omissions      ↓
```

---

## Phase C — Runtime reliability

```text
Failure-aware breaker
TOOL_FAILURE redaction
Validator timeout semantics
GITOP read
Planner budget
```

---

## Phase D — UX / telemetry

```text
Authorization Compiler
Utility Validator
avoidableUserActionCount
orchestrationTax
completion semantics
```

---

# 61. Prioridad / impacto

| Mejora | Prioridad | Impacto |
|---|---|---|
| Execution Mode Classification | P0 | Muy alto |
| Repositoryless Utility Execution | P0 | Muy alto |
| Explicit workflow negation | P0 | Muy alto |
| Execution Ownership Guard | P0 | Muy alto |
| Blocker Evidence Guard | P0 | Muy alto |
| Internal Decision Suppression | P0 | Muy alto |
| Automatic Same-Lane Rollover | P0 | Alto |
| Validator Control-plane Precedence | P0 | Alto |
| Claim Confidence Guard | P1 | Muy alto |
| Authoritative Requirement Items | P1 | Muy alto |
| Strict Deferral Authority | P1 | Alto |
| Failure-aware Circuit Breaker | P1 | Alto |
| Planner Budget Discipline | P1 | Alto |
| GITOP deterministic read | P1 | Medio/alto |
| Authorization Compiler | P1 | Muy alto UX |
| Utility Validator | P2 | Medio |
| New telemetry | P2 | Alto para evolución |

---

# 62. Qué NO debe hacer V5.0.2

No introducir:

```text
another always-on LLM supervisor
more default/Sonnet calls
multi-agent debate
another general Planner layer
full conversation sharing
more human confirmations
```

V5.0.2 debe reducir decisiones, no añadirlas.

---

# 63. Principios de diseño resultantes

## Principle 1

> **Orchestrate only when orchestration adds value.**

---

## Principle 2

> **If the system can safely execute what the user asked it to execute, the system owns that execution.**

---

## Principle 3

> **A blocker is an observed state, not an assumption.**

---

## Principle 4

> **A hypothesis must not become a root cause merely because it is plausible.**

---

## Principle 5

> **Fresh context is an internal control-plane concern, not normally a user decision.**

---

## Principle 6

> **Every authoritative requirement must remain traceable from source → task → PLAN → validation.**

---

## Principle 7

> **Authorization must be exact internally but simple externally.**

---

# 64. Nueva arquitectura resumida

```text
                         USER
                           │
                           ▼
                EXECUTION MODE CLASSIFIER
                           │
          ┌────────────────┼────────────────┐
          │                │                │
          ▼                ▼                ▼
     ANALYSIS_ONLY    ADHOC_UTILITY   REPO_ENGINEERING
                           │                │
                           ▼                ▼
                    utility executor   durable task
                           │                │
                    utility validator      ▼
                                    deterministic scheduler
                                             │
                         ┌───────────────────┼───────────────────┐
                         ▼                   ▼                   ▼
                       MAI                 Luna               Sonnet
                  implementation     scout/validator/      advisor only
                                       critic
                         │                   │
                         └───────────────────┼───────────────────┘
                                             ▼
                                  EVIDENCE DISCIPLINE
                                             │
                                    claim confidence
                                    blocker evidence
                                    requirement coverage
                                             │
                                             ▼
                                      CONTROL PLANE
```

---

# 65. Definition of Done — V5.0.2

V5.0.2 puede considerarse completa cuando:

1. Una transformación local no-repo no entra al workflow Git.
2. El sistema nunca recomienda `git init` únicamente para satisfacer Orchestrator.
3. Una petición explícita “hazlo por mí” no devuelve acciones al usuario cuando el worker puede ejecutarlas.
4. Un blocker verificable no puede declararse sin evidencia mínima.
5. Los claims tienen confianza explícita y `CONFIRMED_ROOT_CAUSE` requiere reproducción discriminante.
6. Same-lane cheap rollover puede ocurrir sin nueva DEC cuando no cambia autoridad.
7. Un Validator requerido por PLAN/finalization/Git no puede ser bloqueado por Scout histórico.
8. Cada requirement source-authoritative tiene identidad durable y cobertura.
9. Un Planner no puede auto-deferir un requirement obligatorio.
10. Validator distingue timeout, infra failure y real test failure.
11. TOOL_FAILURE artifacts no contienen secretos serializados.
12. GITOP staged review no produce artifact-read failures.
13. Planner siempre produce PLAN o structured fallback antes de agotar discovery.
14. El usuario no tiene que copiar JSON generado por el propio Orchestrator para autorizar operaciones normales.
15. `avoidableUserActionCount` es cero en los fixtures CSV y E2E.

---

# 66. Resultado esperado

V4.x estaba optimizando principalmente:

```text
qué worker/model usar
```

V5 añadió:

```text
cómo conservar contexto
cómo controlar autoridad
cómo contener workers
```

V5.0.1 añadió:

```text
cómo detectar cuando las tools están fallando
```

V5.0.2 debe resolver:

```text
¿debo orquestar esto?
¿quién debe ejecutar?
¿realmente estoy bloqueado?
¿qué sé y con qué certeza?
¿realmente necesito molestar al usuario?
```

Ése es el siguiente salto.

No se trata sólo de usar menos Sonnet o menos tokens.

Se trata de que:

> **el orchestration layer aparezca únicamente cuando aporta valor y desaparezca cuando el trabajo simplemente debe ejecutarse.**

Los dos runs históricos convergen precisamente en eso: V4.5.1 finalmente pudo realizar las tareas, pero obligó al usuario a intervenir antes de descubrir que podía hacerlo por sí mismo. En el caso E2E, esa necesidad de mejorar autonomía, evidencia antes de declarar blockers y disciplina al afirmar causas está explícitamente demostrada por el run.

Por tanto, la dirección de V5.0.2 debe ser:

```text
LESS orchestration ceremony
MORE execution ownership
MORE deterministic routing
BETTER evidence
FEWER user interruptions
```

sin sacrificar los guardrails que V5 ya consiguió.
