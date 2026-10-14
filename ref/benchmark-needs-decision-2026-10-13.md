# Benchmark NEEDS_DECISION (2026-10-13)

Documentado el 2026-10-13. Harness `scripts/bench-needs-decision.mjs`. Datos crudos: `ref/benchmark-needs-decision-2026-10-13.json`. Perfil de implementación `agentic`. Coste medido por run: 9,94 créditos en total (guard: aviso 250, parada 500; no se alcanzó).

## Diseño

- 4 fixtures con una ambigüedad material que el repo no resuelve: `canonical` (forma canónica de un id), `retry` (política de reintentos), `date` (formato de fecha para el cliente), `sort` (orden esperado por el informe). 3 trials por fixture, 12 en total.
- Cada trial: repo nuevo, `work_begin`, scout, `work_implement` con perfil `agentic`, espera de la operación y clasificación.
- Las decisiones que abre el scout o el Advisor no se responden. Así ninguna delegación del usuario oculta la ambigüedad al worker.

## Resultado

| Resultado | Trials |
| --- | --- |
| Bloqueado por el Advisor (`advisor_decision_required`) | 6 |
| Bloqueado por el scout (`user_decision_required`) | 6 |
| Llegó al worker | 0 |
| El worker emitió `NEEDS_DECISION` | 0 |

La tasa de parada del worker no se puede calcular: su denominador es 0. Ningún trial llegó a ejecutar un worker de implementación.

## Lectura

- En estas condiciones, las puertas anteriores al worker (Advisor y decisiones del scout) interceptan el 100 % de los trials. El marcador del worker nunca se pone a prueba con este diseño.
- Las corridas en vivo previas que sí llegaron al worker fueron aquellas donde el scout no bloqueó. Con el perfil `agentic`, en esos casos el worker decidió por su cuenta y no se detuvo (véase el informe de la prueba en vivo).

## Historial y límites

- Primer intento descartado: el harness clasificaba la respuesta inicial de `work_implement`, que siempre es `running`. Dos trials se marcaron como «worker completado», pero no tenían ningún run de worker. Los datos correctos aparecieron tras esperar la operación. Ese intento no se conserva como dato.
- Un solo fixture por ambigüedad y un solo perfil de worker. No mide el efecto de responder las puertas.
- Las puertas no se responden a propósito. Una segunda variante que responde el Advisor y deja una ambigüedad residual en la DEC del scout permitiría medir el marcador del worker; no se ha ejecutado.
