# Benchmarks de pendientes — evidencia y límites

La revisión evalúa **resultado, tiempo, consumo, fricción y cumplimiento**. Una respuesta final o un `ok=true` del harness no certifica por sí sola el comportamiento. Los informes originales se conservan, incluidos falsos positivos y deadlines. La evidencia detallada está en [el ledger JSON](benchmark-pending-closure-2026-10-10.json), con tiempos de herramientas, modelos observados, tokens, errores, pausas, recuperaciones y auditorías independientes.

Solo Agy y Codex son supervisores bajo evaluación; Codex usa GPT 6 Luna con esfuerzo High, cuya identidad se contrasta con el runtime. Copilot CLI queda deprecado como supervisor; sus workers SDK siguen siendo necesarios. Los créditos y tokens del supervisor se separan de los workers. Cuando el cliente no los expone, figuran como desconocidos, nunca como cero. No se suman créditos de un mismo worker varias veces por sus capacidades seleccionadas.

## Alcance de las seis áreas pendientes

| Área | Evidencia funcional | Resultado y límite |
|---|---|---|
| Review grande | Cambio real de 22 archivos de expediente; diffs PT-auth/gateway de 32/31 archivos; lectura de consumidores y reproducción independiente | Hallazgos comprobados contra fuente. El deadline del review Agy permanece fallido como entrega, aunque el Scout terminó y su informe es recuperable. No se deduce prevalencia en producción. |
| Plan diverso |24 requisitos,26 fuentes: Markdown, imagen, JSON, SQL, CSV, YAML, runbook, historial y decisiones; DAG y trazabilidad auditados | Ambos planes completos; refinamiento Agy conserva requisitos/fuentes/autoridad y mantiene implementación desautorizada. No usa el Planner natural como sustituto de orch-plan. |
| Imagen e integración | Imagen leída realmente; geometría 720 px, adaptación 375 px, filtros, empty state, aislamiento de tenant, TypeScript y SSR | Se detectaron defectos que los primeros oráculos no cubrían. StrictMode exige ahora que **todas** las escrituras conserven preferencias; no basta el DOM final. Cierres guiados y resultados iniciales se contabilizan por separado. |
| PT y multirepo | OTP/enrollment/challenge, correo y retest/atribución; AST aislado del validador real;8 repos anidados permanecen intactos | Solo lectura en PT: no conexión al VPS ni cambios de SQL, usuarios, correo u OTP. Git real en dos repos sintéticos con remotos bare locales: pull ff-only, hunks, amend, reset-soft, recomposición y push; staging ajeno preservado. |
|21 capacidades | Tabla por ID en el ledger, vinculada a outputs, checks y recibos | **21/21 con evidencia funcional acotada.** Activar una capacidad o entregar instrucciones no demuestra su aplicación ni un beneficio causal. El falso perfil de estilo se invalida; h4bF3r demuestra un escaneo respaldado por cinco fuentes y su aplicación/reuso en dos tareas publicadas. |
| Comparativa y consumo | Familias diversas: transformación, política/validación compartida, estado SQLite, reparación de driver, referencia visual, persistencia/SSR | Frontera provisional por capacidades e invariantes, no lenguaje, framework o tamaño del prompt. No se presenta un porcentaje de confiabilidad universal. |

## Tiempo, errores y consumo retenidos

El ledger conserva **62 reportes originales**, 8 recuperaciones aparte, 6 ensayos Workbench y el refinamiento de plan. Solo esos 62 reportes iniciales suman **1291 llamadas de fachada, 53 fallos y 251,768 cr observados de workers**. Incluyen fallos, intentos inválidos y tareas sin cheap; esta suma no es el gasto histórico global ni incluye los supervisores. Los créditos externos de Agy/Codex no están disponibles en esos 62 casos; sus tokens observados están separados en cada registro.

| Escenario | Codex: segundos / cr workers / fallos fachada | Agy: segundos / cr workers / fallos fachada |
|---|---:|---:|
| Review real de 22 archivos |226,6 /2,387 /1 |603,3 /3,393 /1; deadline de entrega |
| Plan diverso válido |107,4 /0 /0 |581,2 /0 /0; repetición después de un deadline inicial |
| Diagnóstico PT correo |219,2 /1,958 /1 |266,9 /2,398 /0 |
| Review PT auth/gateway |369,0 /4,392 /0 |460,2 /6,580 /0 |
| Git granular en dos repos |83,0 /0 /2 |320,5 /0 /1 |
| Arquitecturas brainstorming |110,8 /0,408 /0 |123,2 /0,385 /0 |

Los 0 cr de plan/Git corresponden a ausencia de workers, no a gratuidad del supervisor. El ledger mantiene tiempos medios/máximos por tool/action, consultas de esquema, reintentos, sondeos, paginación y máximas pausas entre llamadas **del escenario original**. Las recuperaciones posteriores quedan fuera de esas pausas; no se atribuye al agente un intervalo de horas entre sesiones distintas.

| Modelo worker observado, roles mezclados | Runs | Llamadas modelo | Tools | Cr totales | Cr medios por run |
|---|---:|---:|---:|---:|---:|
| GPT 6 Luna |71 |526 |1634 |58,722 |0,827 |
| MAI Code 1.1 Flash |24 |220 |308 |36,206 |1,509 |
| Gemini 3.8 Flash |21 |261 |327 |156,840 |7,469 |

Estos promedios mezclan tareas y roles distintos; **no justifican por sí mismos** seleccionar un modelo. La comparación útil exige el mismo caso, calidad independiente equivalente y límites del protocolo. Créditos de Advisor son desconocidos y sus tokens/duración se conservan en la auditoría de consulta, sin sumarlos a workers.

## Resultado frente a coste de los dos modelos cheap

Estos promedios corresponden al **workflow de workers original**, incluyendo Validator cuando existió. No incluyen supervisor ni recuperaciones posteriores. Tiempo en segundos de la ejecución original; comparar costes solo cuando la calidad comprobada es equivalente.

| Familia / cohorte | MAI: calidad independiente | Gemini: calidad independiente | Créditos medios MAI / Gemini | Tiempo medio MAI / Gemini |
|---|---|---|---:|---:|
| Tarea pequeña —benchmark-boundaries |2/2 |2/2 |0,616 /2,893 |104,4 /102,5 |
| Transformación JSON exacta —cheap-selection |2/2 |2/2 |0,818 /3,023 |118,7 /124,9 |
| Política compartida y 10 k filas —0GHZYj |2/2 |2/2 |1,813 /7,263 |162,8 /246,1 |
| Estado SQLite inicial —CyTXhj |1/2 al añadir el caso de OverflowError |2/2 |2,218 /5,488 |131,3 /169,7 |
| Reparación del binding SQLite —CDhXT3 |2/2 código correcto;0/2 cierres iniciales |2/2 código correcto;2/2 cierres iniciales |1,327 /5,707 |113,0 /166,2 |
| Imagen uniforme —benchmark-uniform |0/2 layout completo dentro del plazo |2/2 layout; defecto SSR posterior en ambos |7,622–9,716 /16,170–18,904 |937,8–939,3 /645,3–664,7 |
| Reparación focal de preferencias —09Plik/EoEuOU |2/2 conservan todas las escrituras |Ambas primeras reparaciones sobreescriben temporalmente; recuperación guiada 2/2 cerrada y auditada |No promediar revisiones distintas |No atribuir latencia de protocolo al modelo |

En CDhXT3, un cierre MAI omitió Git/hipótesis y otro tropezó con la prosa del Validator Luna: ambos se recuperaron por separado, conservando el candidato. El segundo ejecutó un `git status` adicional: entrega funcional cerrada, pero comprobación estricta de número de comandos fallida. Los primeros resultados no se reemplazan por los recuperados.

`wOOczJ`, `uN4qsj/codex` y `odJzEO/codex` incluyen intentos en los que cheap nunca se ejecutó. No se atribuyen sus costes, plazos o bloqueos a MAI/Gemini. La primera ejecución de repo-style (`7EURUO`) pasaba sus dos funciones, pero persistió una negativa sin leer fuentes: es un falso positivo funcional del harness, con coste registrado.

## Cierres finales comprobados

Los dos candidatos Gemini corregidos pasan una auditoría independiente de SSR/StrictMode: HTML inicial válido, ningún error de hidratación, filtros restaurados y **cada escritura** de Storage conserva `completed/Beta`. Codex cerró con un Validator rojo, una implementación Gemini y un FINAL: **461,1 s,9,771 cr de workers,20 llamadas de fachada,0 errores de contrato**. El único fallo de herramienta es el checker rojo esperado. Agy conservó su implementación y FINAL ya vigentes; una recuperación exclusiva de publicación tardó **53,1 s sin nuevos modelos**. Su ejecución original de 516,5 s y 13,115 cr permanece separada, incluido el deadline. No se fusionan estos ensayos guiados con la comparativa inicial.

En repo-style, Agy completó dos tareas en **261,7 s con 1,743 cr**: un escaneo Luna de 16,1 s/0,137 cr, dos implementaciones MAI y dos Validators. Cinco recibos de fuente con hashes respaldan el perfil; ambos workers aplican exactamente la misma identidad. El segundo objetivo reutiliza el perfil sin un nuevo escaneo. La convención se comprueba en el código y con un checker: nombres, helpers compartidos, resultados y preservación de inputs. Hubo **un error de contrato** en una lectura de artefacto, corregido; cero fallos de herramientas de workers.

El análisis distingue ahora **todas las llamadas del escenario** de las del último límite de trabajo. Repo-style tiene 22 llamadas/1 error en total; la última ventana mostraba 8/0. Confundir ambas habría ocultado un error. Una regresión verifica la agregación entre objetivos y evita contar llamadas de tareas distintas como reintentos.

## Las 21 capacidades: comportamiento comprobado

| Capacidad | Prueba funcional y evidencia |
|---|---|
| code-search | Consultas reales rg/AST/Git y rutas PT contrastadas; ADaYGv y regresiones de búsqueda. |
| context-budget | Observaciones enmascaradas recuperables con contenido/secciones originales; regresión de masked-sections. No se certifica compresión espontánea en todos los escenarios. |
| debug-pack | Checks rojos, Git e hipótesis con autoridad y orden verificables;0GHZYj/CDhXT3 y auditoría TDD. |
| skill-workbench | Seis sesiones 3 WITH/3 WITHOUT, caso idéntico y evaluación nativa; BFFUJS. Sin beneficio: promoción denegada. |
| brainstorming | Dos arquitecturas con límites de durabilidad y pruebas de crash/replay/tenant; E8Yp1v. |
| design-profile | Paleta del DESIGN.md real aplicada y comprobada en DOM; T6z9Vl. |
| theme-factory | Paleta forest observable, controles y viewports correctos; T6z9Vl. |
| frontend-quality | Filtros, empty state, labels y clipping en navegador; SK8gGd/xMmzI2. |
| taste | Salida inspeccionada en navegador y controles correctos; SK8gGd/z1fIbu. Calidad subjetiva variable. |
| gpt-taste | Controles y adaptación funcional comprobados; SK8gGd/wMAqYV. Se conserva observación cosmética móvil. |
| image-to-code | Imagen recibida/leída y geometría contrastada a 720/375 px; benchmark-uniform y 09Plik. |
| repo-style | Perfil fuente con cinco recibos, dos implementaciones y reuso sin escaneo; h4bF3r. |
| dry | Oráculo de validación compartida evolutiva antes de I/O;0GHZYj. |
| functional | Inputs congelados, filtros puros y excepción original conservada;0GHZYj/CyTXhj/CDhXT3. |
| performance |10000 filas correctas con una única carga de repositorio;0GHZYj. |
| security-owasp | Tenant equivocado excluido, entradas inválidas antes de I/O, SQL parametrizado;0GHZYj/CyTXhj. No certificación OWASP general. |
| solid | Dependencia inyectada, éxito/fallo y excepción original;0GHZYj. |
| tdd | Mismo checker rojo antes de edición y verde después, hashes/observaciones del runtime;4/4 en 0GHZYj. |
| ui-core | Composición, filtros, labels/focus y contención en 375/720 px;09Plik/SK8gGd/T6z9Vl. |
| react-best-practices | SSR, hidratación y todas las escrituras de preferencias; auditorías 09Plik/EoEuOU/uN4qsj/TKWrOo. |
| web-design-guidelines | Labels, foco, empty state y viewports reales; SK8gGd/T6z9Vl. No auditoría WCAG integral. |

La tabla demuestra comportamiento dentro de cada alcance. No prueba que cada overlay cause una mejora de calidad o coste; comparten workers y oráculos. Los 21 registros incluyen esta limitación explícitamente.

## Frontera aplicable al MCP

- **mechanical:** transformación exacta ya prescrita, con alcance y oráculo claros. No se demostró que cambiar de cheap MAI a mechanical aporte un ahorro adicional.
- **cheap/bounded:** modelo configurable recomendado cuando una familia comparable mostró calidad equivalente y menor coste. MAI ganó esa comparación en la tarea pequeña y en política compartida. Una reparación localizada con un checker preciso puede ser distinta de implementar inicialmente una máquina de estados con errores todavía desconocidos.
- **cheap/coupled:** modelo configurable recomendado cuando la evidencia muestra una ventaja en las restricciones acopladas concretas. Gemini aventajó a MAI en la composición visual uniforme y la primera implementación SQLite; ello no certifica toda aplicación React, todo código web ni todo trabajo multirepo.
- **configured:** mantener el modelo configurado cuando no hay evidencia diferenciadora. La analogía se identifica como tal y necesita checks específicos. La hidratación es un contraejemplo a «Gemini siempre mejora constraints acopladas».

Son variantes agnósticas del modelo, **sin aliases mai/gemini ni capa de compatibilidad**. El supervisor elige la primera lane mediante `cheapVariant` y una razón explícita. El runtime verifica mapping/identidad/disponibilidad y conserva la decisión en la lane; no migra modelos automáticamente ni incrementa presupuesto. Rotar una baraja no transfiere automáticamente los resultados anteriores al modelo nuevo. La política visible enumera las dimensiones, evidencias, confianza y límites.

## Fricción que un contador de tareas terminadas ocultaría

- Agy tarda frecuentemente mucho más entre llamadas que dentro de la herramienta: en el plan diverso hubo una pausa de 180232 ms y lecturas/importaciones repetidas. El plan correcto no demuestra eficiencia equivalente a Codex.
- En multirepo, Codex terminó en 83 s y Agy en 320 s, ambos con 0 workers. Se conservan 2 y 1 fallos de fachada, respectivamente, y los tanteos de Agy; Git correcto no los convierte en un recorrido sin fricción.
- La paginación de observaciones enmascaradas devolvía una sección incorrecta; se corrigió sin inventar aliases. Los límites grandes se clampan y la reparación anuncia la sección exacta. Las lecturas históricas no vuelven a disparar un circuito de infraestructura.
- Los guards de cumplimiento, de hipótesis/Git y de identidad de fuente se conservan. Se corrigieron contratos de reporting y declaraciones de checks; no se certifica una suite completa con el recibo de un checker aislado.
- Un Validator rojo no debe decir que se justifica inspeccionar/reparar y simultáneamente emitir `stop_task`. Se aclara la ruta de investigación localizada sin inventar causa ni eludir decisiones reales.
- El contrato de `CORRELATED` exige 2 observaciones en la misma claim. Esa condición ahora se comunica explícitamente; se conserva el rechazo si la reparación de formato cambia hechos/evidencia.
- Un workspace copiado con espacios se rechaza antes de cualquier acceso a estado, sin normalizar silenciosamente la autoridad ni crear rutas relativas en la instalación.
- El profiler es un worker SDK delegado, no el supervisor. Se requiere perfil canónico y lecturas reales de fuente; negativas y perfiles ajenos no se aplican. Los escaneos fallidos mantienen su consumo observado y la sesión se desconecta.

Los 6 ensayos Skill Workbench (3 WITH/3 WITHOUT) usaron el mismo caso y todos pasaron. WITH aumentó los créditos de implementación 4,41% y la latencia 73,26%, sin mejorar calidad. El runtime denegó promoción automática por ausencia de beneficio. Es evidencia de que la comparación y su gate funcionan, no de que esa skill sea útil.

## Instalación y catálogo SDK

La verificación de instalación detectó otra regresión: una consulta SDK que omitía Gemini eliminaba `coupled` y su prueba anterior. Los backups sitúan la pérdida antes de esta última instalación; la hora exacta del incidente es desconocida. Se corrigió la política: **omisión no equivale a denegación**. Si una actualización perdería un modelo previamente configurado por esa omisión, aborta la escritura del archivo con `MODEL_CATALOG_OMISSION`; no agrega disponibilidad ficticia ni ejecuta pruebas pagadas automáticamente. Denegaciones explícitas y exclusiones siguen siendo autoritativas.

Una comprobación breve y explícita en un SDK separado verificó Gemini 3.8: identidad exacta en ambas respuestas, un echo tool y nonce correcto, **10,6s/0,0654cr**. Pro+ y `bounded=MAI`/`coupled=Gemini` quedaron configurados. La reinstalación ordinaria posterior reprodujo la omisión y se detuvo preservando el archivo **byte por byte**. Para actualizar frente a un catálogo incompleto, se usa `./install.sh --non-interactive --probe-models`; la prueba es explícita y se factura por separado. No se convierte una prueba histórica en disponibilidad actual ni se introducen aliases. La instalación final usa esa ruta: segundo probe 6,9 s/0,0723 cr; ambos probes suman 0,1377 cr, separados de benchmarks. Runtime 54b8355 limpio, doctor offline y stdio de supervisor pasan: 16 tools públicas, 21 capacidades, ambas variantes disponibles. Los hashes de entradas de compilación fuente/instalado coinciden; una revisión posterior solo documental no cambia el código instalado. El runtime conserva el límite sourceMetadataOnly/loadedBytesAttested=false.

## Límites operativos

Las comparaciones tienen pocas repeticiones y familias concretas. Las recuperaciones no cuentan como muestras independientes de desarrollo inicial. Un dato ausente permanece desconocido. Los créditos observados del MCP no representan el gasto total del supervisor externo.

No se hicieron builds de Next.js en esta continuación. La serialización de esas builds y la parada previa de Docker pertenecen al harness de benchmarks; no restringen el MCP general. No se modificaron repos productivos ni se eliminaron shadows históricos.

Existe un cierre histórico MAI de hidratación con worker marcado running sin recibo terminal verificable. No se falsifica su finalización ni se mata software de escritorio para satisfacer el mantenimiento. Ese límite de mantenimiento se distingue de los candidatos posteriores comprobados. La retirada automática del legado de shadows no queda certificada por estos benchmarks; `work_cleanup`/cuarentena/purga son funciones generales del MCP/CLI, no una característica de esta máquina.
