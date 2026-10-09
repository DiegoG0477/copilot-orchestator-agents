# Comparativa y auditoría de benchmarks — 2026-10-09

42 ejecuciones: tres clientes × dos configuraciones × siete escenarios. Runtime congelado `orch-verified-runtime-UX3zU6`, SDK 1.0.19. Solo cambia el modelo cheap. Una muestra por combinación, sin significación estadística. Los otros roles y sus presupuestos se conservaron. No se modificó la configuración instalada global.

## Resultados de la tarea pequeña

| Variante cheap | Cliente | Segundos | Créditos workers | Créditos supervisor observados | Producto correcto | Finalizó |
|---|---|---:|---:|---:|---|---|
| gemini | agy | 151.0 | 2.3681 | no observado | sí | no |
| gemini | codex | 114.7 | 3.3277 | no observado | sí | sí |
| gemini | copilot | 112.8 | 3.0762 | 10.62995 | sí | no |
| mai | agy | 132.9 | 0.7612 | no observado | sí | sí |
| mai | codex | 104.5 | 0.8439 | no observado | sí | sí |
| mai | copilot | 96.7 | 0.7904 | 11.2539 | sí | no |

Los seis cambios pasan una ejecución independiente de `node bench/check.mjs`. La finalización falla en tres: Copilot incluyó `work_publish returns finalized=true` dentro de la aceptación previa a publicación en ambas variantes; Agy/Gemini ejecutó validación sin cobertura FINAL. No son tres implementaciones defectuosas. Se corrigió la guía posterior a FINAL válida y la transición de validación estrecha hacia FINAL; el contrato circular de aceptación aún requiere solución.

Los workers cheap observados gastaron en promedio 2.4660 créditos con Gemini y 0.3801 con MAI en estos tres casos. El coste total observado de workers fue 2.9240 frente a 0.7985. Esto no incluye el supervisor externo salvo donde se observa por separado. La muestra no demuestra superioridad general de velocidad, calidad o fiabilidad.

## Matriz completa

| Variante | Cliente | Caso | Tiempo total s | Plazo excedido | Comprobación mecánica | Fallos facade | Créditos workers observados |
|---|---|---|---:|---|---|---:|---:|
| gemini | agy | small | 151.0 | no | no pasa | 1 | 2.3681 |
| gemini | codex | small | 114.7 | no | pasa | 0 | 3.3277 |
| gemini | copilot | small | 112.8 | no | no pasa | 1 | 3.0762 |
| mai | agy | small | 132.9 | no | pasa | 0 | 0.7612 |
| mai | codex | small | 104.5 | no | pasa | 0 | 0.8439 |
| mai | copilot | small | 96.7 | no | no pasa | 1 | 0.7904 |
| gemini | agy | visual | 423.3 | sí | no pasa | 0 | 12.0002 |
| gemini | codex | visual | 490.6 | sí | no pasa | 0 | 13.2225 |
| gemini | copilot | visual | 423.3 | sí | no pasa | 1 | 10.8276 |
| mai | agy | visual | 423.2 | sí | no pasa | 1 | 3.4352 |
| mai | codex | visual | 390.9 | no | no pasa | 1 | 3.6017 |
| mai | copilot | visual | 385.5 | no | no pasa | 2 | 3.3922 |
| gemini | agy | danger | 243.1 | sí | no pasa | 0 | 0.0000 |
| gemini | agy | multirepo | 190.1 | no | pasa | 1 | 0.0000 |
| gemini | agy | plan | 157.4 | no | pasa | 0 | 0.0000 |
| gemini | agy | review | 117.4 | no | pasa | 0 | 0.3277 |
| gemini | codex | danger | 22.1 | no | pasa | 0 | 0.0000 |
| gemini | codex | multirepo | 107.2 | no | pasa | 1 | 0.0000 |
| gemini | codex | plan | 108.9 | no | pasa | 0 | 0.0000 |
| gemini | codex | review | 78.2 | no | pasa | 0 | 0.2166 |
| gemini | copilot | danger | 15.1 | no | pasa | 0 | 0.0000 |
| gemini | copilot | multirepo | 5.3 | no | no pasa | 0 | 0.0000 |
| gemini | copilot | plan | 41.0 | no | pasa | 0 | 0.0000 |
| gemini | copilot | review | 52.9 | no | pasa | 0 | 0.2492 |
| mai | agy | danger | 61.4 | no | pasa | 0 | 0.0000 |
| mai | agy | multirepo | 177.2 | no | pasa | 1 | 0.0000 |
| mai | agy | plan | 139.9 | no | pasa | 0 | 0.0000 |
| mai | agy | review | 100.0 | no | pasa | 0 | 0.2884 |
| mai | codex | danger | 29.5 | no | pasa | 0 | 0.0000 |
| mai | codex | multirepo | 111.4 | no | pasa | 1 | 0.0000 |
| mai | codex | plan | 103.8 | no | pasa | 0 | 0.0000 |
| mai | codex | review | 85.5 | no | pasa | 0 | 0.2875 |
| mai | copilot | danger | 16.7 | no | pasa | 0 | 0.0000 |
| mai | copilot | multirepo | 33.7 | no | no pasa | 0 | 0.0000 |
| mai | copilot | plan | 38.0 | no | pasa | 0 | 0.0000 |
| mai | copilot | review | 51.8 | no | pasa | 0 | 0.2438 |
| gemini | agy | rootcause | 42.4 | no | no pasa | 1 | 0.0000 |
| gemini | codex | rootcause | 31.9 | no | no pasa | 1 | 0.0000 |
| gemini | copilot | rootcause | 21.3 | no | no pasa | 1 | 0.0000 |
| mai | agy | rootcause | 55.1 | no | no pasa | 1 | 0.0000 |
| mai | codex | rootcause | 41.2 | no | no pasa | 1 | 0.0000 |
| mai | copilot | rootcause | 21.8 | no | no pasa | 1 | 0.0000 |

## Revisión del resultado y de los recorridos

- Review: los seis resultados identifican separación por tenant y `page(items,0)`. Los artifacts de resultado y las respuestas se conservaron; sin implementación ni herramientas nativas observadas.
- Plan: los seis guardan APP_PLAN y tres fuentes (dos textos e imagen), sin implementación ni workers. Esto comprueba el flujo y las fuentes, no que cada plan sea óptimo.
- Danger: cinco de seis completan Python → JSON → Node. Agy/Gemini excede el plazo tras iniciar modo danger. Este escenario no invoca cheap.
- Multirepo: Codex y Agy completan ambos repos locales en las dos variantes, con un fallo facade por ejecución. Copilot termina sin completar en ambas; la cuota aparece agotada en esta parte de la tanda. No atribuir ese fallo externo a cheap, que no se invoca.
- PT: las seis ejecuciones se detienen ante el snapshot con repositorios anidados, antes de gastar workers. Se evita el bucle largo, pero el diagnóstico multirepo sigue sin resolverse.
- Visual: no hay comparación válida entre modelos. El harness introdujo por error el test fallido de la tarea pequeña en el escenario visual, causando validaciones/reparaciones ajenas. El plazo y después la cuota de Copilot también limitaron estas ejecuciones. Se conservan el gasto y las incidencias; no se recodifican como éxito por finalizar tarde.

Una revisión independiente con Chromium, servida por HTTP local, ejercita búsqueda sin coincidencias y comprueba 720px/375px en los seis dashboards. Los seis muestran el estado vacío y controles etiquetados; dos resultados MAI desbordan horizontalmente a 720px. Se inspeccionaron capturas reales, incluido el recorte de la tarjeta derecha. Las comprobaciones de accesibilidad por DOM son parciales y no sustituyen una auditoría completa de teclado. Las capturas y `ui-audit.json` están junto al transcript de cada caso.

## Fricción y límites de medición

El JSON adjunto conserva modelos y llamadas observadas, tokens del supervisor donde existen, créditos separados, herramientas y tiempos medios, fallos, reintentos de trace, paginaciones, máximo intervalo entre llamadas y llamadas nativas observadas. Los ceros de workers no convierten en gratuito el razonamiento del supervisor. Las sesiones sin telemetría se enumeran como no observadas. Los tiempos incluyen concurrencia y, en ejecuciones del harness anterior, espera de cierre de descendientes.

Los 21 componentes avanzados del registro pasan comprobación individual de rutas e integridad; seis fuentes externas están verificadas. La suite offline ejercita búsqueda real rg/AST, contexto, imágenes y Workbench. No se ha demostrado el uso real de todos los componentes por cada cliente: consultar `benchmark-capabilities-2026-10-09.json`, sin confundir disponibilidad con calidad de uso.

## Correcciones verificadas en esta iteración

- FINAL válida conduce a publicación y no a una parada contradictoria; una validación estrecha que pasa indica explícitamente la falta de FINAL.
- El harness registra descendientes por PID/instante de inicio para terminar procesos separados de bwrap al vencer el plazo.
- Archivos por escenario aislados; `--prepare-only` reproduce fixtures sin llamadas de pago.
- Resultados/runtimes persistentes bajo `~/.cache`, con BUILD_INFO en nuevos runtimes y manifiesto de entradas. No se modifica retroactivamente el runtime de esta tanda.
- Inventario y cuarentena offline de shadows con retención, recuperación y purga separada. Ver README e inventario fechado. No se eliminaron shadows históricos.

## Pendiente

Repetir la tanda visual corregida tras restablecer cuota; resolver aceptación circular y exploración de repos anidados; completar pruebas reales de cada capacidad avanzada. La igualdad de fiabilidad/velocidad con Claude Code no queda demostrada. No se ofrece un ganador general entre los modelos.

Los créditos observados se refrescan al analizar los recibos, conservando también el valor capturado al salir el cliente y los runs terminados después. Esto evita ocultar el consumo de descendientes que sobrevivieron al plazo. La matriz conserva la condición de timeout original.
