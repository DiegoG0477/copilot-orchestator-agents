# V6.2 — Estado de integración y hardening

Fecha original de documentación: 5 de octubre de 2026. Actualizado tras el cierre de integración del 6 de octubre de 2026. Versión del paquete: **1.7.1**. La base V6.2 de `feat/6.2-planner-rollover` fue integrada por PR #22 y el hardening de `fix/v6.2-integration-hardening` por PR #24. La fuente de verdad actual es `master`; las ramas de entrega originales fueron eliminadas tras merge.

## Cambios implementados

| Área | Implementación y evidencia ejecutable |
| --- | --- |
| PLAN_ROOT / PLAN_GROUP (capa de compatibilidad) | Los PLAN nuevos persisten artefactos jerárquicos raíz/grupo, derivan READY/BLOCKED desde cobertura y blockers, validan el DAG, exigen dependencias completadas por Validator antes de iniciar un slice, y conservan la vista `PLAN-*` para consumidores existentes. Los planes anteriores se materializan como un grupo de compatibilidad. |
| Catálogo y plan Copilot | `scripts/model-policy.mjs` y `configure-models.mjs` validan todos los perfiles contra el catálogo efectivo del SDK. El instalador ofrece Legacy, Estándar y Cheap. Estándar usa Luna para control; MAI para mechanical; cheap exacto Gemini 3.8 → Gemini 3.7 temporal → MAI; Grok 4.7 como agentic/multistep; GPT-5.3-Codex como `coding_strong` opcional y sólo de benchmark; Sonnet 5.5 para planner/default/deep Pro y Opus 5.5 para todos los deep Pro+. Haiku 4.5 queda fuera del auto-route Estándar y Sol fuera de Estándar Pro+. Scout persiste `IMPLEMENTATION_PROFILE` y la Facade elige mechanical/cheap/agentic/default/deep para la primera lane; `coding_strong` requiere solicitud explícita con `benchmarkReason`. Cheap preserva la antigua baraja Nueva Pro/Pro+. Los IDs históricos `pro/pro_plus` migran a Cheap para no cambiar comportamiento silenciosamente. La configuración registra por candidato si fue elegible, no retornado, deshabilitado o excluido por el SDK/policy. |
| Detección de suscripción | Se consultan metadatos de autenticación y cuota; sólo un campo explícito inequívoco determina el plan. Catálogo, multiplicadores y cantidad de cuota no se usan para inferirlo. `ORCHESTRATOR_COPILOT_PLAN` se registra como override del usuario, no como detección. Un runtime sin ese dato produce `unknown`. |
| P0.1 Antigravity | Frontmatter único con `name: copilot-orchestrator`, `mainAgent: true`, `excludeDefaultComponents: true` y herramienta nativa `ask_question`. Preflight, comprobación de copia instalada, permisos MCP, launcher y `doctor --offline`. También se corrige el preámbulo de la skill de Codex. |
| P0.2 Repositorios y enlaces | Snapshot Git-aware relativo al repositorio/subárbol seleccionado; incluye cambios locales y untracked permitidos; respeta eliminaciones tracked. Hardlinks se copian a inodos privados. Enlaces externos no se importan y las escrituras ordinarias siguen rechazando alias. Publicación y rollback usan reemplazo atómico. |
| P0.3 Toolchains | Cachés privadas por tarea y semillas de dependencias read-only para Go/Maven/Gradle. Gradle usa una caché de dependencias de sólo lectura separada de sus locks y salidas escribibles. No se monta todo HOME ni settings/credenciales del host. |
| P0.4 Validación obligatoria | Perfiles JS/TS, Go, Java/Kotlin, Rust y Python generan checks del proyecto afectado. La certificación y publicación exigen evidencia del comando, argumentos, cwd, tarea, sesión, versión de requisitos y candidato exactos. Un `true` o PASS genérico no reemplaza el check requerido. Proyectos sin perfil compatible se bloquean en lugar de darse por validados. |
| P0.5 Estado y autoridad | Se elimina la mutación del marcador legacy, se corrige el alias de routing y se añade reconciliación determinista. `state_reconcile` produce un recibo de las sesiones que requieren recuperación; no sobrescribe JSON manualmente ni declara muerta otra instancia MCP. La recuperación sigue por la misma task lane. |
| P1 Supervisor | El instalador activa `ORCHESTRATOR_API_SURFACE=supervisor`: diez herramientas `work_*` resuelven contexto, autoridad, tareas y recibos internos. Despachan a los handlers y schemas con las protecciones existentes. Los parámetros suministrados no pueden sustituir workspace, cliente, task ni turnToken ya vinculados. Resultados extensos pueden leerse por artifact paginado. |
| P1 Validación física | DEVICE_PROFILE con decisión humana fresca de un solo uso, vigencia máxima de 24 horas y ámbito task/version. ADB por serial y paquetes permitidos, entradas limitadas, captura PNG, logs de contenedores autorizados y HTTP loopback con origen/rutas exactos. Sin shell arbitrario, instalación de apps, redirects ni red externa. Los recibos son evidencia, no un PASS audiovisual automático. |
| P2 `.config` y Planner | La `.config` del repositorio se distingue del HOME del host. Planner usa bandas adaptativas, reserva de síntesis, checkpoints durables parciales, máximo de tres épocas por versión de requisitos y rechazo de reintentos sin progreso o con créditos no observados. El rollover no cambia de modelo silenciosamente y un YIELD deja al planner pausado, no una implementación falsamente fallida. |

## API instalada

`work_begin`, `work_investigate`, `work_implement`, `work_wait`, `work_validate`, `work_publish`, `work_decide`, `work_git`, `work_status`, `work_usage`.

Cada petición de trabajo empieza con `work_begin`. En la Facade, `requestId` es autoridad generada por el servidor: el cliente puede omitirlo y debe copiar el valor devuelto en `workContext`; un hint viejo se rebasa automáticamente. El mismo objetivo conserva `objectiveKey`, workspace y task. Campos de contexto/argumentos omitidos en `work_*` devuelven reparación estructurada en vez de errores de transporte. Las operaciones de diagnóstico no crean un nuevo turno. `work_publish` no hace commit/push/merge: Git conserva su autorización independiente. La API administrativa completa sigue disponible al iniciar un servidor explícitamente con `ORCHESTRATOR_API_SURFACE=admin`, donde `begin_supervisor_turn` conserva su contrato estricto.

## Pruebas y límites

Se añaden **49 pruebas**: 31 de catálogo/Antigravity, nueve del núcleo y nueve de fachada, permisos físicos y Planner. Se integran en `npm test`, junto a la suite histórica. Hay pruebas de Git real, aislamiento de hardlinks, publicación atómica, `node --check`, protocolo MCP stdio y autorización de perfiles. Los modelos, cuotas y dispositivos de las pruebas nuevas son fixtures: no se hacen solicitudes a modelos pagados. Los 14 créditos que aparecen en la prueba de dos épocas son métricas simuladas, no consumo real.

La prueba histórica de reserva ahora toma el umbral del planning packet en lugar de asumir cuatro créditos. Mantiene la aserción de que las lecturas se deniegan al alcanzar ese umbral. El prompt comunica el abort-watch real del envelope.

El cierre posterior añade el ciclo progresivo: `progressive_root` persiste el DAG y placeholders no ejecutables; `group_expand` expande un único grupo bajo el mismo PLAN estable; los grupos de checkpoint conservados quedan ligados por metadata de promoción; y Planner/worker usan locks separados para permitir pipelining cuando el supervisor emite llamadas concurrentes. `orch-trace` expone métricas de root/expansión, créditos hasta el primer grupo READY, latencia y solapamiento Planner/implementación. Estas métricas permiten medir ROI en producción, pero **no se inventan valores reales**: hasta ejecutar workloads reales, los objetivos de ROI/latencia/consumo siguen sin evidencia empírica.

Los abort-watch presupuestarios se revisan con telemetría: no son un límite monetario absoluto; una solicitud SDK puede exceder el umbral antes de ser observable. La ventana agregada adaptativa se aplica por tarea y versión de requisitos, y bloquea otra época si el consumo previo no es verificable.

Quedan para evidencia externa real: disponibilidad concreta del catálogo/plan de la cuenta, selección del agente en la TUI de Antigravity y pruebas físicas autorizadas en dispositivos. Copilot CLI ahora tiene preflight de versión/auth/MCP efectivo y un E2E autenticado opt-in que recorre binario → custom agent → MCP → work_begin → worker → Validator → publish; no se ejecuta en CI por defecto porque consume llamadas reales. Submódulos/repositorios anidados del snapshot deben seleccionarse explícitamente; no se copian automáticamente ampliando el alcance.

## Actualización local

Desde el clon del repositorio, sin descartar modificaciones locales:

```bash
git fetch origin
git switch master
git pull --ff-only origin master
./install.sh
copilot-orchestrator version
copilot-orchestrator doctor --offline
```

Si Git informa cambios locales o divergencias, conservarlos y resolverlos antes de continuar; no utilizar `reset --hard` como reparación. El instalador configura el catálogo mediante metadatos, no lanzando una sesión de ingeniería. Un catálogo incompleto produce un error y conserva la configuración previa.

Cerrar por completo la sesión antigua de AGY y volver a iniciar `agy-orchestrator` desde el proyecto correcto. En `/agents`, confirmar que `copilot-orchestrator` está seleccionado; en `/mcp`, confirmar la interfaz de diez herramientas. La primera operación de una petición nueva en esa interfaz es `work_begin`; las llamadas internas legacy no deberían aparecer como herramientas externas del supervisor.

```bash
npm test
npm run smoke:v62
npm run smoke:v62:core
npm run smoke:v62:facade
```

La suite protegida requiere Linux, bubblewrap y toolchains protegidas. Una máquina sin esa capacidad falla de forma cerrada; no se desactiva el sandbox para convertir una prueba fallida en éxito. Los workflows temporales de migración se retiran al consolidar la entrega; el CI permanente sólo tiene permiso de lectura y no publica commits.
