# Selección cheap por familia y evaluación prospectiva

La política vigente es una **tabla de recomendaciones por familia comparable**, visible en `cheapRoutingPolicy.familyRecommendations` mediante `work_usage(kind=runtime)` y el detalle de `work_begin`. El supervisor mantiene la selección explícita con `cheapVariant` y `cheapVariantReason`. La tabla comprueba los modelos exactos de la evidencia; rotar el mapping no transfiere resultados a otro modelo. Pinned/disponibilidad siguen siendo autoritativos. No hay aliases de proveedores.

Las dimensiones de dificultad sirven para decidir qué falta explorar o verificar. **No predicen la brecha entre modelos.** Esa brecha se obtiene de pares comparables con resultados independientemente auditados. Para familias nuevas se conserva `configured`: ni score alto ni estado mutable son un selector de `coupled`. El caso de preferencias/hidratación es un contraejemplo documentado. Git delicado requiere autoridad y preservación determinista, no un modelo particular.

## Registro previo offline

`scripts/cheap-pair-protocol.mjs` no invoca clientes, modelos ni probes. Requiere `npm run build`. Registra el momento real local de creación, hashes de cinco archivos de entrada, mappings exactos de ambas variantes, cliente, tarea/familia, orden de brazos y valoración inicial. El fichero se crea con `wx`: no sobrescribe registros previos. SHA-256 detecta ediciones accidentales; **no es una firma ni un timestamp confiable externo**.

Ejemplo de SPEC JSON (rutas a archivos ya preparados, no a directorios):

```json
{
  "client": "codex",
  "family": "shared-policy-evolution",
  "taskKey": "new-independent-task-001",
  "expectedChoice": "bounded",
  "gapEvidence": "Analogía limitada con 0GHZYj; el nuevo caso necesita su propio oráculo.",
  "features": {
    "surface": 1,
    "interdependence": 2,
    "context": null,
    "mutableState": 0,
    "ambiguity": 1,
    "subjectiveJudgment": 0,
    "irreversibility": 0,
    "oracleGap": 1
  },
  "paths": {
    "prompt": "/absolute/experiment/prompt.txt",
    "fixtureManifest": "/absolute/experiment/baseline-files-with-sha256.json",
    "oracle": "/absolute/experiment/oracle-and-acceptance-contract.txt",
    "runtimeManifest": "/absolute/experiment/runtime-protocol-capabilities-supervisor-versions.json",
    "configuration": "/absolute/experiment/frozen-models.json"
  }
}
```

Cada dimensión requiere entero 0–3 o `null` (desconocido). Pesos descriptivos iniciales iguales: no hay evidencia para duplicar el peso del estado mutable. Se pueden especificar ocho pesos positivos en `weights`, pero son priors congelados, no pesos aprendidos. Se calcula `[mínimo,máximo]` asignando 0/3 a los desconocidos solo para los extremos. El score puntual permanece `null` si falta algún valor. No hay umbrales, probabilidad de fallo ni escalada automática.

```sh
node scripts/cheap-pair-protocol.mjs register spec.json initial.json
node scripts/cheap-pair-protocol.mjs verify-inputs initial.json
```

La inspección barata y de solo lectura es opcional cuando puede resolver incógnitas relevantes. Para una valoración revisada, se crea otro SPEC con los mismos inputs/tarea/cliente y `revisionReason` explícito:

```sh
node scripts/cheap-pair-protocol.mjs revise initial.json revised-spec.json revised.json
node scripts/cheap-pair-protocol.mjs verify-inputs revised.json
```

Conserva el registro inicial, enlaza su hash y no modifica orden ni contexto experimental. La revisión debe preceder **ambos** brazos; un cambio después del primer brazo requiere un experimento nuevo. Se admite una revisión por exploración para evitar cadenas difíciles de auditar.

## Ejecución emparejada y auditoría

El harness que ejecute los brazos debe verificar el registro antes de cada lanzamiento y preparar dos copias independientes de la misma baseline. El módulo de registro **no está conectado automáticamente a los launchers históricos** ni certifica que estos respetaron el registro. Los hashes de manifests fijan sus bytes, no verifican por sí solos todas las rutas que enumeran: el runner debe contrastar los archivos reales con el manifest antes de lanzar. El prompt y oráculo común excluyen las diferencias necesarias para seleccionar cada variante; la instrucción de selección debe tener la misma forma en ambos brazos. No cambiar contexto, capacidades, modelo supervisor, dependencias, presupuesto u oráculos durante el par. Congelar cualquier límite de recursos; Next.js se serializa solo en benchmarks según la instrucción vigente.

Orden aleatorizado y congelado por defecto, o un `armOrder` explícito. Objetivo inicial: al menos cinco **tareas distintas** por familia, no cinco reintentos del mismo defecto. Mantener mismo cliente y runtime por par. Analizar clientes/protocolos por estrato, tareas y familias como unidades agrupadas; repeticiones de clientes y recuperaciones guiadas no son muestras independientes. Cinco pares no garantizan potencia ni generalización.

`compare REGISTRATION OUTCOMES` requiere `arms` con un registro de cada variante: `variant`, `client`, `registrationSha256`, `observedModel`, `inputHashes` (las cinco claves y sus hashes), `startedAt`, `finishedAt`, `oraclePassed` (boolean o null), `durableClosed`, `oracleResultSha256`, `durationMs`, `workerCredits`, `supervisorCredits`, `recoveries`, `recoveryCostIncluded=true`, `failureCauses`. Créditos desconocidos son `null`, nunca cero. Costes/tiempo deben incluir recuperaciones; conservar también los intentos originales aparte. Causas: model/mcp/provider/environment/oracle/harness/unknown; un fracaso sin causa exige `unknown`.

```sh
node scripts/cheap-pair-protocol.mjs compare revised.json outcomes.json > comparison.json
```

El auditor rechaza brazos ausentes, variantes duplicadas, modelos observados distintos, inputs/cliente distintos y ejecución anterior al registro. Las fechas, resultados y causas importados requieren revisión de recibos/oráculos: **no se convierten en atestación server-owned**. Guarda ambos outcomes y la discordancia. Una causa declarada `model` no demuestra causalidad. Un falso bounded operativo no implica que el modelo fuera incapaz; se conserva la causa.

Solo calcula dominancia estricta coste/tiempo cuando ambos brazos resuelven correctamente y hay créditos totales conocidos. Si los créditos del supervisor faltan, dominancia y regret total quedan desconocidos; los créditos de workers siguen utilizables como métrica separada. `expectedChoice=configured` tampoco determina cuál habría sido elegido: regret queda null. Este módulo no estima probabilidades, no ajusta pesos y no calcula significancia a partir de un único par.

La calibración posterior debe calcular coste por tarea resuelta incluyendo intentos fallidos, tasa de recuperación, falsos bounded con causas y regret bajo una función de coste predefinida. Para outcomes binarios, contrastar los pares discordantes y reportar incertidumbre/poca potencia; no sumar tareas correlacionadas como independientes. Validar por familias fuera de la muestra, además de comparar contra la política vigente. La evaluación sombra sola no proporciona el outcome de la otra variante.

Los 62 informes históricos **no tienen estas valoraciones previas**. Cualquier puntuación retrospectiva debe etiquetarse como tal y no pasar por un experimento prospectivo. Este cambio prepara el protocolo y vuelve explícita la tabla; no añade pares reales ni calibra pesos/umbrales.

## Runner prospectivo

`scripts/benchmark-paired.mjs` prepara un cohort de diez tareas sintéticas distintas,
cinco de transformación pura y cinco con estado/contratos compartidos. Cada tarea
usa el mismo cliente para ambas variantes, orden aleatorio congelado y clones
independientes del mismo commit. Agy/Codex alternan entre tareas; esto no constituye
cinco réplicas por cliente ni evidencia general para todas las tareas de una familia.
El score se registra antes de ejecutar y no selecciona modelos.

```sh
node scripts/benchmark-paired.mjs --prepare-only
node scripts/benchmark-paired.mjs --live --cohort /ruta/al/cohort --run-tasks tags,shared-validation --concurrency 2
node scripts/benchmark-paired.mjs --live --cohort /ruta/al/cohort --run-tasks money,intervals,settings,cursor,ledger,cache,optimistic-batch,lease-fencing --concurrency 2
```

El plan conserva el digest de cada registro. Antes del lanzamiento se comprueban
el árbol real (incluidos extras y staging), commit, prompt con sustituciones
controladas, configuración, fuentes y compilados del runtime, harness y launcher.
Se escribe un recibo `prelaunch.json` antes de iniciar el cliente. El oráculo externo
ejecuta contra el código publicado; cambiar tests o archivos fuera del alcance
invalida calidad. La identidad solicitada no sustituye a la observada.

Se mantienen el runner real, mounts de runtime/config, límite temporal, stop de cuota
compartido y terminación de descendientes. No se sobrescriben reportes anteriores.
Cambiar una entrada o el harness exige un nuevo cohort; no se corrigen registros
retrospectivamente. Un intento sin ejecución observable del cheap tiene calidad
`null`. El gasto desconocido del supervisor permanece `null`; los créditos del
worker no son el coste total.

Los recibos y el reloj son locales, sin atestación externa. Los hashes compilados
no atestan todos los servicios o dependencias del proveedor. Los checks son
oráculos finitos: pasar no demuestra ausencia universal de defectos. Se revisan
por separado el código, las llamadas, las capacidades y las causas de fallo antes
de derivar recomendaciones. Ninguna calibración o cascada se activa por ejecutar
este runner.

La ampliación exige además evidencia `adaptive.context` de las capacidades aplicadas
`dry`/`functional` y del perfil/variante en los workers. Una identidad de supervisor
Codex que no corresponda a Luna High o un bypass nativo invalida su evidencia de
comparación. Se congelan también el analizador y su lector de identidad. El estado
de ejecución distingue parejas completas de bloqueos de control/cuota; una salida
incompleta ya no se presenta como ejecución completa. El número `recoveries` recoge
rechazos corregidos dentro de una ejecución cerrada; las reparaciones de contrato
no son, por sí mismas, una deficiencia del cheap.

Para consolidar los resultados conservando registros originales:

```sh
node scripts/summarize-cheap-pairs.mjs /ruta/tarea1/comparison.json /ruta/tarea2/comparison.json --output /ruta/resumen-nuevo.json
```

El resumen diferencia tareas distintas de intentos repetidos, incluye gasto de
intentos fallidos en créditos de workers por tarea resuelta, y conserva créditos
no observados como `null`. No prueba independencia, equivalencia estadística o
ventaja causal; tampoco calibra la selección del modelo. Con solo dos vectores de
features en esta muestra inicial no se pueden identificar ocho pesos, aunque se
completen las diez parejas.

## Calibración por rondas, Agy y Codex

Las rondas prospectivas usan `scripts/cheap-prereg.mjs <ronda>`, que escribe `ref/cheap-prereg-*.json` antes de ejecutar. Cada preregistro fija la rúbrica (`scripts/cheap-rubric.mjs`), los criterios y el orden de brazos. El análisis (`scripts/analyze-cheap-calibration.mjs`) emite **adecuada**, **falsificada** o **inconclusa** según esos criterios; no se ajusta la regla con los datos de una ronda para declararla adecuada.

**Clientes y supervisor.** Cada par usa un único cliente para ambos brazos. Agy usa el supervisor Gemini 3.8 Flash (High); su identidad se toma del log de la CLI (`scripts/benchmark-agy-identity.mjs`): sólo se atribuye si exactamente un log empieza dentro de la ventana de la corrida y nombra una única etiqueta de modelo. Codex usa `gpt-6-luna` con esfuerzo alto, verificado en el rollout local (`scripts/benchmark-codex-identity.mjs`). Si la identidad no se puede atribuir, `supervisorModel` queda `null`, nunca se supone.

**Coste.** Primario: créditos de workers de Copilot, incluidos los intentos fallidos y las reparaciones. Los tokens del supervisor se reportan aparte y no se suman a los créditos. Ambos clientes los exponen en el análisis (`supervisorTokens`); los créditos del supervisor siguen sin observarse en los dos.

**Fallos inducidos.** El inyector de fallos del drafter (`ORCHESTRATOR_FAULT_INJECTION=1`, `ORCHESTRATOR_PLAN_DRAFT_FAULT=invalid|timeout`) llega al MCP de Codex sólo si `install.sh` lo reenvía en `env_vars`; el instalador lo hace desde 2026-10-11. Sin esa línea el fallo no se aplica en Codex y la prueba resulta falsa.

**Límite del protocolo.** `scripts/cheap-pair-protocol.mjs` sólo admite dos brazos (`armOrder` de longitud 2). Un brazo `configured` en un subconjunto de tareas requiere cambiar el registro, el comparador y el runner; no está implementado.
