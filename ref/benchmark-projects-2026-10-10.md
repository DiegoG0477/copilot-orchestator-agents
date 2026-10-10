# Integración real, planes y review — corte posterior a 92947d5

Estado: incompleto. Diez casos nuevos, SDK1.0.19, Pro+, Agy1.3.1 y Codex0.161.0/GPT6LunaHigh. [Recibos y métricas](benchmark-projects-2026-10-10.json).

| Caso | Codex | Agy |
|---|---|---|
| Recursos de capacidades | 25.0s, sin workers; respuesta fundada | 75.5s, sin workers; respuesta fundada |
| Plan 12 documentos + imagen | 77.1s, fuentes y requisitos verificados | 373.3s, fuentes y requisitos verificados; dos reparaciones de contrato |
| Review proyecto real | 77.1s, 0.225328 créditos; bloqueo declarado | 341.2s, 0.253374 créditos; tres bugs hallados, inspección incompleta |
| React/Next MAI | 541.1s, 5.750343 créditos; checks y finalización pasan | 720.1s límite, 5.766449 créditos; layout 720px falla |
| React/Next Gemini | 720.0s límite, 16.185750 créditos; checks y tarea completada, cliente sin cierre limpio | 720.0s límite, 19.347540 créditos; checks pasan, tarea no finalizada |

Los tiempos son clientDurationMs: excluyen comprobaciones independientes posteriores. Los timers de la cohorte tenían verificadores síncronos que podían retrasar al otro cliente; no se demuestra que esa sea la causa de un timeout concreto. Se sustituyen por verificadores asíncronos antes de repetir. La anotación del helper del oráculo TypeScript infería string y penalizaba una firma válida con status estricto: ese fallo de MAI/Agy es del harness; su fallo visual es real. El comprobador de composición ahora distingue tarjetas de botones de filtro.

Ambos cheap recibieron la imagen en Scout e implementación. Ambos usaron tres archivos nuevos, sin modificar oráculos ni fuentes del proyecto original. No se observaron herramientas nativas del supervisor fuera del MCP. MAI implementation consumió 4.007952/4.063836 créditos, 18 llamadas y 169.4/178.8s; Gemini 18.204345/14.522550 créditos, 22/16 llamadas y 344.1/335.3s. Los totales incluyen Scout, Validator y reparaciones; no son precios por token ni una garantía futura. Los supervisores externos no tienen créditos observados, no cero.

Problemas de producto: Scout pidió section=result en SEARCH_RESULT con matches, tres fallos de contrato fueron clasificados infraestructura y dispararon circuito. Agy continuó consultando Git tras el bloqueo y su aprobación automática de review se retira. Se conserva el límite de circuito y se añade reparación exacta de sección; páginas inválidas ya no contaminan el contador de infraestructura. Handles de plan inventados reciben las fuentes reales y clasificación de contrato. Agy no disparó APP_PLAN_SOURCES_UNREAD en esta repetición: entregó rangos continuos; el guard está probado offline, no se atribuye un bloqueo vivo que no existió.

Un Validator intentó el runner Node directo para imports TS sin extensión, falló y luego pasó con tsx. La certificación conserva el fallo por comando: no se borra por un proceso diferente exitoso. Se publican los recibos/argv exactos bloqueantes y el fixture especifica comandos preinstalados sin npx. Falta verificar el cierre sin ese tropiezo en una nueva cohorte.

Compilación Next real separada: el resultado MAI/Codex pasó npm run build con Next15.5.26, tipos y83 páginas en255534ms; /bench-tracker se generó. Docker no tenía contenedores activos. Solo un Next build, env sintético, sin BD/servicios de producción. Warnings Azure/Sentry de configuración y mensaje de telemetría anónima Sentry quedan en /tmp/orch-next-build-mai-codex.log. No se atribuye este build a los otros tres resultados.

Consumo de diez casos:47.5287815 créditos workers; canary de instalación Gemini0.069675 separado. Aún no hay frontera general implementada: MAI aventaja en economía y los casos acotados; Gemini produjo mejor layout en esta muestra Agy, pero ambos sufrieron el recorrido de validación. Se repetirá con mismo runtime y oráculos corregidos.
