Sí. Hice la **tercera review del PR #16** sobre el HEAD actual:

```text
PR #16
HEAD: afb7050ac804ec629bdbceb2d1533e947604732a
Version: V5-alpha.2 / 1.5.2

13 commits
54 archivos
+3033 / -659

CI #612: ✅ SUCCESS
PR: mergeable
```

La evolución desde la primera V5 es enorme. Los dos blockers principales de la segunda review —wrapper bypass y DEC stale— **sí quedaron cerrados**. Esta vez los hallazgos nuevos están casi todos en una capa diferente: **quién puede conceder capacidades al sistema**, no tanto qué puede hacer un worker una vez que las obtiene.

Mi evaluación subiría V5-alpha.2 a aproximadamente **9.2–9.4/10 como arquitectura alpha**.

## Lo que ya considero bien resuelto

| Problema anterior | Estado alpha.2 |
|---|---|
| `bash -lc → git push/deploy` | ✅ Cerrado |
| Python/Node/etc. como wrappers | ✅ Cerrado |
| Source RW mediante `worker_exec` | ✅ Source siempre RO |
| Cambios de source sin CAS | ✅ `source_edit` exclusivo |
| Publicación parcial/crash | ✅ temp + fsync + rename/link |
| DEC v1 reutilizada en v2 | ✅ Cerrado |
| Pending DEC vieja bloqueando v2 | ✅ Cerrado |
| Plan obligatorio perdido en revisión local | ✅ `planningRequired` durable |
| Artifacts cross-task | ✅ Aislados |
| Outputs de build | ✅ tmpfs privado |
| Caches | ✅ task-scoped |
| Hash de todo en cada captura | ✅ metadata hash reuse |
| Advisor one-shot → envelope | ✅ Cerrado |
| Git rollback | ✅ CAS + recovery |
| Context ROI histórico | ✅ Delta real |

Particularmente me gusta el nuevo principio:

```text
worker_exec
    ↓
SOURCE READ-ONLY

source_edit
    ↓
SHA/CAS + write scope
    ↓
atomic publication
```

Eso simplifica muchísimo el modelo de seguridad.

También es buena señal que empezaste a medir el propio overhead:

```text
1000 source files
1000 dependency files
64 KiB/source

capture full: ~814 ms
capture warm: ~115 ms
worker_exec cat: ~59 ms
sandbox setup: ~31 ms
source RW mounts: 0
```

No prueba performance real todavía, pero ya evita optimizar a ciegas.

---

# P0 — Supporting Read Roots todavía permiten exponer secretos del host

Este es el hallazgo más importante nuevo.

El sandbox de `worker_exec` sí tiene protección para cosas como:

```text
$HOME
~/.ssh
~/.aws
~/.config/gh
```

pero `context_read` no comparte esa política.

`resolveSupportPath()` básicamente convierte cualquier ruta en absoluta:

```ts
function resolveSupportPath(value: string) {
    ...
    return path.resolve(base, expanded);
}
```

y `resolveReadRoots()` acepta cualquier:

```text
regular file
directory
```

Entonces el supervisor podría persistir:

```text
supportingReadRoots = ["/home/diego"]
```

o incluso:

```text
["/home/diego/.ssh"]
```

Después el worker obtiene `context_read`.

Y para una lectura directa:

```text
root = ctx1
operation = read
path = ".ssh/id_ed25519"
```

`context_read`:

1. canonicaliza el path;
2. comprueba que siga dentro del root;
3. comprueba que sea regular;
4. **devuelve el contenido**.

El filtrado de dotfiles solamente ayuda al `grep` recursivo. No protege un `read` directo.

Esto significa que el filesystem sandbox puede estar perfectamente protegido mientras el propio MCP ofrece un canal de lectura fuera de él.

### Lo cerraría con una política única de read roots

Algo tipo:

```text
validateSupportRoot()
```

compartida por:

```text
context_read
worker_exec support mounts
Scout
Planner
Implementation
```

Hard deny:

```text
$HOME como root
/
~/.ssh
~/.gnupg
~/.aws
~/.azure
~/.config/gh
~/.kube
~/.docker
~/.netrc
~/.npmrc
credential stores
orchestrator internal state ajeno
```

Y evitaría que una raíz demasiado amplia permita después navegar hasta ellos.

Idealmente:

```text
support root =
    explicit file
    OR explicit sibling repo
    OR directory below configured context root
```

No cualquier directorio arbitrario.

Este sí lo pondría como **blocker antes del merge**.

---

# P0/P1 — Git todavía se autoriza mediante texto heurístico

La seguridad del Git operator es excelente **después** de que la operación se considera autorizada.

El problema está en cómo se decide que existe esa autorización.

Actualmente `requireTaskGitAuthorization()` concatena:

```text
task.goal
acceptanceCriteria
approvedScopeChanges
```

y busca palabras:

```ts
commit → /\bcommit.../
tag    → /\btag.../
push   → /\bpush.../
```

Esto produce falsos positivos conceptualmente peligrosos.

Por ejemplo:

```text
Goal:
"Investigar por qué git push falla contra origin"
```

contiene:

```text
push
```

por lo que puede satisfacer la autorización de:

```text
git_push_scoped
```

aunque la intención fuese **investigar**, no publicar.

Peor:

```text
"Revisar cómo funciona el tag actual"
```

contiene `tag`.

Y:

```text
"Analizar el historial de commits"
```

contiene `commit`.

### Hay además un bypass para fabricar `approvedScopeChanges`

`update_task` sigue exponiendo:

```text
approvedScopeChangesToAdd
```

con una descripción:

> Only add after explicit user approval.

Pero es una regla para el supervisor, no un guard del runtime.

Y `approve_scope_change()` también puede agregar directamente:

```text
approvedScopeChanges
```

sin exigir una `DEC-*` fresh concreta.

Por tanto:

```text
supervisor
   ↓
update_task(
  approvedScopeChangesToAdd=["push"]
)
   ↓
requireTaskGitAuthorization()
   ↓
"push" encontrado
   ↓
git_push_scoped
```

El `turnToken` prueba que estamos en un mensaje actual.

**No prueba que el usuario autorizó push.**

## Yo eliminaría por completo el textual authorization para Git

Ya tienes la infraestructura correcta:

```text
DEC
freshUserReply
requirementVersion
structured JSON
single use
bounds
```

Úsala.

Por ejemplo:

```json
{
  "operation": "push",
  "repo": "...",
  "remote": "origin",
  "branch": "...",
  "expectedCommit": "...",
  "tags": []
}
```

Entonces:

```text
git_push_scoped
    ↓
exact current DEC
    ↓
deterministic operator
```

Igual para tag.

Para commit local podrías permitir un envelope menos pesado:

```text
gitPolicy:
  commit: true
```

pero nunca inferirlo porque aparezca la palabra `commit` en el objetivo.

---

# P1 — `networkPolicy=unrestricted` sigue siendo una capability escalation del supervisor

Alpha.2 documenta correctamente algo importante:

> un test/build autorizado ejecuta código del proyecto y puede ejecutar Git/deploy/red transitivamente.

Exacto.

Por eso esto importa.

`set_execution_policy` puede pasar directamente:

```text
networkPolicy:
  none
  localhost
  unrestricted
```

sin una DEC fresh.

Con:

```text
networkPolicy=unrestricted
runTests=true
```

un test malicioso del repo puede hacer:

```text
HTTP → Internet
```

y leer contenido del propio repo.

El worker no necesita llamar `curl`; el código del test puede abrir sockets.

El sandbox ya no puede impedirlo porque explícitamente le concediste red host.

### Haría capability escalation monotónica

Reducciones:

```text
unrestricted → localhost
localhost → none
```

pueden hacerse sin confirmación.

Expansión:

```text
none → localhost
localhost → unrestricted
none → unrestricted
```

requiere:

```text
current DEC
freshUserReply=true
resolutionCode=authorize_network
```

Y especialmente `unrestricted` debería llevar bounds exactos.

---

# P1 — Los envelopes antiguos todavía no siguen el estándar nuevo de autorización exacta

Advisor y Git history están muy bien diseñados:

```text
user answer JSON
    ==
requested bounds
```

Pero no todos los envelopes funcionan así todavía.

## Cheap rollover

`set_rollover_authorization()` comprueba:

```text
fresh budget DEC
resolutionCode=authorize_cheap_rollovers
```

pero después los siguientes valores vienen del supervisor:

```text
maxRollovers
maxTaskAiCredits
until
```

sin comprobar que estuvieran contenidos exactamente en el answer del usuario.

## Premium default

Lo mismo para:

```text
maxDefaultLanes
maxAiCredits
until
```

`authorize_default_envelope` prueba que el usuario aceptó *un envelope*, pero no necesariamente **ese envelope**.

## Validator

`set_validation_authorization()` ni siquiera requiere una DEC.

Puede conceder:

```text
readonly
focused_tests
docker_readonly
maxTaskAiCredits
```

basándose en la instrucción al supervisor.

---

Creo que V5 ya está suficientemente madura para unificar esto.

# `AUTHORIZATION_GRANT`

Algo como:

```json
{
  "kind": "cheap_rollover",
  "taskId": "ZB-006",
  "requirementVersion": 4,

  "bounds": {
    "maxRollovers": 4,
    "maxAiCredits": 60
  },

  "decisionId": "DEC-...",
  "grantedAt": "...",
  "expiresAt": "...",
  "consumed": {}
}
```

Y lo mismo para:

```text
network
validation
default
git
advisor
external read root sensible
```

Entonces el principio queda universal:

> **el modelo recomienda; el usuario autoriza; el control plane materializa exactamente esa autorización.**

---

# P1/P2 — El sandbox puede romper workflows reales con wrappers versionados

Esto no es una vulnerabilidad.

Es un problema de compatibilidad que creo que vas a notar inmediatamente en el benchmark.

Ahora se deniegan:

```text
./mvnw
./gradlew
repo scripts
user-local toolchains
```

y sólo se aceptan entrypoints instalados y verificados en:

```text
/usr/bin
/bin
/usr/local/bin
```

Esto es seguro.

Pero Quarkus usa frecuentemente:

```text
./mvnw
```

y proyectos Gradle:

```text
./gradlew
```

precisamente para fijar la versión correcta.

También tus entornos reales pueden tener toolchains administrados por:

```text
SDKMAN
fnm
nvm
mise
~/.local
```

Alpha.2 los rechazará.

### Hay una asimetría conceptual

Ya permites:

```text
npm run test
mvn test
gradle test
```

los cuales ejecutan **código controlado por el repo**.

Por tanto, prohibir siempre un `mvnw` cuyo hash está fijado al baseline aporta menos seguridad adicional de la que parece.

Yo añadiría más adelante:

```text
trustedProjectWrapper
```

con:

```text
exact path
expected SHA256
baseline identity
executionPolicy
networkPolicy
no source RW
```

Ejemplo:

```json
{
  "path": "mvnw",
  "sha256": "...",
  "kind": "maven-wrapper"
}
```

No lo haría antes de cerrar los P0.

Pero sí **antes de usar Quarkus como benchmark representativo**, porque si V5 usa Maven del sistema y V4 usa `mvnw`, ya no comparas exactamente el mismo workload.

---

# P2 — Hardlink scanning probablemente choque con pnpm y algunos caches

Ahora haces correctamente:

```text
assertUnaliasedTree()
```

antes de montar roots.

Eso evita que un hardlink dentro del repo sea un alias a un archivo sensible externo.

Excelente desde seguridad.

Pero también significa que un árbol con dependencias que legítimamente usan hardlinks puede ser rechazado.

Esto puede aparecer con:

```text
pnpm
certain package stores
some build caches
```

El PR lo documenta explícitamente.

No es un bug escondido.

Pero tu benchmark de enforcement actual usa:

```text
node_modules
1000 regular files
```

no un `node_modules` real generado por npm/pnpm.

Añadiría un fixture real:

```text
npm install
pnpm install
```

y comprobaría cuánto tarda/falla el scan.

Especialmente pensando en tus proyectos Next.js.

---

# P2 — `set_execution_policy` debería validar la policy antes de persistirla

Actualmente puedes persistir:

```text
outputDirs
caches
```

y las validaciones fuertes ocurren posteriormente cuando `worker_exec` llama:

```text
validatedOutputDirs(...)
taskCaches(...)
```

Eso significa que:

```text
set_execution_policy
→ success

worker starts
→ OUTPUT_SCOPE_DENIED
```

será posible para configuraciones inválidas.

No compromete seguridad porque falla cerrado.

Pero para UX/control plane preferiría:

```text
set_execution_policy
    ↓
validateExecutionPolicy(repo, policy)
    ↓
persist
```

especialmente:

```text
output overlap
tracked source masking
cache names
network transitions
```

Así una policy durable siempre es ejecutable.

---

# P2 — `source_edit(create)` aún puede dejar directorios vacíos tras fallo

La atomicidad del archivo mejoró muchísimo.

Pero para create haces antes:

```ts
mkdir(parent, { recursive: true })
```

Si después ocurre:

```text
policy revoked
concurrent creator
fsync error before publication
```

puedes dejar:

```text
directorios nuevos vacíos
```

aunque el archivo no haya sido publicado.

No es grave.

Pero si quieres semántica transaccional limpia, puedes:

- registrar qué directorios creó el operation;
- eliminarlos al rollback si continúan vacíos;
- nunca borrar directorios preexistentes.

Lo pondría como polish.

---

# Algo que dejaría exactamente como está: transitive build-code limitation

Me gustó mucho que no intentaras “resolver” mi finding anterior con una falsa promesa.

La documentación actual dice claramente:

> La allowlist controla entry points, no todos los procesos hijos.

Eso es correcto.

Si ejecutas:

```text
mvn test
npm test
gradle build
```

estás ejecutando código del proyecto.

No existe una allowlist de `argv[0]` que pueda demostrar qué hará todo el árbol de procesos.

La solución correcta es exactamente la que planteaste:

```text
source RO
private HOME
sanitized env
network none by default
private output dirs
task caches
```

y documentar que:

```text
network=unrestricted
```

es una decisión de confianza.

No intentaría meter seccomp/eBPF ahora.

---

# Algo que también dejaría: hash reuse

El cache ahora usa:

```text
dev
inode
size
mode
nlink
mtimeNs
ctimeNs
```

y tus tests incluyen:

```text
same-size external edit
mtime restored
mode change
inode replacement
delete
```

comparándolo con full capture.

Para un filesystem local normal me parece un compromiso razonable.

Además tienes:

```text
ORCHESTRATOR_REUSE_WORKTREE_HASHES=0
```

para casos dudosos/remotos.

Eso está bien planteado.

---

# CI / regresiones

El HEAD actual tiene:

```text
CI #612
typecheck-and-build → SUCCESS
```

con instalación real de bubblewrap/toolchain y:

```text
npm test
```

La suite ahora incluye las regresiones anteriores más:

```text
alpha1
alpha2
MCP stdio
multirepo
```

Y los tests alpha2 ya son bastante agresivos:

```text
wrapper aliases
renamed executables
source write attempts
network listener real
FD leak
layout budgets
DEC stale
atomic publication failures
SIGKILL
concurrent writers
hash reuse
Git CAS rollback
```

Ésta ya me parece una **suite de regresión seria**.

---

# Estado de las tres reviews

La progresión se ve bastante clara:

| Área | V5 inicial | alpha.1 | alpha.2 |
|---|---:|---:|---:|
| Durable state | 9.3 | 9.4 | **9.5** |
| Repair control | 9 | 9.3 | **9.3** |
| Context engineering | 8.5 | 9.2 | **9.3** |
| executionPolicy | 6 | 9 | **9.5** |
| Write scope | 5.5 | 9 | **9.6** |
| Source concurrency | 6 | 7.5 | **9** |
| Trace boundaries | 7.5 | 9 | **9** |
| Git history safety | 9 | 9.5 | **9.6** |
| Sandbox | 5.5 | 8.5 | **9.2** |
| Artifact isolation | 7 | 8.5 | **9.5** |
| Context ROI | 7 | 8.5 | **9.2** |
| Regression coverage | 9 | 9.5 | **9.7** |
| Control-plane authz | ~7 | ~7.5 | **7.5** |
| Real toolchain compatibility | ~7 | ~6.5 | **7?** |

El nuevo cuello de botella ya no es el worker.

Es:

> **cómo el supervisor obtiene autoridad para ampliar capacidades.**

Eso, paradójicamente, es buena señal: significa que las capas inferiores ya están bastante endurecidas.

---

# Qué cambiaría antes de mergear

Yo ya no haría una “alpha.3 arquitectónica”.

Haría un patch corto centrado únicamente en **authorization consistency**.

Prioridad:

1. **Bloquear support roots sensibles en runtime.**
2. **Eliminar autorización Git por búsqueda textual.**
3. **Quitar `approvedScopeChangesToAdd` libre o exigir DEC current/fresh.**
4. **Exigir DEC exacta para `networkPolicy=unrestricted`.**
5. **Hacer rollover/default/validation envelopes estructurados y exact-match como Advisor.**

Después de eso:

## mergearía V5-alpha.

Y dejaría como follow-up operativo:

- trusted `mvnw/gradlew` por hash;
- pnpm/hardlink compatibility;
- prevalidación de outputDirs/caches;
- limpieza de orphan temps/empty dirs;
- cache quotas/purge.

---

# Después sí: parar de diseñar y medir

En este punto seguir añadiendo arquitectura sin datos reales empieza a tener rendimientos decrecientes.

Después del patch de authz, yo instalaría 1.5.x en ambas laptops y repetiría exactamente los dos workloads que nos dieron la baseline:

```text
ZombieBox
  ZB/Soloist-like work

Quarkus
  API/service/migration/test work
```

comparando:

```text
V4.5.3.1
vs
V5
```

con:

```text
AI credits/task
input tokens/task
tool calls
wall-clock
time-to-first-edit

repair depth p50
repair depth p95

Validator→cheap cycles
rollovers
compactions

MAI %
Luna %
Sonnet %

Critic calls
Advisor calls

TASK_CAPSULE size
artifact_read calls
CodeGraph calls

worktree capture overhead
sandbox setup overhead
```

Porque ahora sí tenemos una V5 suficientemente completa como para responder la pregunta realmente interesante:

> **¿el context engineering + deterministic control plane consigue que MAI/Luna produzcan más trabajo útil por crédito y por minuto que V4.5.3.1?**

Mi expectativa sigue siendo que sí, pero alpha.2 ya está en el punto donde conviene dejar de inferirlo y medirlo.
