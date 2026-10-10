# Estado transaccional y frontera de capacidades — 2026-10-10

Cuatro casos con el mismo runtime060908a y configuración Gemini-default; variantes seleccionadas públicamente en la primera lane cheap. Dos módulos Python/SQLite, solo biblioteca estándar y conexión en memoria: idempotencia, aislamiento, rollback, transacciones ajenas, entrada inválida y autoridad actual frente a notas archivadas. No es una prueba de producción o concurrencia. Codex GPT6Luna/high verificado; Agy1.3.1. [Datos, fuentes y recibos](benchmark-python-state-2026-10-10.json).

| Variante/cliente | Tiempo cliente | Créditos workers | Cierre original | Auditoría independiente del contrato |
|---|---:|---:|---|---|
| MAI/Codex | 131,5s | 1,565886 | FINAL/publicación | Falla: tenant y key compuestos solo por espacios se aceptan y persisten |
| MAI/Agy | 251,9s | 2,042538 | Bloqueado por guard del informe Validator | Código y auditoría adicional pasan |
| Gemini/Codex | 212,6s | 5,948498 | FINAL/publicación | Pasa |
| Gemini/Agy | 197,5s | 4,970154 | FINAL/publicación; guard de implementación recuperado | Pasa |

Las cinco pruebas originales pasan en los cuatro códigos. La prueba inicial omitía espacios en tenant y key; la revisión posterior añadió una comprobación independiente sin cambiar los resultados originales. MAI/Codex no cumple íntegramente el contrato aunque el MCP lo certificó. Los recibos, fuentes originales y comprobaciones adicionales permanecen separados. El oráculo del harness se refuerza para ejecuciones futuras, sin sustituir el de esta cohorte.

Fricción: MAI/Agy corrigió un argumento inválido antes de implementar; un único Validator ejecutó correctamente el check, pero la frase «five tests passed» fue rechazada porque el ejecutor genérico estaba clasificado host. Su posterior publicación fue bloqueada por falta de FINAL. Gemini/Agy también sufrió ese guard en su informe de implementación; conservó el candidato y cerró con un Validator. No hubo otro worker de implementación para arreglar ninguno de esos textos, ni bypass con herramientas nativas. El guard necesitaba una vía para afirmaciones acotadas con comando declarado y recibo exacto; no se permite usar un comando cualquiera para certificar una suite completa. La corrección posterior se registra aparte de esta comparación.

Cada caso tuvo una implementación y un Validator Luna. Implementación: MAI 43,1/62,0s y 1,162728/1,748340 créditos; Gemini 158,7/91,0s y 5,681843/4,802798. Flujo completo: MAI promedio 191,7s/1,804212 créditos; Gemini 205,1s/5,459326. Se incluyen errores y validación. Total workers14,5270755; créditos de supervisores externos no observados, no cero. Tokens y llamadas por modelo/herramienta figuran en JSON.

Conclusión de alcance limitado: MAI sigue siendo más económico, pero tamaño pequeño y pruebas iniciales verdes no bastan para recomendarlo. Las invariantes simultáneas requieren un oráculo completo. Gemini tuvo calidad comprobada2/2 y MAI1/2 en esta muestra; el bloqueo del segundo flujo MAI no se atribuye al modelo. Se añade a la política una ventaja provisional para restricciones acopladas, sin una regla «Python → Gemini» ni certeza sobre otras tareas.
