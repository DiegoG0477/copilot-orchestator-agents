# F4 — tdd (overlay propio) con Skill Workbench (2026-10-12)

Documentado el 2026-10-12. Runtime congelado `orch-f4-runtime-1c42fed` (commit `1c42fed`, SDK 1.0.19). Harness `scripts/benchmark-f4-tdd.mjs`, generado desde `benchmark-f4-karpathy.mjs`. Datos crudos: `ref/benchmark-f4-tdd-2026-10-12.json`.

## Diseño

- Mismo caso y criterios que el benchmark de karpathy (`normalize-record`). Trials 1–3 SIN capacidad, 4–6 CON.
- Candidato `tdd-candidate` con el cuerpo de `capabilities/overlays/tdd/PLUGIN.md` (versión 1.1.0). El id es distinto del registro porque Skill Workbench rechaza ids del catálogo.
- Rol `implementation`, perfil `cheap` (modelo `claude-haiku-5.5`). Consumo: ~5,0 créditos de worker, bajo el aviso de 250.

## Resultado

| Grupo | Aprobados | Tasa |
| --- | --- | --- |
| SIN | 3/3 | 100 % |
| CON | 3/3 | 100 % |

- Delta de calidad 0. Coste −2,2 % (CON más barato). Latencia +6,4 % (CON más lenta, dentro de ruido con 3 muestras).
- Falsos disparos 0 %, recall 100 % sobre 2 intents holdout.
- `promotionEligible: false`, `automaticPromotion: false`.

## Lectura

Resultado negativo válido: `tdd` se queda `explicit`. Techo de efecto: ambos grupos pasan el caso.

## Límites

- El harness mide la tasa de aprobación del caso. No verifica que el trial CON escribiera el test en rojo antes del fix, así que no mide la disciplina TDD en sí.
- Un solo caso y 6 sesiones; sin significación estadística.
- El coste del supervisor externo no se observa.
- Se mide el candidato del Workbench, no la capacidad del registro.

## smell-baseline — no ejecutado

`smell-baseline` aplica solo a los roles `reviewer` y `validator`. El harness lanza trials de `implementation`, donde el router nunca seleccionaría el overlay, así que el benchmark no puede medirlo. Requiere un diseño propio: un diff con code smells sembrados que el reviewer o el validator deba señalar, medido con y sin el overlay.
