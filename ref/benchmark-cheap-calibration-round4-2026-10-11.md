# Calibración prospectiva, cuarta ronda: tareas grandes interdependientes (2026-10-11)

Preregistro: ref/cheap-prereg-round4-2026-10-11.json (fixturesCommit a3de6f2, registrado en 6204c31). Cinco tareas, cada una con dos archivos propios interdependientes y especificación extensa; todas predichas coupled (reglas 2 y 3). Dos cohortes independientes sobre las mismas cinco tareas (repetición): orch-prospective-zbIlcO y orch-prospective-2Ljhnx, Agy, 10 pares.

## Resultados
- Calidad graduada: 10/10 pares con ambos brazos en 1,00 (100 % de comprobaciones). Ninguna diferencia de calidad.
- Dominancia (calidad, tiempo, coste): bounded domina en 8 pares; compromiso en 2; coupled domina en 0.
- Coste y tiempo: coupled más caro en 10 de 10 brazos (3,4 a 13,4 créditos frente a 0,9 a 1,3). Un brazo coupled tardó 343 s y 13,4 créditos (template-render, cohorte B).
- Oráculo binario: ambos brazos pasaron en 10 de 10.

## Lectura
- La hipótesis de que bounded falla parcialmente en tareas grandes e interdependientes no se sostiene: en las cinco tareas bounded completa la especificación.
- La elección predicha (coupled) queda dominada por bounded en 8 de 10 pares y no mejora la calidad en ninguno.
- Con esto, en las cuatro rondas (55 pares de tareas graduadas) sólo una pareja muestra diferencia de calidad (default-zone, por interpretación de zona horaria). La pregunta de si coupled compra calidad no encuentra evidencia positiva en estas clases de tarea.
- Límite: cinco tareas repetidas en dos cohortes no son cinco réplicas independientes. La inferencia sobre clases de tarea es limitada.

## Acumulado de las cuatro rondas (55 pares graduados)
Dominancia: bounded domina en 37 pares, compromiso en 18, coupled en 0. Datos: ref/benchmark-cheap-calibration-round4-graded-2026-10-11.json.
