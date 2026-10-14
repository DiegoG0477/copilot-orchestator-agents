# Medición en vivo v7.6 — escenario `plan` (14-oct-2026)

**Documentado:** 2026-10-14 (UTC, tarde). **Versiones:** orchestrator 2.0.2 (`install.sh --non-interactive`, variante `installed`); preset `standard_pro_plus`; Node 22.22.2; Codex CLI 0.162.1; Antigravity CLI (`agy`). Supervisor de Codex: `gpt-6-luna` (el configurado `gpt-6-astra` no está permitido con cuenta ChatGPT).
**Comando:** `node scripts/benchmark-clients.mjs --live --clients <agy|codex> --scenarios plan --timeout 1800 --variant installed --output-root <dir>`.
**Datos:** `~/orch-bench-v76/` (fuera de `~/.cache`; los directorios en `~/.cache` desaparecieron durante la primera ronda, sin causa identificada).

## Estado de cada versión del código medido

| Serie | Instalación | Cambios incluidos |
| --- | --- | --- |
| A | 2.0.2 (pre-fix) | línea base |
| B | 2.0.2 + espera mínima de 20 s en `DRAFT-` | `work_wait` de drafts |
| C | B + mensaje `APP_PLAN_SOURCE_MISSING` con IDs válidos | errores de guardado |

## agy (aprobado en todas las corridas)

| Serie | Corrida | Ok | Duración | Créditos | Llamadas facade | `work_wait` (n / máx ms) | Fallos |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A | 1 | sí | 91,3 s | 2,47 | 8 | 2 / 12013 | 0 |
| A | 2 | sí | 93,8 s | 2,19 | 8 | 2 / 12009 | 0 |
| A | 3 | sí | 103,2 s | 2,78 | 10 | 2 / 12010 | 0 |
| B | 1 | sí | 98,5 s | 2,18 | 9 | 1 / 11677 | 0 |
| B | 2 | sí | 96,0 s | 2,23 | 8 | 2 / 20058 | 0 |
| B | 3 | sí | 86,6 s | 2,13 | 7 | 1 / 12456 | 0 |

Lectura: el primer `work_wait` de A siempre se cortaba en 12 s mientras el drafter tardaba 14–18 s. En B desaparece una espera en 2 de 3 corridas. La corrida 2 de B necesitó dos esperas porque el drafter tardó más de 20 s. Duración y créditos son ruido comparable entre series.

## codex (aprobado en todas las corridas tras la corrección de C)

| Serie | Corrida | Ok | Duración | Llamadas facade | Fallos del facade | `work_wait` (n / máx ms) |
| --- | --- | --- | --- | --- | --- | --- |
| B | 1 | sí | 273,9 s | 21 | 2 (`APP_PLAN_SOURCE_MISSING` en `save`, dos veces) | 7 / 20031 |
| B | 2 | sí | 115,3 s | 14 | 0 | 4 / 20103 |
| B | 3 | sí | 84,1 s | 9 | 0 | 1 / 19309 |
| C | 1 | sí | 99,6 s | 12 | 0 | 3 / 20011 |
| C | 2 | sí | 53,9 s | 6 | 0 | 1 / 19338 |
| C | 3 | sí | 99,4 s | 13 | 0 | 3 / 20005 |

Lectura: en B, Codex citó IDs de fuente inexistentes al guardar; el error antiguo solo decía el requisito (`R1`, `R2`) y Codex tardó 21 llamadas en salir. En C el mensaje lista los IDs válidos y la misma tarea se completa sin fallos y con menos llamadas en la mediana.

## Límites

- Tres muestras por serie: no hay confianza estadística; las diferencias de duración son del orden del ruido.
- Los créditos de Codex no se observan (`creditsScope: workers`, sin datos).
- Esto es un plan corto de tres fuentes, no el encargo de 105 llamadas de la corrida del 12-oct: no es comparable con esa línea base.
- El umbral `file://` de Antigravity no se midió: ninguna corrida lo provocó.
- Se midió el `work_wait` de drafts. El de otras operaciones (`INVESTIGATE-`, workers) no está en este escenario.
