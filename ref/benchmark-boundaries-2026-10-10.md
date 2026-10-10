# Comparación controlada MAI/Gemini y fronteras pendientes

Corte: 2026-10-10T01:16:59.850305+00:00. Estado: **incompleto**.18 casos nuevos, runtime ba2166d (1.7.12), SDK1.0.19, preset Pro+. Solo cambia el modelo cheap en las parejas. Agy y Codex GPT-6 Luna High; Copilot supervisor retirado.

| Caso/perfil | MAI: aceptación / tiempo medio / créditos workers | Gemini: aceptación / tiempo medio / créditos workers |
|---|---|---|
| small | 2/2 · 104.4s · 0.616047 | 2/2 · 102.5s · 2.893187 |
| mechanical-map | 2/2 · 123.9s · 0.941758 | 2/2 · 124.5s · 2.513201 |
| domain | 2/2 · 175.3s · 1.415986 | 2/2 · 265.0s · 5.276696 |

MAI mechanical en la misma transformación:2/2,130.1s y0.942963 créditos medios. MAI cheap:0.941758; esta muestra **no demuestra ahorro adicional del perfil mechanical**. Los caps/soft targets siguen intactos.

Resultado adicional: danger Python/SQLite/Node/Bash pasó en ambos clientes (sin workers ni llamadas nativas fuera del MCP). El plan con12 documentos e imagen pasó revisión semántica en Codex; Agy guardó el plan tras saltarse páginas, añadió UUIDv4 sin fuente y reforzó idempotencia a una garantía de exactly-once. Su éxito automático se retiró. Se implementa evidencia de entrega por rangos e imagen, conservando la distinción entre entrega y comprensión. Debe repetirse en el runtime corregido.

En domain, Gemini/Agy produjo una afirmación de causa raíz confirmada sin reproducción discriminante: el guard la rechazó y conservó el candidato; Validator terminó correctamente. Ese fallo y sus créditos permanecen contados. No se debilita el guard.

Frontera provisional: MAI tiene ventaja de coste con calidad equivalente en estos casos explícitos y acotados. No demuestra equivalencia en integración React/Next.js, todas las capacidades o contextos difíciles; tampoco hay evidencia suficiente para atribuir a Gemini una ventaja general. No se modificó el routing activo. La ordenación id ascendente de este caso no define collation; sus IDs simples no validan empates con IDs numéricos o de mayúsculas mixtas.

Consumo nuevo total de workers: **29.199678** créditos, incluidos los casos con error. Supervisor Agy/Codex: créditos no observados, no cero; tokens y modelo observados separados en JSON. Una muestra por celda/cliente no estima fiabilidad estadística. Todas las transcripciones, prompts, oráculos y revisiones se conservan en evidenceDirectory del [JSON](benchmark-boundaries-2026-10-10.json).

Pendientes: repetir plan y probar los nuevos accesos a recursos en ambos clientes; review real, integración React/Next.js, capacidades individuales, operaciones Git avanzadas y retirada automática segura de shadows. La restricción de builds Next.js permanece solo en el harness.
