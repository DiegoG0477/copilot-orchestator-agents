# V5-alpha.2 / 1.5.2 — cobertura de ref/2_mejoras.md

La segunda revisión se aplica sobre alpha.1 / HEAD 63ba47f. El input de review no se modifica. Se conservan los contratos anteriores y se sustituyen los permisos de ejecución/source que esa revisión encontró insuficientes.

| Hallazgo | Cambio aplicado | Evidencia de regresión |
|---|---|---|
| P0 bash/python → Git push/deploy | Entry points instalados, canonicalizados y con propietario/permisos de confianza; hosts genéricos, wrappers, binaries del repo y modos exec/eval denegados siempre. Clasificación sobre identidad resuelta, antes de lanzar bwrap. | Git push, bash/sh/python/node/perl/env/npx, aliases/copias renombradas y npm exec/script arbitrario rechazados con tests/builds/unrestricted habilitados. |
| P1 DEC freshness | `decisionIsCurrent` en contexto/pending/finalize/planner, rutas Worker/Validator/Planner, presupuesto/rollover/envelopes. Request/resolution serializados con cambios de requisitos; dedup incluye versión y scope stale se rechaza antes de persistir. | DEC-v1 pending desaparece de capsule/sprint_context; pregunta repetida crea DEC-v2; scope stale no altera task; **MCP real** rechaza routingDecisionId v1 en v2. Advisor/Git conservan sus checks actuales. |
| P1 revisión local pierde obligación de PLAN | `planningRequired` monotónico se persiste al observar risk alto/PLAN; `planRevisionRequired` no puede borrarlo al revisar requisitos. Legacy infiere desde pointers históricos. Gates de spawn/continue/rollover requieren PLAN vigente. | Revisión local v2 conserva planningRequired=true y PLAN revision gate; restart conserva clasificación; source packs v1 quedan históricos. |
| P1 source RW sin CAS | Se eliminan sourceFiles/per-file RW binds: todo source es RO durante exec, independientemente de WRITE_SCOPE. Sólo source_edit publica cambios. | Build autorizado intenta write/truncate/create/delete/rename/chmod de source/Git: todos fallan. Source/mode del host y outputs de usuarios permanecen intactos. |
| P1 escala del sandbox/capture | Sin selección/open/mount RW por cada source. Hash cache bounded por dev/inode/size/mode/nlink/mtimeNs/ctimeNs para progreso/PatchGraph; full hashing para snapshots/Git recovery. Métricas de captura y sandbox explícitas; límites de layout/argv antes de spawn. | Warm capture no vuelve a leer blobs; cambios externos aun con mtime restaurado, modes, inode y delete coinciden con full capture. Fixture 1,000 sources + 1,000 dependencias: 15 FDs, cero source RW. |
| P1/P2 builds reales | outputDirs privados tmpfs por comando, incluso targets anidados inexistentes; skeleton de namespace readonly. Caches 0700 por tarea/workspace/repo: maven/gradle/npm/go/cargo. | npm build y javac instalado funcionan con outputs privados; npm build corre dos veces sin dejar target/module en host; source readonly; cached npm validation funciona, otra task comienza cold. Se rechazan masking de tracked/untracked source, protected paths, overlap, symlink y cache hardlink. |
| P2 artifact task isolation | SDK artifact_read fija taskId para Worker/Critic/Advisor; sólo CODE_PROFILE global es excepción. Outputs Worker/Validator/Git/CodeGraph incluyen task/version cuando corresponda. | Own artifact permitido, otro task/null-task denegado, global CODE_PROFILE permitido; unassigned worker no obtiene task artifacts. ART históricos no se reescriben. |
| P2 source_edit crash atomic | Temp sibling fsync; revalidación SHA/inode/versión/policy; rename replace, link exclusivo create, unlink delete; fsync directorio. Mode/owner preservados. Fallo después de publicar devuelve SOURCE_PUBLICATION_INDETERMINATE. | Fallos de rename/file fsync dejan original completo; fallo directory fsync deja nuevo completo y error indeterminado. Creator/edición concurrente preservados, escritores cooperantes producen un ganador y un conflicto. SIGKILL antes de publicación deja original y temp completo no promovido. |

## Verificación

`npm test` incluye las suites históricas, alpha.1, alpha.2, protocolo MCP offline y multirepo. Git, npm, bubblewrap, filesystem, aislamiento de red y procesos de crash/revocation son reales; modelos Copilot son simulados. El benchmark pagado ZombieBox/Quarkus no se ejecuta por estos tests.

`npm run benchmark:enforcement -- 1000 65536` crea y limpia una fixture local, sin modelos/red. Una ejecución de esta sesión produjo:

| Medición local | Resultado |
|---|---:|
| Source / dependencias ignoradas | 1,000 / 1,000 archivos |
| Bytes por source | 65,536 |
| Capture full | 814 ms, 65,536,013 bytes hasheados |
| Capture reuse cold | 774 ms, mismos bytes |
| Capture reuse warm | 115 ms, 0 bytes releídos, 1,001 hashes reutilizados |
| worker_exec cat | 59 ms total / 31 ms setup |
| FDs / mounts source RW | 15 / 0 |

Una sola fixture local no demuestra speedup en Quarkus/ZombieBox, ni ahorro de créditos. El escaneo de paths/capabilities/hardlinks/sockets sigue O(N); no se cachea su validez entre comandos. La metadata reuse depende de timestamps/inodes locales coherentes; para filesystem remoto o de resolución insuficiente usar `ORCHESTRATOR_REUSE_WORKTREE_HASHES=0` para full capture. Las métricas por run y `orchestration_metrics.worktreeCapture` exponen el coste observado.

## Contrato y límites

- La allowlist limita entry points/argv directos. **Un build/test autorizado ejecuta código del proyecto transitivamente.** No garantiza prohibir Git/deploy/red de todos sus hijos. Sin red (`none`/`localhost`) se mantiene aislamiento; `unrestricted` la concede también a esos hijos. No se monta HOME ni settings.xml/mavenrc globales con credenciales del host. Config de launcher Java/Maven y certificados públicos se montan filtrados. Secrets ya presentes en el repo siguen siendo accesibles a código del proyecto.
- Wrappers del repo (`mvnw`, `gradlew`), intérpretes directos y scripts arbitrarios no reciben una capability implícita; utilizar el toolchain instalado/verificado. No se implementa runProjectScript ni un parser de shell. Algunos toolchains fuera del sistema (p. ej. rustup/CodeGraph en HOME) quedan unavailable hasta disponer de una instalación confiable soportada.
- outputDirs permite como basename target/build/dist/.next/coverage/.pytest_cache, máximo 8, sin máscaras de source ni overlap. Son tmpfs privados por **comando**, de capacidad del sistema, descartados al terminar. No persisten para un segundo comando ni son ART automáticamente. Agrupar fases dependientes en la misma invocación del toolchain; stdout/stderr tienen handles. Layouts muy planos que excedan 256 descriptors, 32 KiB por argumento o 256 KiB de argv total fallan cerrados antes del spawn, en vez de EMFILE/ARG_MAX. Caches se reutilizan sólo en la misma tarea; no hay purga automática ni quota global en esta entrega.
- Hardlinks/sockets/FIFO/devices en los árboles realmente expuestos se siguen rechazando. El escaneo y binds por FD reducen alias/races, pero no constituyen una transacción contra reemplazos externos simultáneos del mismo UID. Entry points requieren ownership root y ausencia de permisos group/other-write en su path; una actualización externa privilegiada de ese toolchain no está serializada por el MCP.
- Atomicidad de publicación no es CAS global contra todos los escritores. Los escritores MCP cooperantes se serializan; la ventana final check/rename o check/unlink frente a un editor externo persiste. Antes de publicar, conflictos detectados conservan bytes externos. Después de un fallo de directory fsync, releer antes de reintentar. Puede quedar un temp tras SIGKILL; un crash de create entre link/unlink también puede dejar una segunda referencia al mismo inode. Conservar y diagnosticar esos archivos; no promover ni eliminar automáticamente una referencia ambigua.
- planningRequired no se degrada automáticamente. Si se necesita convertir una tarea coordinada en otra obligación simple, crear el objetivo adecuado; no usar una revisión local para saltarse PLAN. Constraints/preferences/policy materializadas siguen siendo durables; las DEC task-scoped históricas permanecen sólo para auditoría.
- La instalación global no se cambia ni se reinicia aquí. Distribuir código y skills 1.5.2, reiniciar/reconectar y luego comparar V4.5.3.1 contra V5-alpha.2 en tareas reales, con los campos del benchmark original. No se declaran resultados de coste/compactions/model quality no observados.
