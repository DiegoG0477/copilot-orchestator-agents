# F4 — karpathy-guidelines con Skill Workbench (2026-10-12)

Documentado el 2026-10-12. Runtime congelado `orch-f4-runtime-1c42fed` (commit `1c42fed`, SDK 1.0.19). Harness `scripts/benchmark-f4-karpathy.mjs`. Datos crudos: `ref/benchmark-f4-karpathy-2026-10-12.json`.

## Diseño

- Caso único: fixture `normalize-record` (mismo caso y criterios en ambos grupos). Trials 1–3 SIN capacidad, trials 4–6 CON.
- Candidato `karpathy-guidelines-candidate` con el cuerpo de `third_party/karpathy-guidelines/UPSTREAM.md`. El id es distinto del registro porque Skill Workbench rechaza ids del catálogo (`CUSTOM_CAPABILITY_ID_CONFLICT`). Por tanto mide el mismo texto por la vía del Workbench, no la capacidad vendorizada del registro.
- Cliente agy (supervisor) dentro de bwrap; workers del SDK. Perfil `cheap` (modelo `claude-haiku-5.5`).
- Límites de presupuesto: aviso a 250 créditos de worker, parada dura a 500. Consumo real: ~5,2 créditos de worker.

## Resultado

| Grupo | Muestras aprobadas | Tasa de aprobación |
| --- | --- | --- |
| SIN | 3/3 | 100 % |
| CON | 3/3 | 100 % |

- Delta de calidad: 0. Coste: −5,2 % (CON más barato). Latencia: −2,2 %.
- Falsos disparos 0 %, recall 100 % sobre 2 intents holdout.
- `promotionEligible: false`, `automaticPromotion: false`.

## Lectura

Resultado negativo válido: sin ganancia de calidad, así que `karpathy-guidelines` se queda `explicit`. Techo de efecto: el caso lo pasan ambos grupos, así que no puede mostrar mejora. Las diferencias de coste y latencia son ruido con 3 muestras por grupo.

## Límites

- Un solo caso y 6 sesiones; no es una afirmación general de calidad.
- El coste del supervisor externo no se observa; solo se contabilizan los workers.
- Se mide el candidato del Workbench, no la capacidad vendorizada del registro.
