# Cobertura de las instrucciones originales de benchmark

Estado: **incompleto**. La deprecación de Copilot supervisor y el cierre de una iteración no cierran esta batería. Corte documental: 2026-10-10T00:43:33.991700+00:00.

Clientes vigentes: Agy (principal) y Codex con GPT-6 Luna High. Copilot CLI se conserva como historial/compatibilidad; Copilot SDK sigue ejecutando workers. No se requieren nuevas decisiones del usuario para continuar el alcance ya autorizado.

| Requisito original | Evidencia disponible | Qué falta para darlo por terminado |
|---|---|---|
| Code review | Reviews en fixture con dos defectos sembrados; hallazgos revisados contra fuente, tiempos y errores retenidos. Nuevo control Codex Luna High. | Review representativo de un cambio real grande; consolidar cobertura vigente de ambos supervisores. |
| Modo plan | Planes con fuentes Markdown/imagen y fases; preservación de fuentes y separación de implementación comprobadas. | Escenario grande con muchos documentos/contexto y revisión exhaustiva de completitud del plan. |
| Modo danger | Python/Node y shell autorizados en fixtures; aislamiento por tarea, cancelación/timeout y límites probados offline. | Recorrido representativo con herramientas de desarrollo distintas, resultados y recuperación auditados por cliente. |
| Desarrollo complejo con imágenes | Dashboard estático aislado: publicación, referencia 720px, controles completos, filtros y 375px revisados en navegador. | Implementación compleja en un proyecto real. El dashboard estático no demuestra integración en expediente-digital ni un build Next.js real. |
| Causa raíz PT | Diagnósticos locales de PT revisados contra fuente: ambos supervisores tienen una muestra aceptada; condiciones por rol/relaciones y límites de evidencia conservados. | Consolidar repetición comparable y fricción: último Scout Agy todavía usa102herramientas/40lecturas de artifacts. Producción/VPS no se inspeccionaron ni modificaron. |
| Varios microservicios/repositorios | Dos repos sintéticos con remotos locales: pull ff-only, commits granulares, push y árboles limpios, resultado aprobado en Agy/Codex. | Integración representativa de servicios reales y operaciones Git más amplias. Amend/reset-soft/hunks tienen pruebas offline; esta muestra live no cubre todas esas operaciones. |
| Tarea pequeña frente a grande | Función pequeña y dashboard; resultados/consumos Gemini-MAI retenidos, incluidos fallos. | Desarrollo grande real y comparación uniforme de ambos cheap con la misma versión, entrada y supervisor. No mezclar mejoras de runtime/fixture como efecto del modelo. |
| Todas las capacidades avanzadas/plugins |21capacidades tienen auditoría individual de ruta/assets y regresiones offline. Solo4tienen selección live observada: code-search, context-budget, ui-core, web-design-guidelines. Selección no demuestra ejecución funcional correcta. | Prueba funcional individual de las21, con artifacts, resultado y consumo;17carecen incluso de selección live observada. Pgrep/toolchain genéricos necesitan casos propios: no equivalen a un asset de skill. |
| Calidad, tiempo, herramientas/modelos, errores y bucles | Logs/análisis por caso, revisión manual de falsos positivos, tiempos por rol/herramienta, paginación, esperas, reintentos, modelos y créditos.59casos retenidos en la campaña con cuota restablecida; hay informes anteriores separados. | Informe consolidado de aceptación y comparativas homogéneas. Los errores recuperables siguen contando como fricción aunque el resultado pase. Créditos externos Agy/Codex desconocidos, no cero. |

Pro+ sí fue comprobado por separado: selección explícita, reinstalación que conserva perfiles/caps/targets e identidad exacta de Opus5.5 en una prueba con herramienta. Eso no sustituye el desarrollo premium grande.

Otros compromisos pendientes: retirada automática segura de shadows y reconciliación del legado; comparación funcional completa de capacidades avanzadas; recuperación/ergonomía Git sin tanteos. `work_cleanup` y cuarentena/restauración/purga ya son producto general, pero no equivalen a retirada automática.

La restricción de un build Next.js a la vez y detener Docker antes sigue siendo **solo del harness**. Se preservan permisos, presupuestos, exclusiones de modelos y pruebas FINAL/CAS. No se lanzaron modelos ni benchmarks nuevos para redactar este inventario.

Fuentes: [campaña y revisiones](benchmark-restored-quota-2026-10-09.md), [casos y consumo](benchmark-restored-quota-2026-10-09.json), [línea base](benchmark-clients-2026-10-09.md), [capacidades](benchmark-capabilities-2026-10-09.json), [Pro+](benchmark-proplus-install-2026-10-09.json).
