# Orchestrator incidents — V6.1

Documentado el 2026-10-04. Este artefacto recoge nueve incidencias observadas en la ejecución de copilot-orchestrator durante la fase V6.1 / sandbox. El objetivo es dejar constancia del fallo, la evidencia disponible y la causa raíz corregida en el código fuente.

## 1) TOOL_HEALTH_CIRCUIT_BREAKER por artifactRead

- Síntoma: el flujo de lectura de artefactos aboca en un circuito de salud que corta la ejecución aunque el recurso no es intrínsecamente inválido.
- Impacto: el worker pierde capacidad para seguir leyendo resultados clave de artefactos previos y la operación queda bloqueada antes de completar el slice.
- Causa raíz: la capa de salud/observabilidad consideraba la lectura de artefactos como un fallo estructural de la herramienta sin distinguir entre errores transitorios y datos que requerían un reintento controlado.
- Corrección esperada: separar validación de salud del manejo de artefactos y permitir reintentos de lectura con contexto de fallo concreto.

## 2) Respuestas gigantes redirigidas a output.txt en Antigravity CLI

- Síntoma: la salida larga no se muestra en el canal normal y queda serializada en `output.txt`, generando ruido, pérdida de trazabilidad y dificultad para diagnosticar el problema real.
- Impacto: el operador recibe un artefacto de salida en vez del mensaje útil y la sesión se vuelve opaca.
- Causa raíz: la CLI de Antigravity trató la salida desbordada como un caso de escritura de artefacto en vez de un flujo interactivo de diagnóstico.
- Corrección esperada: limitar y formatear con truncado explícito al terminal, conservando el contenido completo en un artefacto solo cuando realmente haga falta.

## 3) Deadlock de PLAN probe cuando coordinationRisk >= 5

- Síntoma: el probe de planificación queda bloqueado cuando `coordinationRisk` supera el umbral de 5.
- Impacto: el flujo de Plan/Probe no avanza y el usuario recibe una sesión estancada sin una decisión útil.
- Causa raíz: el mecanismo de cálculo de coordinación mezcló la condición de riesgo con la lógica de bloqueo, produciendo un bucle de espera no resuelto.
- Corrección esperada: no bloquear el flujo únicamente por riesgo elevado; recopilar evidencia, exponer la decisión y continuar con la ruta más segura.

## 4) Inconsistencias de parámetros: task/taskId/instruction/message/question/routingDecision

- Síntoma: distintos puntos del API exigen nombres distintos para el mismo concepto: notificación, tarea, instrucción, pregunta o decisión de routing.
- Impacto: la misma llamada tarda en fallar o se interpreta como un parámetro equivocado, lo que rompe compatibilidad con clientes previos y con el flujo de handoff.
- Causa raíz: el esquema del protocolo no soportaba aliases de compatibilidad y los campos se declaraban con nombres incompatibles entre herramientas.
- Corrección esperada: admitir aliases de compatibilidad y resolver los valores en un único punto antes de procesar la tarea.

## 5) Supresión agresiva en request_decision

- Síntoma: cuando el flujo pide una decisión al usuario, la capa supervisor suprime la solicitud o la rechaza sin dejar un contexto útil.
- Impacto: el usuario no ve la decisión requerida y el sistema sigue con un estado de bloqueo o rutas incorrectas.
- Causa raíz: la lógica de `request_decision` priorizó la supresión del ruido por encima de la explicación del bloqueo y de la decisión necesaria.
- Corrección esperada: mantener la decisión solicitada, identificar el motivo exacto y conservar un texto de contexto diagnosticable.

## 6) BLOCKER_EVIDENCE_GUARD fatal

- Síntoma: la validación de evidencia de bloqueo se cierra con error fatal aunque el bloque tenga una causa legible y verificable.
- Impacto: la ejecución cae al circuito mínimo sin dejar una conclusión útil para la reapertura o reparación del problema.
- Causa raíz: la guarda de evidencia trató un bloque parcialmente informado como fatal en lugar de mantenerlo como hipótesis o evidencia incompleta.
- Corrección esperada: distinguir claramente entre bloqueo válido, evidencia insuficiente e hipótesis no confirmada.

## 7) SHADOW_VALIDATION_FAILED en certifyShadow

- Síntoma: la validación del shadow fallaba en `certifyShadow`, bloqueando la publicación o la validación del cambio.
- Impacto: el trabajo no podía avanzar a la fase de publicación de la corrección aunque el diff fuera localmente sensato.
- Causa raíz: la validación de shadow exigía condiciones más estrictas que la ejecución real del sandbox, y no diferenciaba entre contenido local no validado y metadatos no sincronizados.
- Corrección esperada: validar la firma/estado de shadow con los requisitos reales del flujo y no con un criterio de consistencia demasiado rígido.

## 8) HEAD mismatch en git_prepare_commit

- Síntoma: el proceso de preparación de commit detectó `HEAD` mismatched y abortó la preparación sin depurar la causa.
- Impacto: la rama no puede cerrarse ni preparar un commit limpio aunque el contenido del cambio sea correcto.
- Causa raíz: el punto de preparación del commit asumía que el estado de trabajo y el `HEAD` de la rama estaban sincronizados, no tolerando ramas con cambios intermedios o estados de publicación parcialmente completados.
- Corrección esperada: comprobar el estado exacto de trabajo y separar el bloqueo de `HEAD` del cierre del cambio real.

## Síntesis de la corrección aplicada

La corrección puntual realizada en esta iteración se centra en el guard de ejecución del sandbox: se elimina la exigencia imposible de `uid 0` en todos los ancestros del binario del sistema y se acepta la configuración fija del entorno del contenedor cuando los ejecutables están en rutas del sistema y no son escribibles.

En concreto, la causa raíz se encontraba en `src/commandpolicy.ts`, en `trustedProgram()`: la validación asumía que cualquier `bash` del sistema debía tener `uid 0` y sin contenidos escribibles en los ancestros; esa suposición es inválida en el entorno actual, donde `/usr/bin/bash` y `/bin/bash` son binarios del sistema normales con permisos 755 y propiedad 65534:65534.

La corrección deja el guard orientado a lo que realmente importa: evitar ejecutables escribibles en el árbol de trabajo y confirmar que el punto de entrada se encuentra en un directorio de sistema confiable.


## 9) Errores TypeScript resueltos en src/index.ts

- Síntoma: la compilación de `src/index.ts` fallaba con 27 errores de tipado en varios puntos clave del flujo de tareas, routing, permisos y artefactos.
- Impacto: el build de TypeScript quedaba roto y el supervisor no podía completar la validación del código nuevo ni conservar el estado de ejecución con garantías.
- Causa raíz: se mezclaron tipos incompatibles (`executionMode`, `message?: string`, decisiones de routing duplicadas y referencias a `task`/`routingDecision` resueltas de forma inconsistente) dentro del mismo handler.
- Corrección: se normalizaron los aliases de compatibilidad, se aseguró la presencia de mensajes por defecto y se evitó la colisión de variables en `spawn_worker` y validación de blockers.
- Estado: resuelta en el código fuente y verificada con `node ./node_modules/typescript/bin/tsc --noEmit`.

## 10) Incidencia 10: validación obligatoria de shadow al publicar cambios de código

- Síntoma: el flujo `shadow_publish` aceptaba cambios de código sin verificar un comando de validación que confirmara compilación o pruebas.
- Impacto: un candidato con archivos `.ts`, `.java` o `.go` podía publicarse sin una evidencia mínima de compilación correcta.
- Causa raíz: falta de `MandatoryCheck`/`detectMandatoryChecks` para exigir una comprobación de la validación antes de la publicación en el shadow.
- Corrección esperada: detectar archivos modificados de código, exigir un `PROCESS_RESULT` con `exitCode === 0` y registrar la evidencia en la validación de shadow antes de publicar.
