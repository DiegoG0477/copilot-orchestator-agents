# Selección pública de variantes — 2026-10-10

Los cuatro casos usan el mismo runtime `060908a` y la misma configuración con Gemini como cheap configurado. El supervisor selecciona la variante mediante `work_implement`; no se sustituye models.json entre variantes. Codex: GPT6Luna/high; Agy: configuración observada del cliente. [Recibos completos](benchmark-cheap-selection-2026-10-10.json).

| Variante | Cliente | Tiempo del cliente | Créditos workers | Implementación | Validación y cierre |
|---|---|---:|---:|---|---|
| MAI | Codex | 89,1s | 0,701870 | 10,6s / 0,383596 créditos | Un Validator; FINAL/publicación |
| MAI | Agy | 147,8s | 0,933590 | 19,6s / 0,475664 créditos | Dos Validators por cwd incorrecto; FINAL/publicación |
| Gemini | Codex | 116,6s | 3,430204 | 35,8s / 3,166943 créditos | Un Validator, handle inválido reparado; FINAL/publicación |
| Gemini | Agy | 132,7s | 2,616246 | 24,7s / 2,326928 créditos | Un Validator; FINAL/publicación |

El oráculo independiente comprueba todas las filas de JSON, ids, orden, budgets y version exactos, historial conservado, archivo único permitido y prueba vigente. Los cuatro recibos verifican también variante elegida, modelo exacto observado, rol lógico cheap, cap30/target12 y motivo persistido. No hubo bypass con herramientas nativas.

MAI promedia 0,817730 créditosworkers y 118,5s del cliente; Gemini 3,023225 y 124,7s. Implementación sola: MAI 0,429630 créditos/15,1s frente a Gemini 2,746935/30,3s. Se incluye coste del Validator duplicado en MAI/Agy. Son dos muestras por modelo de la misma transformación sencilla, no una clasificación universal de capacidades ni una prueba de ahorro adicional del rol mechanical.

Fricción: Agy/MAI Validator duplicó `bench` en cwd/argumento; corrigió después de un rechazo de prueba. Codex/Gemini Validator inventó un handle inválido, recibió reparación acotada y continuó sin abrir circuito. Gemini/Agy hizo una comprobación de baseline antes de editar y obtuvo el fallo esperado `legacy != stdio`: se conserva como proceso fallido observado, pero no es infraestructura rota. Su resumen «sin errores» requiere esta distinción. No se ocultan estos eventos al contar éxito.

Coste de workers total: 7,681909 créditos; supervisor externo no observado, no cero. Sin Next builds ni accesos a proyectos originales o producción. Snapshot congelado incluye dos archivos de harness sin commit, registrados en el manifiesto; producto compilado corresponde a `060908a` y permaneció fijo. El alcance completo de benchmarks sigue pendiente.
