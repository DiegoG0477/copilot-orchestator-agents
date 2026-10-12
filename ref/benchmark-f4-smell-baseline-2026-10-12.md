# F4 — smell-baseline, rol reviewer (2026-10-12)

Documentado el 2026-10-12. Harness `scripts/benchmark-smell-reviewer.mjs`. Datos crudos: `ref/benchmark-f4-smell-baseline-2026-10-12.json`. Modelo `claude-haiku-5.5`. Coste medido por sesión con snapshots nativos de uso: 0,64 créditos en total.

## Diseño

- Una sesión independiente por trial, sin herramientas, rol reviewer. El system message es el mismo en ambos grupos; CON añade el cuerpo de `capabilities/overlays/smell-baseline/PLUGIN.md`. La petición de usuario y el diff son idénticos.
- Diff con tres smells sembrados (3 trials): nombre críptico (`f(a, b)`), código duplicado (dos funciones idénticas) y cadena de mensajes (`o.customer.address.city.name`).
- Diff limpio de control (3 trials): dos funciones con nombres inequívocos y sin duplicación ni cadenas.
- Puntuación: un smell cuenta si aparece en una línea de hallazgo que no está negada. Recall = smells detectados / 9.

## Resultado

| Grupo | Recall sobre diff con smells | Hallazgos en diff limpio |
| --- | --- | --- |
| SIN | 6/9 = 0,67 | 0/3 trials |
| CON | 8/9 = 0,89 | 0/3 trials |

Por smell: nombre críptico SIN 1/3 y CON 2/3; duplicación 3/3 en ambos; cadena de mensajes SIN 2/3 y CON 3/3.

## Lectura

Dirección coherente con el overlay (más smells detectados) sin falsos positivos en el control. Con 3 trials por grupo la diferencia de dos hallazgos no es estadísticamente significativa; es una tendencia, no una prueba.

## Historial y límites

- Primer intento descartado: el diff limpio incluía `customerCity` que devuelve `shippingCity`. El nombre es ambiguo de verdad, así que el control no era limpio. CON lo señaló como "possible Mysterious Name", lo que es un comportamiento correcto del overlay y no un falso positivo. Se corrigió el fixture y se repitió todo el benchmark. Esa primera corrida no se conserva como dato.
- Conteo por regex sobre líneas de hallazgo; la negación se excluye por palabra clave.
- Mide el efecto del overlay en el system message, no el router ni la inyección del orquestador. No pasa por `work_*`, así que no hay prueba de selección.
- Sin Skill Workbench: no hay registro de promoción ni `skill_benchmark`. Resultado no promocionable.
