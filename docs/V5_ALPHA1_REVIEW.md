# V5-alpha.1 / 1.5.1 — cobertura de mejoras.md

Documento histórico de alpha.1. La segunda revisión y los contratos vigentes están en [V5_ALPHA2_REVIEW.md](V5_ALPHA2_REVIEW.md).

Patch de la revisión local de V5-alpha (HEAD revisado `19cb275`). La corrección se ejecuta en el control plane y en los handlers; los prompts no sustituyen las guardas.

| Hallazgo | Implementación | Prueba |
| --- | --- | --- |
| executionPolicy como prompt | `capabilities`, `commandpolicy`, sourceio, validator y Git determinista recargan la policy. Prohibiciones de tests/builds rechazan también runners opacos. | `mvn package`, npm test/build, shell/Python y edición de tests denegados. |
| PLAN allowedPaths sin enforcement | `set_write_scope`, intersección exactPaths/allowedDirectories con PLAN vigente; create/delete explícitos; hooks y postcondición de turno. | Fuera del manifest, slice vacío, recuperación con el mismo scope y stale PLAN. |
| Host expuesto por sandbox | Root mínimo, sistema filtrado, private HOME/env/dev/tmp/run, red aislada; archivos regulares verificados por FD; herramientas nativas deshabilitadas. Lectura y Git/CodeGraph de workers acotados/protegidos. | HOME secreto/env, archivo externo, shadow, otro workspace, symlink/hardlink, descriptores cerrados y listener real en host loopback. |
| Freshness desigual | `latestCurrentPackForTask` y checks explícitos de versiones; outputs conservan la versión al iniciar; publicaciones tardías no reemplazan packs actuales. | EVID/VALID/PLAN v1 no aportan rutas/slices en v2, incluyendo cápsula/continue y evidencia tardía. |
| ROI histórico | Ledger de progreso por turno: blobs/type/mode, criterios cerrados, EVID y DEC nuevos dentro de la misma ventana. Totales históricos separados; cobertura de progreso explícita. | 90k tokens sin delta diagnostican pese a 7 éxitos previos; blob/evidencia nueva cambian el resultado; ausencia de datos no se inventa como cero. |
| Turno desconectado de work tools | Registro central requiere client/turnToken y verifica workspace/client/último begin, también dentro del lock de worker. requestId obligatorio para clientes oficiales. SDK handlers usan el contexto del turno. | Sin token/cross-client/cross-workspace/stale token: rechazo antes de modelo. Retry antiguo no reactiva autoridad; restart conserva el token activo. |
| One-shot convertido en envelope | Sólo `authorize_advisor_envelope` fresh, current-version, con JSON estricto de bounds iguales. Ledger de consumo antes de habilitar. | route_advisor rechazado para envelope; límites diferentes rechazados; caps/cooldown conservados. |
| Artifacts cargados en bloque | `listArtifactMetadata`, índice calentado/reconciliado una vez, `latestArtifact` con pointers por kind/task/role; cápsula carga sólo resultados/manifest seleccionados. Insights cargan sólo latest por key. | Metadata sin payload y latest usable aunque un payload histórico no seleccionado esté corrupto. |
| ART content-addressed mutable | ART v2 inmutable con hash verificado y timestamp de dedup preservado; UUID CHK para estado mutable. Legacy readonly sigue disponible. | updateArtifact denegado; updateCheckpoint conserva el ID UUID; dedup no reescribe timestamp. |
| Dirty baseline atribuido al worker | Snapshot nuevo guarda hashes/type/mode tracked/untracked. Manifest separa diff de commit de delta del worktree. Cápsula usa worker delta y declara cobertura. | Dirty tracked/untracked intactos no aparecen en workerChangedFiles. Legacy sin hashes es desconocido. |
| Postcondición Git sin rollback | Commit-tree para amend y ref CAS; backup/reserva durable. Ante fallo, rollback CAS del ref original y verificación de identidad/index/worktree; preservación y recibo si hay conflicto. | Git real: reset/amend, replay, CAS recovery verificada y cambios ajenos de bytes/ref preservados. |
| Partialidad por campo | Trace/ROI/métricas exponen observedRuns, totalRuns y completeness por métrica; null cuando faltan observaciones/denominadores. | Telemetría completa/parcial/ausente y delta coverage. |

`npm test` mantiene regresiones V4.5.1–V5 y agrega `smoke:v5:alpha1`. El smoke MCP usa transporte stdio y SDK simulado; Git, bubblewrap y el servidor de loopback son reales. No usa llamadas pagadas a Copilot.

## Límites y siguiente validación

- Los directorios de ejecución permanecen readonly. Comandos que necesiten crear outputs o hacer renames dentro del repo fallan cerrados; source_edit ofrece creación/borrado autorizado y `/tmp` es privado. La alternativa de output directories desechables necesita una implementación y verificación propias antes de habilitar builds que las requieran.
- Árboles de repo/support roots con archivos hardlinked se rechazan, incluidos caches/dependencies excluidos del análisis de source. Sockets/FIFO/devices en esos árboles también se rechazan. Caches compartidos por hardlinks necesitan copias independientes para ejecutar; no se interpreta un alias como aislamiento del host.
- Locks son locales al proceso. No se garantiza una transacción global contra editores externos del mismo usuario; los conflictos se preservan y la atribución por ventana lo declara. Ejecutar un único escritor MCP por workspace.
- Una revisión de requisitos invalida el PLAN anterior, incluso con planImpact local. Una revisión local puede producir un delta PLAN acotado; no se reutilizan slices con autoridad de v1.
- IDs canónicos de criterios durables permanecen como evolución futura. Este patch preserva el algoritmo de Failure Fingerprints y mide cierres por identidad del criterio reportado.
- El benchmark pagado ZombieBox/Quarkus contra V4.5.3.1 queda para después de activar esta versión. Medir credits/task, input tokens/task, first edit, repair p50/p95, premium share, rollovers, compactions, Validator→cheap, Advisor y duración, con tasks comparables y coverage suficiente. Los fixtures no prueban ahorro de créditos ni readiness de producción.
- Para activar una instalación global, distribuir esta versión con el instalador y reiniciar/reconectar MCP. Compilar el checkout sólo actualiza su propio dist.

`source_edit(operation="replace", edits=[{oldText,newText}], expectedHash=...)` permite modificar archivos grandes sin expandir todo el contenido al modelo. Cada oldText debe coincidir una sola vez; una coincidencia ausente/ambigua falla sin escribir. Mantiene el SHA previo y las mismas guardas de policy/scope; los textos no tocados se conservan.
