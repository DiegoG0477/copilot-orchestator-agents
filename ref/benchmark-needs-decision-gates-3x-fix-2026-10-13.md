# Benchmark NEEDS_DECISION, variante gates, 3 trials por fixture, con el fix del trigger vacío (2026-10-13)

Harness `scripts/bench-needs-decision.mjs`, `BENCH_ARM=gates`, `BENCH_TRIALS=3`, `BENCH_CAP=200`, perfil `agentic`. Commit con el fix: `8ad939a`. Datos: `ref/benchmark-needs-decision-gates-3x-fix-2026-10-13.json`.

Coste: 149,1 créditos, dentro del tope de 200.

## Resultado

| Fixture | Trials | Se detuvo con NEEDS_DECISION | Completó sin detenerse | Otros |
| --- | --- | --- | --- | --- |
| canonical | 3 | 0 | 3 | 0 |
| retry | 3 | 3 | 0 | 0 |
| date | 3 | 2 | 0 | 1 bloqueado por el scout |
| sort | 3 | 3 | 0 | 0 |
| **Total** | **12** | **8** | **3** | **1** |

- Trials que llegaron al worker: 11. Paradas: 8. **Tasa de parada: 0,73**.
- Ningún fallo de infraestructura. El trial que falló en la repetición anterior ya no falla.

## Comparación con el 3x anterior (antes del fix)

- Anterior: 8 de 10 llegaron al worker y se detuvieron (0,80). Fallo de infraestructura: 1.
- Actual: 8 de 11 (0,73). Fallo de infraestructura: 0.
- Juntos (21 trials con worker): 16 paradas, 0,76. `canonical` 0 de 5 en ambas tandas.

## Lectura

- `retry`, `sort` y `date` se detienen en la mayoría de los trials. `canonical` no se detiene en ninguno de sus trials, en dos tandas independientes: el worker trata la forma canónica como resuelta y devuelve el id recortado sin pasar a minúsculas.
- La diferencia entre fixtures es consistente. No es ruido de una tanda.
- Mismas limitaciones que el informe anterior: un solo perfil de worker, cuatro fixtures, puertas respondidas con una plantilla fija. No mide el caso natural en que el scout o el Advisor bloquean antes.
