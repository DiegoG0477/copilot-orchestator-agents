# Medición en vivo v7.6 — escenario `plan` (14-oct-2026)

**Documentado:** 2026-10-14T21:19Z (UTC). **Hora de las corridas:** agy 21:17:02–21:18:45 UTC aprox.; codex 21:17:02–21:17:33 UTC.
**Versiones:** orchestrator 2.0.2 instalado con `install.sh --non-interactive` (variante `installed`); preset `standard_pro_plus`; Node 22.22.2; Codex CLI 0.162.1; Antigravity CLI (`agy`) instalado localmente.
**Comando:** `node scripts/benchmark-clients.mjs --live --clients agy,codex --scenarios plan --timeout 1800 --variant installed`.

## Resultados

| Cliente | Ok | Duración | Créditos workers | Llamadas facade | Notas |
| --- | --- | --- | --- | --- | --- |
| agy | sí | 103,4 s | 4,75 | 9 (reporte) / 8 (traza) | 5 × `work_plan`, 3 × `work_wait`; 0 fallos; 0 `blockedContext`; 0 `pathNotFound` |
| codex | no | 30,4 s | — | 0 | `401 token_expired` al refrescar modelos: sesión de Codex caducada, no fallo del MCP |

Métricas de `agy` (traza agregada): `durationMs` media 3638 ms, máx. 12016 ms (8 muestras); espera entre llamadas media 5437 ms, máx. 9746 ms (7 muestras); `repeatedRead` 0; `smallPageReads` 0; `artifactPaginationCalls` 0.

## Límites de esta medición

- Una muestra por cliente: no hay confianza estadística.
- Los directorios de la corrida (`~/.cache/copilot-orchestator/benchmarks/orch-matrix-aVC2p6`) desaparecieron minutos después de terminar, sin causa identificada en el repo ni en los timers de systemd. Las cifras de esta tabla se tomaron de la salida de los comandos en la sesión; no se conserva el reporte crudo.
- No se separó la duración de cada `work_wait`: la traza agregada solo da media y máximo de todas las llamadas. Por eso no se decide todavía el tope de `work_wait` (8.5).
- El umbral `file://` no se midió: esta corrida no lo provocó.
- Codex no completó la corrida. Requiere volver a iniciar sesión (`codex login`) y repetirla.
- Esta corrida es un plan corto de tres fuentes, no el encargo de 105 llamadas de la corrida del 12-oct: los números no son comparables con la línea base de ese día.
