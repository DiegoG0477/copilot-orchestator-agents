# Política provisional de variantes cheap

Decisión del 2026-10-10, política `2026-10-10.3`. Se conserva un rol lógico `cheap` con variantes de trabajo `bounded` y `coupled`, además de `mechanical`. `cheap_plus` no es un rol nuevo ni implica una autorización o presupuesto superior.

La selección depende de las exigencias del trabajo, no de su lenguaje, framework o tamaño en líneas. La variante se indica en la primera `work_implement`, manteniendo `profile="cheap"`, mediante `parameters.cheapVariant` y un `cheapVariantReason` concreto. El motivo debe expresar las exigencias, el caso comparable y la confianza de la elección. El servidor registra la decisión del supervisor; no certifica una clasificación inferida.

| Exigencia | Cómo evaluar y actuar | Evidencia actual |
|---|---|---|
| Transformación prescrita | Alcance exacto, sin decisiones de diseño, resultado comprobable: `mechanical` | Rol existente; ahorro adicional frente a MAI cheap no demostrado |
| Implementación acotada | Contrato estable y oráculo independiente; preferir `bounded` si el modelo asignado en la baraja para un caso comparable tuvo calidad equivalente y menor coste. Tamaño pequeño por sí solo no basta | Cambios pequeños, mapeo y reglas de dominio con límites/aislamiento/acentos; un caso transaccional pequeño reveló omisiones |
| Ambigüedad o autoridades contradictorias | Identificar autoridad y lagunas antes de implementar; no compensarlas suponiendo que un modelo las resolverá | Ambos modelos pasaron el caso con notas históricas contradictorias; no demuestra una ventaja general de Gemini |
| Dependencias de contexto | Evaluar hechos que deben conservarse simultáneamente, no cantidad bruta de Markdown | Frontera entre modelos aún no medida de forma suficiente |
| Coordinación entre componentes o repositorios | Contratos, orden de transacciones, propiedad de cambios y rollback; dividir en unidades verificables | Manejo multirepo no establece por sí solo una ventaja de Gemini |
| Precisión de herramientas y rutas | Distinguir uso incorrecto del modelo, defecto del MCP, indisponibilidad y error del oráculo | MAI repitió un prefijo de ruta incorrecto en una integración; Validators Luna también cometieron errores de cwd/handles |
| Interpretación y restricciones acopladas | Referencias, composición, estado compartido e invariantes deben satisfacer comprobaciones independientes | Ventaja limitada de Gemini en integración y dos módulos transaccionales: calidad Gemini2/2, MAI1/2. Ambos Gemini de integración fallaron hidratación; un bloqueo Validator en MAI no fue incapacidad del modelo |
| Autonomía y recuperación | Revisar progreso por turno, reparaciones y validaciones repetidas; detener tanteos sin avance | MAI agotó dos plazos de 900s; no autoriza cambiar silenciosamente un worker existente |

Confianza de la recomendación: **equivalencia medida**, **ventaja observada limitada**, **analogía** o **sin medir**. Una analogía —por ejemplo, trasladar una transformación comprobada en JSON a otro toolchain— necesita comprobación propia antes de convertirse en regla. Si la evidencia no distingue modelos, se conserva la variante configurada. No se adopta una regla universal «React → Gemini», «Python → MAI» o «muchos repos → Gemini».

`mechanical` usa actualmente MAI con objetivo suave 3; `cheap` conserva el objetivo 12 y límite SDK 30. Las variantes conservan estos valores, pins, exclusiones, disponibilidad verificada y permisos. El modelo de una lane ya existente permanece estable. Esta política no añade migración automática, nueva autorización premium ni un clasificador de pago.

Para justificar un rol independiente `cheap_plus` hacen falta parejas diversas con el mismo código, fases, instrucciones, capacidades y oráculos previos. Deben demostrar una ventaja repetida de calidad o recuperación y una necesidad de reglas o presupuestos distintos. Cada comparación debe conservar tiempo, modelos realmente observados, consumo, errores de herramientas, reparaciones, defectos pendientes y coste del supervisor separado.

Fuentes: [casos acotados](benchmark-boundaries-2026-10-10.json), [pareja uniforme](benchmark-uniform-2026-10-10.json), [selección pública](benchmark-cheap-selection-2026-10-10.json), [invariantes transaccionales](benchmark-python-state-2026-10-10.json). Consulta Advisor `edcca3b2-a49e-4973-96a9-34ecba8d4b4b`, GPT6Sol/xhigh, thread `01a123a3-9c5e-7050-abb9-339bbbcf5029`, read-only y cero herramientas. El alcance completo de benchmarks sigue en curso; las recomendaciones no son una certificación general de confiabilidad.

## Nombres y baraja

Los únicos valores de `cheapVariant` son `configured`, `bounded` y `coupled`. No hay alias de proveedor ni capa de compatibilidad: `mai` y `gemini` se rechazan. `bounded` describe un contrato acotado con oráculo independiente; `coupled` describe restricciones que deben satisfacerse conjuntamente. Ninguno certifica capacidades o calidad de un modelo por su nombre.

`models.json.cheapVariants` separa el trabajo del proveedor:

```json
{
  "cheapVariants": {
    "bounded": {"model": "mai-code-1.1-flash", "source": "preset"},
    "coupled": {"model": "gemini-3.8-flash", "source": "preset"}
  }
}
```

La baraja declara los candidatos. `configure-models` regenera entradas `source=preset`, conserva asignaciones explícitas `source=user` (una entrada escrita sin source se considera explícita) y valida catálogo/exclusiones. Si una variante carece de modelo elegible, se anuncia no disponible; no se sustituye silenciosamente. El perfil cheap configurado conserva su fallback propio. Configuraciones sin `cheapVariants` no se traducen: usa configure-models o asigna las variantes. Los modelos concretos solo figuran en configuración, registro y evidencia.

El modelo se resuelve al iniciar cada worker y queda registrado junto con variante/motivo. Continuar la misma variante de ese worker conserva el modelo ya ejecutado aunque se rote la baraja. Cambiar una variante/modelo existente sigue bloqueado. No cambian caps, targets, permisos ni exclusiones. Rotar un modelo no transfiere las conclusiones de los benchmarks al sustituto.

## Alcance de validación

`work_validate` invoca un Validator independiente (perfil configurable `validator`, actualmente GPT6Luna). Ejecuta en el candidato los checks obligatorios y los solicitados por los criterios. FINAL requiere cobertura vigente, y publicar requiere prueba exacta de candidato. El servidor valida estructura, identidad y recibos; la evaluación semántica de la cobertura sigue siendo del modelo.

La auditoría adicional `scripts/audit-react-hydration.mjs` fue específica del benchmark y no está invocada automáticamente en el flujo MCP. Descubrió un escenario que los tres checks originales no cubrían. Para comprobar SSR/hidratación en una tarea real hay que incorporarlo en sus criterios y proporcionar una prueba/fixture ejecutable al Validator. Validación por etapas no equivale a auditoría constante ni universal. Los resultados del benchmark no garantizan que todas las funcionalidades prometidas estén cubiertas por cualquier contrato futuro.
