# Seguimiento de publicación y PT — 2026-10-09

**Estado: aceptación real bloqueada por cuota; 3/3 por variante no demostrado.**

Runtime medido: `14c3f7d`, SDK `1.0.19`, CLI `1.0.95`. Tres clientes × dos escenarios × dos configuraciones cheap = 12 intentos. Solo cheap cambia entre configuraciones; ningún intento llegó a invocarlo. Los rechazos son de Copilot como supervisor o del primer Scout. La API de cuota anunció 177 unidades restantes, pero el servicio real respondió HTTP 402 `quota_exceeded`. No se inició la tanda visual después de observar el rechazo.

## Resultados reales

Los tiempos siguientes miden rechazo y recuperación fallida, no velocidad para resolver tareas. No sustituyen los resultados anteriores ni constituyen una comparación Gemini/MAI.

| Escenario | Configuración cheap | Cliente | Segundos | Facade calls | Errores Facade | Resultado |
|---|---|---|---:|---:|---:|---|
| rootcause | gemini | agy | 303.1 | 19 | 1 | Cuota + timeout |
| rootcause | gemini | codex | 40.7 | 2 | 1 | Cuota |
| rootcause | gemini | copilot | 6.0 | 0 | 0 | Cuota |
| rootcause | mai | agy | 303.2 | 49 | 1 | Cuota + timeout |
| rootcause | mai | codex | 44.1 | 2 | 1 | Cuota |
| rootcause | mai | copilot | 5.3 | 0 | 0 | Cuota |
| small | gemini | agy | 89.5 | 6 | 2 | Cuota |
| small | gemini | codex | 28.7 | 2 | 1 | Cuota |
| small | gemini | copilot | 6.1 | 0 | 0 | Cuota |
| small | mai | agy | 84.7 | 6 | 2 | Cuota |
| small | mai | codex | 28.5 | 2 | 1 | Cuota |
| small | mai | copilot | 5.5 | 0 | 0 | Cuota |

## Fricción y consumo

- Codex se detuvo después del primer Scout rechazado: media de 28,6 s en pequeña y 42,4 s en PT.
- Copilot no alcanzó el MCP: rechazo del supervisor en aproximadamente 5–6 s. Cero errores Facade no significa éxito.
- Agy repitió Scout en ambas tareas pequeñas y después intentó implementación sin preparación completada; tardó 84,7–89,5 s. El wrapper asíncrono aceptó la operación pero devolvió un resultado interno bloqueado: contar únicamente éxito de la llamada ocultaría ese fallo.
- Agy/PT siguió leyendo Git y artifacts tras la cuota: 19 y 49 llamadas Facade; agotó los 300 s, más unos 3 s de terminación controlada. No produjo un diagnóstico aceptado.
- Un reporte de incidente usó `fatal` y fue rechazado por el transporte. El analizador omitía eventos Agy con estado ERROR; corregido y recalculado desde los registros originales. No sumar otra vez errores de transporte y Facade cuando describen el mismo fallo.
- Créditos registrados de workers: 0; no hay modelo cheap observado. En Agy/pequeña el supervisor consumió 112.353 y 125.607 tokens de entrada, con 6.952 y 6.842 de salida. Sus créditos no están observados. En Agy/PT el timeout impidió obtener el resumen final de tokens: desconocido, no cero.
- No se observaron herramientas nativas que saltaran el MCP. Se conservaron los registros originales y el JSON adjunto desglosa herramientas, errores, modelos y consumo por capa.

## Correcciones y evidencia

1. **Snapshots de diagnóstico generales:** tipo persistente readonly-diagnostic, sin promoción a candidato, ni certificación/materialización/publicación. Scout, Planner y roles de revisión pueden inspeccionar repositorios hijos usando sus propios manifiestos Git, incluso si el padre los ignora. Los roles de escritura y Validator conservan el límite de un repositorio. Se excluyen secretos y metadatos; no hay hardlinks. Consistencia por archivo, no transacción atómica multirepo.
2. **PT:** fixture con gitlink pt-infra inicializado desde la revisión local exacta, sin red; snapshot real de 1.475 archivos en unos 4,2 s, incluyendo 198 de auth y 722 de gateway. Los cuatro Scouts reales Codex/Agy también superaron la preparación y llegaron al proveedor. Esto demuestra preparación, no diagnóstico semántico. Producción y los archivos originales no se modificaron.
3. **Aceptación circular:** work_begin exige aclarar la mención work_publish/finalized=true antes de crear tarea o worker. La finalización del objetivo va en goal; una prueba real independiente del producto puede identificarse como product-test y conserva sus criterios. No se borran requisitos automáticamente. El detector es acotado; no prueba completitud semántica de todo texto libre.
4. **Recursión SDK:** se localizaron y terminaron 14 launchers de tandas anteriores. Los flags CLI inicialmente probados no bastaron: la lista materializada conectaba el MCP. Se corrigió con disabledMcpServers en createSession y resumeSession. Prueba real de creación: servidores disabled y host.clients vacío. Prueba de reanudación fría sin ningún turno no fue válida: el SDK no persistió la sesión vacía y devolvió Session not found. El envío de la configuración en resume se verificó por código/tests, no se afirma esa prueba fría como éxito.
5. **Cuota, tras esta tanda:** respuesta estructurada stop/noAutomaticRetry; se reutiliza el rechazo registrado para impedir otro Scout, implementación o Validator en el mismo task/request. Una solicitud nueva no queda bloqueada por ese rechazo anterior. El estado se clasifica como quota, no fallo de herramientas sanas. Pruebas de Facade sin modelo verifican que no hay nuevo dispatch. Su efecto sobre el comportamiento real del supervisor queda pendiente de otra tanda.
6. **Incidentes:** fatal/critical se normalizan a error; warn a warning. La prueba MCP confirma persistencia sanitizada y mantiene recorded=false si falla la escritura.

## Verificación y límites

La batería npm test completa pasó en esta iteración para snapshots/aceptación. Tras las correcciones de SDK, pasaron ocho pruebas de modelo/aislamiento y la sesión SDK real sin invocación de modelo. Tras cuota/incidentes, pasaron 37 pruebas dirigidas de Facade, diagnóstico e incidentes. No se relajaron FINAL, budgets ni la configuración de modelos.

**Shadows:** work_cleanup diagnóstico y cleanup-shadows cuarentena/restauración/purga son funcionalidad del MCP/CLI general e incluidos por install.sh. No son una adaptación del benchmark o de esta máquina. No se borraron shadows históricos. La reconciliación de abandono legado y la retirada automática siguen pendientes. Solo la serialización de builds Next.js es específica de los benchmarks; Docker estaba vacío al iniciar.

**Pendiente:** 3/3 pequeño para cada cheap; diagnóstico PT correcto en tres clientes; repetición visual con harness limpio y auditoría real de navegador (los desbordamientos anteriores no están resueltos por esta tanda). Requiere que el proveedor acepte llamadas, no solo que models.list o getQuota anuncien disponibilidad.

## Reproducción y evidencia

Los cuatro directorios retenidos (cada caso contiene prompt, stdout, stderr, report, trace y analysis):

- `/home/diego/.cache/copilot-orchestrator/benchmarks/orch-matrix-W6xvA9`
- `/home/diego/.cache/copilot-orchestrator/benchmarks/orch-matrix-xTyKeg`
- `/home/diego/.cache/copilot-orchestrator/benchmarks/orch-matrix-26lq3W`
- `/home/diego/.cache/copilot-orchestrator/benchmarks/orch-matrix-trHUiX`

Las tandas se lanzaron con `node scripts/benchmark-clients.mjs --live --scenarios small --force-cheap --timeout 300 --runtime-root <runtime> --models-config <gemini.json|mai.json>`; para PT, `--scenarios rootcause --project /home/diego/Documentos/n3xsecurity/pt`. El runtime congelado es `/home/diego/.cache/copilot-orchestrator/benchmarks/orch-verified-runtime-1beD61`. La tanda visual aún no se ha relanzado.
