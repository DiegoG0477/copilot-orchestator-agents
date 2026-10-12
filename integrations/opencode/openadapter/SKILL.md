---
name: orch-openadapter
description: Consultar el balanceador o aplicar el modo solicitado explícitamente por el usuario.
---

OpenCode descubre esta skill en `~/.config/opencode/skills/orch-openadapter/SKILL.md`. Interpreta el modo indicado en lenguaje natural; no presupongas sintaxis `$skill`.

Reutiliza el workContext vigente. Para status llama work_balancer_status. Para un cambio explícito llama work_set_mode con mode HYBRID, PRIMARY o FALLBACK, strict y userInstruction literal. El modo solo afecta lanzamientos futuros. El supervisor OpenCode sigue en Go en ambos modos. Nunca selecciones proveedor/modelo en lanzamientos ni llames certify, refresco de catálogo o reinicio de breakers. Si faltan certificaciones o autorización, conserva la tarea y comunica el bloqueo. No atribuyas cuota estimada de Go al saldo real.
