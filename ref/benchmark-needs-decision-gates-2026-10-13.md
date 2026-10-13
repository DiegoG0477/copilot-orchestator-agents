# Benchmark NEEDS_DECISION, variante "gates" (2026-10-13) — parcial, detenida

Harness `scripts/bench-needs-decision.mjs` con `BENCH_ARM=gates`. Estado: **detenida tras 7 de 12 trials** por coste y por un bloqueo que no se resolvió.

## Diseño (como se ejecutó)

- Mismos 4 fixtures que la variante anterior. El Advisor se responde con `reject` y una razón de benchmark. La decisión del scout se responde con una respuesta parcial que remite a una especificación inexistente, en un turno nuevo (`work_begin` con `resumeTaskId`).

## Resultado observado

- Las 7 primeras corridas quedaron bloqueadas por el Advisor (`advisor_decision_required`). Ningún trial llegó al worker.
- La decisión sí quedó guardada: `ADVISOR_DECISION` con `reject` para el `reportId` de la tarea. Pero el siguiente `work_implement` devuelve de nuevo `advisor_decision_required` con el mismo `reportId`.
- Hipótesis (no verificada): el `work_implement` repetido devuelve la operación bloqueada anterior en lugar de reanudar, porque la facade trata una operación bloqueada como activa. Es un posible defecto de la facade, no del benchmark.

## Coste

- 84,3 créditos en esta variante hasta detenerla. Cada ronda del Advisor vuelve a consultarlo, y eso es lo que más cuesta.
- Total de benchmarks NEEDS_DECISION: ~94 créditos (10 en la variante A, 84 en la B parcial), bajo el aviso de 250.

## Siguiente paso

Verificar en la facade si una operación `blocked` con decisión de Advisor registrada se reanuda o se devuelve tal cual. Si se devuelve tal cual, es un bug de reanudación. Después repetir la variante.

## Addendum: causa confirmada y corregida

- Causa: \`work_implement\` reutilizaba la última aceptación si coincidían \`requestId\` y el hash de la instrucción, aunque esa aceptación hubiera terminado en un bloqueo de gate (Advisor o decisión del scout) que no lanzó ningún worker. Por eso, tras registrar la decisión del Advisor, el mismo request devolvía el bloqueo viejo. Reproducido sin coste: \`alreadyAccepted: true\`, \`advisor_decision_required\`.
- Corrección: las aceptaciones cuyo resultado fue un bloqueo de \`advisor_decision_required\` o \`user_decision_required\` ya no se reutilizan, y el request re-evalúa el gate. Verificado: el mismo request pasa el gate del Advisor sin una nueva consulta (coste 0) y se detiene en la siguiente decisión pendiente.
- Smokes: \`smoke:v62:facade\` y \`smoke:v62:core\` tienen los mismos fallos previos que la línea base; el resto pasa.
- La variante gates no se ha repetido completa. Repetirla cuesta créditos y queda pendiente de aprobación.
