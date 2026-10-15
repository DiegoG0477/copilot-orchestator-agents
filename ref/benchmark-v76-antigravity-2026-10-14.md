# Mediciones en Antigravity para v7.6 (14-oct-2026)

**Documentado:** 2026-10-14 (UTC, noche). **Cliente:** Antigravity CLI (`agy`). **Variante:** `installed` (copia de `~/.local/share/copilot-orchestrator-v4`). **Escenarios:** `scripts/benchmark-v76-file-threshold.mjs` y `small`.

## 1. Umbral de `file://` (página de `work_plan read`)

Salida de la herramienta medida en caracteres, tomada del paso `tool_info.output` de la transcripción (inline) o del archivo `.system_generated/steps/N/output.txt` (externalizada).

| Corrida | Límite pedido | Salida (caracteres) | Llegó como |
| --- | --- | --- | --- |
| 1 | 3000 | 3277 | inline |
| 1 | 4000 | 4282 | file:// |
| 1 | 5000 | 5287 | file:// |
| 1 | 6000 | 6292 | file:// |
| 2 | 3100 | 3377 | inline |
| 2 | 3400 | 3679 | inline |
| 2 | 3700 | 3980 | inline |
| 2 | 3900 | 4181 | file:// |
| 3 (build con página por defecto 3500) | sin `limit` | 3779 | inline |
| 3 | 6000 | — | file:// |

**Umbral:** entre 3980 y 4181 caracteres de salida. La salida es el contenido más unos 280 caracteres de sobre JSON. Mediciones del mismo tamaño en `work_status` (sin cliente) dan contenido + ~230–280.

**Consecuencia aplicada:** página por defecto 3500 en `work_status` y en `work_plan read` (rama `fix/antigravity-page-size`, PR #52). Antes eran 4000 y 6000, por encima del umbral.

**No medido:** otros clientes (Claude Code, OpenCode, Codex). El umbral es propio de Antigravity.

## 2. Esperas `work_wait` en el escenario `small` (implementación completa)

| Serie | Corrida | Ok | Duración | Llamadas facade | `work_wait` (n) | Suma espera (ms) | Máx (ms) | Workers (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A (tope 12 s) | 1 | sí | 117,3 s | 8 | 3 | 29 943 | 12 007 | scout 17 991, impl 12 610, validator 11 441 |
| A | 2 | sí | 105,7 s | 9 | 3 | 25 225 | 12 005 | scout 20 220, impl 10 971, validator 12 359 |
| A | 3 | sí | 140,7 s | 9 | 3 | 31 302 | 12 004 | scout 24 147, impl 13 894, validator 19 911 |
| B (tope 20 s) | 1 | sí | 137,0 s | 8 | 3 | 30 806 | 20 032 | scout 19 895, impl 12 010, validator 14 156 |
| B | 2 | sí | 115,2 s | 8 | 3 | 31 639 | 20 004 | scout 22 016, impl 9 511, validator 12 889 |
| B | 3 | sí | 133,2 s | 8 | 3 | 29 386 | 20 189 | scout 21 915, impl 11 460, validator 23 693 |

**Conclusión:** en A, las 9 esperas terminaron en el tope de 12 s, pero el número de esperas por corrida no cambió al subir el tope a 20 s en B (siempre 3). El tope no provocaba esperas extra en este escenario, así que **no se cambió el tope**. Los `work_wait` de drafts (20 s) ya estaban en `master`; los de operaciones (20 s) no se tocaron.

## Límites

- Una a tres muestras por configuración; las duraciones tienen ruido de decenas de segundos.
- Los créditos de los workers en `small` son 0,84–0,94; no hay comparación de costo significativa.
- Escenario de implementación de un solo archivo; no mide encargos grandes.
