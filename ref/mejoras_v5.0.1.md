Sí. Esta primera sesión me parece **muy valiosa y, paradójicamente, bastante positiva para V5**, aunque el resultado operativo haya sido frustrante.

Mi lectura principal es:

> **El control plane de V5 funcionó bastante mejor que en 4.5.x; lo que colapsó fue la execution/tool layer.**

Y eso es una diferencia enorme. Ya no estamos viendo principalmente “el Orchestrator eligió mal el modelo / perdió el contexto / abrió Sonnet sin razón / olvidó la tarea”. Estamos viendo que **sabía bastante bien qué quería hacer, pero sus herramientas protegidas no consiguieron ejecutarlo de forma fiable**.

## Lo que V5 demostró que sí funciona

La continuidad durable se comportó bien. Detectó el repo, creó/reutilizó ORCH-001, hizo snapshot, mantuvo el objetivo después de varios mensajes, creó nuevos `begin_supervisor_turn`, conservó el PLAN y las lanes y no empezó a fabricar tareas nuevas al reanudar. El primer fallo incluso ocurrió antes de crear una sesión porque `ref/notes.md` todavía no existía como supporting root, y el sistema pudo continuar quitando esa referencia sin reiniciar el objetivo. notes Texto pegado

El routing adaptativo también hizo algo que me gusta bastante. Scout determinó riesgo de coordinación `6 >= 5`, impidió implementación prematura y exigió Planner. Después de obtener la evidencia faltante, el Planner terminó emitiendo:

```text
decision: cheap_slices
implementationReady: true
defaultWork: null
```

con dependencias, paths, criterios y slices explícitos. Es exactamente la filosofía que queríamos: un problema de seguridad multiarchivo no se convirtió automáticamente en “llama a Sonnet a implementar todo”. Texto pegado Texto pegado

También funcionó el cheap governor. El worker barato comenzó a degenerar en una sesión cara/ruidosa y V5 lo detuvo, preservó el resultado parcial y exigió validación antes de continuar. Eso es mucho mejor que dejar a MAI otros 20 minutos intentando cosas. Texto pegado

Y `orch-trace` es prácticamente otra herramienta comparado con lo que vimos en 4.5.3.1. En la última ventana aparece:

```text
boundaryConfidence: known
workerRuns: 1
telemetryCompleteness: complete
modelCalls: 7
toolCalls: 25
aiCredits: 0.765417
```

además de coverage individual por métrica y la limitación explícita `supervisorNativeToolsObserved: false`. Éste sí es un trace que sirve para diagnosticar. Texto pegado

Así que varias hipótesis de diseño de V5 **sí quedaron validadas en una sesión real**.

---

# El problema serio: la capa de tools tuvo una tasa de fallo enorme

Éste es el dato que más me preocuparía.

Antes del fallback manual, `task_trace` acumulaba:

```text
9 worker runs
27.1075705 AI credits
138 tool calls
52 tool failures
46 infrastructure failures
4 edit/write failures
```

notes

Eso significa aproximadamente:

```text
37.7% de todas las tool calls fallaron
33.3% fueron infrastructure failures
```

Y el cheap worker individual llegó a:

```text
37 calls
27 infrastructure failures
0 cambios
```

o sea, aproximadamente **73% de sus calls terminaron en fallo de infraestructura**. notes

Con esos números, da igual que MAI, Luna o Sonnet razonen mejor.

El agente está intentando trabajar con una caja de herramientas rota.

Para mí, éste es el resultado más importante de toda la prueba.

---

# `source_edit` pasa a ser prioridad absoluta

El comportamiento fue especialmente claro:

```text
cheap worker
→ source_edit falla
→ Validator confirma 0 cambios
→ continue_worker
→ source_edit vuelve a fallar
→ renovar writeScope
→ source_edit vuelve a fallar
→ no queda ningún cambio persistido
```

Texto pegado

Y tus notas hicieron correctamente algo importante: **no atribuyeron una causa que no estaba demostrada**. La renovación del writeScope no solucionó el problema, así que la hipótesis del token quedó descartada como conclusión. notes

Aquí creo que V5 necesita una cosa que todavía no habíamos priorizado suficientemente:

## `TOOL_FAILURE_ARTIFACT`

Cada custom tool debería persistir automáticamente, ante excepción:

```json
{
  "tool": "source_edit",
  "invocationId": "...",
  "taskId": "...",
  "sessionId": "...",

  "phase": "handler|sdk_bridge|validation|publication",

  "errorClass": "...",
  "errorCode": "...",
  "message": "...",
  "stackHash": "...",

  "sanitizedArgs": {},

  "capabilityVersion": 1,
  "requirementVersion": 3,
  "writeScopeFingerprint": "...",

  "startedAt": "...",
  "failedAt": "..."
}
```

Porque ahora el modelo termina recibiendo:

> `Tool execution failed`

y eso es casi inútil.

No necesito que el worker vea el stack completo, pero **el Orchestrator sí debe conservarlo** para `mcp_diagnostics`.

---

# Y añadiría un Tool Health Circuit Breaker

El governor actual está mirando tokens/context/calls.

Pero aquí tenías:

```text
27 infrastructure failures
```

antes de detener la sesión.

Eso es demasiado.

Yo metería una regla determinista anterior al cheap governor:

```text
same tool infrastructure failure >= 3
    ↓
ABORT TURN
    ↓
TOOL_HEALTH_BLOCKED
    ↓
mcp_diagnostics
```

O:

```text
infrastructure failures >= 5
en ventana de 10 tool calls
    ↓
circuit breaker
```

No tendría ningún sentido pagar otra llamada al modelo para que vuelva a intentar un tool cuyo backend acaba de fallar tres veces iguales.

Eso te habría ahorrado una buena parte de esta sesión.

---

# Hay un bug de precedencia del scheduler que la sesión también reveló

Éste es independiente de `source_edit`.

Después de:

```text
PLAN-172d7f76
→ cheap slices
→ ejecutar shared-root-policy
→ cheap governor
→ PLAN exige Validator
```

intentaste `spawn_validator`.

Pero V5 respondió:

> Scout evidence recomienda `deep`; Validator no es la ruta automática.

Texto pegado

Eso es una contradicción de autoridad.

El Scout fue la entrada al Planner.

El Planner posterior produjo un PLAN actual que decía:

```text
cheap_slices
+
validate after slice
```

Por tanto, **el EVID previo ya no debería poder vetar esa transición**.

Yo formalizaría todavía más la jerarquía:

```text
CURRENT USER DECISION
        >
CURRENT PLAN + current slice
        >
CURRENT VALID for that slice
        >
CURRENT EVID
        >
historical packs
```

En concreto:

```text
PLAN slice completed/partial
and PLAN requires validation
        ↓
Validator is allowed
```

independientemente de que el Scout pre-PLAN hubiese sugerido `deep`.

Ese rechazo te hizo abrir una decisión de validación que realmente no debería haber sido necesaria sólo por la ruta `deep`.

---

# El Planner fue útil, pero demasiado caro y todavía perdió un requisito

Tus notas muestran dos probes:

```text
Probe 1
6.18712 credits
hard guard = 6
→ sin PLAN

Probe 2
9.62756 credits
hard guard = 6
→ PLAN producido
```

notes

En conjunto:

```text
15.81468 AI credits
```

Hasta el trace de 27.10757 créditos, eso representa aproximadamente:

**58% de todo el gasto del Orchestrator.**

Y todavía ocurrió algo más importante: `PLAN-172d7f76` **omitió la prioridad 5 de `ref/3_mejoras.md`**, la de convertir rollover/default/validation a envelopes estructurados exactos. La omisión sólo fue descubierta cuando el supervisor comparó directamente el PLAN contra el documento completo. notes

Eso me dice que hay dos mejoras distintas.

### El budget guard del Planner aún no es suficientemente “hard”

El primer overshoot de:

```text
6 → 6.18
```

es tolerable por granularidad de una llamada.

Pero:

```text
6 → 9.63
```

ya no lo consideraría un hard limit práctico.

Yo bajaría el punto donde se envía el “stop discovery, emit plan” bastante antes del ceiling real.

Algo como:

```text
desired hard max = 6

discovery target = 3.5–4
completion reserve = ~2
```

porque el último model turn puede costar varios créditos.

---

# Pero más importante: el Planner no debería poder omitir una prioridad explícita

Esto lo arreglaría **sin otro LLM**.

Si el source specification contiene:

```text
Priority 1
Priority 2
Priority 3
Priority 4
Priority 5
```

antes de aceptar PLAN generaría un:

```text
REQUIREMENT_COVERAGE
```

por ejemplo:

```json
{
  "R1": {"status":"planned","slice":"shared-root-policy"},
  "R2": {"status":"planned","slice":"git-auth-structured"},
  "R3": {"status":"planned","slice":"scope-change-requires-dec"},
  "R4": {"status":"planned","slice":"network-policy-monotonic"},
  "R5": {"status":"planned","slice":"authorization-envelopes"}
}
```

La validación del PLAN debe exigir:

```text
cada requisito =
  slice
  OR user_decision
  OR external_evidence
  OR explicitly_deferred(reason)
```

Si falta uno:

```text
PLAN_INVALID_INCOMPLETE_COVERAGE
```

No hace falta pagar otro Sonnet para descubrir que faltó el punto 5.

Ésta me parece una mejora de muchísimo impacto.

---

# El Validator reveló otro bug: estamos clasificando mal los fallos

La última validación es bastante ilustrativa.

Localmente:

```text
npm run check          ✅
npm run build          ✅
smoke-authz-policy     ✅
smoke-v5-mcp           ✅
smoke-v5-alpha2        ✅
```

Pero el Validator recibió diez:

```text
Tool execution failed
```

sin:

```text
exit code
stdout
stderr
```

y aun así la telemetría reportó:

```text
validationCheckFailures: 10
toolInfrastructureFailures: 0
```

notes Texto pegado

Para mí eso está mal clasificado.

Si se ejecuta el proceso y devuelve:

```text
exitCode != 0
```

entonces sí:

```text
validationCheckFailure
```

Pero si no existe:

```text
exitCode
stdout
stderr
```

y sólo tenemos:

```text
Tool execution failed
```

eso debería ser:

```text
toolInfrastructureFailure
```

o:

```text
toolExecutionUnknown
```

Nunca un fallo de la validación.

Esto importa muchísimo porque tus métricas futuras de:

```text
validator effectiveness
failure rate
repair chains
```

quedarían contaminadas.

---

# El Validator también está leyendo demasiado contexto

Hay otro dato interesante en el trace:

```text
7 model calls
128,460 input tokens
6,058 output
99,407 cache read
29,032 cache write
0.765 AI credits
84 segundos
```

Texto pegado

Económicamente Luna sigue siendo baratísimo.

Pero **128k input tokens para una validación focalizada** es bastante.

No lo pondría como prioridad inmediata porque los tools estaban fallando y probablemente eso produjo reintentos/relecturas.

Primero arreglaría execution reliability.

Después mediría cuánto cae ese número con:

```text
PatchGraph
+
TASK_CAPSULE
+
successful validator_exec
```

Mi objetivo para una validación realmente focalizada sería muchísimo menor.

---

# Algo que V5 hizo muy bien: degradación segura

Esto también merece reconocimiento.

Cuando las tools no consiguieron editar, V5 no:

```text
inventó que había cambios
marcó la tarea como completada
abrió Sonnet automáticamente
aumentó créditos
creó otra lane
```

En cambio:

```text
detuvo cheap
validó
reintentó la misma lane
registró fallos
renovó scope
comprobó que no funcionaba
preguntó al usuario
```

y sólo cuando tú autorizaste explícitamente:

> continuar directamente en workspace

el supervisor salió del Orchestrator. Texto pegado

Eso me parece **muy buena conducta para un alpha**.

Preferiría mil veces este fallo ruidoso y conservador a que se inventara éxito.

---

# Y `notes.md` resultó ser una idea excelente

Tus notas son probablemente lo más útil de esta sesión.

No sólo listan errores; distinguen:

```text
incidente observado
timestamp recuperable
timestamp no recuperable
evidencia disponible
hipótesis descartada
causa desconocida
actividad fuera de trace
```

Por ejemplo, documentan explícitamente que renovar writeScope no confirmó la hipótesis del token y que `task_trace` no cubre tools nativas del supervisor. notes

Eso hace que podamos hacer una review post-mortem sin reconstruir la sesión a mano.

Yo convertiría este patrón en feature:

```text
orchestration_incidents
```

No necesariamente otro LLM.

Algo durable:

```text
INC-...
kind:
  planner_budget_overshoot
  tool_infrastructure_failure
  execution_backend_failure
  plan_coverage_gap
  route_conflict

taskId
runId
tool
observedAt
evidence
resolved
```

Y después:

```text
$orch-health
```

podría decir:

```text
source_edit failure rate
validator_exec infra rate
planner overshoot count
route conflicts
```

Eso sería oro para desarrollar el MCP.

---

# Cómo califico esta primera prueba

Yo separaría la evaluación:

| Componente | Resultado de esta sesión |
|---|---:|
| Durable state / recovery | **9/10** |
| Context continuity | **9/10** |
| Scout routing | **9/10** |
| Cheap/default selection | **9/10** |
| PLAN decomposition | **8/10** |
| PLAN requirement coverage | **6/10** |
| Repair/governor behavior | **8.5/10** |
| Scheduler precedence | **7/10** |
| Trace / telemetry | **9/10** |
| Tool failure classification | **5/10** |
| `source_edit` reliability | **2/10 en esta sesión** |
| Validator execution reliability | **3/10 en esta sesión** |
| End-to-end autonomous completion | **5/10** |

Y esto explica por qué no diría:

> “V5 salió mal”.

Diría:

> **V5 encontró el siguiente cuello de botella.**

En V4.5.x peleábamos con:

```text
routing
state
recovery
repair loops
context
markers
premium usage
```

En esta sesión, esas capas fueron suficientemente buenas para que lo dominante pasara a ser:

```text
custom tool execution reliability
```

Eso es progreso real.

---

# Mi prioridad para V5.0.1 sería bastante corta

No añadiría ahora más arquitectura de context engineering.

Haría solamente estas cinco cosas:

1. **Instrumentación real de exceptions de `source_edit` / `validator_exec`.**
2. **Tool Health Circuit Breaker** después de 3 fallos de infraestructura repetidos.
3. **Corregir precedencia PLAN > pre-PLAN EVID para Validator.**
4. **Requirement Coverage Gate para Planner.**
5. **Reclasificar “Tool execution failed sin proceso” como infrastructure, no validation failure.**

Después repetiría exactamente la misma tarea o una muy similar.

Si conseguimos pasar de:

```text
52 / 138 tool failures
```

a algo como:

```text
< 5%
```

sin tocar MAI/Luna/Sonnet, creo que la diferencia de sensación va a ser enorme.

Y después de eso sí haría **Quarkus + ZombieBox**, porque esta primera prueba era especialmente brutal: estabas usando el Orchestrator para **modificar su propio sistema de autorización, sandbox y herramientas**. Es casi un self-hosting compiler test. No representa un CRUD Quarkus normal ni siquiera un workload típico de ZombieBox.

Como prueba de alpha, sin embargo, fue excelente: te mostró precisamente dónde V5 todavía no puede confiar en sí misma.
