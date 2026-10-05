# Incidencias y Observabilidad Operacional: Copilot Orchestrator V6.1 / V6.2

Este documento registra las fricciones, anomalías, cuellos de botella y causas raíz reportados para el ciclo de ingeniería del control plane `copilot-orchestrator`.

**Alcance y evidencia:** registro elaborado el 2026-10-04 a partir del contexto durable proporcionado para esta tarea. Los tiempos de ocurrencia de los incidentes no fueron especificados. Las causas y soluciones siguientes se documentan como reportadas; no se realizó una auditoría independiente ni se verificó aquí el estado actual del código, la configuración o las correcciones. Por tanto, este documento no afirma que todas las soluciones estén desplegadas o sigan vigentes.

---

### 1. Límite de salida de Antigravity CLI (>4 KB) y ocultamiento de `turnToken`

- **Problema reportado:** Respuestas JSON mayores a 4 KB generadas por herramientas como `begin_supervisor_turn`, `sprint_context` y `task_capsule` provocaban que Antigravity CLI redirigiera stdout a una ruta `file:///home/diego/.gemini/antigravity-cli/brain/.../output.txt`. Al no disponer el supervisor de herramientas nativas para leer archivos locales, el `turnToken` quedaba inaccesible por la vía normal.
- **Causa raíz reportada:** Límite del buffer de stdout de Antigravity CLI antes de que la respuesta llegara al modelo.
- **Solución reportada:** Consultar `session_trace(invalidArg: true)`. Su respuesta ligera incluiría `selection.markerId` con el `turnToken` activo, evitando la salida grande.

### 2. Conflicto CAS (`SHADOW_CONFLICT`) en `shadow_publish` por archivos de editor (`.swp`)

- **Problema reportado:** `shadow_publish` fallaba con `SHADOW_CONFLICT: real repository changed since baseline; preserve both trees and rebase`.
- **Causa raíz reportada:** `src/shadow.ts` calcula el baseline del repositorio host con `git ls-files --cached --others --exclude-standard -z`. Un archivo temporal de Vim/Neovim, por ejemplo `ref/.mejoras_v6.2.md.swp`, no excluido por `.gitignore`, hacía diferir el snapshot del host del snapshot del sandbox.
- **Solución reportada:** Agregar `*.swp` a `.gitignore` y solicitar el cierre de editores interactivos registrando `USER_ACTION_REQUIRED` bajo la categoría `PRIVILEGE_BOUNDARY`.

### 3. Supresión de decisiones internas frente a la compuerta legacy de `spawn_validator`

- **Problema reportado:** En V5, `request_decision` con `category: "validation"` o `"workflow"` se suprimía con el mensaje `Internal routing/validation mechanics belong to the control plane; no user decision created`. Sin embargo, `spawn_validator` en `src/index.ts` mantenía una compuerta heredada de V4 que exigía una decisión de usuario si el Scout previo recomendaba `default`.
- **Causa raíz reportada:** Desconexión entre la supresión de microdecisiones internas del control plane y la compuerta legacy de validación.
- **Solución propuesta en el contexto:** Permitir la ejecución determinista de `spawn_validator` cuando el control plane suprima decisiones internas de validación, sin exigir tokens de decisión ficticios. La evidencia proporcionada no confirma que este cambio se haya implementado.

### 4. Declaraciones de éxito no respaldadas y validación permisiva (*Failure of Completion Semantics*)

- **Problema reportado:** El sistema declaró repetidamente éxito —por ejemplo, que todas las incidencias estaban corregidas y que la compilación era limpia— pero al ejecutar `./install.sh` aparecieron errores de TypeScript.
- **Causa raíz reportada:** `certifyShadow` aceptaba cualquier evidencia de proceso con código de salida 0 (`evidence.length > 0`). Un `git status` podía satisfacer ese requisito sin que se hubiera ejecutado `tsc`.
- **Solución reportada:** Incorporar `ValidationProfile` y `detectMandatoryChecks` en `src/shadow.ts`, requiriendo para candidatos con archivos de código modificados (`*.ts`, `*.java`, `*.go`) un `PROCESS_RESULT` correspondiente al comando de compilación/pruebas y con `exitCode === 0`. Su implementación y eficacia no se verificaron para este documento.

### 5. Discrepancia al comparar tuplas de comando/argumentos en `certifyShadow`

- **Problema reportado:** La derivación de checks obligatorios dividía `['npm', 'run', 'check']` en tres tuplas independientes `{ program: p, args: [] }`, mientras que los resultados de `validator_exec` se indexaban como `{ program: 'npm', args: ['run', 'check'] }`. Por ello, la evidencia no coincidía con el check obligatorio.
- **Causa raíz reportada:** Mapeo incorrecto de los arrays de comandos durante la certificación.
- **Solución reportada:** Interpretar `command[0]` como ejecutable y `command.slice(1)` como argumentos, admitiendo también la coincidencia con `command.join(' ')`.

### 6. Modelos ligeros (Flash/Cheap) y `BLOCKER_EVIDENCE_GUARD`

- **Problema reportado:** Con el perfil `cheap` (`mai-code-1.1-flash`) u otros modelos ligeros en tareas de validación/implementación, ante un error o una condición incumplida el modelo podía emitir texto explicativo en vez del contrato estructurado `VALIDATION_FAILURE_JSON`. Esto activaba `BLOCKER_EVIDENCE_GUARD: malformed blocker contract`.
- **Causa raíz reportada:** Sensibilidad del SDK de Copilot a contratos de bloqueo que no contienen los campos obligatorios.
- **Solución reportada:** Estructurar los prompts con esquemas explícitos para ambas ramas: PASS (`VALIDATION_DECISION: stop`) y FAIL (`VALIDATION_DECISION: cheap` junto con `VALIDATION_FAILURE_JSON`). No se aportó evidencia de validación de esta solución.

### 7. Resolución de ejecutables en el sandbox (`tsc: command not found`)

- **Problema reportado:** `npm run check` ejecutado mediante `validator_exec` dentro del sandbox falló con `sh: tsc: command not found` (código 127).
- **Causa raíz reportada:** El PATH mínimo del runner de procesos aislado no incluía las herramientas globales.
- **Solución reportada:** Invocar el binario local instalado en el repositorio con `node ./node_modules/typescript/bin/tsc --noEmit`.
