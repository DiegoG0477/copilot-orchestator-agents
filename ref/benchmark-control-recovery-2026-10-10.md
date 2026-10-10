# Recuperación de contexto y candidato preservado

Tres intentos del mismo candidato y requisitos; los fallos quedan conservados. MCP 1.7.12, SDK 1.0.19, Copilot CLI 1.0.95, Agy 1.3.1.

| Runtime | Resultado | Tiempo total | Herramientas del supervisor | Créditos de workers |
|---|---|---:|---:|---:|
| `751d7e3` | Agy externalizó el contexto; no pudo ejecutar Validator | 184,0 s | 19 intentos, incluidos errores y una herramienta nativa | No hubo worker nuevo |
| `76ebe67` | Contexto correcto; compilación añadió cachés y bloqueó el guard | 103,8 s | 6 llamadas MCP | 0,236353 |
| `13245e5` | FINAL y publicación: `finalized=true` | 74,8 s | 4 llamadas MCP; cero errores y herramientas nativas | 0,218861 |

La primera corrección conserva la autoridad exacta y la siguiente acción en respuestas de control de hasta 3200 caracteres; el detalle íntegro sigue accesible como artifact. La segunda sitúa los cachés de Python únicamente del Validator en el `/tmp` desechable de cada comando. No se cambiaron el guard, la identidad de fuentes, los checks obligatorios ni los permisos.

En la recuperación final se ejecutaron una vez las dos compilaciones obligatorias y el check declarado. Un único Validator Luna hizo dos llamadas de modelo y tres ejecuciones exitosas. Las fuentes y requisitos permanecieron intactos, y la comprobación independiente confirmó la misma identidad del árbol del shadow. Las pruebas rechazan tanto una modificación de fuente como una nueva fuente ajena al candidato.

Recibos: FINAL `VALID-f799dcf0`, shadow validation `ART-a81461a49d5c147cf67f238c`, publicación `ART-f77a86e610686bfad04cf82a`. Los datos y los intentos anteriores están en [el registro JSON](benchmark-control-recovery-2026-10-10.json).

El harness se corrigió para admitir los checks obligatorios, además del check declarado, y contar los estados ERROR. No se reescribieron los resultados originales de las parejas MAI/Gemini. Los créditos del supervisor externo siguen desconocidos; sus tokens sí están registrados. Esta recuperación demuestra el arreglo de este recorrido, no completa toda la campaña ni prueba una ventaja general de modelo.
