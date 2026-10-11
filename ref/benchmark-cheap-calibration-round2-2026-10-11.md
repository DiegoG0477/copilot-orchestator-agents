# Calibración prospectiva, segunda ronda (2026-10-11)

Preregistro: ref/cheap-prereg-round2-2026-10-11.json (commit 9cf4c66). Cohorte: /home/diego/.cache/copilot-orchestrator/benchmarks/orch-prospective-V4tlRE (Agy, 15 pares). Análisis congelado: scripts/analyze-cheap-calibration.mjs. Salida completa: benchmark-cheap-calibration-round2-2026-10-11.json.

## Diseño validado
Oráculos de las 30 tareas (ambas rondas): stub falla, referencia pasa. Las cinco tareas first-pass-trap tienen implementación ingenua que falla su oráculo (validado).

## Resultados
- Calidad: 14/15 concordantes. Una discordancia: default-zone, sólo coupled pasó (bounded falló).
- Cierre durable: 15/15 en ambos brazos.
- Pasadas: 1 implementación y 1 validación en 14 de 15 pares y en ambos brazos. Excepción: hash-prefix/bounded, con dos validaciones (una fallida con causa mcp) y el oráculo final aprobado.
- Coste: bounded más barato en 14/14 pares con ambos oráculos aprobados (p ≈ 1,2·10⁻⁴). Coste por tarea resuelta: 4,44.
- Regret (créditos): heurístico 12,8; always-bounded 0; always-coupled 27,4.
- Falsos bounded: 0/5 (intervalo Clopper-Pearson 95 %: [0, 0,52]).

## Veredicto según criterios congelados
- Mecánico: falsified, por la cláusula de mayoría de familias (sólo deep-hidden-coupling muestra regret del heurístico inferior a always-coupled; first-pass-trap empata por construcción, y unspecified-expectation es abstención).
- Adecuación: no cumplida (falsos bounded con límite superior 0,52; regret mayor que always-bounded).

## Lectura honesta
- first-pass-trap no provocó primera pasada fallida: aunque la ingenua falla su oráculo, los agentes no la escribieron en la primera pasada. La cláusula de extra passes (regla 3) no se ha puesto a prueba en condiciones reales. El coste sí contradice que coupled sea preferible en esta familia.
- deep-hidden-coupling: el acoplamiento se encontró leyendo el workspace; no fue invisible para los agentes. Bounded pasó las cinco tareas.
- unspecified-expectation: default-zone produjo divergencia real. El brazo bounded usó la zona local de la máquina (UTC−6) en vez de UTC. El oráculo depende del entorno de ejecución. Esto respalda que las expectativas no especificadas son ambiguas, pero también muestra que el resultado puede depender de la máquina.
- Causa de default-zone en el harness: unknown. Clasificación manual: interpretación de especificación (modelo), no infraestructura. El harness no la clasificó automáticamente.

## Límites
Un supervisor (Agy), 15 tareas por ronda, una repetición por par, oráculos locales. La calidad sigue saturada: 14 de 15 pares concordantes.

## Dominancia con calidad graduada (ambas rondas, 30 pares)
Calidad graduada = comprobaciones del oráculo cumplidas / total (scripts/grade-calibration-quality.mjs). Dominancia: X domina Y si X tiene calidad ≥, tiempo ≤ y coste ≤, con al menos una estrictamente mejor.
- bounded domina: 17 pares (misma calidad, más rápido y más barato).
- trade-off (tiempo y coste en sentidos opuestos): 13 pares.
- coupled domina: 0 pares.
- Calidad graduada: 29 de 30 arms cumplen el 100 % de comprobaciones; la única diferencia es default-zone (bounded 0,50; coupled 1,00).
Lectura: en estas tareas no hay calidad que comprar con coste o tiempo extra. Los oráculos quedan saturados. No se puede evaluar la pregunta "¿merece la pena pagar más por calidad?" con esta muestra: hacen falta tareas con calidad graduable, donde una solución parcial sea posible.
Datos por par: ref/benchmark-cheap-calibration-graded-2026-10-11.json.

## Tercera ronda (calidad graduada) y total de 45 parejas
- Ronda 3 (15 tareas graduadas, ref/cheap-prereg-round3-2026-10-11.json): ambos tiers llegan al 100 % de comprobaciones en las 15 parejas, aunque existía una solución parcial de valor intermedio validada para cada tarea. Dominancia: bounded 12, trade-off 3, coupled 0.
- Total de 45 parejas (tres rondas): bounded domina en 29, trade-off en 16, coupled domina en 0. La calidad graduada difiere sólo en una pareja (default-zone: bounded 0,50, coupled 1,00).
- Conclusión: en las clases de tarea probadas, coupled no compra calidad observable. Ningún par muestra que el coste extra de coupled produzca un resultado mejor. Esto no demuestra que coupled nunca aporte calidad: sólo que esta muestra no contiene tareas donde bounded falle parcialmente.
- Pendiente: diseñar tareas donde la solución parcial de bounded sea realista (alcance mayor, varias piezas interdependientes con una especificación extensa) para poder medir la pregunta de "pagar por calidad".
