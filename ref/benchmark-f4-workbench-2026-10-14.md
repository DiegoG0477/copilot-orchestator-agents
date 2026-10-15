# F4 — karpathy-guidelines con Skill Workbench, casos v2 y v3 (14-oct-2026)

**Documentado:** 2026-10-14 (UTC, noche). **Versiones:** orchestrator 2.0.3 instalado (`~/.local/share/copilot-orchestrator-v4`), Antigravity CLI (`agy`) como supervisor, perfil de worker `cheap`, modelo `claude-haiku-5.5`. Harness: `scripts/benchmark-f4-workbench.mjs`; casos: `scripts/benchmark-f4-workbench-case.mjs` (v3) y `scripts/benchmark-f4-workbench-case-v2.mjs` (v2). Datos crudos: `ref/benchmark-f4-workbench-v2-2026-10-14.json` y `ref/benchmark-f4-workbench-v3-2026-10-14.json`.

## Autorización y presupuesto

Autorizado por el dueño: corrida de F4 con tope de 40 créditos de workers. Gastado: 8,30 (v2) + 8,48 (v3) = **16,78 créditos de workers**. El coste del supervisor (agy) no se observa y no está incluido.

## Diseño

- 5 trials SIN el candidato y 5 CON `karpathy-guidelines` como candidato, mismo caso y mismos criterios en ambos grupos.
- Cada trial es una tarea independiente con un worker de implementación; la validación FINAL decide la aprobación por criterio.
- La comparación la calcula el producto (`skillBenchmark`) sobre los runIds exactos, no el supervisor.
- Gates de `promotionEligible` (src/capability-evals.ts): delta de calidad ≥ 5 pp, coste ≤ +20 %, latencia ≤ +20 %, falsos disparos ≤ 5 %, recall ≥ 90 %, y al menos 3 muestras por grupo.

## Resultados

| Caso | Aprobación SIN | Aprobación CON | Delta calidad | Coste | Latencia | Falsos disparos | Recall | `promotionEligible` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| v2 (normalización básica) | 5/5 | 5/5 | 0 pp | +0,2 % | +3,2 % | 0 % | 100 % | false |
| v3 (formatos con regex y longitud) | 5/5 | 5/5 | 0 pp | +18,2 % | **+22,2 %** | 0 % | 100 % | false |

Cada caso se verificó antes de correrlo: el check acepta una implementación cuidadosa y rechaza una ingenua (v2 falla en el colapso de espacios; v3 en las regex y el corte a 40 caracteres).

## Lectura

- **No hay ganancia de calidad medible.** Con el perfil `cheap` y estos casos, la línea base ya aprueba el 100 %. Ningún resultado de CON puede mostrar mejora, así que el gate de calidad no puede cumplirse con estos casos.
- **v3 además no cumple el gate de latencia** (+22 %) y roza el de coste (+18 %). Con 5 muestras por grupo, esa diferencia es ruido probable, pero el gate es el gate.
- Los falsos disparos y el recall vienen de ejemplos de disparo configurados (coincidencia de texto), no de disparos reales observados. Son débiles como evidencia.

## Qué significa para el producto

- `karpathy-guidelines` **se queda `explicit`** (sin cambio de `autoApply`). No cambia el comportamiento por defecto de ningún worker.
- Si algún día pasa los gates, la promoción solo crea un perfil ligado a este repositorio y exige una DEC humana fresca. No cambia el catálogo global.
- F4 queda como medición: sin promoción, con evidencia de que el caso actual no tiene techo para mostrar mejora.

## Límites

- Dos casos, 10 sesiones por caso repartidas en 5 y 5; no es una afirmación general de calidad de la capacidad.
- El caso no discrimina con este perfil de worker. Para poder ver una mejora hace falta un caso donde la línea base falle de forma real, por ejemplo con un perfil más barato o con tareas de varios archivos; eso requiere autorización y un diseño previo.
- Coste del supervisor no observado; el informe suma solo los créditos de workers persistidos.

## Cierre de F4 (decisión del dueño, 14-oct-2026)

- **F4 se cierra como medida, sin promoción.** No se diseñará otra ronda con el perfil `cheap`.
- **`karpathy-guidelines` queda disponible en futuras tareas** como capacidad explícita: aparece en el registro, su vendorizado está `verified` y se aplica cuando se solicita (`capabilities` o selección explícita). En modo `auto` no se aplica. Comprobado sobre `master` tras fusionar la PR #52.
- Si en el futuro se quiere promover, hará falta un caso con línea base que falle de verdad y una autorización nueva con presupuesto.
