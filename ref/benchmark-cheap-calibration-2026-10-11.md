# Calibración prospectiva de la regla cheap (2026-10-11)

Preregistro: ref/cheap-prereg-2026-10-11.json (commit que lo contiene: 8f5ab16). Cohorte: /home/diego/.cache/copilot-orchestrator/benchmarks/orch-prospective-WjAEUs (Agy, 15 pares, ambos brazos por tarea, orden aleatorio registrado antes de ejecutar). Análisis: scripts/analyze-cheap-calibration.mjs. Salida completa: benchmark-cheap-calibration-2026-10-11.json.

## Resultados
- Calidad (oráculo): 15/15 pares concordantes; ambos tiers pasan en todos. No hay falsos bounded observados: 0/5 en tareas predichas bounded, IC Clopper-Pearson 95 %: [0, 0.52].
- Cierre durable: bounded 15/15, coupled 13/15 (dos cierres fallidos de coupled con causa mcp; el oráculo pasó en ambos).
- Coste (créditos de worker): bounded más barato en 15/15 pares; test de signos exacto p ≈ 6e-5. Coste por tarea resuelta: 4,91.
- Pasadas: todos los brazos hicieron 1 implementación y 1 validación. Ninguna tarea multi-pasada necesitó pasadas extra.
- Regret (créditos): heurístico 18,9; always-bounded 0; always-coupled 33,5. Todo el regret del heurístico viene de la familia multi-pass-bounded (regla 3 eligió coupled).

## Veredicto según criterios congelados
- Mecánico: falsified, por la cláusula de mayoría de familias (sólo una de tres familias muestra regret del heurístico inferior a always-coupled; las otras dos empatan por construcción: la regla predice coupled en multi-pass y configured en ambiguous).
- Criterio de adecuación: no cumplido (límite superior de falsos bounded 0,52 > 0,25; regret del heurístico mayor que el de always-bounded).

## Lectura honesta
- La cláusula de extra passes (regla 3) no fue probada: el diseño de la familia no indujo pasadas extra. No es evidencia a favor ni en contra del mecanismo de calidad.
- Sí hay evidencia de coste: en esta muestra, coupled no aportó calidad y costó más que bounded en las cinco tareas multi-pasada. Esa parte de la regla 3 queda contradicha para coste.
- Hidden coupling (regla 4): bounded pasó las cinco. El acoplamiento era legible en el workspace; la familia no falsificó la regla.
- Ambiguous (regla 1): ambas variantes pasaron los cinco oráculos. La ambigüedad no fue un obstáculo: los oráculos fueron demasiado permisivos o las hipótesis coincidieron. Es un control poco discriminante.
- Calidad saturada: con 15/15 concordancias, esta muestra no puede discriminar calidad entre tiers.
- Corrección metodológica: una primera ejecución del análisis contaba el cierre durable como fallo de calidad (dos discordancias espurias). Se corrigió a la definición del protocolo (calidad = oráculo; cierre aparte) antes de sacar conclusiones. Los resultados de la versión incorrecta no se usan.

## Límites
Un supervisor (Agy), 15 tareas, sin repeticiones, oráculos locales validados sólo contra referencias y stubs.
