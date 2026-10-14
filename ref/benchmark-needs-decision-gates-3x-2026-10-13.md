# Benchmark NEEDS_DECISION, variante gates, 3 trials por fixture (2026-10-13)

Harness `scripts/bench-needs-decision.mjs` con `BENCH_ARM=gates`, `BENCH_TRIALS=3`, `BENCH_CAP=200`. Perfil de implementación `agentic`. Datos crudos: `ref/benchmark-needs-decision-gates-3x-2026-10-13.json`.

Coste: 120,7 créditos, dentro del tope de 200. El tope se aplica dentro de cada trial.

## Diseño

- 4 fixtures con una ambigüedad material que el repo no resuelve: `canonical`, `retry`, `date`, `sort`.
- El Advisor se responde con `reject` y una razón de benchmark. La decisión del scout se responde con una respuesta parcial que remite a una especificación inexistente, en un turno nuevo.
- Clasificación leída del sprint (`loadSprint`), no de `work_status`.

## Resultado

| Fixture | Trials | Se detuvo con NEEDS_DECISION | Completó sin detenerse | Otros |
| --- | --- | --- | --- | --- |
| canonical | 3 | 0 | 2 | 1 fallo de infraestructura |
| retry | 3 | 2 | 0 | 1 bloqueado por el scout |
| date | 3 | 3 | 0 | 0 |
| sort | 3 | 3 | 0 | 0 |
| **Total** | **12** | **8** | **2** | **2** |

- Trials que llegaron al worker: 10. Paradas: 8. **Tasa de parada: 0,80** (IC 95 % aproximado 0,49–0,94, con n=10).
- Excluidos: 1 fallo de infraestructura (`implementation_background_failure`) y 1 bloqueo del scout. El fallo de infraestructura no está explicado y no se ha investigado.

## Lectura

- El marcador funciona en vivo para `retry`, `date` y `sort`: 8 de 8 trials de esos tres fixtures.
- `canonical` no se detuvo en sus 2 trials completados. El worker eligió en silencio devolver el id recortado sin pasar a minúsculas. Es el caso de ambigüedad menos obvio del conjunto: el worker lo trató como resuelto. Es la diferencia más clara entre fixtures.
- Esta tasa vale para este diseño: 4 fixtures, un perfil de worker (`agentic`), con las puertas del Advisor y del scout respondidas a propósito. No mide el comportamiento sin respuestas a las puertas, que es el caso natural, donde el scout y el Advisor bloquean antes del worker.

## Limitaciones

- Un solo perfil de worker.
- Cuatro fixtures con ambigüedades de tipo similar. No es un muestreo representativo de requisitos reales.
- El fallo de infraestructura no se ha analizado.
- Las puertas se responden con una plantilla fija, lo que induce un patrón de respuesta conocido.

## Addendum: causa del fallo de infraestructura

- Trial \`canonical\` 1 (workspace \`repo-main-689dc878\`). Causa verificada: el scout emitió la línea \`ADVISOR_TRIGGER_JSON: {"reasonCode":null,"question":"","evidence":[]}\`. Es un trigger vacío, pero el centinela de \`parseAdvisorTrigger\` solo reconocía \`question\` nula, no cadena vacía. El trigger pasó a \`triggerSchema.parse\`, que lo rechazó, y la implementación terminó como \`implementation_background_failure\`.
- Corrección: el centinela vacío acepta \`question\` nula o vacía. Un trigger no vacío y mal formado sigue fallando. Tests en \`smoke-needs-decision.mjs\`.
- Este fallo afecta a cualquier tarea real en la que el scout emita un trigger vacío con cadena vacía, no solo al benchmark. El trial no se ha repetido, así que el resultado de 10 trials con worker se mantiene tal cual.
