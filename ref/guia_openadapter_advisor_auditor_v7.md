# Guía de implementación: balanceador Copilot Pro ↔ OpenAdapter Go, Advisor V2, Auditor e instalador

Basada en la conversación de diseño (cambios\_mcp.md) · Octubre 2026 · Estado: propuesta lista para el agente implementador; no se ha modificado el repositorio.

## 0. Cómo leer este documento

Cada decisión lleva una etiqueta para que el implementador sepa cuánta libertad tiene:

- **CERRADO**: lo decidiste tú en la conversación. No se reinterpreta.
- **PROPUESTO**: valor o diseño inicial razonable; se calibra con telemetría y benchmarks.
- **VERIFICAR**: hecho externo (API, precio, límite) que el implementador debe comprobar antes de codificar. Si no se puede comprobar, queda como unknown; nunca se rellena por suposición.

Las cifras de precios y cuotas vienen de las fuentes citadas en la conversación (sección 21) y pueden cambiar. El código debe leerlas del SDK o del catálogo, no dejarlas fijas en el código.

## 1. Resumen ejecutivo

1. **El balanceador es código del servidor MCP, no una decisión del supervisor.** El supervisor solo declara rol y variante funcional (mechanical, bounded, coupled, agentic…) con evidencia, como hoy en `cheap-routing.ts`. Proveedor, modelo, fallback, reintentos, reservas y circuit breakers los decide una función determinista que deja un registro reproducible.
2. **Tres presupuestos de primer nivel, contabilizados por separado:** créditos de Copilot (oficiales y observables), cuota de Go (solo hechos observados: 429 y `Retry-After`; sin saldo estimado para decidir) y cuota del supervisor activo (Antigravity 5h, Codex semanal, OpenCode sin medidor).
3. **Cinco señales mecánicas gobiernan el reparto:** modo y flags, nivel de guard de Copilot (saldo + ritmo de consumo), reserva de Go por el supervisor, salud de cada modelo/proveedor y certificación por benchmark.
4. **Copilot-only:** DEFAULT, DEEP, PLANNER, ADVISOR y las validaciones/auditorías críticas. Sonnet 5.5 es la moneda cara que hay que proteger. DEEP pasa a ser Sonnet con perfil de ejecución más exigente, porque Opus no está en Pro.
5. **Día 0:** ningún modelo Go está certificado, así que el comportamiento efectivo es Copilot (Haiku 5.5 / MAI / Gemini) con Go solo en pruebas y como respaldo LIMITED. Go asume trabajo conforme se certifica.
6. **Hallazgo aritmético que cambia prioridades:** un turno típico de Haiku cuesta décimas de crédito y uno de Sonnet cuesta unidades (sección 3.1). Proteger Sonnet importa más que desplazar CHEAP a Go. El valor de Go está en la capacidad para OpenCode, en Scout y Auditor con contexto grande, en AGENTIC y en la resiliencia.
7. **Afinidad:** ningún cambio de proveedor ocurre a mitad de una implementación activa, salvo recuperación FULL certificada desde un checkpoint.

## 2. Decisiones cerradas y qué reemplazan

| # | Decisión | Estado | Aclara o reemplaza |
| --- | --- | --- | --- |
| 1 | DEFAULT, DEEP, PLANNER, ADVISOR y ADVISOR\_DEEP son solo Copilot (Sonnet 5.5). Go puede dar asistencia LIMITED (diagnóstico, recopilar evidencia) pero no cerrar ni aprobar. | CERRADO | Reemplaza las primeras propuestas con GLM-5.2 como alternativa de DEFAULT/ADVISOR. |
| 2 | El perfil Advisor excluye modelos GPT (Luna, GPT-5.x). | CERRADO | `model-policy.mjs` hoy los incluye como fallback; hay que quitarlos de ese perfil. |
| 3 | Sin Opus (salida de Pro+): DEEP = Sonnet 5.5; no se vuelve a Sonnet 5. | CERRADO | Opus 5.5 como DEEP/ADVISOR\_DEEP queda como opción futura, no como dependencia. |
| 4 | Modos HYBRID, PRIMARY y FALLBACK. En OpenCode el supervisor siempre corre en Go; PRIMARY y FALLBACK solo cambian la prioridad de proveedor de los **workers**. | CERRADO | Corrige la versión que decía que el modo aplicaba también al supervisor. |
| 5 | `--strict` impide cruzar de proveedor sin autorización. | CERRADO | Se añade a PRIMARY y FALLBACK sin cambiar su semántica. |
| 6 | No hay saldo estimado de OpenAdapter para decidir. Solo telemetría, benchmarks y hechos observados (429, `Retry-After`). Una consulta de cuota es informativa. | CERRADO | Elimina el ledger estimado como mecanismo de routing. |
| 7 | Antigravity: con la ventana 5h cerca de agotarse, workers a Copilot y se reserva Go para OpenCode (15% es propuesta). Codex: umbral de 4% semanal (tuyo). Solo con lectura fiable; si no, `quotaUnknown` o dato manual con caducidad. | CERRADO / PROPUESTO | El 15% es el único valor no cerrado. |
| 8 | Se conserva el clasificador CHEAP (bounded/coupled y su evidencia MAI/Gemini). El router solo amplía candidatos; nunca elige por tamaño, familia o proveedor. | CERRADO |  |
| 9 | Benchmarks 0G propios, separados de los resultados de Z.ai, Qwen, MiniMax o Kimi como infraestructuras. | CERRADO |  |
| 10 | Cada modelo activo de un proveedor tiene fallback en el otro, con nivel FULL, LIMITED o BLOCKED. | CERRADO |  |
| 11 | Haiku 5.5 es primera elección experimental de CHEAP\_BOUNDED y CHEAP\_COUPLED en Copilot: ≤100K Haiku; >100K MAI en bounded; Gemini 3.8 como fallback. | CERRADO (sujeto a benchmark) |  |
| 12 | Presupuesto: Copilot Pro $10 + Go $7 = $17; techo contingente $22. Los $5 extra de GitHub nunca se gastan automáticamente. | CERRADO |  |
| 13 | Se optimiza el coste por tarea aceptada, no el porcentaje de llamadas enviadas a Go. | CERRADO |  |
| 14 | Es mejor suspender una tarea que terminarla con un modelo inadecuado. | CERRADO |  |

## 3. Recursos y cuotas

### 3.1 GitHub Copilot Pro (créditos observables y oficiales)

- **1.500 AI Credits incluidos al mes**, sin acumulación entre meses. Crédito adicional: $0,01. 1 crédito = $0,01. \[VERIFICAR vigencia\]
- **Cómo se lee el uso (Copilot SDK):** `account.getQuota` (saldo oficial), `session.usage.getMetrics` (créditos por sesión), `assistant.usage` (tokens por llamada), `session.usage_info` y `session.metadata.contextInfo` (tamaño del contexto), `models.list` (precios). Varias son experimentales: fijar versiones del SDK y del runtime. \[VERIFICAR\]
- **Límites actuales del MCP:** límite duro de sesión de 30 AI Credits, con objetivos menores controlados por el orquestador, y un mínimo de 30 créditos para ciertas configuraciones del SDK. Consecuencia mecánica: si el saldo es menor de 30 créditos no se puede lanzar una sesión con esa configuración, y el guard entra en CRITICAL automáticamente.
- **El gasto extra** lo gobierna el presupuesto de la cuenta en GitHub, que el router no puede cambiar. El router solo lo respeta: si `authorizedOverageUsd` es 0 (valor por defecto), no se planifica ningún gasto por encima de lo incluido.

**Tarifas en créditos por millón de tokens** (precios publicados convertidos a créditos, x100; los precios se leen de `models.list`):

| Modelo | Entrada | Caché leída | Salida |
| --- | --- | --- | --- |
| Haiku 5.5 (≤100K) | 10 | 1 | 50 |
| Haiku 5.5 (>100K) | 50 | 5 | 250 |
| MAI-Code-1.1-Flash | 20 | 2 | 120 |
| Gemini 3.8 Flash (promo hasta 31-dic-2026) | 75 | 7,5 | 375 |
| Grok 4.7 | 200 | 50 | 600 |
| Sonnet 5.5 | 200 | 10 | 1.000 |

No incluye cargos por escritura de caché de Haiku y Sonnet, que también deben contabilizarse. El tokenizador de Haiku 5.5 cuenta aproximadamente un 30% más de tokens que Haiku 4.5; el ahorro real se mide, no se deduce de la tarifa. La promoción de Gemini termina el 31-dic-2026: el router debe leer precios dinámicamente y reevaluar el 1-ene-2027.

**Referencia aritmética** (entrada sin caché; solo ilustra órdenes de magnitud):

| Perfil de un turno | Haiku ≤100K | MAI | Gemini | Grok | Sonnet |
| --- | --- | --- | --- | --- | --- |
| A: 20K entrada + 2K salida | 0,30 | 0,64 | 2,25 | 5,2 | 6,0 |
| B: 80K entrada + 4K salida | 1,0 | 2,08 | 7,5 | 18,4 | 20,0 |

Con el perfil A, 1.500 créditos equivalen a unos 250 turnos de Sonnet o unos 5.000 de Haiku. Una consulta Advisor de unos 10K de entrada y 1K de salida cuesta cerca de 3 créditos, que es el objetivo inicial de la sección 14.

**Implicación de diseño:** desplazar un turno Haiku a Go ahorra décimas de crédito; desplazar Gemini, Grok o un Scout con contexto grande ahorra unidades. Lo que de verdad agota Copilot son Sonnet y las sesiones agentic de muchos turnos con contexto grande. Por eso el guard protege primero a Sonnet y el balanceador mide los créditos de Copilot evitados por cada decisión.

### 3.2 OpenAdapter Go (solo hechos observados)

- **500 request credits por ventana móvil de 5 h y 2.000 por semana móvil.** Precio publicado: $6,99 a $7 al mes. No tiene RPM propio, pero sigue sujeto a presupuesto de créditos, capacidad del backend y términos de uso. \[VERIFICAR\]
- **Dos mecanismos distintos:** request credits (cuánto puedes consumir) y RPM credits (a qué velocidad). Cada modelo tiene coste distinto y hay descuentos para ciertas rondas de herramientas. No existe una matriz pública completa de coste por alias.
- **No hay API pública estable de saldo restante.** El implementador debe inspeccionar las cabeceras de respuesta de `/v1/chat/completions`, `/v1/models` y cualquier endpoint de uso; si aparece información de créditos en las respuestas, se registra como dato observado. Si no existe, la fuente es el dashboard (lectura manual informativa) y los errores 429. \[VERIFICAR\]
- **La semanal es la restricción vinculante:** 2.000 créditos equivalen a solo 4 ventanas completas de 500. Aun así no se construye un ledger para decidir (decisión 6); se avisa al usuario con telemetría informativa y se respeta cualquier bloqueo que OpenAdapter comunique.
- **Términos:** limitan la automatización masiva y el uso excesivo; la ausencia de RPM no es permiso de carga ilimitada. Por eso el router impone un tope de concurrencia (sección 6.5).
- **Privacidad:** OpenAdapter declara no guardar el contenido de prompts, pero usa infraestructura de terceros (0G y proveedores de inferencia). Los proyectos marcados `dataClass: confidential` no usan Go salvo opt-in expreso.

### 3.3 Otros planes de OpenAdapter (referencia)

| Plan | Precio según página de límites | 5 horas | Semana | Acceso |
| --- | --- | --- | --- | --- |
| Free | $0 | 50 créditos diarios | — | Selección gratuita |
| Go | $6,99 | 500 | 2.000 | Catálogo 0G + TEE según condiciones; sin RPM |
| Lite | $14,99 | 700 | 3.000 | Catálogo general, con RPM |
| Pro | $29 | 2.000 | 7.000 | Catálogo general, con RPM |
| Max | $79 | 3.000 | 15.000 | Catálogo general, con RPM |

Hay discrepancias entre páginas oficiales (Lite $9 vs $14,99; Max $49 vs $79; 79, 81 o 113 modelos según la página). Por eso el instalador no infiere capacidades del nombre comercial: el plan declarado y los derechos observados por API son datos separados, y si discrepan se advierte y se bloquean las rutas no verificadas. **Recomendación:** quedarse en Go hasta saber si Qwen3.7-Max, DeepSeek V4-Flash y MiniMax-M3 funcionan bien en tu MCP.

### 3.4 Cuota del supervisor activo

| Supervisor | Medidor | Umbral de reserva de Go | Notas |
| --- | --- | --- | --- |
| Antigravity | Ventana de 5 h. `/usage` y `/quota` son interactivos; el proyecto externo agy-usage expone JSON y tiempos de reset \[VERIFICAR permisos y fiabilidad\] | ≤15% restante (PROPUESTO) | Ignorar si el reset ocurre antes de que termine el tramo actual |
| Codex | Límite semanal; `/status` y página de consumo, con reportes de métricas ausentes o desactualizadas | ≤4% semanal (CERRADO) | La frescura del dato forma parte de la decisión |
| OpenCode + Go | Sin medidor fiable | No aplica: el modo `primary` o `fallback` lo elige el usuario |  |

Si no hay lectura verificable, no se inventa un porcentaje: se acepta un dato manual con marca de tiempo y caducidad, o el estado es `quotaUnknown`, que se comporta como cuota saludable.

## 4. Quién decide qué (lo mecánico queda en el servidor)

| Decisión | Quién | Mecanismo |
| --- | --- | --- |
| Variante funcional (mechanical, bounded, coupled, agentic…) | Supervisor | Evidencia, como hoy en `cheap-routing.ts` |
| Modo (HYBRID, PRIMARY, FALLBACK) y `--strict` | Usuario | Skill o comando; persiste hasta cambio expreso y no altera lanes activas |
| Proveedor y modelo | Servidor | Pipeline de la sección 5.2 |
| Tokens previstos del próximo prompt y umbral de 100K | Servidor | Métricas de contexto del SDK |
| Nivel de guard de Copilot | Servidor | `account.getQuota` + ritmo de consumo |
| Reserva de Go por supervisor | Servidor | Cuota del supervisor, frescura y reset |
| Reintentos, fallbacks, circuit breakers, límites por tarea | Servidor | Política de fallos (sección 8) |
| Cuándo consultar al Advisor | Servidor (disparadores) | El supervisor también puede pedirlo con `$orch-advisor` |
| Promoción y degradación de modelos | Script `certify` + tu aprobación | Sección 9 |
| Gasto sobre cuota incluida, cruces no autorizados, cambios de requisitos | Usuario | Autorización explícita y acotada |

Regla de oro: si una decisión se puede expresar como una regla sobre datos observables, es código del servidor. El supervisor nunca escoge proveedor ni modelo; recibe la decisión ya tomada, con sus razones.

## 5. Arquitectura del balanceador

### 5.1 Estado que mantiene el servidor

```
ProviderState (github | openadapter)
  circuit: closed | half_open | open, openedAt, probeAt
  blockedUntil, blockedReason     # solo hechos observados (Retry-After)
  activeConcurrency, concurrencyLimit
  catalogStatus, planDeclared, planObserved

ModelState (providerId + modelId + infraestructura)
  availability: available | unavailable | unknown
  certification: UNTESTED | SHADOW | CANARY | LIMITED | FULL | DEMOTED
  capabilities: tools, vision, contextMax, reasoningModes  # unknown si no se informa
  health: errores recientes por clase, EWMA de latencia, TTFT, TPS
  evidence: referencias a benchmarks y muestras

CopilotGuardState
  remainingCredits, remainingPct, periodStart, periodEnd
  burnEwma (créditos/día, excluye purpose=benchmark)
  runwayRatio, level: NORMAL | CONSERVE | RESTRICT | CRITICAL

SupervisorBudgetState
  client, model, quota5hRemainingPct, quotaWeeklyRemainingPct
  nextResetAt, quotaObservedAt, observationConfidence
  reserveGoActive (con histéresis)

RoutingPolicyState
  mode, strict, crossProviderPolicy, authorizedOverageUsd
```

### 5.2 Pipeline de selección (S0–S7)

Cada solicitud al balanceador contiene: `taskId`, `laneId`, `role`, `variant`, `riskClass`, `predictedNextPromptTokens`, `requires` (tools, visión, contexto), `dataClass`, `attempt` y `recoveryCount`.

| Etapa | Qué hace | Salida |
| --- | --- | --- |
| S0 Afinidad | Si la lane tiene una implementación activa, mantiene proveedor y modelo. Solo reabre la selección si hay fallo (sección 8). | Ruta fija o continuar |
| S1 Candidatos | Toma de la matriz de roles (sección 7) los candidatos del rol y la variante. | Lista inicial |
| S2 Filtros duros | Descarta por: modelo no descubierto en el catálogo real, certificación inferior a la exigida por `riskClass`, capacidad faltante (tools, visión, contexto menor al previsto), circuito abierto, `blockedUntil` vigente, `dataClass` incompatible, rol Copilot-only, `strict` o política de cruce que lo impida. Cada descarte guarda su código de motivo. | Candidatos elegibles |
| S3 Sesgo de proveedor | Aplica la matriz de modo, guard y reserva (sección 6.1) y fija el orden de proveedores. | GO\_FIRST, COPILOT\_FIRST o COPILOT\_ONLY |
| S4 Guard de Copilot | Aplica el nivel NORMAL, CONSERVE, RESTRICT o CRITICAL a candidatos Copilot según rol y coste previsto (6.2). | Candidatos filtrados o reordenados |
| S5 Orden | Dentro del proveedor preferido ordena por: evidencia funcional de la variante, coste esperado por resultado válido, tiempo hasta aceptación y, al final, id estable. | Lista ordenada |
| S6 Reserva y registro | Reserva el cupo de concurrencia y el presupuesto de la tarea, y escribe el `RoutingDecision`. | Decisión ejecutable |
| S7 Observación | Al terminar actualiza salud, breakers y telemetría. Si falla, aplica la política de recuperación. | Eventos |

El `RoutingDecision` guarda un snapshot de las entradas, las reglas aplicadas, los candidatos rechazados con su motivo y la ruta elegida. Cualquier decisión debe poder reproducirse con `balance explain <taskId>`.

## 6. Algoritmo del balanceador

### 6.1 Sesgo de proveedor (S3)

Reglas en orden; aplica la primera que coincide:

1. Rol Copilot-only (DEFAULT, DEEP, PLANNER, ADVISOR, validación y auditoría críticas) → `COPILOT_ONLY`.
2. Modo PRIMARY → `GO_FIRST` para roles Go-elegibles con modelo certificado.
3. Modo FALLBACK → `COPILOT_FIRST`.
4. Modo HYBRID → matriz de guard de Copilot por reserva de Go:

| Guard de Copilot | Reserva de Go libre (FREE) | Reserva de Go activa (RESERVE) |
| --- | --- | --- |
| NORMAL | `GO_FIRST` con modelo certificado; Copilot de respaldo | `COPILOT_FIRST` con Haiku, MAI o Gemini; Go solo como respaldo |
| CONSERVE | `GO_FIRST`; Copilot solo si no hay Go certificado | `COPILOT_FIRST` solo si el coste previsto es ≤1 crédito (Haiku, MAI); Gemini, Grok y Scout con contexto grande van a Go |
| RESTRICT | `GO_FIRST`; Copilot solo si no hay alternativa Go y el rol es esencial | Gana la protección de Sonnet: Go en modo reducido (concurrencia 1, tope de llamadas por tarea). Si se agota el tope, se difiere con motivo `BUDGET_BOTH_PRESSURED` y se avisa |
| CRITICAL | `GO_FIRST`; Copilot solo para roles premium | Igual que FREE; si Go no puede, se difiere o se hace STOP |

En CRITICAL el guard gana incluso sobre el modo: en FALLBACK no se gastan créditos reservados para Sonnet en trabajo CHEAP. En ese caso Go absorbe los workers con la política de cruce de abajo; con `--strict` la tarea se detiene.

**Política de cruce de proveedor** (`crossProviderPolicy`, PROPUESTO):

| Modo | Cruce por defecto | Con `--strict` |
| --- | --- | --- |
| HYBRID | Automático entre roles certificados; ambos proveedores están dentro de la política | Mismo comportamiento: HYBRID no usa strict |
| PRIMARY | Pide autorización una vez por tarea; se recuerda con tope de créditos Copilot | Nunca cruza; si no hay modelo Go certificado o hay `blockedUntil`, la tarea se detiene |
| FALLBACK | Copilot → Go automático con tope de llamadas por tarea, porque Go es la reserva del supervisor | Nunca cruza |
| Cualquiera, rol premium | Nunca se degrada a Go; Go solo puede dar apoyo LIMITED | Igual |

### 6.2 Guard de Copilot (S4)

Entradas: `remainingCredits` (`account.getQuota`), `periodStart`, `periodEnd` y `burnEwma`, que es el consumo diario en promedio exponencial con vida media de 3 días.

```
remainingPct = remainingCredits / includedCredits
daysLeft     = (periodEnd - now) en días
elapsedPct   = (now - periodStart) / (periodEnd - periodStart)
runwayDays   = remainingCredits / max(burnEwma, epsilon)
runwayRatio  = runwayDays / daysLeft
```

**Nivel por saldo (PROPUESTO):** mayor de 50% NORMAL; 25 a 50% CONSERVE; 10 a 25% RESTRICT; menor de 10% o menos de 30 créditos CRITICAL.

**Nivel por ritmo (PROPUESTO):** solo aplica si ya pasó al menos 10% del periodo y hay al menos 3 días de consumo de producción. `runwayRatio` ≥1,2 NORMAL; de 0,9 a 1,2 CONSERVE; de 0,6 a 0,9 RESTRICT; menor de 0,6 CRITICAL.

**Nivel final** = el más severo de los dos, con dos ajustes:

- **Alivio de fin de ciclo:** los créditos incluidos no se acumulan. Si `daysLeft` ≤3 y `remainingPct` ≥25%, el nivel baja un escalón. Reservar de más al final del mes desperdicia lo que ya pagaste.
- **Histéresis:** subir de nivel es inmediato; bajar solo tras 6 h sostenidas en la condición mejor o al reiniciarse el periodo. Evita oscilaciones.

**Los benchmarks no cuentan para el ritmo.** Todo evento con `purpose=benchmark` descuenta saldo real pero queda fuera de `burnEwma` y de `runwayRatio`; así tu uso inflado por pruebas paralelas no activa restricciones falsas.

**Efecto de cada nivel:**

| Nivel | Copilot permitido | Advisor |
| --- | --- | --- |
| NORMAL | Según modo y certificación | Hasta 2 consultas por tarea |
| CONSERVE | CHEAP, Scout, Writer y Critic en Copilot solo con coste previsto ≤1 crédito; Gemini y Grok pasan a Go si está certificado | Igual |
| RESTRICT | Roles premium, validación crítica y CHEAP sin alternativa Go certificada. Los créditos del 25% inferior quedan de hecho reservados a roles premium | 1 consulta por tarea |
| CRITICAL | Solo DEFAULT, DEEP, ADVISOR y validación crítica. Una nueva escalada costosa requiere presupuesto explícito | 1 consulta, solo con evidencia nueva |

**Coste previsto de un candidato Copilot:** `costEst = predictedIn × precioEntrada + expectedOut × precioSalida`. `expectedOut` es el percentil 75 observado para ese modelo y rol; si no hay historial, 10% de la entrada. El lanzamiento exige `remainingCredits - costEst ≥ floor(role)`; para roles premium el piso es el mínimo del SDK (30 créditos).

**Gasto extra:** si `authorizedOverageUsd` es mayor que 0, el techo de créditos premium sube en `usd / 0,01`. Solo los roles premium pueden usarlo; CHEAP nunca. El gasto extra no se activa automáticamente: requiere tu autorización registrada y acotada.

### 6.3 Reserva de Go por el supervisor (HYBRID)

Objetivo: no dejar Go agotado justo cuando migres a OpenCode. Aplica solo en HYBRID, porque en PRIMARY y FALLBACK el supervisor ya corre en Go.

| Supervisor | Entra en RESERVE si | Sale de RESERVE si |
| --- | --- | --- |
| Antigravity | `quota5hRemainingPct` ≤15% **y** lectura con menos de 30 min **y** reset a más de max(20 min, duración esperada del tramo) | ≥25%, o ya pasó el reset, o la lectura caducó |
| Codex | `quotaWeeklyRemainingPct` ≤4% **y** lectura con menos de 24 h | ≥10%, o ya pasó el reset semanal |
| Cualquiera | `quotaUnknown` → se trata como FREE; nunca se inventa un porcentaje |  |

La diferencia entre los umbrales de entrada y salida es la histéresis. Los 15 min o 20 min son PROPUESTOS; el 4% es CERRADO.

**Canales de entrada de la cuota (en orden de preferencia):** (1) lectura automática si se verifica una fuente fiable (agy-usage, `/status` de Codex) \[VERIFICAR\]; (2) lectura manual con `work_report_quota` (por ejemplo, `agy 12% reset 40m`), que guarda `observedAt` y una caducidad; (3) ninguna, y entonces `quotaUnknown`. El cliente supervisor se detecta con `clientInfo` del handshake MCP si el cliente lo informa \[VERIFICAR\] o con configuración explícita.

### 6.4 Ruta económica de Copilot: Haiku, MAI y Gemini

Los 100K son un umbral de tarifa de entrada, no un límite de la ventana de contexto de Haiku. El servidor estima el siguiente prompt, no lo ya consumido:

```
predictedNext = contextInfo.currentTokens + toolOutputReserve(role)
# toolOutputReserve = percentil 90 observado para el rol; 12K por defecto
```

| Variante | Condición | Orden de candidatos Copilot |
| --- | --- | --- |
| MECHANICAL | Siempre | MAI → Haiku |
| CHEAP\_BOUNDED | `predictedNext` ≤85K | Haiku → MAI → Gemini |
| CHEAP\_BOUNDED | `predictedNext` >85K | MAI → Haiku → Gemini |
| CHEAP\_COUPLED | Ambos lados del umbral, mientras no haya otro resultado de benchmark | Haiku → Gemini |
| CHEAP\_RECOVERY | Según defecto | Haiku / Gemini; MAI para reparaciones localizadas |

Los 85K son un margen preventivo propuesto, no un límite publicado. Reglas de seguridad:

- **Nunca se cambia de modelo dentro de una llamada activa**, ni se reinicia un worker solo porque el contador cruzó 100K.
- Cerca del umbral, en un límite seguro de ejecución, se evalúa compactar el contexto preservando la evidencia. Si Haiku puede terminar, es aceptable pagar unos turnos a tarifa larga (50/250 créditos por millón) antes que arriesgar una migración.
- Si de verdad hay que cambiar de modelo, se usa el rollover existente: estado, cápsula de continuación y verificación de que el modelo destino está certificado para ese rol.
- Los umbrales de cruce entre Haiku y MAI se **recalculan desde `models.list`**, no se dejan fijos: la promoción de Gemini termina el 31-dic-2026 y el tokenizador de Haiku cambia el coste efectivo.

### 6.5 Señales y límites de Go (sin saldo estimado)

Todo lo que el router sabe de Go son hechos observados:

- **Clasificación de 429:** burst (Retry-After corto, hasta 120 s PROPUESTO) frente a cuota de ventana o semana (Retry-After largo o cuerpo del error que lo indique). El implementador debe capturar los payloads reales de error y guardarlos como fixtures de prueba \[VERIFICAR\].
- **Backoff que protege al supervisor:** ante cualquier 429 se pausa **toda** la actividad Go del MCP durante `Retry-After` más jitter. Así el MCP libera la cuota compartida con OpenCode antes que el propio supervisor se quede sin respuesta.
- **`blockedUntil`:** si el 429 es de cuota, `blockedUntil = now + Retry-After`. Mientras dure, Go es inelegible (`GO_BLOCKED_UNTIL`) y la tarea sigue la política de cruce o se difiere con la hora estimada de reanudación.
- **Concurrencia adaptativa (AIMD):** arranca en 2 (PRIMARY y FALLBACK) o 3 (HYBRID), sube 1 cada 20 éxitos seguidos sin 429 hasta 4 y se divide a la mitad con cada 429 (valores PROPUESTOS). Respeta los términos sobre automatización masiva.
- **Tope de llamadas Go por tarea y rol:** se fija tras los benchmarks. Mientras no existan, se aplica un tope conservador por tarea.
- **Calibración de coste:** durante los benchmarks se anotan dos lecturas manuales del dashboard (antes y después de cada escenario) para saber cuántos request credits cuesta cada modelo por tipo de tarea. Sirve para reportes y para fijar topes; no alimenta ningún saldo en tiempo de ejecución.
- **Uso informativo:** el MCP muestra en `work_balancer_status` las solicitudes y tokens de Go en las últimas 5 h y 7 d, marcados `estimated` y con la advertencia de que excluye el consumo de OpenCode. Nunca decide.

### 6.6 Orden de candidatos (S5)

Los créditos de Copilot y de Go no son intercambiables y no se convierten entre sí. Por eso la comparación entre proveedores la hace solo el sesgo de la sección 6.1. Dentro del proveedor preferido, la clave de ordenación es una tupla:

1. Rango de certificación (FULL antes que LIMITED).
2. Evidencia funcional de la variante (ranking de benchmark para esa variante).
3. Coste esperado por resultado válido: créditos de Copilot o llamadas de Go hasta aceptación, incluyendo reintentos y recuperación.
4. Tiempo hasta aceptación p50.
5. `modelId` (desempate estable y reproducible).

Esto conserva tu criterio de MAI frente a Gemini: lo rápido por ejecución pierde frente a lo que acierta con menos intentos.

### 6.7 Pseudocódigo

```
function route(req, s) {
  const trace = new Trace(req)
  if (req.lane.active) return keepAffinity(req, s, trace)      // S0
  let c = catalog.candidates(req.role, req.variant)            // S1
  c = hardFilters(c, req, s, trace)                            // S2
  const bias = providerBias(req, s)                            // S3
  c = copilotGuard(c, req, s, trace)                           // S4
  c = rank(c, bias, req, s)                                    // S5
  const pick = c.find(x => reserve(x, req, s))                 // S6
  if (!pick) return deferOrStop(req, s, trace)  // nunca degrada en silencio
  return trace.finish(pick)
}

function providerBias(req, s) {
  if (isPremiumRole(req.role)) return 'COPILOT_ONLY'
  if (s.policy.mode === 'PRIMARY') return 'GO_FIRST'
  if (s.policy.mode === 'FALLBACK') return 'COPILOT_FIRST'
  const g = s.guard.level, r = s.supervisor.reserveGoActive
  if (g === 'CRITICAL') return 'GO_FIRST'
  if (r && g !== 'RESTRICT') return 'COPILOT_FIRST'  // en CONSERVE, S4 manda a Go lo caro
  return 'GO_FIRST'
}
```

## 7. Matriz de roles y fallbacks bidireccionales

### 7.1 Matriz de roles (PROPUESTO; nada de Go es productivo hasta certificarse)

| Rol | OpenAdapter Go (candidatos a certificar) | Copilot Pro | Prioridad en HYBRID |
| --- | --- | --- | --- |
| MECHANICAL | DeepSeek V4-Flash | MAI → Haiku 5.5 | MAI hasta benchmark |
| CHEAP\_BOUNDED | Qwen3.6, DeepSeek V4-Flash | Haiku ≤85K → MAI → Gemini 3.8 (MAI primero si >85K) | Go certificado, luego Copilot |
| CHEAP\_COUPLED | Qwen3.7-Max, GLM-5.2 | Haiku → Gemini 3.8 | Go certificado, luego Copilot |
| CHEAP\_RECOVERY | GLM-5.1, Qwen3.7-Max | Haiku / Gemini; MAI en reparaciones localizadas | Según defecto |
| SCOUT | Qwen3.6 (acotado), Qwen3.7-Max (multiarchivo) | Haiku / Luna | Go certificado. Luna o Sonnet si la evidencia es contradictoria o delicada |
| WRITER | Qwen3.6 | Haiku | Go certificado |
| CRITIC | GLM-5.1 | Haiku / Luna | Según benchmark |
| AGENTIC | Qwen3.7-Max, MiniMax-M3, DeepSeek V4-Flash | Grok 4.7; Haiku solo si está certificado | Según benchmark |
| CODING\_STRONG | Qwen3.7-Max, DeepSeek V4-Pro | GPT-5.3-Codex, Grok 4.7 | Go certificado; Sonnet si no basta |
| VALIDATOR | Qwen3.7-Max, GLM-5.2 | Luna | Copilot hasta certificar Go |
| AUDITOR | GLM-5.2, Qwen3.7-Max | Grok 4.7; Sonnet 5.5 para alto riesgo | Por riesgo (sección 15) |
| DEFAULT / PLANNER | Solo asistencia LIMITED | Sonnet 5.5 | Copilot obligatorio |
| DEEP / ADVISOR | Solo diagnóstico LIMITED | Sonnet 5.5 (perfil DEEP, mayor presupuesto) | Copilot obligatorio |

**Nota sobre alias 0G:** `0G-Qwen3.6` no dice qué variante de la familia se sirve (Plus, Max-Preview, pesos abiertos). No se atribuye al alias ningún resultado de fabricante; se registra la variante observada. Lo mismo aplica a otras familias.

**Supervisor en OpenCode (se configura en OpenCode, no en el MCP):** orden de pruebas para uso general: Qwen3.7-Max → MiniMax-M3 → DeepSeek V4-Flash; para arquitectura compleja: GLM-5.2 → Qwen3.7-Max. Para decisiones importantes, técnicas o difíciles, el supervisor consulta al Advisor o al Planner de Sonnet a través del MCP; nunca se espera que GLM o Qwen las resuelvan solos.

### 7.2 Fallbacks cruzados con nivel de certificación

Tres niveles:

- **FULL:** sustitución certificada para esa función. Permite failover automático si permisos, presupuesto y estado de la lane lo autorizan.
- **LIMITED:** puede diagnosticar, reunir evidencia o hacer revisión preliminar, pero no cerrar ni aprobar trabajo.
- **BLOCKED:** el candidato está registrado pero no certificado. La tarea se conserva hasta recuperar el proveedor original o recibir autorización.

| Origen | Fallback en el otro proveedor | Alcance previsto |
| --- | --- | --- |
| Haiku 5.5 | Qwen3.6 / DeepSeek V4-Flash | BOUNDED |
| Haiku 5.5 en COUPLED | Qwen3.7-Max / GLM-5.2 | Tras benchmark |
| MAI | DeepSeek V4-Flash | Mechanical y bounded |
| Gemini 3.8 | Qwen3.7-Max | Coupled |
| Grok 4.7 | MiniMax-M3 / Qwen3.7-Max | Agentic |
| Luna | Qwen3.7-Max / GLM-5.2 | Según rol |
| GPT-5.3-Codex | DeepSeek V4-Pro / Qwen3.7-Max | Coding strong |
| Sonnet 5.5 | GLM-5.2 | LIMITED; sin reemplazo de DEFAULT ni DEEP |
| Qwen3.6 | Haiku 5.5 / MAI | Bounded |
| Qwen3.7-Max | Haiku / Gemini / Grok | Según función |
| GLM-5.2 | Gemini / Grok / Sonnet | Según función y riesgo |
| MiniMax-M3 | Grok 4.7 | Agentic |
| DeepSeek V4-Flash | Haiku / MAI | Bounded y mechanical |
| DeepSeek V4-Pro | GPT-5.3-Codex / Grok | Coding strong |

Para los modelos Go restantes (DeepSeek-V3, GLM-5, Qwen-VL, 0GM-1.0-35B-A3B) se aplica la misma regla: cada modelo habilitado tiene un fallback registrado. Qwen-VL solo tiene fallback FULL si existe un modelo de Copilot con capacidad visual verificada en tu cuenta; si no, queda LIMITED o BLOCKED. No se habilitan los 11 modelos de Go solo por aparecer en el catálogo.

**Estado en Día 0:** todos los modelos Go son UNTESTED, así que todas las filas con origen en Copilot son BLOCKED o LIMITED. Los pares con origen en Go y destino en Copilot sí quedan activos, porque los destinos (Haiku, MAI, Gemini, Grok, Sonnet) ya tienen evidencia.

## 8. Fallos y recuperación

### 8.1 Clasificación de errores y acción mecánica

Cada fallo se atribuye a una sola causa para no confundir modelo, proveedor, MCP, SDK y supervisor (requisito de las pruebas de aceptación).

| Fallo | Atribución | Acción |
| --- | --- | --- |
| 429 de burst (Retry-After corto) | Proveedor | Pausa global de Go durante `Retry-After` + jitter; no cambiar de modelo |
| 429 de cuota de ventana o semana | Proveedor | `blockedUntil`; Go inelegible; aplicar política de cruce o diferir con hora de reanudación |
| 5xx o timeout aislado | Modelo | Hasta 2 reintentos con backoff exponencial; luego siguiente candidato certificado del mismo proveedor |
| 3 fallos seguidos, o ≥50% en las últimas 10 llamadas, de un modelo | Modelo | Breaker del modelo en `open` 5 min; luego `half_open` con una sonda |
| Síntomas comunes en 2 o más modelos del mismo proveedor en 5 min | Proveedor | Breaker del proveedor en `open` |
| Modelo inexistente o fuera del plan (404, 403) | Catálogo | Marcar `unavailable`, relanzar descubrimiento, sin reintentos |
| Streaming truncado, JSON inválido, esquema de herramienta rechazado | Modelo o contrato | Un reintento con el mismo modelo; luego siguiente candidato. No abre el breaker del proveedor; alimenta la certificación |
| 401 de credencial | Credencial | Sin reintentos; deshabilitar el proveedor hasta reconfigurar y avisar |
| Runtime del Copilot SDK caído | SDK | Afecta a Copilot y a BYOK a la vez: STOP seguro. Contingencia opcional: cliente OpenAI-compatible directo para workers Go |
| Código funcionalmente incorrecto | Modelo | No es fallo de proveedor: vuelve a Validator y a recuperación técnica con sus límites |
| Fallo después de modificar archivos | Cualquiera | Conservar candidato, evidencia y checkpoint; reconciliar antes de migrar |

El fallo de GitHub como servicio de modelos y el fallo del runtime del SDK son distintos. Una caída de GitHub podría permitir seguir por BYOK; una caída del runtime impide ambos caminos porque comparten motor. Hay que comprobar si una sesión BYOK funciona con GitHub no disponible \[VERIFICAR\].

### 8.2 Dónde se permite cambiar de proveedor

1. **Antes de iniciar un worker:** libre, según la selección normal.
2. **Entre intentos, con checkpoint:** permitido solo hacia un destino FULL para ese rol y variante.
3. **A mitad de una implementación:** solo con rollover (cápsula de continuación y shadow), misma lane y destino FULL. Nunca dos modelos sobre la misma lane: el router otorga un lease exclusivo por lane con token de cerco, y un timeout no puede lanzar un segundo ejecutor mientras el primero siga vivo.

Cambiar de modo (`primary` a `fallback`) no altera workers activos; aplica a los siguientes lanzamientos.

### 8.3 Caída de un proveedor completo

| Escenario | Workers (CHEAP, Scout, Audit rutinario) | DEFAULT, PLANNER, DEEP, ADVISOR | Supervisor |
| --- | --- | --- | --- |
| GitHub o Copilot no disponible | Go para roles con fallback FULL; el resto se pausa | No se degrada: estado `PREMIUM_UNAVAILABLE`. Go puede dar evidencia LIMITED, nunca aprobar ni planificar | Sin cambio |
| Copilot sin créditos (guard CRITICAL) | Go o diferir; sin cruce con `--strict` | Siguen disponibles hasta el piso del SDK; luego requieren tu autorización de gasto extra | Sin cambio |
| Go caído o con `blockedUntil` | Copilot para roles FULL según política de cruce | Sin cambio | Con OpenCode, el propio supervisor depende de Go y puede caer; el MCP conserva estado y espera. Con Codex o Antigravity no hay efecto |
| Ambos no disponibles | STOP seguro | STOP seguro | El estado queda persistido para `work_resume` |

La sonda de recuperación (`half_open`) es una llamada sintética mínima, sin herramientas, con backoff 1, 2, 4 hasta 30 min. Nunca se usa una tarea real como sonda. Todo cambio que el breaker hace en el circuito se registra.

### 8.4 Límites de recuperación por tarea (independientes del crédito por sesión)

Un modelo barato que acierta al tercer intento puede costar más que Sonnet desde el principio. Por eso hay un límite de recuperación propio (valores PROPUESTOS):

| Clase | Secuencia máxima |
| --- | --- |
| MECHANICAL, BOUNDED | 1 intento + 2 reparaciones con el mismo modelo → 1 escalado de clase (por ejemplo Haiku → Gemini, o Go → Copilot si la política lo permite) → Advisor si hay una causa técnica sin resolver → STOP |
| COUPLED | 1 intento + 1 reparación → escalado → Advisor |
| AGENTIC | 1 intento + 1 reparación → escalado a CODING\_STRONG o plan de Sonnet |
| Toda la tarea | Máximo 2 cambios de modelo y 1 cambio de proveedor |

Además: si el coste acumulado de recuperación supera el coste esperado de resolver la tarea con Sonnet, se detiene y se consulta, en lugar de seguir con el modelo barato.

### 8.5 Sesiones BYOK

Una sesión BYOK reanudada requiere volver a entregar la configuración del proveedor; las claves no se persisten solas. La reanudación y el rollover con Go son pruebas obligatorias, junto con la comprobación de que `allowedModels` por ID exacto funciona con modelos BYOK o necesita otra restricción de sesión.

## 9. Certificación y benchmarks

Los benchmarks deciden qué alternativas merecen usarse; los modos deciden la preferencia de proveedor; las políticas de capacidad impiden que el ahorro comprometa decisiones técnicas. La exploración aleatoria no ocurre en tareas reales: primero benchmarks, luego muestras controladas y después selección automática.

### 9.1 Ciclo de vida de un modelo por rol y variante

| Estado | Qué permite |
| --- | --- |
| UNTESTED | Descubierto en `/v1/models`. Solo prueba de humo con herramienta de solo lectura. |
| SHADOW | Benchmark sin tocar trabajo real, sobre un corpus fijo. |
| CANARY | Muestra controlada de tareas reales: se elige de forma determinista con `hash(taskId) mod 100 < canaryPct` (10% PROPUESTO), solo variantes de riesgo bajo, siempre con Validator independiente, nunca en roles Copilot-only y con tope diario. |
| LIMITED | Puede hacer parte del rol (por ejemplo, diagnóstico). No cierra ni aprueba. |
| FULL | Primera opción según modo y failover automático. |
| DEMOTED | Degradado por resultados recientes; vuelve a LIMITED o UNTESTED. |

La promoción la calcula un script `certify` a partir de las evidencias y se guarda en `certifications.json`. Una promoción necesita que apruebes el cambio (por ejemplo, con un commit). La degradación es automática y avisa.

### 9.2 Criterios de promoción a FULL (PROPUESTO)

Se comparan contra el modelo incumbente de Copilot para la misma variante, con los mismos prompts, herramientas y condiciones.

| Métrica | Umbral |
| --- | --- |
| Éxito funcional al primer intento | ≥ incumbente − 5 puntos |
| Éxito dentro de 2 intentos | ≥ incumbente − 2 puntos |
| Fallos de contrato o herramienta | ≤2% de las llamadas con herramientas |
| Latencia E2E p95 | ≤1,5× el incumbente |
| Tiempo hasta aceptación p50 | ≤1,3× el incumbente, o justificado por ahorro de Copilot |
| Muestras | ≥5 por escenario en exploración, 10 a 20 en finalistas, y ≥20 aceptaciones por rol y variante |
| Auditor (adicional) | Recall de defectos importantes y tasa de falsos positivos medidos contra Grok y Sonnet con los mismos casos; sin falsos positivos excesivos |

**Degradación automática:** en una ventana móvil de 30 tareas, si el éxito al primer intento cae más de 10 puntos por debajo del nivel certificado, o los fallos de contrato superan 5%, el modelo pasa a DEMOTED para ese rol y variante.

### 9.3 Suite de benchmarks 0G

- **Humo:** llamada con herramienta de solo lectura, streaming, salida estructurada, reanudación BYOK y comportamiento con `allowedModels`.
- **Rendimiento (por modelo 0G):** TTFT, tokens por segundo (separando razonamiento cuando sea posible), latencia de herramientas, tiempo E2E hasta implementación válida y fiabilidad (429, 5xx, streaming truncado, JSON inválido, rechazo de herramientas, timeouts). Se reportan medianas, p95 y dispersión. Los números de fabricantes sirven para priorizar candidatos, no para predecir 0G.
- **Funcional por rol:** las mismas tareas que ya usaste con MAI y Gemini; para Scout, la calidad del `EVID_PACK` (alcance, referencias exactas, decisiones pendientes, reinvestigaciones); para Auditor, defectos sembrados (regresiones entre módulos, fallos transaccionales, vulnerabilidades simples, problemas de UI y código que pasa los tests pero incumple el contrato) con recall, precisión, gravedad, calidad de evidencia y coste por auditoría útil.
- **Por cliente supervisor:** Codex y Antigravity se prueban por separado, porque el cliente afecta la calidad observada.
- **Marcado:** todo evento de benchmark lleva `purpose=benchmark` para excluirlo del ritmo de consumo y de la degradación automática.

**Orden recomendado de comparaciones:**

| # | Comparación | Pregunta |
| --- | --- | --- |
| 1 | Haiku 5.5 vs MAI | ¿Quién resuelve BOUNDED más rápido y con menor coste total? |
| 2 | Haiku 5.5 vs Gemini 3.8 | ¿Quién resuelve COUPLED mejor al primer o segundo intento? |
| 3 | Haiku 5.5 ≤100K vs >100K | ¿Cuánto pesa el salto de tarifa y cuándo conviene compactar? |
| 4 | Haiku 5.5 vs Luna como Scout | ¿Produce evidencia suficientemente fiable? |
| 5 | Qwen3.6 0G vs Haiku | ¿Go puede absorber el volumen BOUNDED? |
| 6 | Qwen3.7-Max 0G vs Haiku y Gemini | ¿Go puede absorber COUPLED? |
| 7 | DeepSeek V4-Flash 0G vs MAI y Haiku | ¿Qué modelo da mejor coste y tiempo hasta aceptación? |
| 8 | MiniMax-M3 y Qwen3.7-Max 0G vs Grok | ¿Go puede absorber AGENTIC? |
| 9 | DeepSeek V4-Pro, Qwen3.7-Max, GPT-5.3-Codex, Grok | CODING\_STRONG |
| 10 | GLM-5.2, Qwen3.7-Max vs Grok y Sonnet | AUDITOR |

Antes de fijar la distribución definitiva conviene correr las comparaciones 1 a 3: pueden cambiar más las decisiones de coste que añadir otro modelo sin conocer su rendimiento. No se promueve un modelo por su primera ejecución; se compara tiempo total hasta aceptación, créditos, herramientas fallidas, reintentos, calidad funcional y variabilidad.

## 10. Telemetría y métricas

### 10.1 Dos ledgers independientes

No se convierten entre sí y cada dato lleva su nivel de confianza: `observed` (lo informa el proveedor), `estimated` (calculado localmente), `unattributable` (consumo que el MCP no puede ver, como el supervisor OpenCode) y `unknown`.

- **GitHub:** créditos observados por llamada, sesión, tarea, rol y modelo (`session.usage.getMetrics`, `assistant.usage`); instantáneas del saldo oficial (`account.getQuota`) antes de lanzar una sesión premium y cada pocos minutos con actividad.
- **OpenAdapter:** solicitudes, tokens de entrada y salida, cabeceras de límite si existen, errores por clase, `Retry-After` y latencias. Cualquier coste en request credits es `estimated` y solo informativo.

### 10.2 Registro por intento (`AttemptRecord`)

```
taskId, laneId, attempt, purpose (production | benchmark)
role, variant, riskClass, dataClass
provider, modelId, infrastructure, servedVariant
mode, strict, guardLevel, reserveGoActive, biasApplied
tokensIn, tokensOut, tokensCacheRead, tokensCacheWrite
copilotCreditsObserved | goRequests | goTokens
ttftMs, tps, toolLatencyMs, e2eMs
toolCalls, toolFailures, contractFailures
outcome (accepted | repaired | failed | aborted | deferred)
failureClass, attributedTo (model | provider | mcp | sdk | supervisor)
routingDecisionId, rejectedCandidates (con motivo)
```

No se guardan prompts ni respuestas; solo metadatos. Las claves nunca aparecen en trazas.

### 10.3 Indicadores derivados

| Indicador | Definición | Para qué sirve |
| --- | --- | --- |
| `firstPassSuccess` | Aceptado sin reparación / intentos | Calidad inicial; certificación |
| `timeToAcceptance` p50 y p95 | Tiempo hasta aceptación funcional, incluida reparación | Velocidad efectiva |
| `creditsToAcceptance` | Créditos Copilot hasta aceptación | Coste real por resultado |
| `goRequestsToAcceptance` | Llamadas Go hasta aceptación | Coste por resultado en Go |
| `contractFailureRate` | Fallos de herramienta o contrato / llamadas con herramientas | Fiabilidad con tu MCP |
| `recoveryRate`, `escalationRate` | Tareas que necesitaron reparación o escalado | Detecta falsos ahorros |
| `crossProviderRate` | Tareas con cambio de proveedor | Salud del reparto |
| `copilotCreditsAvoided` | Coste estimado del candidato Copilot que no se usó por elegir Go | Valor real del balanceador |
| `premiumShare` | Créditos Copilot gastados en roles premium / total | Meta: que Sonnet no se gaste en trabajo repetitivo |
| `goOffloadShare` | Tareas Go-elegibles ejecutadas en Go / tareas elegibles | Objetivo experimental inicial de 50%, a ajustar con evidencia |
| `providerAvailability`, `breakerOpenMinutes` | Disponibilidad observada y tiempo con circuito abierto | Ajusta timeouts y breakers |
| `auditFalsePositiveRate` | Hallazgos descartados / hallazgos | Promoción del Auditor |
| `advisorOutcome` | Resultado de tareas tras aceptar o rechazar la recomendación | Valor de las consultas |

### 10.4 Visibilidad para ti

`work_balancer_status` muestra: nivel de guard con saldo y `runwayRatio`, circuitos de cada proveedor y modelo, `blockedUntil`, estado de reserva de Go, certificaciones, modo activo y uso informativo de Go (etiquetado `estimated` y con la advertencia de que excluye OpenCode). `balance explain <taskId>` reproduce cualquier decisión. Si preguntas cuánta cuota tienes, la respuesta distingue datos oficiales (Copilot), observados (Go) y manuales (supervisores), con su antigüedad.

## 11. Ejemplos de decisión

**Caso 1: Codex saludable, CHEAP\_BOUNDED, 40K de contexto, guard NORMAL, Go certificado para la variante.** S2 deja Qwen3.6 y DeepSeek V4-Flash (Go) y Haiku, MAI y Gemini (Copilot). S3: HYBRID, guard NORMAL, reserva FREE → `GO_FIRST`. S5 ordena Go por evidencia y coste por resultado. Se elige el mejor modelo Go; si falla dos veces por 5xx, el breaker lo abre y entra Haiku por fallback FULL. Se registra `copilotCreditsAvoided` con el coste estimado de Haiku.

**Caso 2: Antigravity al 12% de su ventana de 5 h, lectura de hace 10 min, reset en 90 min. Misma tarea.** La reserva de Go entra en RESERVE. En guard NORMAL, S3 da `COPILOT_FIRST`. Con 40K de contexto, la ruta es Haiku. Cuando termine tu sesión de Antigravity y abras OpenCode en `fallback`, Go sigue casi intacto.

**Caso 3: Copilot en 18% del saldo (RESTRICT), tarea COUPLED, Go certificado para COUPLED.** Gemini no se usa. S3 da `GO_FIRST` y Qwen3.7-Max ejecuta. Si Go no tuviera certificación para COUPLED, la tarea se ejecutaría en Haiku solo por ser el candidato Copilot de menor coste y se registraría el motivo.

**Caso 4: OpenCode en `primary --strict` y Go devuelve 429 de cuota con `Retry-After` de 3 h.** `blockedUntil = now + 3h`. Go es inelegible; `--strict` impide cruzar; la tarea se detiene con estado seguro, hora estimada de reanudación y sin gastar Copilot. Si hubiera una decisión premium pendiente (Advisor), se informa que el Advisor fuerte no está disponible en modo estricto.

**Caso 5: DEFAULT con Sonnet no disponible por una caída de GitHub.** No se degrada a GLM-5.2. El estado pasa a `PREMIUM_UNAVAILABLE`; Go puede reunir evidencia LIMITED y el trabajo se reanuda cuando se cierre el breaker.

## 12. Configuración propuesta

Todos los valores son PROPUESTOS salvo los marcados CERRADO en la sección 2. Se muestran como YAML por legibilidad; el formato real puede ser JSON. Ningún valor numérico debe quedar fijo en el código: todo se lee de este archivo.

```
balancer:
  mode: HYBRID                  # HYBRID | PRIMARY | FALLBACK; persiste hasta cambio expreso
  strict: false                 # solo PRIMARY y FALLBACK
  crossProviderPolicy: per_mode # ver sección 6.1
  authorizedOverageUsd: 0       # techo contingente 5; nunca automático

copilotGuard:
  includedCredits: 1500         # se lee de la cuenta; esto es solo respaldo
  levels: { conserve: 0.50, restrict: 0.25, critical: 0.10 }
  minLaunchCredits: 30          # mínimo del SDK
  runway: { minElapsedPct: 0.10, minProdDays: 3, normal: 1.2, conserve: 0.9, restrict: 0.6 }
  endOfCycleRelief: { daysLeft: 3, minRemainingPct: 0.25 }
  hysteresisHours: 6
  burnEwmaHalfLifeDays: 3
  excludePurposes: [benchmark]

supervisorReserve:
  antigravity: { enterPct: 15, exitPct: 25, readingTtlMin: 30, minResetMin: 20 }
  codex: { enterPct: 4, exitPct: 10, readingTtlHours: 24 }
  unknownBehavesAs: FREE

go:
  plan: go
  concurrency: { primary: 2, fallback: 2, hybrid: 3, max: 4, growEvery: 20 }
  burstRetryAfterMaxSec: 120
  taskCallCap: per_role_after_benchmark
  dataClassAllowed: [public, internal]   # confidential requiere opt-in

breakers:
  model: { consecutiveFailures: 3, window: 10, failRatio: 0.5, cooldownMin: 5 }
  provider: { affectedModels: 2, windowMin: 5 }
  probeBackoffMin: [1, 2, 4, 8, 16, 30]

recovery: { maxModelChanges: 2, maxProviderChanges: 1 }
canary: { pct: 10, riskClasses: [low], validatorRequired: true }
contextRouting: { haikuSafeZoneTokens: 85000, toolOutputReserveDefault: 12000 }
advisor: { autoConsultsPerTask: 2, targetCreditsPerConsult: 3, ordinaryBudgetPerTask: 6 }
```

**Archivos de estado** en `~/.config/copilot-orchestrator/`: `models.json` (perfiles lógicos), `providers.json` (plan declarado, infraestructura permitida, estado de descubrimiento; sin secretos), `balancer.json` (lo anterior), `certifications.json` (estado y evidencia por modelo, rol y variante), `supervisor-budget.json` (lecturas con `observedAt`) y `secrets/openadapter.key` (permisos 0600; directorio 0700).

## 13. Herramientas MCP y skills

Las herramientas nuevas van en la fachada `work_*`. Las operaciones administrativas quedan en la API interna y una skill nunca accede a ellas.

| Herramienta | Quién la usa | Función |
| --- | --- | --- |
| `work_balancer_status` | Supervisor, tú | Solo lectura: guard, circuitos, `blockedUntil`, reserva, certificaciones, modo y uso informativo |
| `work_balancer_explain` | Tú | Reproduce el `RoutingDecision` de una tarea |
| `work_set_mode` | Skill `$orch-openadapter` | Cambia modo y `--strict`; aplica a lanzamientos futuros |
| `work_report_quota` | Tú o supervisor | Registra una lectura manual de cuota de Antigravity o Codex con marca de tiempo y caducidad |
| `work_advisor` | Supervisor, skill `$orch-advisor` | `assess`, `consult` o `read` (sección 14) |
| `work_audit` | Supervisor, gate de publicación | Ejecuta o lee la auditoría (sección 15) |
| Interno: `certify`, reinicio de breakers, refresco de catálogo | Solo tú, por CLI | No expuestas a los supervisores |

El supervisor pide un rol y una variante en las llamadas de lanzamiento que ya existen; el servidor aplica el pipeline. No se añade ninguna herramienta que permita al supervisor fijar proveedor o modelo.

**Skills por cliente.** La sintaxis `$skill` es de Codex. OpenCode descubre `SKILL.md` en rutas como `~/.config/opencode/skills/<nombre>/SKILL.md` y gestiona los argumentos a su manera; Antigravity tiene su propio mecanismo \[VERIFICAR para ambos\]. El implementador crea una skill por cliente sin suponer que `$orch-openadapter primary` funciona igual en todos. La política real vive en el MCP; las skills son delgadas.

| Skill | Efecto |
| --- | --- |
| `$orch-openadapter primary` | Supervisor OpenCode en Go y workers con prioridad Go. Mismo consumo compartido de Go: la concurrencia queda limitada |
| `$orch-openadapter fallback` | Supervisor OpenCode en Go y workers con prioridad Copilot (Haiku, MAI, Gemini). Es el modo recomendado al usar OpenCode tras agotar Antigravity o Codex |
| `... --strict` | Impide cruces no autorizados en cualquiera de los dos modos |
| `$orch-openadapter status` | Llama a `work_balancer_status` |
| `$orch-advisor [review \| deep]` | Consulta explícita. `review` cuestiona una estrategia; `deep` usa el perfil DEEP de Sonnet con presupuesto superior |

## 14. Advisor V2: consulta técnica independiente

### 14.1 Punto de partida en el repositorio

Ya existen `advisorSchema`, `advisorPack()`, `supervisionEligibility()`, `run_sparse_supervision`, `authorize_sparse_supervision`, el perfil Advisor en `model-policy.mjs` (Sonnet 5.5 primero) y telemetría. Las sesiones son de solo lectura, sin edición ni shell, con checkpoints. Se conserva todo eso. Cuatro carencias frente a lo que buscas:

1. Es reactivo: solo atiende excepciones, no previene decisiones frágiles.
2. `supervisionEligibility()` exige que la transición sea `ESCALATE_ADVISOR`.
3. La autorización exige una decisión humana reciente `route_advisor` o un envelope autorizado; es demasiado para una pregunta técnica cotidiana.
4. El perfil Advisor admite fallback a GPT-5.6 Terra y GPT-5.4; hay que quitarlos.

### 14.2 Diseño

Dos clases de consulta con el mismo motor:

- **Advisor técnico:** elige entre estrategias técnicas dentro del alcance aprobado. Autorización previa, acotada y configurable por número de invocaciones y créditos. No te pregunta nada.
- **Advisor de escalamiento:** aparece cuando la incertidumbre afecta permisos, arquitectura aprobada, presupuesto, destrucción de datos o requisitos que fijaste tú. Conserva el mecanismo de autorización actual.

**Disparadores mecánicos** (el servidor los detecta con la evidencia que ya genera; no hay un clasificador con modelo):

| Situación | ¿Consultar? |
| --- | --- |
| Modificación mecánica o CHEAP con criterios claros | No |
| Dos soluciones válidas con consecuencias distintas | Sí |
| Scout reporta contrato técnico desconocido, con evidencia ya reunida | Sí |
| Planificación con dependencias difíciles o arquitectura frágil | Sí |
| Error puntual localizado por Validator | No |
| Dos reparaciones fallidas del mismo defecto sin causa resuelta | Sí |
| Contradicción técnica entre varios componentes | Sí |
| Arquitectura de alto impacto difícil de revertir | Sí, perfil DEEP, sujeto a presupuesto |
| Validación final rutinaria | No |
| Resultado crítico con incertidumbre residual | Opcional |

El Advisor no se ejecuta si el Planner de Sonnet ya resolvió exactamente la misma cuestión y no hay evidencia nueva.

### 14.3 Contrato

```
work_advisor
  action: assess | consult | read
  taskId, question, reasonCode, evidenceRefs
  preferredDepth: default | deep
```

`assess` comprueba elegibilidad sin gastar créditos; `consult` ejecuta si está autorizado; `read` devuelve el informe conservado. Autoridad, contexto, versión de requisitos, presupuesto y no duplicación se verifican en el servidor, no en el prompt de la skill. Una consulta preventiva no hereda permiso para resolver un bloqueo de validación ni para conceder una escalada.

**Entrada (`ADVISOR_BRIEF`, autocontenida):** objetivo y fase, pregunta exacta, tipo de pregunta, evidencia con referencias a artefactos (`TASK_CAPSULE`, `CHANGE_MANIFEST`, historial de fallos, artefactos de validación), alternativas, restricciones y salida esperada. No recibe la conversación completa ni el repositorio. Si le falta evidencia, debe declararlo y proponer cómo comprobarla.

**Salida (`ADVISOR_REPORT`):** `recommendation`, `reasoningSummary`, `alternativesRejected`, `supportingEvidence`, `assumptions`, `risks`, `verificationSteps`, `requiresUserDecision`, `recommendedNextAction`. Además, el MCP registra por separado si la evidencia es directa, parcial o insuficiente; la confianza no es solo un número declarado por el modelo.

**Decisión del supervisor (`ADVISOR_DECISION`):** acepta o rechaza con razones y el id del informe. Permite revisar luego qué recomendó Sonnet, qué hizo el supervisor y cómo terminó.

### 14.4 Modelo y presupuesto

| Parámetro | Valor inicial (PROPUESTO) |
| --- | --- |
| Modelo habitual | Sonnet 5.5, siempre vía Copilot |
| Perfil profundo | Sonnet 5.5 en perfil DEEP, excepcional y con presupuesto explícito. Opus solo si vuelve a estar disponible |
| Consultas automáticas por tarea | Hasta 2: la primera antes de una decisión técnica material; la segunda solo con evidencia nueva relevante |
| Objetivo por consulta | Alrededor de 3 AI Credits; presupuesto ordinario de 6 por tarea |
| Advisor no disponible | No se sustituye en silencio por GPT ni por Go |

Un objetivo de 3 créditos no garantiza que una llamada no lo sobrepase. El implementador debe comprobar que el límite duro de 30 créditos y los abortos efectivos impiden sobrecostes.

| Contexto | Comportamiento del Advisor |
| --- | --- |
| Codex, Antigravity u OpenCode `fallback` | Sonnet vía Copilot |
| OpenCode `primary` | Sonnet solo si autorizaste esa excepción de proveedor |
| OpenCode `primary --strict` | No cruza; informa que el Advisor fuerte no está disponible |
| Guard RESTRICT o CRITICAL | 1 consulta por tarea y, en CRITICAL, solo con evidencia nueva |

La consulta no cambia al modelo que implementa: un worker Qwen puede recibir orientación de Sonnet y seguir ejecutando con Qwen.

### 14.5 Salvaguardas

1. **Independencia:** sesión nueva y sin acceso a la conversación privada del supervisor. Si el Planner también era Sonnet, la independencia es contextual, no entre familias de modelos.
2. **No repetición:** una consulta se identifica por tarea, versión de requisitos, pregunta y huella de evidencia. Repetirla devuelve el informe existente.
3. **Sin ampliación de autoridad:** ninguna recomendación permite editar fuera de alcance, cambiar requisitos, subir presupuesto ni saltarse un STOP.
4. **Sin escalamiento infinito:** si Sonnet no resuelve, se consulta el perfil DEEP una vez; si persiste una incertidumbre material que solo tú puedes resolver, se conserva el bloqueo.

## 15. Auditoría final: rol AUDITOR

### 15.1 Por qué sí hace falta

Tu validación final ya es fuerte: `work_validate(finalValidation=true)`, `FINAL_COVERAGE_JSON`, `SHADOW_VALIDATION`, `src/final-coverage.ts` y `src/task-finalization.ts`. Pero responde a «cumple lo que se pidió». El Auditor responde a «¿es el entregable correcto, íntegro y seguro?». Un cambio puede cumplir cinco criterios y aún introducir una regresión en otro módulo, un problema de seguridad, una dependencia innecesaria o deuda técnica. Además, en tareas antiguas sin criterios explícitos, `final-coverage.ts` puede dar cobertura estructuralmente completa de un contrato vacío, lo que no prueba nada. `auto_reviewer` ya existe, pero decide solo permisos AMBER y no sirve como auditor.

| Aspecto | Validator actual | Auditor propuesto |
| --- | --- | --- |
| Pregunta | ¿Cumple lo solicitado? | ¿Es correcto, íntegro y seguro? |
| Alcance | Criterios y verificaciones por etapas | Cambio completo y efectos colaterales |
| Regresiones no previstas | Según cobertura | Objetivo prioritario |
| Independencia | Worker Validator | Revisor distinto del implementador y del Validator |
| Resultado | `VALIDATION_PACK` | `AUDIT_PACK` |

### 15.2 Diseño

Un rol nuevo `AUDITOR` con dos fases, sobre un candidato congelado:

- **Fase A, determinista y sin IA (siempre en cambios de código):** SHA y versión del candidato, correspondencia con la evidencia de validación, archivos modificados frente al alcance autorizado, workers pendientes, estado del shadow, cambios no previstos y resultados reutilizables de análisis estático, dependencias y seguridad. Distingue una prueba que pasó de una que nunca se ejecutó. No repite pruebas si hay evidencia actual, íntegra y suficiente.
- **Fase B, semántica con IA independiente:** regresiones en consumidores no incluidos, contradicciones con contratos o invariantes, manejo de errores y concurrencia, seguridad, código que pasa el test pero incumple la intención, y complejidad o dependencias evitables. Recibe el diff completo, las dependencias afectadas, los requisitos y las pruebas ejecutadas, pero no las conclusiones del implementador como verdades.

Resultados: `PASS`, `FINDINGS`, `INCOMPLETE`, `BLOCKED`. La auditoría es de solo lectura. Se ejecuta antes de `work_publish` sobre el candidato exacto (`audit_fingerprint`); después de publicar, una comprobación determinista confirma que el árbol publicado es el candidato aprobado. Si el código cambia después de `AUDIT_PACK`, el informe queda obsoleto y no se puede cerrar como auditado. Si se repara un defecto real, solo se revalidan y reauditan los elementos afectados.

### 15.3 Modelos, por riesgo e implementador

| Nivel de auditoría | Go (a certificar) | Copilot |
| --- | --- | --- |
| Código acotado, riesgo bajo | Qwen3.7-Max | Grok 4.7 |
| Implementación multiarchivo | GLM-5.2 / Qwen3.7-Max | Grok 4.7 |
| Debugging o contratos complejos | GLM-5.2 | GPT-5.3-Codex / Grok 4.7 |
| Arquitectura y regresiones de alto impacto | GLM-5.2, revisión limitada | Sonnet 5.5 |
| Seguridad crítica o decisión excepcional | Sin sustituto certificado | Sonnet 5.5 en perfil DEEP |

Para que el auditor sea independiente se elige una familia distinta de la del implementador:

| Implementador | Auditor Go preferido | Auditor Copilot alternativo |
| --- | --- | --- |
| MAI, Gemini o Haiku | GLM-5.2 o Qwen3.7-Max | Grok 4.7 |
| Grok 4.7 | GLM-5.2 | GPT-5.3-Codex; Sonnet si es crítico |
| GPT-5.3-Codex | GLM-5.2 / Qwen3.7-Max | Grok 4.7 |
| Qwen3.7-Max 0G | GLM-5.2 0G | Grok 4.7 |
| GLM-5.2 0G | Qwen3.7-Max 0G | GPT-5.3-Codex / Grok 4.7 |
| DeepSeek V4-Pro 0G | GLM-5.2 0G | Grok 4.7 |
| Sonnet 5.5 | GLM-5.2 0G | Grok 4.7; revisión Sonnet separada solo si es imprescindible |

No se escala a Sonnet por un fallo de conexión de Qwen: primero GLM-5.2 o Grok, si están certificados. Sonnet se usa cuando el riesgo lo exige o ningún candidato barato alcanza la capacidad requerida. Luna se queda en Scout (mientras se certifica Go), Validator y verificación de criterios; no es el auditor semántico por defecto. GPT-5.3-Codex se compara frente a Grok pero no es auditor predeterminado sin pruebas.

### 15.4 Cuándo auditar con IA y qué bloquea

| Situación | Auditoría |
| --- | --- |
| Microedición mecánica | Solo determinista; IA si hay riesgo |
| CHEAP\_BOUNDED | Go, revisión breve ante cambios significativos |
| CHEAP\_COUPLED | Go, revisión de contratos y dependencias |
| AGENTIC multiarchivo | Go, revisión semántica |
| DEFAULT | Go o Sonnet según riesgo |
| DEEP, seguridad o arquitectura crítica | Sonnet |
| Documentación sin código | Comprobación adaptada al documento |

| Resultado | Comportamiento |
| --- | --- |
| PASS | Permite publicar |
| Hallazgo menor comprobado | Permite entregar con observación registrada, según política |
| Defecto funcional importante o riesgo de seguridad crítico | Bloquea hasta reparar y revalidar |
| Sospecha sin evidencia | Pide una comprobación específica; no rechaza por sí sola |
| Auditoría IA no disponible | Revisión incompleta; nunca se inventa una aprobación |

Cada hallazgo trae archivo, línea o símbolo, comportamiento afectado, evidencia y una comprobación reproducible. Los defectos confirmados se separan de las sospechas. Una auditoría semantica no se declara aprobada porque un modelo barato no encontró errores, sino porque el modelo certificado para ese nivel de riesgo revisó la evidencia exigida y no quedan hallazgos bloqueantes.

En OpenCode con `fallback` no se calcula cuánto Go queda para decidir si auditar: se aplica el presupuesto por tarea del modo y, si no hay capacidad, la auditoría semántica queda pendiente. Con riesgo crítico, eso bloquea la aceptación; con riesgo bajo, puede entregarse etiquetado como no auditado semánticamente si la política de la tarea lo admite.

## 16. CODING\_STRONG, Scout, Haiku 5.5 y DEEP sin Opus

### 16.1 CODING\_STRONG

Hoy no forma parte del routing automático normal. `scripts/model-presets.mjs` define `codingStrong = ['gpt-5.3-codex']` y `selectFacadeImplementationProfile()` exige un `benchmarkReason` para pedirlo; la documentación de tus skills lo declara experimental, de invocación expresa para comparaciones. No está consumiendo GPT-5.3-Codex de forma constante.

**Nueva definición:** implementación especializada de código complejo, no planificación estratégica. Ejemplos: refactorizaciones multiarchivo con invariantes difíciles, depuración que exige cambiar varios componentes de forma coordinada, transformaciones donde la dificultad está en escribir código correcto y no en decidir la arquitectura.

| Rol | Responsabilidad |
| --- | --- |
| AGENTIC | Ejecutar tareas con varias herramientas y autonomía |
| CODING\_STRONG | Producir código técnicamente exigente |
| DEFAULT | Trabajo complejo con capacidad general superior |
| DEEP | Arquitectura, razonamiento o implementación excepcionalmente difícil |
| ADVISOR | Consultar estrategias; no implementa |

**Candidatos:** Qwen3.7-Max y DeepSeek V4-Pro (Go, experimentales), GPT-5.3-Codex y Grok 4.7 (Copilot) y Sonnet 5.5 como escalamiento cuando los anteriores no basten. GPT-5.3-Codex es de febrero de 2026; GitHub lo anunció como su primer modelo de soporte prolongado, pero el compromiso hasta febrero de 2027 aplica a Business y Enterprise y no está garantizado en Pro. Es antigüedad, no obsolescencia: se conserva como candidato especializado sujeto a benchmark y deja de ser el único. Con certificación, el balanceador prefiere Go para CODING\_STRONG y se reduce la necesidad de que Sonnet escriba código. Si hay una decisión arquitectónica difícil, primero actúa el Planner de Sonnet o el Advisor; CODING\_STRONG no toma esas decisiones.

### 16.2 Scout

«Copilot inicialmente» significaba solo que Luna tiene evidencia de funcionamiento en tu MCP y Qwen3.7-Max aún no está certificado. No implica que Scout se quede en Copilot. Trasladarlo a Go es una de las mejores oportunidades de ahorro, porque interviene al inicio de muchas tareas y consume contexto.

| Tipo de Scout | Preferido tras certificar | Respaldo |
| --- | --- | --- |
| Investigación pequeña y acotada | Qwen3.6 (0G) | Haiku, luego Luna |
| Investigación multiarchivo | Qwen3.7-Max (0G) | Haiku, luego Luna |
| Diagnóstico con muchas dependencias | Qwen3.7-Max (0G) | Haiku, luego Luna |
| Evidencia contradictoria o delicada | Luna o Sonnet según complejidad | Go LIMITED para evidencia adicional |

Se compara la calidad de `EVID_PACK` y, si un modelo Go iguala a Luna, Luna deja de usarse en ese escenario y se reserva para Validator.

### 16.3 Adopción de Haiku 5.5

- Disponible en Copilot Pro desde el 7 de octubre de 2026 (confirmación de GitHub) \[VERIFICAR el ID que expone tu SDK; no se asume que `claude-haiku-5.5` coincida con el ID de Anthropic\].
- Incorporarlo como candidato descubierto dinámicamente; retirar Haiku 4.5 de los presets nuevos y mantener compatibilidad con configuraciones antiguas.
- Conservar `cheapVariants.bounded` y `cheapVariants.coupled`, ampliando candidatos sin borrar la evidencia MAI y Gemini. Añadir metadatos de capacidad y tarifas para distinguir ≤100K y >100K.
- Probar tool calling real, continuaciones, salidas estructuradas, manejo de contexto y errores de herramientas. Probar niveles de esfuerzo solo si el Copilot SDK los expone.
- El instalador no cambia el modelo seleccionado en sesiones existentes.
- Los resultados publicados por Anthropic (por ejemplo, Terminal-Bench 4.0: Haiku 5.5 39,2%, Luna 16,4%, Sonnet 5.5 70,6%) orientan, pero no demuestran nada sobre tu MCP.
- No se usa como Auditor semántico fuerte ni como sustituto de Sonnet en planificación compleja.

### 16.4 DEEP sin Opus

El preset `standard_pro` ya asigna `deep`, `deep_coding` y `deep_architecture` a Sonnet 5.5. No se vuelve a Sonnet 5.

| Perfil | Modelo | Qué cambia |
| --- | --- | --- |
| DEFAULT | Sonnet 5.5 | Planificación y trabajo complejo habitual |
| DEEP | Sonnet 5.5 | Mayor presupuesto, contexto y comprobación |
| DEEP\_CODING | Sonnet 5.5 | Implementación excepcionalmente difícil |
| DEEP\_ARCHITECTURE | Sonnet 5.5 | Arquitectura e invariantes |
| ADVISOR | Sonnet 5.5 | Consulta técnica independiente |

La diferencia entre DEFAULT y DEEP deja de ser el modelo y pasa a ser la ejecución: análisis de alternativas, verificación de hipótesis, decisiones justificadas y presupuestos superiores, sin repetir llamadas. No se sube automáticamente todo DEEP de 12 a 30 créditos: el presupuesto se adapta al problema y a la evidencia de progreso. Una combinación de plan de Sonnet e implementación CODING\_STRONG en Go suele ser más eficiente que Sonnet escribiendo código durante toda la ejecución. Perder Opus es una reducción real de capacidad potencial: algunos problemas podrían requerir intervención humana, esperar o cambiar de suscripción.

## 17. Capa de proveedores, instalador y credenciales

### 17.1 Identidad de proveedor y modelo

Ante todo, añadir la API key no basta: `src/models.ts` resuelve por perfil, sin identidad de proveedor. Se introduce:

```
Provider:       id, subscriptionTier, infrastructure, credentialReference, catalogStatus
ModelCandidate: providerId, modelId, role, capabilities, certificationStatus
RoutingDecision: requestedRole, selectedProvider, selectedModel, policy,
                 budgetApproval, evidence
```

El `modelId` exacto, la infraestructura y la disponibilidad son tres propiedades distintas; nunca se deduce la infraestructura del nombre de la familia. Por ejemplo, `0G-GLM-5.1` es candidato del catálogo 0G, `GLM-5.1-TEE` aparece como OpenAdapter Edge y no se habilita en Go sin verificarlo, y `glm-5.1` puede ser otro alias con otro backend. OpenAdapter hace su propio routing interno hacia proveedores: el MCP decide entre GitHub y OpenAdapter y elige un modelo permitido, sin intentar sustituir ese routing.

**Descubrimiento:** `curl -fsS https://api.openadapter.in/v1/models -H "Authorization: Bearer $OPENADAPTER_API_KEY"`. Los IDs distinguen mayúsculas y el listado depende del plan. Se registra `modelId`, upstream, infraestructura, contexto, modalidades, soporte de herramientas, disponibilidad y coste conocido; lo que la API no informe es `unknown`. El catálogo de Copilot se descubre por separado con el SDK. Que `/v1/models` responda no prueba que el modelo funcione con el Copilot SDK: hace falta una llamada de prueba con herramientas y sin permisos de escritura.

### 17.2 Instalador

`install.sh` hoy invoca `scripts/select-model-preset.mjs` y `scripts/configure-models.mjs`. Flujo interactivo propuesto:

1. ¿Configurar OpenAdapter? Sí o No.
2. Plan: Free, Go, Lite, Pro o Max.
3. Estado de credenciales: si hay clave almacenada, conservar, reemplazar o validar.
4. Estrategia inicial: híbrida con Copilot, preferir OpenAdapter o solo configurar y probar.

| Situación | Comportamiento |
| --- | --- |
| Primera instalación, responde No | Instalación normal de Copilot |
| Primera instalación, responde Sí | Pregunta el plan, solicita la clave y valida el catálogo |
| Reinstalación con clave detectada | Informa que existe y la conserva por defecto |
| Reinstalación con cambio de clave | Sustitución segura y regeneración del catálogo, con rollback si la validación falla |

La clave no aparece en `models.json`, backups públicos, trazas, argumentos de proceso ni configuraciones versionadas. Se muestra solo un identificador enmascarado. Para la primera versión, archivo privado 0600 en directorio 0700 leído por el launcher; un almacén de secretos del sistema es una mejora posterior. La clave no sirve para detectar el plan: plan declarado y derechos observados se comparan y, si discrepan, se advierte y se bloquean las rutas no verificadas. La instalación es idempotente: una actualización no debe desconfigurar una instalación funcional ni cambiar el modelo de sesiones existentes.

### 17.3 Datos sensibles

Cada proyecto declara `dataClass` (`public`, `internal` o `confidential`). Los proyectos `confidential` no usan Go salvo opt-in expreso, porque OpenAdapter usa infraestructura de terceros. Para código empresarial se revisan las políticas de 0G y de los proveedores de inferencia.

## 18. Cambios por archivo

No se reescriben los algoritmos de supervisión existentes: primero se introduce la capa de proveedores.

| Archivo | Cambio |
| --- | --- |
| `install.sh` | Instalación opcional de OpenAdapter; flujo de la sección 17.2 |
| `scripts/configure-models.mjs` | Descubrimiento independiente de ambos catálogos |
| `scripts/model-policy.mjs` | Elegibilidad por proveedor, plan y modelo; Advisor solo Sonnet; sin GPT en Advisor |
| `scripts/model-presets.mjs` | Haiku 5.5, listas de candidatos con metadatos, nuevo CODING\_STRONG |
| `src/models.ts` | Perfiles con identidad de proveedor y múltiples candidatos por variante |
| `src/cheap-routing.ts` | De una identidad por variante a lista de candidatos con proveedor, capacidades, evidencia de benchmark y coste contextual. Se conservan `bounded` y `coupled` y la afinidad de modelo. No basta con poner Haiku primero en un arreglo |
| `src/copilot-runtime.ts` | Selección BYOK por sesión sin romper GitHub; pruebas de `allowedModels` con BYOK |
| `src/telemetry.ts` | Dos ledgers, niveles de confianza y `AttemptRecord` |
| `src/supervision.ts`, `src/v5tools.ts` | Disparadores preventivos del Advisor y reutilización del motor actual |
| `src/supervisor-facade.ts` | `work_advisor`, `work_audit`, `work_balancer_*`, `work_set_mode`, `work_report_quota` |
| `src/app-mode.ts` | Consultas Advisor de solo lectura en modo de planificación, sin conceder ejecución |
| `src/final-coverage.ts`, `src/task-finalization.ts`, flujo de `work_publish` | Gate `audit_readiness`; invalidez de auditoría por cambio de candidato |
| `src/balancer/` (nuevo; nombres PROPUESTOS) | `state`, `guard`, `reserve`, `breakers`, `route`, `certify`, `trace` |
| `integrations/` | Skills de OpenCode, Codex y Antigravity; configuración del supervisor OpenCode |

## 19. Fases de desarrollo y pruebas de aceptación

No se entrega todo de una vez. Cada fase tiene una condición para avanzar.

| Fase | Entrega | Condición para avanzar |
| --- | --- | --- |
| 0 | Haiku 5.5 en Copilot: catálogo, umbral de 100K, benchmarks 1 a 3 contra MAI y Gemini. No requiere OpenAdapter | Resultados propios que confirmen o descarten a Haiku como CHEAP\_BOUNDED y CHEAP\_COUPLED |
| 1 | Instalador opcional, credenciales seguras, plan y catálogo de Go | Reinstalación idempotente y sin exposición de secretos |
| 2 | Sesiones BYOK de OpenAdapter mediante Copilot SDK | Tool calling, streaming, reanudación y límites probados |
| 3 | Telemetría con dos ledgers, guard de Copilot y `RoutingDecision` reproducible, aún sin Go activo | Decisiones reproducibles y créditos separados |
| 4 | Afinidad, breakers, reserva de Go, modos PRIMARY, FALLBACK y HYBRID, skills para OpenCode | Sin consumo cruzado no autorizado |
| 5 | Certificación de Go (benchmarks 5 a 8): Scout y CHEAP primero | Modelos 0G que superen los criterios de la sección 9.2 |
| 6 | Advisor V2 y nuevo CODING\_STRONG (puede ir en paralelo desde la fase 3) | Triggers, presupuestos y salvaguardas probados |
| 7 | Auditor V1: determinista, `AUDIT_PACK` y revisión semántica selectiva | Detección de defectos sembrados con falsos positivos bajo control |
| 8 | Failover y auditoría de producción con caídas reales y simuladas | Todos los escenarios de fallo de la tabla siguiente |

**Pruebas de aceptación.** Quien implementa no debe declarar los cambios correctos solo con sus propias pruebas: la auditoría del propio desarrollo del balanceador y del Auditor debe correr con defectos introducidos a propósito.

| Escenario | Resultado obligatorio |
| --- | --- |
| Misma entrada, mismo estado | Misma decisión y mismo `RoutingDecision` (prueba de propiedad) |
| Transiciones del guard | Histéresis correcta; alivio de fin de ciclo; los eventos `benchmark` no alteran `burnEwma` |
| Reserva de Go | Entra y sale con lectura fresca; `quotaUnknown` no la activa; un reset cercano no la activa |
| 429 de burst y de cuota (fixtures reales) | Pausa global de Go o `blockedUntil` según el caso; no se confunden |
| Falla un solo modelo | No se bloquea todo el proveedor sin evidencia |
| Falla un proveedor completo | Se preservan las lanes y se aplica la recuperación autorizada |
| Falla Copilot durante DEEP | No se degrada en silencio a un modelo inferior |
| Roles premium | Nunca se enrutan a Go; Advisor nunca usa GPT |
| Guard CRITICAL | Copilot no gasta en CHEAP |
| `primary --strict` y `fallback --strict` | No cruzan de proveedor |
| Cambio de `primary` a `fallback` | No altera workers activos |
| Timeout de un worker | No lanza un segundo ejecutor sobre la misma lane |
| Modelo UNTESTED o DEMOTED en un rol FULL | Nunca se selecciona |
| Reanudación BYOK y rollover | Funcionan sin persistir claves |
| Reinstalación | Idempotente; la clave no aparece en logs, argumentos ni `models.json`; rollback si la validación falla |
| Implementación Go aprobada por Validator | El Auditor recibe el candidato exacto |
| Auditor detecta una regresión real | Bloquea con evidencia verificable |
| Auditor inventa un hallazgo | No se rechaza sin comprobación |
| Cambia el código después de `AUDIT_PACK` | El informe queda obsoleto |
| Falla Go durante una auditoría | Fallback certificado o auditoría declarada incompleta |
| Créditos Copilot protegidos | Ninguna escalada automática no autorizada los consume |
| Publicación local | Se verifica que se publicó el candidato auditado |

Se mantienen pruebas separadas para Codex y Antigravity, y se distinguen los errores del modelo, del MCP, del SDK y del supervisor.

## 20. Riesgos, inconsistencias y decisiones abiertas

### 20.1 Riesgos principales

El riesgo mayor no es que Qwen, GLM o MiniMax tengan menos capacidad que Sonnet, sino una configuración agresiva que gaste ambas cuotas en reintentos, fallos de herramienta y escaladas mal clasificadas.

| Riesgo | Mitigación |
| --- | --- |
| Reintentos que consumen ambas cuotas | Límites de recuperación por tarea y coste de recuperación frente a Sonnet (8.4) |
| Falsas equivalencias entre modelos | Certificación por rol y variante; niveles FULL, LIMITED y BLOCKED |
| Oscilación de niveles o de reserva | Histéresis y caducidad de lecturas |
| APIs experimentales del SDK | Fijar versiones del SDK y del runtime; pruebas de contrato |
| Supervisor sin medidor | `quotaUnknown` o lectura manual; nunca se inventa un porcentaje |
| Cifras comerciales inconsistentes | Catálogo real por API y plan declarado frente a observado |
| Términos de uso de Go | Concurrencia acotada y tope de llamadas por tarea |
| Privacidad con terceros | `dataClass` y opt-in explícito |
| Runtime del SDK como punto único de fallo | STOP seguro y contingencia opcional de cliente directo |
| Fin de la promoción de Gemini (31-dic-2026) | Precios dinámicos y reevaluación el 1-ene-2027 |
| Tope semanal de Go como restricción vinculante | Respeto de `blockedUntil`, uso informativo y decisión abierta n.º 1 |
| Benchmarks que distorsionan el ritmo de Copilot | `purpose=benchmark` excluido del EWMA |

### 20.2 Inconsistencias detectadas en la conversación y cómo quedan resueltas

| Tema | Qué se dijo | Resolución en esta guía |
| --- | --- | --- |
| Alcance de los modos | Primero, que el modo aplicaba a supervisor y workers | PRIMARY y FALLBACK solo cambian la prioridad de los workers; el supervisor OpenCode siempre está en Go |
| Ledger de Go | Se propuso un saldo estimado para decidir | Eliminado de las decisiones; solo telemetría informativa y hechos observados |
| Prioridad de proveedor | Primero «Copilot siempre» y después «Go siempre» | Ninguna: la decide el pipeline con modo, guard, reserva y certificación |
| Auditor y Luna | Una versión usaba Luna como fallback del Auditor | Reemplazada: Grok 4.7 o Sonnet; Luna queda en Scout, Validator y verificación de criterios |
| Advisor y GPT | `model-policy.mjs` conserva GPT como fallback | Se retiran del perfil Advisor |
| CHEAP | MAI primero | Haiku 5.5 primero en bounded y coupled, sujeto a benchmark |
| Scout | Luna «inicialmente» | Go lo asume al certificarse; Luna es respaldo y reserva para evidencia delicada |
| Opus | Advisor profundo con Opus | Sonnet 5.5 en perfil DEEP; Opus solo si vuelve a estar disponible |
| Precios y conteos de OpenAdapter | Cifras distintas por página | El instalador usa el catálogo real y trata las cifras comerciales como informativas |

### 20.3 Decisiones que quedan en tus manos

1. ¿Activar un guard suave de ritmo semanal de Go basado en el conteo observado de solicitudes? Viene desactivado: lo hace posible, pero reintroduce un saldo estimado.
2. Umbrales de Antigravity (15% de entrada, 25% de salida, caducidad de 30 min) y de Codex (4% cerrado, 10% de salida, caducidad de 24 h).
3. Política de cruce por defecto en cada modo (tabla de la sección 6.1).
4. ¿Autorizar el cliente OpenAI-compatible directo para workers Go si el runtime del Copilot SDK falla?
5. Qué proyectos son `confidential` y si alguno permite Go con opt-in.
6. Porcentaje de canary (10%) y márgenes de promoción de la sección 9.2.
7. Si autorizas parte de los $5 de gasto extra para roles premium.
8. Presupuesto del Advisor por tarea (2 consultas y 6 créditos).
9. Umbrales del guard (50, 25 y 10%): revisarlos con datos de uso real sin benchmarks.

### 20.4 Lista de verificación para el implementador

- Cabeceras y endpoints de OpenAdapter con información de créditos o límites; payloads reales de 429 y de otros errores.
- Si el Copilot SDK expone `account.getQuota`, `models.list` con precios y `session.usage_info` en tu versión.
- ID real de Haiku 5.5 en tu SDK; precios vigentes y cargos por escritura de caché.
- Si una sesión BYOK funciona con GitHub no disponible, y si `allowedModels` funciona con modelos BYOK.
- Disponibilidad de una fuente fiable de cuota para Antigravity (agy-usage, `/usage`) y para Codex (`/status`).
- Si el cliente MCP informa su nombre en el handshake.
- Mecanismo de skills y paso de argumentos en OpenCode y en Antigravity.
- Variante exacta servida por los alias 0G (por ejemplo, `0G-Qwen3.6`) y contexto real contratado frente al teórico (por ejemplo, 262K frente a 1M en MiniMax-M3).
- Qué modelos de Go y de Copilot están realmente autorizados en tu cuenta.

## 21. Fuentes para el agente implementador

| Tema | Referencia |
| --- | --- |
| Catálogo público de OpenAdapter | https://openadapter.dev/#models |
| Planes y precios | https://openadapter.dev/ |
| Créditos y límites | https://openadapter.dev/rate-limits |
| Documentación técnica | https://docs.openadapter.dev/docs |
| Chat Completions | https://docs.openadapter.dev/docs/endpoints/chat-completions |
| Burst, 429 y Retry-After | https://docs.openadapter.dev/docs/guides/burst |
| Errores y endpoints | https://docs.openadapter.dev/docs/advanced/error-handling |
| Descubrimiento autenticado de modelos | https://api.openadapter.in/v1/models |
| Privacidad y términos | https://openadapter.dev/privacy y https://openadapter.dev/terms |
| Copilot SDK BYOK | https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/byok |
| Uso y facturación del SDK | https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing |
| Persistencia de sesiones | https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/session-persistence |
| Modelos y precios de Copilot | https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing |
| Facturación individual de Copilot | https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing |
| Haiku 5.5 en Copilot | https://github.blog/changelog/2026-10-07-claude-haiku-5-5-in-github-copilot/ |
| Capacidades de Haiku 5.5 | https://www.anthropic.com/claude-haiku-5-5 |
| 0G Compute (Router frente a Direct) | https://docs.0g.ai/developer-hub/building-on-0g/compute-network/inference |
| OpenCode: proveedores y skills | https://opencode.ai/docs/providers y https://opencode.ai/docs/skills |
| Antigravity: medidores de cuota | https://www.antigravity.google/docs/cli/commands/usage/ |
| agy-usage | https://github.com/orrisroot/agy-usage |
| Capacidades de modelos | https://qwen.ai/blog?id=qwen3.7&locale=en, https://z.ai/blog/glm-5.2, https://github.com/MiniMax-AI/MiniMax-M3 y https://api-docs.deepseek.com/updates/?release=deepseek-coder |
| Advisor de referencia | https://github.com/scdenney/open-science-skills/blob/main/codex/advisor/SKILL.md |
| Política CHEAP de tu MCP | https://github.com/DiegoG0477/copilot-orchestrator-agents/blob/master/src/cheap-routing.ts |

Los benchmarks de fabricantes sirven para priorizar candidatos, no para asignar tiempos esperados a la infraestructura 0G.


## Adenda observada — 11 de octubre de 2026

Las instrucciones posteriores del usuario y las pruebas actualizan la premisa histórica de cuota no observable: Codex account/rateLimits/read, Agy /usage con grupo de /model y headers autenticados Go sí aportaron porcentajes verificables. Se conservan TTL, procedencia, resets desconocidos y límites independientes. No se estiman saldos desde tokens o contadores de requests. Reserva para siguiente supervisor requiere ambos supervisores bajos y headroom Go fresco; detalles y evidencia en openadapter-v7-implementacion.md y v7-benchmarks-20261011.json.

Auditor predeterminado rutinario Grok4.7; riesgo alto Sonnet5.5Copilot sin reemplazo Go. Candidatos rutinarios Go, en orden: DeepSeekV4Pro,MiniMaxM3,DeepSeekV4Flash,GLM5.1/5; GLM5.2 se reevalúa con240s. No Qwen-VL/0GM35B para este rol; DSv3 solo línea base. Gemini3.8Flash es candidato experimental Copilot:20/20en corpus acotado no constituye certificación productiva. La comparación ejecuta aserciones sobre imports reales y exige fallo en candidato defectuoso y éxito en corregido, separando cumplimiento de formato de detección.

Grok/Sonnet seleccionados expresamente usan admisión selected_incumbent con evidencia y límites explícitos, separada de comparative_certified. La cuota Go llegó al100%y respondió429; quedaron cohortes pendientes, sin promoción por agotamiento de tiempo o cuota. OpenRouter del usuario está solo en OpenCode y no está autorizado para estos flujos; launcher propio Gateway-only, sin proveedor externo ni gasto sobre saldo.
