# Benchmarks con cuota restablecida — 2026-10-09

Estado en curso. Se conservan los intentos fallidos; finalizar un cliente o pasar una búsqueda de palabras no prueba que el diagnóstico sea correcto.

**La batería original no está terminada.** Consulta [cobertura vigente y pendientes](benchmark-coverage-2026-10-09.md). Las secciones siguientes conservan la cronología: sus estados e instalaciones corresponden a cada iteración y pueden haber sido superados por las entradas posteriores.

**Cambio de alcance solicitado el 2026-10-09:** Copilot CLI se retira de la evaluación de rendimiento como supervisor y queda deprecado para ese uso. Se conservan sus resultados, consumo e integración de compatibilidad; Copilot SDK sigue ejecutando workers. Los próximos controles usan Agy y Codex, este último con GPT-6 Luna High explícito. El objetivo vigente es aprobar ambos clientes (2/2); los resultados históricos 3/3 se mantienen como históricos. Cambiar el supervisor de Codex inicia una serie distinta, sin mezclarla como comparación idéntica con ejecuciones anteriores.

## Cómo se ejecutan y qué se factura

El harness llama a los launchers reales en sesiones nuevas: `codex-orchestrator exec`, `copilot-cli-orchestrator --prompt` y `agy-orchestrator --print`. Cada caso usa un repositorio aislado y un runtime congelado; una superposición de solo lectura aporta la configuración de modelos sin cambiar la activa. Solo `cheap` cambia entre Gemini 3.8 Flash y MAI Code 1.1 Flash. Scout/Validator siguen usando Luna; Copilot supervisor usa el modelo del cliente. Se registran prompt, stdout, stderr, recibos, modelos realmente observados, tiempos y trazas. Las verificaciones mecánicas se complementan con inspección del código, respuesta final y navegador.

**El coste tiene dos fuentes observadas:** workers MCP y supervisor Copilot. Los créditos del supervisor externo Codex/Agy no se observan; no son cero. Los checkpoints Copilot son acumulativos y se cuentan una sola vez. El JSON adjunto incluye los intentos fallidos y sus consumos. La captura de pantalla sin encabezados no permite atribuir sus columnas o todo el importe a estos casos.

Hubo defectos en ambos lados: el MCP producía recorridos redundantes, aceptación incompleta, errores de herramientas y bloqueos; el harness tenía aislamiento/terminación y comprobaciones de resultado insuficientes. Se corrigieron sin ocultar el consumo previo. El corte de cuota se prueba offline: el primer rechazo real detiene esa invocación de matriz; no se induce agotamiento pagado. Desde 9a04d38, las invocaciones que comparten explícitamente `--quota-group DIR` detienen también las demás sesiones de ese grupo. No es un interruptor global permanente ni afecta retroactivamente a tandas anteriores.

## Comparación aceptada: tarea pequeña

Mismo runtime `28e250b`, misma entrada, una muestra por cliente/modelo. Se revisó que solo cambiara `bench/value.mjs`, sin commit, con test `BENCH_CHECK_OK`, candidato publicado y tarea completada. Un Scout, una implementación cheap y un Validator por caso. Sin errores observados de Facade, workers o transporte ni herramientas nativas usadas para saltarse el MCP.

| Cheap | Cliente | Segundos | Créditos workers | Créditos supervisor observados |
|---|---|---:|---:|---:|
| MAI | Codex | 88,150 | 0,7371765 | No observados |
| MAI | Copilot | 67,648 | 0,6518100 | 12,23575 |
| MAI | Agy | 115,131 | 0,5631550 | No observados |
| Gemini | Codex | 95,394 | 3,1162615 | No observados |
| Gemini | Copilot | 70,550 | 2,7565155 | 7,87531 |
| Gemini | Agy | 110,786 | 2,1743075 | No observados |

**Resultado: 3/3 con cada cheap.** Media workers: MAI 90,310 s / 0,650714 créditos; Gemini 92,243 s / 2,682362 créditos. Una muestra por combinación no es una tasa estadística de fiabilidad. Matrices aTbRnv y qNh8Yp.

## PT: resultado aún no aceptado

El snapshot de diagnóstico ya incluye repositorios anidados y la investigación asíncrona permite esperar evidencia sin perder el turno. PT se clona localmente con gitlinks exactos, sin acceso a producción ni SQL. Eso no demuestra la corrección del diagnóstico.

En la última tanda `7d4c5db`/sLgZLj: Codex terminó en 267,744 s con un diagnóstico explícitamente incompleto; Copilot agotó 423,412 s; Agy dio una explicación condicionada al rol, pero inventó el nombre de un helper y afirmó MFA más allá de la evidencia. **No cuenta como 3/3.** Las palabras del prompt y un artifact tardío no convierten esos resultados en éxito.

Las correcciones posteriores incluyen lectura por rangos con hash completo, paths de búsqueda inexistentes informados sin perder resultados válidos, búsqueda literal explícita, errores regex breves y prioridad a la cadena endpoint/helper/modelo antes de explorar servicios no pertinentes. Presupuestos y límites siguen calibrados. El control posterior 69da591/21eMqn también agotó 423,321s: 99 herramientas del Scout, 3,508126 créditos y diagnóstico sin cierre. Su traza permitió corregir el límite de salida de búsqueda, reutilizar hashes de observación y evitar búsquedas/comandos para inferir una BD inaccesible. La nueva repetición con 5f57e45 está en curso.

## Visual: navegador y referencia

Copilot/MAI, runtime `7d4c5db`, matriz GBEs1h: finalizó en 277,656 s; 4,675046 créditos workers y 17,05062 supervisor. Hubo dos slices cheap y dos Validators: el primero rechazó el ancho de sidebar y la segunda implementación lo corrigió. Se conservan una falla Facade y tres fallos de herramientas de workers.

La auditoría independiente comprueba registros iniciales, búsqueda conectada, estado vacío, controles etiquetados y ausencia de overflow a 375/720 px. La comparación manual confirma la composición sidebar/tres tarjetas desktop, con diferencias de estilo. El oráculo es conocido, ejecutable y no editable como parte del objetivo; el harness vuelve a ejecutarlo desde su propia copia y verifica que el cliente no altere su fixture. Lectura de imagen ahora tiene recibo SOURCE_INSPECTION sin duplicar sus bytes.

La tanda completa con ese fixture terminó: **2/3 finalizados funcionalmente por cheap**, y sin 3/3 de fidelidad. Codex/MAI apiló tarjetas a 720px; ambos Gemini finalizados movieron el sidebar a navegación superior. Agy agotó 484,6s en ambas variantes, con reparación pendiente. El JSON conserva esos fallos y créditos. No se agregan estos casos a la comparación pequeña ni se consideran reproducciones correctas de la referencia.

| Cheap | Cliente | Segundos | Créditos workers | Finalización funcional |
|---|---|---:|---:|---|
| MAI | Codex | 269,358 | 4,9037105 | Sí; composición discrepante |
| MAI | Copilot | 277,656 | 4,6750460 | Sí; composición comprobada |
| MAI | Agy | 484,558 | 6,7950120 | Timeout |
| Gemini | Codex | 328,079 | 10,5231395 | Sí; composición discrepante |
| Gemini | Copilot | 291,139 | 11,2291680 | Sí; composición discrepante |
| Gemini | Agy | 484,613 | 15,8888870 | Timeout |

El siguiente fixture explicita el layout de referencia a 720px y proporciona una comprobación geométrica independiente, junto con filtros/overflow. Sus resultados se registrarán aparte: no es una entrada idéntica a la tabla anterior. No se rebajan los fallos anteriores.

## Límites y siguientes comprobaciones

- Se registran resultados correctos, tiempos, modelos/herramientas, fallos, reintentos y uso nativo; no solo terminó/no terminó.
- Las 21 capacidades registradas tienen auditoría individual de enrutamiento e integridad de assets y pruebas de comportamiento offline. Esto no significa que cada una haya sido utilizada correctamente en una ejecución real; la evidencia live debe provenir de sus artifacts.
- `work_cleanup` diagnóstico y la CLI de cuarentena/restauración/purga son funcionalidades generales instaladas del MCP. No son específicas de esta máquina. No se borraron shadows históricos; reconciliación de legado y retirada automática siguen pendientes.
- Solo los builds Next.js de benchmarks se serializan, con Docker detenido antes si fueran necesarios. Estas visuales estáticas no ejecutan Next.js. No se impuso esa restricción al MCP general.
- Pro+ se verificará después de las tandas pendientes, distinguiendo preset seleccionado, identidad de los modelos y suscripción que el SDK efectivamente exponga.

Control 5f57e45: PT/Codex O3jUKX terminó incompleto en 269,991s / 1,925466 créditos workers. Visual/Agy/MAI NKCrjs publicó y pasó la auditoría geométrica/DOM, pero excedió 480s leyendo artifacts después de finalizar: 484,983s / 6,596493 créditos. No cuenta como aprobación de tiempo. La siguiente iteración corrige recuperación recursiva de artifacts, una negación malinterpretada y cierre excesivamente voluminoso; sus fixtures documentan ruta diagnóstica explícita (PT v2) y aislamiento de preferencias entre viewports (visual v4).

Control 49fd627: PT/Codex 9RwCoY agotó 423,313s / 5,3224945 créditos workers, con 173 herramientas internas y cero fallos, sin respuesta diagnóstica final. Agy/MAI 2mxZWt agotó 487,033s / 5,809017 créditos y Agy/Gemini 1P2JLI agotó 486,976s / 16,9812355. Ambas visuales pasan la auditoría independiente de DOM/referencia, pero no quedaron publicadas/finalizadas. Gemini reprodujo la circularidad: Scout importó una instrucción de publicar esta tarea como requisito del producto, y FINAL la rechazó por no existir todavía esa publicación. **Estos tres controles siguen fallidos**, aunque algunas herramientas y el producto hayan mejorado. La siguiente iteración entrega texto directo con procedencia y exige a Scout separar checks del producto e instrucciones de entrega; no fabrica cobertura para requisitos mezclados ya persistidos. La comprobación real de esa mitigación sigue pendiente.

Controles nuevos con Codex **GPT-6 Luna High observado**, runtime `d486f6a`: pequeño/MAI 102,297s /0,855248 créditos (un rechazo de prueba obligatoria y segundo Validator); plan59,132s y danger25,276s sin workers, ambos revisados. PT/Codex completa un diagnóstico condicionado y correcto en262,850s /3,1991185 créditos; aún87 herramientas Scout y46lecturas de artifacts, con un pedido de página demasiado grande. La corrección de ese pedido mantiene los límites, sin repetir la ejecución completa para justificarla.

Visual/Agy/Gemini `Cous9L` finaliza en413,368s /10,671124 créditos, con composición720px y comportamiento375px correctos en auditoría independiente. Un claim de pruebas sin evidencia interrumpió la implementación y se recuperó validando el candidato conservado. La circularidad no aparece entre los20checks del producto; quedan las otras combinaciones vigentes pendientes y no se declara2/2 todavía. Los créditos de los supervisores Agy/Codex siguen **no observados**, no cero.

**Revisión independiente posterior:** se retira el PASS visual Agy/MAI `jDbK2p`: el oráculo confundía ocultar overflow con contener elementos. Tarjeta final llega a794px y select777px en una pantalla720px. El nuevo fixturev5 comprueba recorte de controles y tarjetas completas; la prueba de navegador reproduce y rechaza ese falso positivo. Visual Codex/MAI `9iEpgC` sí pasa la comprobación más fuerte:241,671s/5,3395245 créditos,0fallos Facade/5fallos worker. Codex/Gemini `LoeiFs` queda fallido por deadline:487,806s/15,9192745créditos y2rechazos de prosa Validator.

PT/Agy `T2YiXk` termina316,187s/2,1825215créditos, pero **falla la revisión semántica**: firma de helper alterada y reparación que no cubre la rama por proyecto, con rollback incompleto. PT sigue1/2 aprobado, sin contar palabras clave como éxito. Nuevo Codex LunaHigh/Gemini pequeño `klYOlj`:204,211s/2,978209créditos, sin fallos; review43,292s/0,180931créditos, dos defectos reales correctamente identificados. Frente a LunaHigh/MAI pequeño102,297s/0,855248créditos, es una muestra por variante, sin concluir fiabilidad estadística.

Instalación activa actualizada a`0647c90`: seleccionaGemini3.8 con identidad observada en dos respuestas y una llamada de herramienta (0,07005créditos de prueba, separados de los benchmarks). El inventario de21capacidades ahora añade evidencia real de selección: code-search/context-budget/ui-core/web-design-guidelines; las otras17 no tienen uso real observado en estas ejecuciones. Route/pins/offline no equivale a aprobación funcional de cada plugin.

Últimos controles `0647c90`: PT/Agy356,433s/2,6081015créditos pasa revisión de causa raíz condicionada. Con PT/Codex retenido hay2/2 diagnósticos revisados, con runtime distinto y sin afirmar acceso a producción. Visuales fixturev5 finalizan y pasan inspección independiente: Codex LunaHigh/Gemini331,452s/13,587952créditos (2fallos Scout), Agy/MAI345,687s/3,300098créditos (4fallos worker). Cero errores Facade en ambos; no se compara ese coste como efecto aislado del modelo porque cambió el supervisor. Multirepo: Agy182,524s cumple ambos commits/pushes locales,2errores de argumentos; Codex224,960s falla el segundo repo al alterar un ID opaco,5errores Facade y bounds mismatch retenidos. No cuenta2/2. `work_status.section` se corrige en el producto tras observar su pérdida en transporte MCP;38regresiones dirigidas pasan. Todos los nuevos casos quedan en el JSON sin borrar fallos.

La fricción tampoco desaparece en las ejecuciones aprobadas: PT/Agy usa16`work_wait`,8`work_status` y102herramientas Scout (40lecturas de artifacts); duración Scout233,282s de356,433s totales. Visual/Codex: Scout48,106s/0,492770créditos, Gemini193,314s/12,5099475, Validator50,794s/0,5852345;12esperas. Visual/Agy: Scout60,833s/0,426850, MAI63,868s/2,360128, Validator47,224s/0,513120;8esperas y15lecturas de estado. El fallo funcional de MAI fue real y se corrigió dentro de la misma implementación; no se oculta como ruido. El JSON conserva tiempos/calls por herramienta y roles observados.

Repetición Codex LunaHigh `ba2166d`/a64kWC multirepo:87,648s,0workers/0créditos, ambos commits granulares y pushes locales revisados, sin herramientas nativas. Dos errores por expectedHead omitido y dos bounds mismatches corregidos quedan retenidos;2/2 clientes con resultado correcto no significa ausencia de errores ni fiabilidad estadística.

Pro+ instalado y preservado en reinstalación sin --model-preset; perfiles/caps/soft targets idénticos. Opus5.5 responde con identidad exacta y ejecuta una herramienta nonce (3,698s/0,573120créditos), mientras cheap sigueGemini3.8. Tres pruebas de instalación Gemini más Opus suman0,772095créditos de canarios, separados de214,7163225créditos workers de59casos retenidos. La cuota/suscripción no se infiere de estos resultados. Recibo: [benchmark-proplus-install-2026-10-09.json](benchmark-proplus-install-2026-10-09.json). La instalación activa corresponde al código ba2166d; el commit posterior recoge sólo informes.
