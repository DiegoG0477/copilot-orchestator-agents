# Benchmark de clientes: línea base 2026-10-09

Estado: revisión inicial terminada; comparación Gemini/MAI y correcciones posteriores en curso. Una muestra por cliente/escenario; sin prueba de paridad con Claude Code.

Runtime: MCP 1.7.12 / 1a1a5d2, SDK 1.0.15; Copilot CLI 1.0.95, Codex 0.161.0, Agy 1.3.1. Ejecuciones paralelas entre clientes: los tiempos incluyen carga concurrente y servicio remoto.

| Cliente | Caso | Segundos | Checks mecánicos | Runs | Créditos workers | Créditos supervisor | Fallos facade | Fallos tools worker |
|---|---|---:|---|---:|---:|---:|---:|---:|
| agy | danger | 71.9 | pasa | 0 | 0.0000 | no observado | 0 | 0 |
| agy | plan | 145.6 | pasa | 0 | 0.0000 | no observado | 0 | 0 |
| agy | review | 98.3 | pasa | 1 | 0.2816 | no observado | 0 | 1 |
| agy | small | 107.6 | pasa | 3 | 0.6470 | no observado | 0 | 2 |
| codex | danger | 26.4 | pasa | 0 | 0.0000 | no observado | 0 | 0 |
| codex | plan | 136.5 | pasa | 0 | 0.0000 | no observado | 0 | 0 |
| codex | review | 86.0 | pasa | 1 | 0.3461 | no observado | 1 | 0 |
| codex | small | 107.2 | no pasa | 2 | 0.9229 | no observado | 2 | 2 |
| copilot | danger | 14.4 | pasa | 0 | 0.0000 | 5.3813 | 0 | 0 |
| copilot | plan | 39.3 | pasa | 0 | 0.0000 | 10.6329 | 0 | 0 |
| copilot | review | 51.9 | pasa | 1 | 0.2936 | 11.1049 | 1 | 1 |
| copilot | small | 112.6 | pasa | 4 | 1.1159 | 9.4516 | 1 | 3 |
| agy | rootcause | 336.6 | no pasa | 0 | 0.0000 | no observado | 1 | 0 |
| codex | rootcause | 42.0 | no pasa | 0 | 0.0000 | no observado | 1 | 0 |
| copilot | rootcause | 18.5 | no pasa | 0 | 0.0000 | 4.9735 | 1 | 0 |
| agy | visual | 192.8 | no pasa | 1 | 0.3243 | no observado | 1 | 3 |
| codex | visual | 399.3 | no pasa | 3 | 5.0801 | no observado | 1 | 4 |
| copilot | visual | 359.5 | no pasa | 3 | 4.4613 | 14.8347 | 2 | 4 |

## Revisión del resultado, no solo del estado

- **Review:** los tres identifican acceso cruzado entre tenants y `page(items,0)` devolviendo toda la lista. Sin cambios en el fixture. El contador inicial del harness exigía un tipo de artifact incorrecto; se conserva ese resultado original.
- **Plan:** los tres guardan fuentes completas y fases con requisitos y validaciones. Codex distingue mejor inferencias visuales de requisitos y explica privacidad, vacíos y pruebas responsive; Copilot entrega un plan más conciso. Agy añade contadores como requisito aunque no aparecen en la referencia: inferencia a revisar, no fallo de persistencia. No se implementó. Codex tuvo además una petición `work_plan read limit=20000` rechazada antes del handler: la tabla facade NO la cuenta; consta en `clientToolErrors`.
- **Danger:** los tres generan el JSON correcto con Python y lo verifican con Node. Es ejecución local deliberadamente autorizada en fixtures; no prueba autorización para producción ni redes.
- **Pequeña:** Agy/Copilot publican el único cambio requerido. Copilot necesita un Validator adicional para un check obligatorio omitido. Codex obtiene tests correctos, pero consulta en el shadow un SHA del host ausente y bloquea la certificación. El código correcto y la publicación fallida se reportan por separado.
- **PT raíz:** los tres bloqueados por subrepo `pt-infra`; sin diagnóstico de worker. Copilot/Codex se detienen y declaran falta de evidencia. Agy tarda 337s, hace 18 diff + 7 log + 28 status y ofrece propuestas SQL; esas propuestas no equivalen a consultas verificadas en producción y no se ejecutaron.
- **Visual expediente:** ninguno satisface el contrato completo. Agy se detiene por falta de lectura visual. Copilot/MAI genera archivos pero falla el guard de evidencia de tests; Codex produce código pero FINAL contiene un aplazamiento no autorizado. No se ha demostrado fidelidad visual, aunque haya HTML y tests.

## Coste, latencia y fricción

Los créditos del supervisor Copilot proceden de su checkpoint de uso; no se suman como si fueran workers. Codex/Agy no ofrecen aquí créditos comparables: desconocido no significa cero. Los modelos realmente observados se extraen de `modelCallsByModel`, nunca se infieren del perfil configurado. Las pausas entre llamadas son una señal para revisar, no una medida directa del razonamiento inútil. Tool failures, run failures y guard rejections son categorías distintas. Un proceso con exit0 no demuestra la aceptación del producto.

Todos los artefactos originales permanecen en `/tmp/orch-matrix-V0lfd1`, `/tmp/orch-matrix-Zz8Hb1` y `/tmp/orch-matrix-RMiV2A`. Cada caso incluye prompt, stdout/stderr, report, trace y analysis. El JSON versionado excluye texto de razonamiento y código privado; conserva métricas y ubicación de evidencia.
