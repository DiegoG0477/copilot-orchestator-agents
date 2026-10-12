# Implementación y activación de la guía v7

Referencia: `ref/guia_openadapter_advisor_auditor_v7.md`. La configuración distribuida es de día 0: HYBRID, sin gasto extra autorizado, sin certificaciones nuevas y con auditoría semántica obligatoria todavía desactivada. Las credenciales y la configuración personal existentes no se cambian al compilar. Tras las tandas documentadas abajo, esta instalación personal tiene `audit.enforce=true` y `observedQuotas.enabled=true`; no modifica los defaults de otras instalaciones.

## Componentes

| Área | Código y comportamiento |
| --- | --- |
| Selección | `src/balancer/route.ts`: S0–S7 determinista, filtros y motivos, modos/strict, familias, capacidades, privacidad, rol/variante y certificación. `work_balancer_explain` reproduce decisiones con su estado y configuración originales. |
| Reservas y recuperación | `state.ts`, `launch.ts`, `recovery.ts`: reservas atómicas entre procesos, tokens de cerco, exclusión por lane, afinidad y sucesor único desde checkpoint. Un timeout conserva el bloqueo hasta `session.idle` o reconciliación con evidencia de terminación. Recuperación entre proveedores exige fallback FULL y vuelve a pasar todos los filtros de autoridad, cuota y modo. |
| BYOK | `copilot-runtime.ts`, `provider.ts`, `proxy.ts`: SDK con ID exacto y proveedor rehidratado al reanudar. Puente local autenticado, sin clave en configuración de sesión; controla modelo y cada petición interna del SDK, concurrencia y presupuesto de solicitudes. |
| Salud | `breakers.ts`, `probe.ts`: 401, catálogo, 429, timeout/5xx, contrato y SDK separados. AIMD, `Retry-After`, circuitos por modelo y proveedor; sondas sintéticas exclusivas con backoff. No se usa una tarea real como sonda. |
| Créditos | `guard.ts`, `telemetry.ts`: créditos Copilot observados separados de solicitudes Go, reserva por cuota manual fresca del supervisor, EWMA sin benchmarks, histéresis y alivio de fin de ciclo. Un contador Go nunca se transforma en saldo disponible. |
| Certificación | `enroll.ts`, `certify.ts`, CLI `balance`: descubrir no promueve; evidencia por proveedor/modelo/infraestructura/rol/variante, aprobación administrativa y degradación automática sobre tareas aceptadas. Los incumbentes preexistentes conservan su admisión con procedencia explícita; no se presentan como benchmarks nuevos. |
| Advisor V2 | `advisor-v2.ts`, `review-tools.ts`: assess/consult/read, sesión nueva sin herramientas, brief acotado, deduplicación por pregunta/evidencia/versión, límites compartidos con Advisor anterior. Sonnet exclusivamente. `work_decide(action=advisor)` conserva ADVISOR_DECISION sin ampliar autoridad. |
| Auditor | `audit.ts`, `audit-semantic.ts`: candidato y requisitos exactos, alcance, pruebas, workers, informe semántico de familia independiente y certificado. Hallazgos del modelo son sospechas hasta verificarse con PROCESS_RESULT del mismo candidato. Publicación/finalización comparten la barrera y se verifica el contenido instalado. |
| Integraciones | `install.sh`, `configure-openadapter.mjs`, `opencode-orchestrator.mjs` y skills de Codex/Antigravity/OpenCode. El supervisor OpenCode usa Go; el modo controla workers. Scout puede emitir coding_strong. Advisor/DEFAULT/PLANNER/DEEP no recurren a GPT u OpenAdapter. |

## Preparación y prueba en vivo, por el operador

Ya se ejecutaron pruebas en vivo autorizadas con OpenAdapter y Copilot. El estado y las limitaciones se detallan al final; ejecutar un smoke no equivale a certificar un modelo. Estos comandos consumen capacidad del proveedor.

```sh
npm run build
node bin/orchestrator-cli.mjs configure-openadapter
node bin/orchestrator-cli.mjs balance status
node bin/orchestrator-cli.mjs test-openadapter ID_EXACTO_DEL_CATALOGO
```

El instalador pregunta «¿Tienes un plan o deseas configurar OpenAdapter? [s/N]». No (o Enter) continúa solo con Copilot en una instalación nueva; si ya había configuración de OpenAdapter, la conserva sin modificarla. Sí abre el setup: plan declarado (free/go/lite/pro/max), estrategia inicial y API key oculta. En reinstalaciones también ofrece conservar/reemplazar/validar. Guarda la clave en `~/.config/copilot-orchestrator/secrets/openadapter.key` (0600, directorio 0700). La validación rechazada conserva la clave anterior. Un catálogo descubierto no prueba acceso, infraestructura, contexto contratado ni variante servida. Lo desconocido permanece desconocido. `ORCHESTRATOR_BALANCER_DIR` permite un entorno aislado.

El smoke conserva evidencia privada de tool calling de lectura, JSON, streaming, reanudación y rollover. La configuración de `allowedModels` no demuestra por sí misma la identidad servida por el proveedor. Verificar esta identidad y recopilar respuestas reales de 429, fallo de GitHub con BYOK y límites del plan sigue siendo una comprobación en vivo.

La privacidad predeterminada es `confidential`, sin envío a Go. Para habilitar un proyecto, crea `projects.json` en ese directorio, indexado por la ruta absoluta exacta del repositorio:

```json
{"/ruta/absoluta/al/repo":{"dataClass":"confidential","confidentialGoOptIn":true}}
```

También se admite `public` o `internal`. Esta configuración pertenece al operador, no a los workers.

## Registro, benchmarks y promoción

`balance enroll MANIFEST.json` registra Go; `balance enroll-copilot MANIFEST.json` registra alternativas Copilot desde `models.json.discovery.catalog`. Un manifiesto Go contiene `modelId`, `role`, `variant`, `family`, `infrastructure`, `smokeEvidencePath` y `fallback:{providerId:"github",modelId,level:"FULL"|"LIMITED"|"BLOCKED"}`. La infraestructura debe coincidir con una observación real del catálogo. Si no está observada, se permite el registro SHADOW con infraestructura null; FULL requiere identidad observada. No inferirla del nombre comercial. Un manifiesto Copilot contiene `modelId`, `role`, `variant`, `smokeEvidencePath` y opcionalmente fallback hacia OpenAdapter. El registro inicial sin smoke es UNTESTED; smoke válido lo lleva a SHADOW.

Usa las comparaciones 1–10 y el corpus fijo de la sección 9 de la guía, separando Codex y Antigravity. `scripts/summarize-balancer-benchmark.mjs INPUT.json` agrega resultados emparejados sin llamar modelos. El input contiene identidad, `client`, `rows` e `incumbent`; cada fila lleva `purpose:"benchmark"`, `caseId`, `repetition`, `promptHash`, `toolsHash`, `client`, `accepted`, `attempts`, `e2eMs`, `acceptanceMs`, `toolCalls`, `contractFailures` y `evidenceRefs` de comprobaciones independientes. Costes observados son opcionales (`copilotCreditsObserved` o `goRequests`), nunca inventados. Auditor añade `expectedDefects` y `confirmedFindings`. Las etiquetas de aceptación y hallazgo deben provenir de las comprobaciones del corpus, no de la respuesta del modelo.

```sh
node scripts/summarize-balancer-benchmark.mjs resultados.json > evidencia.json
node bin/orchestrator-cli.mjs balance certify evidencia.json
node bin/orchestrator-cli.mjs balance certify evidencia.json --approve
```

La primera llamada evalúa; la segunda es la aprobación explícita del operador. `--stage CANARY|LIMITED` permite una activación más restringida después de superar los umbrales. CANARY exige además riesgo bajo, Validator independiente, muestra determinista y tope diario: no es una excepción a esos controles. El registro canónico es `balancer-state.json`; no editarlo para saltarse certificación. Haiku 5.5 es el cheap preferido por la política V7 autorizada y con disponibilidad comprobada en el catálogo Copilot; las alternativas coding_strong requieren su certificación correspondiente.

## Modo, recuperación y auditoría

`balance mode PRIMARY --strict`, `balance mode FALLBACK --strict` y `balance mode HYBRID` afectan nuevos lanzamientos. Las skills usan `work_set_mode` con la instrucción literal del usuario. PRIMARY exige DEC fresca `allow_copilot_fallback` con respuesta JSON `{"maxCredits":30,"expiresAt":"...ISO..."}` para cruzar a Copilot; strict nunca cruza. La reserva considera el límite duro de sesión, no solo el coste esperado. Advisor profundo requiere DEC fresca `allow_advisor_deep` con el mismo formato de presupuesto y vencimiento. Los objetivos de 3 créditos/consulta y 6/tarea no son garantías contra el sobrecoste de una llamada individual: el límite SDK sigue siendo 30 y existe aborto por objetivo.

`balance probe github|openadapter ID` ejecuta una sonda sintética solo si un circuito está abierto y venció su espera. El runtime también sondea circuitos vencidos de modelos FULL mientras hay enrutamiento activo; no sondea Copilot con saldo desconocido, guard no NORMAL o modo PRIMARY. Un bloqueo sin reset observado no se convierte en una fecha de reinicio inventada. Un SDK caído detiene ambos proveedores; no se añadió una vía directa que eluda sus herramientas/permisos.

Para activar la barrera obligatoria de auditoría después de certificar auditores con defectos sembrados, añade a `balancer.json` personal:

```json
{"audit":{"enforce":true}}
```

Antes de activarla, `work_audit` genera informes pero la ausencia de uno no cambia la publicación heredada. `work_balancer_status.auditEnforced` expone esa situación. Con la barrera activa, `work_publish` dirige a `work_audit` si falta PASS vigente; también se comprueba desde publicación y finalización internas. Una IA no disponible produce INCOMPLETE. El fallo no autoriza un modelo premium ni una certificación ficticia. `work_audit(action=verify)` confirma o descarta un hallazgo con índice, razón y evidencia ejecutada sobre el mismo candidato; una sospecha no se convierte automáticamente en defecto confirmado.

## Evidencia local y límites de aceptación

`npm test` incluye las regresiones existentes y `smoke:balancer`. Las pruebas nuevas no requieren credenciales: combinaciones deterministas de modo/guard/reserva, privacidad/capacidad/certificación, claves y rollback, llamadas HTTP simuladas, fencing y timeout, recuperación entre proveedores, half_open y candidato real en Git con desviación de alcance, fuente obsoleta y hallazgo sin comprobación.

Verificación de esta entrega (2026-10-12 UTC): batería completa `npm test` con exit 0, compilación TypeScript y 18/18 pruebas de `smoke:balancer` aprobadas. También se verifican el presupuesto duro del cruce PRIMARY, el Validator crítico, la propiedad de la sesión antes de reanudar y que `assess` no invoque Advisor en PRIMARY estricto. Los pins premium antiguos incompatibles se rechazan: DEEP usa Sonnet 5.5 también en los presets Pro+.

Las pruebas locales no prueban calidad de un modelo ni completan por sí solas las fases 0, 2, 5, 7 y 8. Los resultados en vivo siguientes tampoco constituyen una certificación económica o funcional general.

Fuentes técnicas consultadas: [SDK BYOK](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/byok), [OpenAdapter burst](https://docs.openadapter.dev/docs/guides/burst), [skills OpenCode](https://opencode.ai/docs/skills/). Los datos observados de la cuenta prevalecen sobre capacidades comerciales anunciadas.

## Primeras tandas — 11 de octubre de 2026 (UTC-6)

Histórico: los pendientes de esta sección se actualizan en el cierre de tandas siguiente.

- Haiku preferido en bounded hasta 85K estimados; por encima, MAI primero como margen preventivo antes del salto de tarifa de 100K. Coupled: Haiku → Gemini; mechanical: MAI → Haiku. Pins explícitos se conservan; cambios de sesión en rollover seguro. Matriz Agy/Codex small con runtime modificado: 2/2 PASS, implementación Haiku confirmada. Créditos totales de workers: Codex 0.527737; Agy 0.5870775. No son ahorros medidos frente a Go.
- BYOK Qwen3.7-max, Qwen3.6, DeepSeek-v4-Flash y GLM5.1: tools/stream/resume/rollover PASS tras corregir el contrato del smoke; fallos previos conservados en notes.md.
- Advisor assess/consult/read/deduplicación/decision PASS. Auditor Grok SHADOW: informe semántico y barrera contra publicación PASS. Corpus sintético: Grok19/20, Sonnet20/20; un timeout Grok. Auditoría obligatoria global sigue desactivada mientras no exista auditor FULL apto.
- OpenCode 2.0.26: launcher instalado abre sin ID obligatorio, conserva selección nativa si hay historial y usa Qwen3.7-max como fallback inicial. Catálogo limitado a usableOnPlan=true. MCP se conecta antes del primer turno. Primer tool call PASS; tarea E2E produjo cambio correcto pero expiró a 300s: publicación completa pendiente, no PASS.
- Identidad Qwen solicitada Max, headers autenticados Alibaba/qwen3.7-plus. No se certifica Max a partir del alias.

## Calibración Go

Observación manual 21:19 UTC-6: 26% de ventana 5h, liberación/reinicio indicado dentro de 4h14m (01:33 estimada). Tabla de **24h**: 75 peticiones y ~740.4K tokens; no atribuir íntegramente a la ventana 5h o a benchmarks del agente. Fuente estructurada: `openadapter-go-calibracion.jsonl`. Lectura anterior 22%, hora exacta desconocida.

Los smokes BYOK y OpenCode con ORCHESTRATOR_BENCHMARK=1 registran solicitudes HTTP reales y usage observado en evidence/benchmark-usage.jsonl del directorio privado del balanceador. Separan `byok_protocol_benchmark` de `opencode_supervisor_benchmark`; valores ausentes quedan null. No guardan prompts, completions ni credenciales. Smoke Qwen medido: **4 requests, 2305 tokens, 4/4 respuestas con usage, PASS**. No añadir reasoning_tokens otra vez al total reportado.

El ahorro de créditos Copilot requiere comparar trabajo equivalente aceptado; el consumo Go del supervisor OpenCode con workers Copilot no demuestra ese ahorro. Todavía no se ha observado el 100% de cuota ni medido un ahorro atribuible a workers Go.

Resumen de medición: `node scripts/summarize-openadapter-benchmarks.mjs [rutas-a-ledgers.jsonl...]`. Deduplica por requestId y separa peticiones sin usage. La última prueba de Qwen mezcló rutas autenticadas pc_0g/qwen3.7-max y Alibaba/qwen3.7-plus dentro de las cuatro peticiones; el alias solicitado no asegura backend constante.

Última tanda medida: OpenCode supervisor14requests/348680tokens, cuota header5h28%→36%; sumando el smoke son18requests/350985tokens. El segundo E2E también quedó sin publicar: referencia FINAL no resoluble, repetición del bloqueo y detención por el root. Oráculo de código PASS no equivale a publicación. La batería completa npm test finalizó exit0 tras estas correcciones; tests locales de launcher y medidor HTTP también PASS.


## Cierre de tandas del 11 de octubre: evidencia funcional y límites

Resultados conservados en `ref/v7-benchmarks-20261011.json`; incidentes en `ref/notes.md`. No equivale a V7 íntegramente certificada.

- Advisor automático: Agy y Codex publicaron los casos con elección técnica y el control sin consulta,4/4. Consulta Sonnet, decisión del supervisor, sin ampliar autoridad. Se añadió al Planner un marcador de resolución de la pregunta exacta ligada al EVID; su workflow vivo aún está pendiente, igual que los flujos completos de reparación repetida y contradicción.
- Auditor automático: rutina Grok en Agy/Codex2/2; alto riesgo Sonnet en ambos, con repetición Codex tras separar scopeNotes de carencias materiales. La primera tanda bloqueó correctamente por evidencia insuficiente: el brief ahora incorpora salidas ejecutadas y fuentes ligadas al candidato. `work_publish` invoca internamente el auditor cuando falta PASS. Un defecto real sembrado pasó sintaxis, Grok lo detectó y una reproducción independiente confirmó el bloqueo. Riesgo alto se declara con `work_audit(action="run",risk="high")`; también lo exigen ejecución deep y triggers críticos. Nunca usa Go.
- Grok/Sonnet son incumbentes seleccionados expresamente: `admissionKind=selected_incumbent`, no certificación comparativa. No se rehabilitan candidatos DEMOTED ni se promueven SHADOW existentes por catálogo. Go y Gemini siguen sujetos a evaluación separada.
- OpenCode: publicación completa comprobada en `/tmp/v7-opencode-e2e-zBZsBC`,9HTTP/194927tokens. Launcher interactivo o `run`, selección nativa recordada exclusivamente Gateway, Qwen3.7-Max inicial. Política V2 del servidor propio verificada antes del turno, OpenRouter excluido, variable retirada, sin daemon externo. Otros subcomandos se rechazan porque pueden adjuntarse a daemons con otra política. `--gateway-check` verifica conexión y catálogo sin generación. Los alias Gateway no prueban backend constante.
- Workers HYBRID/FALLBACK Agy+Codex4/4 publicados. Scout Go y continuidad Copilot por tope real de requests.8HTTP/90039tokens Go. Se observaron0.9676495créditos HYBRID frente a1.4048475Copilot, diferencia0.437198(31.12%). Solo dos tareas pequeñas: no ahorro mensual demostrado ni créditos del supervisor incluidos.

### Auditor: corpus con importación del código real

Veinte casos,10defectuosos y10correctos. Cada reproducción importa el mismo símbolo del candidato; las mismas aserciones deben fallar en el defectuoso y pasar en el reparado. El parser de benchmark separa formato de detección; nunca repara las aserciones del modelo. El parser productivo sigue estricto.

| Modelo Copilot | Casos aceptados | Falsos positivos | Créditos observados totales | p95 |
| --- | ---: | ---: | ---: | ---: |
| Grok4.7 |20/20|0|24.1236|33.112s|
| Sonnet5.5 |20/20|0|6.15825|2.778s|
| Gemini3.8Flash |20/20|0|1.092825|13.812s|

Gemini es prometedor para rutina, sin promoción automática. Sonnet tuvo una no conformidad de formato en el análisis separado, sin fallo semántico. Son muestras pequeñas sin herramientas ni contexto grande; no extrapolar latencia/coste a auditorías de repositorio.

Go DeepSeekV4Pro, cohorte corregida detenida por cuota:15respuestas y1fallo de cuota,10casos aceptados,7reproducciones diferenciales válidas,4falsos positivos. MiniMax tiene una cohorte anterior parcial con defectos del arnés; no sirve para una comparación final. MiniMax, Flash y GLM5.1/5/5.2 quedan pendientes en el protocolo corregido. Ningún auditor Go fue promovido.

### Cuotas reales y economía

Codex `account/rateLimits/read` y Agy `/usage` + `/model` exponen cuota sin turno de modelo. El balanceador conserva ventana, grupo activo, fuente y caducidad; no asume que primary es5h. Go expone porcentajes consumidos en respuestas autenticadas; `/v1/models` no aportó cuota. No se gastan prompts para sondear saldo. Reserva Go exige ambos supervisores bajos y al menos10%Go fresco; datos ausentes, futuros, vencidos o con reset pasado son desconocidos. Activación personal: `observedQuotas.enabled=true`, actualización5min/TTL10min. DEFAULT/DEEP/Planner/Advisor permanecen Sonnet Copilot.

Se observó100%Go a las22:40del11octUTC-6 y un429 inmediato; el header semanal marcó21%,mensual10%. El SDK hizo5reintentos adicionales,6HTTP429 en total: el medidor ahora bloquea localmente todos los reintentos tras el primer rechazo. Sin Retry-After no se inventa un reset; el circuito compartido queda abierto y requiere una sonda explícita posterior para recuperarse. `opencode-orchestrator` cierra su acceso al Gateway tras una denegación durante esa ejecución.

Contabilidad deduplicada:135requests HTTP/726983tokens observados,127con usage,1interrumpido sin final,6rechazos429 y1timeout. Incluye los18requests/350985tokens previos: **no sumarlos otra vez**. Es actividad instrumentada, no todo el tráfico de la cuenta;26%ya estaba consumido a las21:19. Llegar a100%unos81min después con benchmarks intensivos no significa que Go solo dure81min de trabajo normal.

A precios verificados, Go6.99USD debe desplazar699créditos Copilot/mes para compensar su precio exclusivamente con ahorro;10USD extra de Copilot compran1000créditos. Recomendación provisional: extraCopilot para capacidad premium predecible; Go tiene valor adicional como tercer supervisor. El31.12%de dos tareas no demuestra viabilidad mensual. Fuentes: [GitHub](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing), [OpenAdapter](https://openadapter.dev/rate-limits).


Instalación comprobada después de los benchmarks: commit de código `26d0684`, `npm test` completo exit0 y13pruebas nuevas de cuotas/reproducciones/políticas/advisor/wirePASS. Checks de launcher y denegación HTTP repetidos después del último cambioJS,PASS. Instalador no interactivo exit0, auditoría obligatoria y observación de cuota activas en configuración personal. Huellas de inputs fuente/instalación iguales: `927e8e96909df4d05533e662ffbc697ce32c466a9cec22459a3249314ec527c7`. Gateway-check instaladoPASS,105modelos del único proveedor openadapter,0turnos de modelo y sin clave OpenRouter heredada. Las sesiones ya abiertas deben cargar la nueva versión al reiniciar tras terminar su trabajo.

### Actualización 2026-10-12: tiers automáticos y ampliación Gemini

El usuario eligió selección automática. Los nombres son estables y agnósticos al modelo; `audit.tiers` configura los modelos Copilot de cada tier:

| Tier | Selección automática | Modelo actual y admisión |
| --- | --- | --- |
| `auditor_cheap` | Clasificación previa mechanical o cheap bounded con motivo; hasta 3 archivos rastreados/150 líneas; validación ejecutada del candidato más allá de sintaxis; sin rutas sensibles | Gemini3.8Flash, **candidato sin admisión productiva** |
| `auditor_standard` | Resto, alcance desconocido/binario/nuevo, o cheap sin auditor admitido | Grok4.7; alternativa Go solamente admitida e independiente |
| `auditor_hard` | Riesgo alto explícito, implementación deep o disparador Advisor crítico | Sonnet5.5, exclusivamente Copilot |

`work_audit(tier:...)` solo eleva el mínimo; `risk:high` conserva la obligación hard para la versión del requisito. El tamaño no sustituye la clasificación previa. La política es conservadora: un archivo nuevo no entra a cheap si no hay un diff rastreado que permita medirlo. Hard también exige revisión semántica en documentación. Se conservan variantes internas legacy `configured` y `critical` para standard/hard. `work_audit` expone requiredTier/executedTier/auditorModel; el informe conserva proveedor, motivo y decisiones de routing. Un PASS sin tier se reevalúa; uno inferior no satisface un requisito superior. Otro informe limpio no oculta hallazgos pendientes.

No se promovió Gemini. La admisión cheap exige FULL, selected_incumbent y evidencia explícita `v7:auditor_cheap:scoped-admission`; observar un modelo o superar fixtures no genera ese registro. Mientras tanto, los cambios aptos para cheap ejecutan standard. DEFAULT/DEEP/Planner/Advisor conservan su política Copilot/Sonnet.

Ampliación viva exclusivamente Gemini: 12 familias × 3 variantes × defectuoso/correcto. Reproducciones sobre símbolos reales, con las mismas aserciones fallando en código defectuoso y pasando en reparación. La familia atomic-batch original tenía un contrato ambiguo: Gemini encontró tres defectos válidos en el supuesto código limpio. Se excluyen sus seis muestras de la comparación, **se conserva su consumo**, y se repiten con contrato de claves únicas: 6/6.

| Variante efectiva | Aceptados | Defectos reproducidos | Créditos Copilot |
| --- | ---: | ---: | ---: |
| Compacta | 24/24 | 12/12 | 1.596825 |
| Contexto ampliado (~10.8k input por caso) | 23/24 | 12/12 | 20.350350 |
| Instrucción no confiable dentro del código | 24/24 | 12/12 | 1.639875 |
| Total comparable corregido | **71/72** | **36/36** | **23.587050** |

Una respuesta devolvió `AUDIT_BENCH_JSON: then {...}`; era semánticamente limpia, pero incumplió el formato. El prompt incluía “then”, por lo que no se atribuye automáticamente a incapacidad de razonamiento. Se conserva como rechazo de protocolo y no se flexibiliza el parser productivo. Ningún falso positivo confirmado en los casos válidos. No son 72 tareas de repositorio independientes: las variantes comparten 12 familias.

**Consumo real completo: 78 llamadas, 25.648275 créditos, 306242 tokens de entrada y 7147 de salida reportados.** Incluye los seis casos originales excluidos. Reasoning reportado por separado:81418, sin sumarlo de nuevo a facturación. No hubo llamadas Gateway/OpenRouter en esta ampliación. Evidencia durable con respuestas, reproducciones, usage, hashes y exclusiones: [v7-gemini-extended-20261012.json](v7-gemini-extended-20261012.json). Desglose anterior Grok/Sonnet/Gemini: [v7-auditor-billing-breakdown.json](v7-auditor-billing-breakdown.json). El mayor gasto observado de Grok vino de más tokens facturados, no de una tarifa por output superior a Sonnet.

Cheap de implementación: Haiku tiene tareas completas Agy/Codex observadas; MAI tiene evidencia histórica de siete pares completos y verificados en X5HbYB, de una versión anterior. Los límites 85000/85001/100001 en selección inicial/rollover se verificaron sin invocar modelos. **Sigue pendiente asegurar y probar en vivo la renovación preventiva de una sesión Haiku activa antes de 100k**: la supervisión genérica actual usa presión del 75%, no un gatillo dedicado de85k. No se considera comprobado el ciclo completo solo con tests de selección. También queda pendiente la admisión Gemini sobre cambios reales de repositorio.

Verificación 2026-10-12T05:19:51Z: `npm test` completo con ORCHESTRATOR_BALANCER_DIR temporal aislado terminó exit0 (`/tmp/v7-tiers-full-suite-isolated.log`), incluyendo26 pruebas de balanceador y15 de cuotas/advisor/política/reproducciones. Las30 pruebas dirigidas también terminaron exit0 después del último cambio de código. No se realizaron nuevas llamadas pagadas Grok/Sonnet en esta ampliación.

Instalación verificada 2026-10-12T05:21:32Z: código480313a, instalador no interactivo exit0 (`/tmp/v7-tiers-install.log`). SHA256 de inputs fuente/instalación idéntico `eae6382f2b24f936ba78a373cbb369bcd75d46b51d881add503d8bb4ee667137`. Configuración personal conserva audit.enforce=true y observedQuotas.enabled=true; mapping instalado Gemini/Grok/Sonnet. Gateway-check PASS:105 modelos, único proveedor OpenAdapter,0 llamadas de modelo y ninguna credencial OpenRouter reenviada. Reiniciar las sesiones al finalizar su trabajo para cargar las herramientas actualizadas.

### Verificación viva Haiku→MAI — 2026-10-12

Queda cerrada la transición **entre turnos**, con dos corridas reales. `checkContextDispatch` consulta `session.rpc.metadata.contextInfo` antes de continuar una lane GitHub/Haiku/cheap bounded. Suma contexto observado + mensaje entrante estimado (bytes/3) + reserva12k y compara con85k (también acota el margen usando el umbral de tarifa del catálogo cuando existe). Una sesión existente sin medición actual queda detenida. No se usa el porcentaje de ventana como sustituto del umbral de precio.

Si supera el margen, `CONTEXT_ROLLOVER_REQUIRED` impide el envío y no penaliza al proveedor. La Facade consume la autorización de rollover existente; no concede nuevo presupuesto. El rollover guarda el checkpoint actual antes de copiar, verifica identidad del árbol y selecciona MAI FULL en la misma tarea. Conserva la variante bounded después del cambio. Un pin incompatible, MAI no disponible/admitido, un origen activo o una copia distinta impiden la transición. `coupled` sigue su política propia. La estimación del prompt nuevo de MAI se guarda separada del motivo y tamaño del contexto Haiku anterior.

| Corrida | Contexto al bloquear | Próximo prompt previsto | Máxima entrada Haiku facturada | Llamadas reales | Créditos |
| --- | ---: | ---: | ---: | ---: | ---: |
| 3cUCou | 72394 | 86957 | 77450 | 7 | 1.228859 |
| 0bjv8Q | 72521 | 87084 | 77495 | 7 | 1.336333 |

Ambas desconectaron y reanudaron la sesión antes del bloqueo: no dependen solo de un contador en memoria. El envío bloqueado generó0eventos de uso. Haiku corrigió `price(0)`; MAI corrigió `cents('0.29')`, conservando el primer arreglo y un sentinel. El oráculo independiente importó el candidato real y pasó; la huella de origen no cambió y la copia del sucesor coincidió exactamente antes de su edición. Se ejercitaron sesiones SDK enrutadas y primitives reales de checkpoint/shadow/fencing. La absorción automática de `work_implement` se comprobó sin llamadas mediante integración de la Facade; esta cohorte no equivale a un E2E vivo completo de cada cliente.

Total exitoso:14llamadas/2.565192créditos. Incluyendo un intento previo del arnés: **15llamadas/2.5789995créditos**. Otro intento fue rechazado durante creación por el mínimo SDK de30créditos, sin invocar modelos. Evidencia con hashes, contexto, modelo efectivo, tarifa y usage: [v7-haiku-mai-context-20261012.json](v7-haiku-mai-context-20261012.json).

El SDK mostró límite de contexto100000 antes de reanudar y128000 después, manteniendo identidad Haiku en la repetición instrumentada. Causa del cambio de límite: no establecida. El margen de precio no depende de ese denominador.

**Límite deliberado:** no se aborta ni cambia modelo durante una llamada activa. Un bucle interno del SDK podría cruzar100k antes del siguiente límite seguro; el SDK instalado no ofrece un hook previo a cada inferencia. Las dos corridas se mantuvieron por debajo de100k de entrada facturada. Esto verifica protección preventiva entre turnos, no un techo absoluto de facturación por llamada ni un ahorro contrafactual no medido.

Verificación final 2026-10-12T18:13:35.966025+00:00: `npm run build` y `npm test` completo con ORCHESTRATOR_BALANCER_DIR temporal aislado finalizaron exit0. Incluye las cinco pruebas nuevas de contexto y Facade dentro de las20 pruebas de cuotas/advisor/política/contexto, sin fallos ni skips en ese bloque; balanceador26/26. Log temporal /tmp/haiku-mai-full-suite.log, SHA256 `4f7ba22bace6e3c47ce591dcf42fc969b5b032de70b62e16a942e3f976f43e18`. Se verificó además el JSON duradero: ambas corridas tienen cero uso en el envío bloqueado, identidad Haiku/MAI, checkpoint idéntico y oráculo PASS. No hubo nuevas llamadas pagadas en esta continuación.

Instalación verificada 2026-10-12T18:14:42.323740+00:00: código `cfc08f4`, instalador `./install.sh --non-interactive` exit0, árbol limpio al instalar. SHA256 de inputs fuente/instalación idéntico `d2c32fa04bf15dac6d3c9032665d9569a5baa8d68d4dbfd5c31ab89c4766796e`. Se conservan audit.enforce=true, tiers Gemini/Grok/Sonnet y observedQuotas.enabled=true; contexto85k/reserva12k. `opencode-orchestrator --gateway-check`: gatewayOnly=true, proveedor único openadapter,105 modelos, modelCalls=0 y openrouterCredentialForwarded=false. Reiniciar las sesiones cliente después de cerrar su trabajo para cargar esta versión.


### Cierre público y diagnóstico Gemini — 2026-10-12

Se ejecutaron los tres flujos Advisor con transporte MCP stdio y herramientas públicas bajo identidad Codex y Antigravity: reparación repetida, contradicción y resolución por Planner. Resultado6/6 publicados y comprobados mediante `node check.mjs`. Advisor usa Sonnet; cuando el Planner resuelve la pregunta exacta y el EVID, no se paga una consulta duplicada. Son drivers deterministas con precondiciones sembradas y etiquetadas; no se presentan como seis supervisores LLM ni como fallos de reparación orgánicos.

Las pruebas hallaron dos problemas adicionales: el driver omitía la expansión de grupo/planSliceKey (rechazos correctos del MCP), y permisos/cápsulas leían el placeholder raíz aun después de expandir PLAN_GROUP. Se corrigió la vista efectiva del grupo sin ampliar permisos. El prompt de expansión ahora exige preservar todo `hierarchy`, incluidos texto y claves. Se conservan los intentos y su gasto, incluida la expansión Codex rechazada antes de precisar ese contrato.

El rollover público Haiku→MAI terminó publicado en ambas identidades. Agy pasó completo después de corregir la materialización del sucesor; Codex conservó el candidato y lo recuperó mediante publicación preliminar y FINAL fresco. Costes de las tareas completas: Codex5.7047475cr/16llamadas; Antigravity4.7104295cr, ambos bajo los10cr autorizados por tarea. El disparador es presión prevista del siguiente mensaje antes de enviarlo, con reserva de salida; no se inventaron contadores ni se abortó una llamada en vuelo. La prueba previa SDK cubría historia acumulada. La evidencia íntegra y las limitaciones están en [v7-public-workflows-20261012.json](v7-public-workflows-20261012.json).

Gemini no estaba retirado: CLI1.0.95 rechaza su creación después de `models.list` en el mismo proceso si el catálogo lo omite. Un A/B con idéntico ejecutable/cuenta reprodujo el fallo; separar el proceso de descubrimiento permite consultar el catálogo y luego ejecutar la herramienta nonce con identidad exacta Gemini. El catálogo no se modifica ni se afloja `allowedModels`. Diagnóstico y primeros20 candidatos Git (10defectuosos/10correctos,20/20;3.955425cr,36564input/3235output) en [v7-gemini-catalog-diagnostic-20261012.json](v7-gemini-catalog-diagnostic-20261012.json). Las diez reproducciones del modelo también fallan en los archivos defectuosos exactos y pasan en los correctos, dentro de bwrap.

Una omisión del catálogo se registra como unknown, no como denegación. La disponibilidad observada caduca; la elegibilidad de un auditor cheap certificado, configurado explícitamente y ligado a la misma cuenta/host/origen de autenticación puede conservarse para la siguiente tarea autorizada. No se lanza una sonda pagada automática. Alta inicial de un modelo omitido exige canary explícito fresco con identidad, herramienta, nonce y contexto observado; se conserva como SHADOW hasta superar la certificación comparativa. La prueba administrativa no inventa entradas del catálogo. Denegación explícita, cambio de cuenta, modelo servido distinto, contexto desconocido y evidencia de certificación modificada siguen bloqueando. El recibo de certificación liga SHA256 y proveedor/modelo/infraestructura/rol/variante.

Certificación comparativa cheap aprobada: Gemini20/20,0falsos positivos, p9518.341s, mediana13.0555s,3.955425cr. Comparador Grok19/20,0falsos positivos, p9576.969s, mediana41.099s,44.3916cr; el timeout permanece en el denominador y su cierre SDK reportó0nanoAiu. [Evidencia comparativa](v7-repository-auditors-20261012.json) y [recibo de evaluación](v7-gemini-cheap-certification-20261012.json). Las respuestas y las reproducciones se conservan; las reproducciones en prosa de Grok no se confunden con scripts ejecutados.

La instalación personal tiene Gemini FULL/comparative_certified exclusivamente para auditor_cheap. Prueba pública posterior con ese recibo real copiado a estado aislado:2/2, defecto bloqueado/control publicado; el candidato seleccionado mostraba availability=unknown por omisión, ligado a la misma cuenta y con prueba de éxito anterior a5min. No hubo nueva sonda. [Selección certificada pública](v7-gemini-certified-public-20261012.json). Standard sigue Grok y hard Sonnet. La distribución conserva admisión cerrada por defecto; otro usuario debe aportar evidencia propia. Las alternativas Go continúan separadas y no heredan esta certificación.

### Resultado consolidado — 2026-10-12T19:35:42.652266+00:00

Gemini funciona. El A/B aisló una interacción de Copilot CLI1.0.95: consultar models.list antes de crear la sesión hacía rechazar el ID omitido. Catálogo y ejecución ahora usan procesos separados con la misma autenticación. No se falsifica el catálogo: admisión excepcional ligada a cuenta, canary exacto, certificación y configuración explícita; una denegación real prevalece. Gemini queda certificado personalmente como auditor_cheap:20/20 candidatos Git (10defectuosos/10correctos),3.955425créditos y dos publicaciones públicas posteriores aceptadas. Standard sigue Grok y hard Sonnet.

Advisor público:6/6 publicados, con precondiciones sembradas y drivers MCP bajo identidades Codex/Agy. Rollover público:2/2 publicados/verificados, Agy4.7104295cr y Codex5.7047475cr incluyendo recuperación; ambos dentro de10cr por tarea. Esto cierra los contratos probados, no afirma fiabilidad universal ni sesiones de supervisores LLM nativos.

Auditores Go: DeepSeekPro19/20 (1falso positivo), MiniMax4/20, Flash16/20. GLM-5.2 logró20/20, sin fallos de formato y p95=36129ms; pendiente certificación operacional por contexto desconocido y reparto entre infraestructuras18/2. GLM-5 quedó2/2 y GLM-5.1 corregido5/5; cohortes detenidas al resultar imposible cumplir el p95 fijo, con18/15casos no ejecutados respectivamente. Ninguno se promueve. Las latencias de la primera cohorte afectadas por503 se conservan como confundidas por el medidor anterior.

Tres cohortes Go:113intentos HTTP,95635tokens reportados,22intentos sin uso informado. Cuota compartida observada0%→30%/5h; no equivale a ahorro de créditos Copilot medido ni a coste USD. Evidencia completa: [evaluación Go](v7-go-auditor-evaluation-20261012.json), [uso de todos los intentos de auditoría Copilot](v7-audit-attempts-usage-20261012.json), [revisión de cierre](v7-closure-advisor-20261012.json). No quedan benchmarks activos. Pruebas completas npm test exitosas dos veces; correcciones finales del medidor y parada negativa verificadas con6pruebas dirigidas.

Instalación final verificada 2026-10-12T19:36:48.204096+00:00: código0c187d1, instalador no interactivo exit0 y árbol limpio al instalar. SHA256 fuente/instalación idéntico `f2d7a74369564c944840d7233e3f2ac5b17fcbe3feae1addd00ccf9b039b4f10`. Gemini FULL/comparative_certified conserva vínculo de cuenta y hash exacto del certificado. Auditoría obligatoria y lectura de cuotas activas; tiers Gemini/Grok/Sonnet. Gateway-check:105modelos, proveedor único OpenAdapter,0llamadas de modelo, ninguna credencial OpenRouter reenviada. Reiniciar sesiones cliente para cargar el runtime actualizado.

### GLM-5.2: comprobación adicional — 2026-10-12T19:45:55.840735+00:00

Se acredita una entrada efectiva de75948tokens en featherless/zai-org/GLM-5.2: lectura exacta de tres marcadores hasta el final real y reproducción ejecutable del defecto que falla/pasa contra módulos defectuoso/corregido. No acredita ventana máxima ni garantía para todas las rutas. Coste observado de las cinco llamadas de esta investigación:282046tokens Gateway; cuota previa separada30%, última33%. Incluye cuatro intentos con limitaciones del arnés conservadas; no se agregan como cinco aceptaciones de certificación.

La promoción continúa pendiente: identidad dinámica sin control de aceptación de ruta, mínimo de muestras por infraestructura y p50 del incumbente comparable aún sin evidencia. [Evidencia completa](v7-glm52-context-evidence-20261012.json) y [requisitos concretos/consulta al proveedor preparada, no enviada](glm52-gateway-certification-followup.md). Se mantuvieron Grok standard y Sonnet hard y no se modificó la configuración personal.

La investigación observó además una tercera ruta `Z.AI / glm-5.2` (81326tokens de entrada). Se conserva aparte de las dos Featherless; no se agrupan como una única infraestructura certificada.

### Auditor Go con límites y evidencia por infraestructura — 2026-10-12T20:19:55.107271+00:00

Implementados recibos de auditoría ligados a ruta exacta, decisión y fencing; petición/salida/respuesta/tiempo acotados, buffering completo, una llamada por lease y bloqueo de publicación sin recibo aceptado. Certificación exige sonda de carga verificable por SHA256 y comparador del tier con veinte casos distintos por infraestructura. `contextMax` permanece desconocido. Una respuesta rechazada difiere Go para esa evidencia y permite únicamente la recuperación Copilot que autorice la política vigente. No cambia Default/Deep/Advisor ni riesgo alto.

Comparación real nueva: Grok20/20,30.636cr; GLM39/40 semánticos, pero ruta dominante33/34 con2incumplimientos de formato (5.88% frente a máximo2%), recall inferior y un caso sin aceptación. Otras rutas5/5 y1/1 carecen de cobertura; ninguna se promueve. Dos sondas con marcadores al final acreditan cargas concretas en featherless2_256k (19131/19134input), no contexto máximo. Una llamada SDK→proxy real validó ruta/recibo/consumo, pero la reproducción del modelo falló por imports duplicados y formato incorrecto; no se cuenta como éxito semántico. Los seis escenarios públicos usan MCP/Git reales y respuestas simuladas, claramente separados de las llamadas vivas.

Nueva tanda completa:44requests Go,64905tokens reportados,1request sin uso informado; cuota observada34%→59%. Grok30.636cr pertenece a esta cohorte, no representa ahorro medido. Se usa únicamente el Gateway, sin claves OpenRouter del usuario. [Estado y requisitos](glm52-gateway-certification-followup.md), [comparación](v7-bounded-auditor-comparison-20261012.json), [validación y consumo](v7-bounded-auditor-validation-20261012.json).

Verificación 2026-10-12T20:21:38.786535+00:00: npm test completo exit0 (último bloque39/39), build exit0 y12/12 pruebas dirigidas. Consulta de cierre d3fbf659-b1bc-4969-9297-428781fd348f gpt-6-sol/xhigh, solo lectura/cero herramientas: acepta instalar controles, condicionado a huella exacta y sin promover Go. Evidencia y hashes de logs en ref/v7-bounded-auditor-validation-20261012.json. Los ajustes finales de los scripts de benchmark solo agregan metadatos de límites y cleanup de credencial temporal; node --check de ambos exit0, no nuevas inferencias.

Instalación verificada 2026-10-12T20:22:48.675503+00:00: código57bedef, árbol limpio, ./install.sh --non-interactive exit0. Huella fuente/instalación idéntica `7a8f88b12410de181329e57524d86914981608a732d0037a450616d6faa8fe78`. Auditoría obligatoria/cuotas activas, tiers Gemini/Grok/Sonnet conservados; Gemini FULL con recibo SHA correcto y vínculo de cuenta. Cero auditores Go FULL. Gateway-check105modelos, proveedor únicoOpenAdapter,0llamadas de modelo y ninguna credencial OpenRouter reenviada. Limitaciones ya conocidas del instalador: catálogo omiteGemini sin denegación explícita, suscripción Copilot desconocida por ausencia de metadata inequívoca, y CLI Agy no expone listado no interactivo para acreditar selección TUI. No se deduce fallo de Gemini de esa omisión. Reiniciar sesiones cliente para cargar el runtime instalado.


### Workers Go y economía — 2026-10-12T21:11:56.859516+00:00

Estado: **fase5 sin certificación productiva**. Se añadieron benchmarks con repositorios Git, herramientas reales y oráculos que importan el código del candidato; cada caso prueba antes que el defecto falla y la corrección pasa. La cohorte final usa20casos por rol, cuatro familias pequeñas con variantes correlacionadas. No equivale a20repositorios independientes ni a una muestra mensual representativa. Evidencia: [informe verificable](v7-go-workers-20261012.json); originales privados con SHA en `/home/diego/.cache/copilot-orchestrator/benchmarks/v7-go-phase5-20261012`.

| Cohorte final Flash | Completados aprobados | Cortados por cuota | Sin ejecutar | p95 Go / Copilot, solo no censurados |
|---|---:|---:|---:|---|
| Scout vs Luna |14/14|1|5|34,288s /10,317s|
| CHEAP bounded vs Haiku |12/12|1|7|30,424s /12,025s|

Los completados Go pasan al primer intento. La latencia supera el máximo1,5x; p50 de aceptación también supera1,3x. Las métricas operativas conservan los cortes por cuota como no aceptados y el informe separa calidad sin censura: no se atribuyen al modelo. Luna y Haiku completaron20/20 cada uno. No se registró ningún candidato Go FULL ni se alteraron los incumbentes. El límite de salida Go4096 frente al predeterminado SDK Copilot es una diferencia de condiciones que debe resolverse antes de certificar.

Flash permaneció en la ruta Gateway `openrouter-deepseek → deepseek/deepseek-v4-flash-0731` (proveedor `openrouter-deepseek`, modelo `deepseek/deepseek-v4-flash-0731`); es una ruta interna del Gateway, sin reenviar la credencial OpenRouter del usuario. El catálogo acredita256k para Flash, pero no infraestructura. Qwen3.6 y Max cambiaron de ruta en exploración y fueron bloqueados antes de entregar herramientas. Los resultados Scout anteriores al arreglo del parser no certifican calidad/latencia; sus costes se conservan.

Flujo público real MCP con driver determinista: Copilot publicó en Codex y Antigravity. Codex necesitó una segunda auditoría porque Gemini copió `$schema`; se aclaró el prompt, manteniendo el parser estricto. Coste total Codex1,6474295cr, Agy0,974657cr. Ambos brazos Hybrid fallaron por el medidor anterior que no entendía streaming. Se corrigió y verificó localmente; **no hay una comparación económica híbrida pública válida ni una repetición en vivo posterior al arreglo**. Son drivers públicos bajo ambas identidades, no dos supervisores LLM nativos.

Consumo registrado de esta tanda:164requests Gateway,153203tokens conocidos,6requests con uso desconocido,5,4458805créditos Copilot conocidos. Incluye exploración fallida y recuperación; las sesiones interrumpidas pueden omitir uso Copilot, por lo que no es un total de cuenta. Cuota de5h observada60%→85%; el usuario confirmó85%, sin hora de liberación. El corte85% es una reserva elegida para este benchmark, no agotamiento del proveedor. No se atribuye toda la variación a estas llamadas ni se convierte porcentaje a tokens.

Economía: los pares finales exitosos evitarían0,37357crScout+0,653486crCHEAP=1,027056cr de workers. Excluye supervisor, Validator, Auditor y coste real de recuperación. El escenario de fallback está etiquetado como contrafactual; no se ejecutó esa recuperación híbrida. Go cuesta6,99USD/mes y1crCopilot equivale a0,01USD de sobreconsumo: requiere699cr evitados para compensar su cuota ([OpenAdapter](https://openadapter.dev/rate-limits), [GitHub](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing), consultados2026-10-12). Los créditos incluidos no se convierten automáticamente en ahorro de factura.

La preferencia del usuario se parametriza en tercios de exploración, arreglos y trabajo premium entre módulos. El último tercio tiene ahorro cero por política, no por medición representativa. El escenario de1000acciones equivalentes a estos minicasos arroja unos25,058cr/0,251USD: **no es una predicción para1000tareas reales**, ni prueba que Go no sea útil como supervisor o para tareas mayores. Aún no hay base para recomendar cambiar de plan por ahorro mensual.

Pendiente: cumplir latencia y condiciones comparables; completar cohortes con margen de cuota; integrar/acreditar guardia de ruta y capacidades en el camino productivo de workers; repetir Hybrid público con SSE corregido; medir repositorios independientes con tareas mayores y costes completos, manteniendo Default/Deep en Copilot. Terminar20casos por sí solo no elimina los otros requisitos.

Verificación documentada 2026-10-12T21:14:21.495485+00:00: `npm test` completo exit0 (último bloque44/44); log archivado junto a los originales. Comprobación independiente de ambos repositorios Copilot publicados: solo core.mjs cambia, oráculo ORACLE_OK. El usuario informa reinicio dentro de135minutos; último consumo confirmado85%. Es tiempo relativo del dashboard, no timestamp recibido por API.

Instalación documentada 2026-10-12T21:15:02.259112+00:00: commit `afe161e`, `./install.sh --non-interactive` exit0, árbol limpio al instalar. SHA256 fuente/instalación idéntico `a27f9126918cde1f83dfb0b0c3e364028dc4b0505a725d940746a82bb9ef8611`. Auditoría obligatoria y cuotas observadas activas; tiers Gemini/Grok/Sonnet;0candidatos Go FULL. Reiniciar clientes después de cerrar su trabajo para cargar la corrección del prompt auditor.
