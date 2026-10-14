# GitHub Copilot CLI integration

**Deprecated as a supervisor (2026-10-09).** Prefer `agy-orchestrator` or `codex-orchestrator`. This integration remains for compatibility and critical fixes, without new supervisor-specific features or repeated performance benchmarks. Copilot SDK/CLI workers remain supported. The instructions below describe the retained legacy integration.

Supported Copilot CLI contract: **>= 1.0.95**. The installer and `copilot-cli-orchestrator` launcher run a preflight before use. The preflight validates the binary version, an observable authentication source, and whether a project-level `.mcp.json` / `.github/mcp.json` shadows the user-level `copilot-workers` definition with an incompatible server.

The installer registers the `copilot-workers` stdio MCP in the active Copilot config directory (`COPILOT_HOME` when set, otherwise `~/.copilot/mcp-config.json`) and installs the `copilot-orchestrator` custom agent under `agents/`. The agent is intentionally restricted to the public `work_*` supervisor tools.

Start from the target repository with:

```bash
copilot-cli-orchestrator
# or
copilot --agent copilot-orchestrator
```

Every engineering request starts with `work_begin`. For a new objective use `work_begin(client="copilot-cli", objectiveKey=..., title=..., goal=..., acceptanceCriteria=[...])`. If the user explicitly names an existing durable task (for example `ORCH-009`), use `work_begin(client="copilot-cli", resumeTaskId="ORCH-009")`; never reconstruct its objectiveKey or create a replacement task. Do **not** fabricate a `requestId`; it is optional input and only appropriate when the host exposes a real stable message identifier. The MCP issues/rebases the authoritative requestId and returns it inside `workContext`. Copy all server-issued `workContext` fields unchanged and provide every operation-specific required field. If `work_begin` fails, retry `work_begin` directly rather than probing `work_status`, `work_wait`, or `work_usage` without context. Missing facade context/semantic arguments return structured `blocked/missing/next` repair payloads instead of transport validation failures.

## MCP precedence and trust

Copilot CLI loads project MCP configuration while walking from the current directory to the Git root. A closer project definition named `copilot-workers` overrides the user-level server. The launcher therefore fails closed on a conflicting definition instead of silently using the wrong MCP. Project-level MCP still depends on Copilot folder trust.

Inspect the effective server with:

```bash
copilot mcp get copilot-workers --json
```

## Authentication

The preflight accepts an observable supported credential source: BYOK configuration, `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`, stored Copilot login state, or authenticated GitHub CLI fallback. The installer also requires model-catalog discovery to succeed; it no longer completes an unusable profile-based installation after SDK authentication/catalog failure.

## Real E2E validation

Model-free CI continues to validate contracts. A separate live test exercises the real binary, custom agent, user MCP, supervisor facade, worker implementation, Validator and publication in a temporary Git repository:

```bash
ORCHESTRATOR_LIVE_COPILOT_E2E=1 npm run smoke:v63:copilot-cli:live
```

This test is intentionally opt-in because it performs authenticated real model calls (minimum session ceiling 30 AI credits). It never commits, pushes or creates a PR.

Official setup references:
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-custom-agents-for-cli
- https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference
- https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli

### Git granular sin tocar staging ajeno

Prefiere `work_git(action:"commit_changes")` para commits nuevos: bundle con `parameters.operations:[{key:"commit-1",kind:"commit",bounds:{repo,expectedHead,message,paths,patches,strategy:"isolated",source:"worktree"}}]`. Ejecuta `commit_changes` con `expectedHead,message,paths,patches,source,bundleId,operationKey` planos dentro de parameters, sin un objeto bounds. `strategy` pertenece sólo a los bounds de la operación en el bundle. `source:"index"` selecciona el contenido staged; `patches:[{path,patch}]` selecciona hunks exactos contra HEAD. Usa rutas de archivos concretos (para renombrar, antigua y nueva), nunca `.` ni directorios. El índice aislado conserva staging ajeno; si dos selecciones se solapan de forma incompatible, devuelve conflicto sin reemplazar el índice real. `diff` (opcional `cached:true`) y `log` permiten revisar sin workers.

Para varios commits, usa operaciones separadas y `expectedHead:"$commit:<key-anterior>"`; push puede usar el mismo vínculo en expectedCommit. Cada `commit_changes` produce un recibo y puede recuperarse/releerse con el mismo bundle/key tras una interrupción. No recrees el bundle mientras exista una transacción pendiente.

`work_git(action:"history")` admite `operation:"amend"` (mensaje y/o paths/hunks) y `operation:"reset_soft"` (target SHA completo de un ancestro, sin message/paths/patches). Usa bundle `kind:"history"` con esos mismos bounds y source; requiere alcance `history` explícitamente pedido por el usuario, separado de commit/push. Reset soft conserva índice y working tree; después `commit_changes(source:"index")` puede combinar los cambios. Se guarda un backup ref, se comprueba HEAD mediante CAS y se rechaza reescribir HEAD contenido en refs remotas conocidas. No hay force-push.

Contrato exacto de Git: `work_git(action:"bundle",parameters:{operations:[{key:"commit-1",kind:"commit",bounds:{repo:"<repo>",expectedHead:"<HEAD>",message:"<mensaje>",paths:["<archivo>"],strategy:"isolated",source:"worktree"}},{key:"push-1",kind:"push",bounds:{repo:"<repo>",remote:"origin",branch:"<rama>",expectedCommit:"$commit:commit-1"}}]})`. Sustituye los placeholders con valores revisados; incluye push sólo si fue pedido. **key** identifica cada elemento de operations. Al ejecutar usa **operationKey**: `work_git(action:"commit_changes",parameters:{bundleId:"<ID devuelto>",operationKey:"commit-1",expectedHead:"<HEAD>",message:"<mensaje>",paths:["<archivo>"],source:"worktree"})`. No hay un kind/type/bounds en la raíz del bundle. Los errores son inline y señalan el campo concreto; corrígelo una vez y comunica un bloqueo persistente, sin tantear otras acciones ni recurrir a usage/log para averiguar el contrato.

### Acceptance and incident reporting

For a new objective, supply nonempty `acceptanceCriteria` covering every requested behavior with observable checks (for a public MCP tool: discovery plus an actual call and its effects). Existing tasks resume by `resumeTaskId`; never rewrite historical evidence. `acceptanceAssurance.explicitContract=false` means functional completeness was not established. Nonempty coverage is model assessed, not a guarantee of semantics.

Use `work_report_issue({category, message, tool?, severity?, incidentAt?, details?})` to record observed failures locally, including failures before `work_begin`. `details` is at most 20 short string fields. Do not send credentials or private reasoning. Only `recorded:true` acknowledges persistence; it does not mean the issue was fixed.

Para verificar el runtime MCP usa primero `work_usage({kind:"runtime"})`, sin abrir tarea ni Scout: devuelve identidad del proceso, BUILD_INFO capturado al cargar y herramientas expuestas. El HEAD de `work_git(status)` pertenece al repositorio, no demuestra la versión instalada. BUILD_INFO describe procedencia de fuentes; no certifica bytes cargados, y si falta la procedencia es desconocida. Un `COMPLETION_CLAIM_GUARD` rechaza texto final, no significa worker activo: lee una vez el artifact rechazado si se proporciona y respeta stop/noAutomaticRetry; no repitas Scout ni investigues mediante Git vacío.

Git de lectura: `work_git(action="log",parameters={maxCount:5})` pide cinco commits; `limit` y `offset` son caracteres, normalmente omítelos. Para comparar revisiones usa `ref:"HEAD~1..HEAD"`; `paths:["ref/notes.md"]` filtra rutas. No uses diff del working tree limpio como lectura de archivos. Para validar un objetivo preciso sin Scout, `parameters.allowWithoutEvidenceReason` debe explicar el objetivo conocido y por qué no se necesita Scout; no inventa autorización ni evidencia.

Diagnóstico de solo lectura: entrega solo afirmaciones respaldadas por EVID; conserva condiciones de rol/tenant y distingue datos sintéticos de producción. No inventes columnas, rutas ni consultas al resumir; si faltan, declara pseudocódigo o el dato pendiente. Una conexión API separada no verifica cambios aún sin commit en otra transacción. Si work_investigate devuelve operationId, continúa work_wait con ese ID hasta recibir el resultado; una respuesta accepted no es un diagnóstico completado.

## Blocked states and worker stops

- A blocked task after `NEEDS_DECISION` (`needsDecision`, requirement ambiguity) or `NEEDS_APPROVAL` (`needsApproval`, scope) has a pending DEC. Show the user the ambiguity and the interpretations, do not choose one yourself, resolve with `work_decide(action="resolve", parameters={decisionId, answer, resolutionCode, freshUserReply:true})` only after a new user message, then continue the same task.
