# Implementación y activación de la guía v7

Referencia: `ref/guia_openadapter_advisor_auditor_v7.md`. La configuración distribuida es de día 0: HYBRID, sin gasto extra autorizado, sin certificaciones nuevas y con auditoría semántica obligatoria todavía desactivada. Las credenciales y la configuración personal existentes no se cambian al compilar.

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

No se ejecutó OpenAdapter durante esta implementación. Estos comandos son para después de configurar tu cuenta; las pruebas en vivo consumen capacidad del proveedor.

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

`balance enroll MANIFEST.json` registra Go; `balance enroll-copilot MANIFEST.json` registra alternativas Copilot desde `models.json.discovery.catalog`. Un manifiesto Go contiene `modelId`, `role`, `variant`, `family`, `infrastructure`, `smokeEvidencePath` y `fallback:{providerId:"github",modelId,level:"FULL"|"LIMITED"|"BLOCKED"}`. La infraestructura debe coincidir con una observación real del catálogo. Si no está observada, el registro se detiene; no inferirla del nombre comercial. Un manifiesto Copilot contiene `modelId`, `role`, `variant`, `smokeEvidencePath` y opcionalmente fallback hacia OpenAdapter. El registro inicial sin smoke es UNTESTED; smoke válido lo lleva a SHADOW.

Usa las comparaciones 1–10 y el corpus fijo de la sección 9 de la guía, separando Codex y Antigravity. `scripts/summarize-balancer-benchmark.mjs INPUT.json` agrega resultados emparejados sin llamar modelos. El input contiene identidad, `client`, `rows` e `incumbent`; cada fila lleva `purpose:"benchmark"`, `caseId`, `repetition`, `promptHash`, `toolsHash`, `client`, `accepted`, `attempts`, `e2eMs`, `acceptanceMs`, `toolCalls`, `contractFailures` y `evidenceRefs` de comprobaciones independientes. Costes observados son opcionales (`copilotCreditsObserved` o `goRequests`), nunca inventados. Auditor añade `expectedDefects` y `confirmedFindings`. Las etiquetas de aceptación y hallazgo deben provenir de las comprobaciones del corpus, no de la respuesta del modelo.

```sh
node scripts/summarize-balancer-benchmark.mjs resultados.json > evidencia.json
node bin/orchestrator-cli.mjs balance certify evidencia.json
node bin/orchestrator-cli.mjs balance certify evidencia.json --approve
```

La primera llamada evalúa; la segunda es la aprobación explícita del operador. `--stage CANARY|LIMITED` permite una activación más restringida después de superar los umbrales. CANARY exige además riesgo bajo, Validator independiente, muestra determinista y tope diario: no es una excepción a esos controles. El registro canónico es `balancer-state.json`; no editarlo para saltarse certificación. Haiku 5.5 y coding_strong no se promueven por aparecer en el catálogo.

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

La certificación funcional de modelos, los límites reales de cuenta, las comparaciones económicas Haiku/MAI/Gemini y la eficacia de los auditores con IA permanecen pendientes de ejecución en vivo. Las fixtures locales no prueban calidad de un modelo ni dan por completadas las condiciones de avance de las fases 0, 2, 5, 7 y 8. El catálogo Copilot leído está en `v7-copilot-catalog-observed.json`; se observó Haiku 5.5 y el umbral de precio de 100K, pero no se ejecutó su benchmark.

Fuentes técnicas consultadas: [SDK BYOK](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/byok), [OpenAdapter burst](https://docs.openadapter.dev/docs/guides/burst), [skills OpenCode](https://opencode.ai/docs/skills/). Los datos observados de la cuenta prevalecen sobre capacidades comerciales anunciadas.
