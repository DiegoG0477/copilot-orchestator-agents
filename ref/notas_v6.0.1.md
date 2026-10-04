# Notas V6.0.1


## V6.0.1: patch de integración sobre la rama V6

**Documentado:** 2026-10-04T12:26:56-06:00 America/Mexico_City (2026-10-04T18:26:56+00:00 UTC). **Versiones:** package/MCP 1.6.1, previo 1.6.0 en d1d8543; SDK Copilot 1.0.15; Node 22.22.2. **Instantes individuales de findings/ensayos:** desconocidos; no se estiman. Referencia de review del usuario: `ref/mejoras_v6.0.1.md`, agregada en c381113.

La implementación se hizo directamente en `feat/v6-implementation`, sin modelos Copilot pagados ni otro orchestrator. PR #19 sigue OPEN hacia master y #20 sigue OPEN sobre `feat/v5.0.2-implementation` según consulta GitHub durante el patch. El retarget a master corresponde después de integrar #19; no se ejecutaron merges ni se alteró la rama anterior desde este patch. La entrega actual se identifica inequívocamente como 1.6.1; la identidad histórica de una distribución independiente de la rama V5.0.2 requeriría su propio bump/backport.

### Findings de la review corregidos

- El clasificador confundía transformaciones CSV/JSON con refactors y negación de un proyecto nuevo. Ahora ingeniería precede a palabras de artefacto; repoRequired=false estructurado conserva autoridad. Regresiones en smoke:v601.
- CLI/installer/README declaraban V5-alpha/1.5.2 mientras MCP/package eran 1.6.0. MCP/CLI/installer/doctor toman package.json y el patch usa 1.6.1; BUILD_INFO recibe esa misma versión. Encabezados históricos del README se preservan como historia.
- El prompt podía cargar frontend-quality y Taste simultáneamente. frontend-quality es el driver openai-frontend; exclusividad incluye los tres bodies, y las autoridades explícita/referencia/DESIGN.md los desplazan.
- Los triggers del manifest y confidence=1 eran engañosos. El engine genérico evalúa frases/globs/frameworks/languages/signals, devuelve scores/evidence/skips y restringe auto bodies medium/large a >=0.8. Prueba con un nuevo manifest quarkus-jpa cargado de archivo sin editar router.
- Mode off ocultaba builtins activos. Builtins/enforcedBuiltins siguen mostrando presupuesto, search disponible y debugging aplicable, aunque se deshabiliten overlays. Systematic-debugging se retiró como no-op y se conserva alias a debug-pack.
- La política sin tests/builds inventaba BLOCKER_PACK confirmed sin intento. Ahora usa EXECUTION_POLICY_LIMIT USER_POLICY sin claim técnico; BLOCKER_PACK pasa el guard común. La transición de estado legacy conserva artifacts históricos y crea un DEBUG_PACK nuevo con el límite correcto.
- El fix con reproducción prohibida eludía inspección/hipótesis. Sólo se exime PROCESS_RESULT; exige SOURCE_INSPECTION actual, Git reciente, una hipótesis acotada y observaciones relevantes. MCP prueba fuente real, denegación inicial, registro de evidencia y CAS estático sin ningún PROCESS_RESULT en esa tarea. Los claims finales permanecen static-only/unverified.
- Una promoción reemplazaba la skill anterior. Se unen snapshots por repo con owner/version/DEC individual, preferred/disabled preservados y revisiones. Otro repo no oculta los anteriores. Prueba promueve A+B con datos de telemetría y decisiones expresamente sintéticos.
- Bodies custom grandes se cargaban completos y sus IDs podían colisionar. Materializador compartido con upstream, preview/handle/paginación, IDs/aliases reservados y desactivación task-scoped de custom aprobados; prueba bodies de 12000 caracteres y resource de 11200.
- Budget de observaciones podía seguir acumulando resúmenes grandes. Mask progresivo 600/200/handle-only a 100/125/150%; campos esenciales y artifacts completos preservados. Bodies reciben saldo de policy después de contracts; autoridad obligatoria se conserva y su exceso se reporta con categoryOverruns, sin afirmar que haya un cap duro del SDK.
- Comparación visual estricta: se mantienen RMSE y PASS/FAIL; SSIM local e histograma de color son diagnóstico adicional. No se ejecutó browser real ni se infiere fidelidad perceptual sólo de esos números.

### Incidencias durante el desarrollo del patch

- Check TypeScript rechazó un repo nullable tras recargar owner dentro de promoción serializada (`TS2345`, capability-evals.ts). Se exigió task.repo vigente dentro del lock; check/build posterior pasó. Es un fallo de tipado observado, no infraestructura.
- El primer engine genérico activó debug-pack en el fixture docs-only por su palabra regression. Falló el caso docs-only del benchmark; se conservó el gate de intención de bug antes del matching de ese builtin. El benchmark posterior resolvió 32/32.
- La prueba SSIM idéntica esperaba igualdad floating-point exacta: observó 0.9999999999998757 frente a 1. Se corrigió la aserción a tolerancia 1e-10; no se cambió la decisión RMSE para forzar el test.
- Algunos probes locales usaron nombres supuestos que no existen (execution-mode.ts, repoio.ts, readio.ts, codeprofile.ts, toolfailures.ts); rg/sed informaron ausencia. Se localizaron los módulos reales. Esto ocurrió en exploración directa, no en repo_read/worker_exec de Copilot.

Dos ejecuciones completas previas de `npm test` terminaron con exit 0; la última verificación final incluye el ajuste adicional de desactivación de custom y se reportará al finalizar. `git diff --check` pasó. Documentación de contratos/regresiones y operación de stack: `docs/v6.0.1.md`. No se atribuyen costos, hit rate, calidad ni ejecución de modelos reales a fixtures SDK/Workbench.


**Verificación final documentada:** 2026-10-04T12:27:37-06:00 America/Mexico_City (2026-10-04T18:27:37+00:00 UTC), package/MCP 1.6.1. `npm test` terminó con exit 0 en `/tmp/orch-v601-release-tests.log` (incluye el último ajuste de custom disabled, migración legacy y resource paging). `node scripts/smoke-authz-policy.mjs` terminó con exit 0 en `/tmp/orch-v601-authz.log`. CLI real: `copilot-orchestrator 1.6.1`. Benchmark: 32/32, cero llamadas LLM. `git diff --check` pasó; los snapshots upstream/checksums no se modificaron.
