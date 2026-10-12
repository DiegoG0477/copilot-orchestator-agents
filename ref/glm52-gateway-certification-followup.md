# GLM-5.2: controles implementados y certificación rechazada por la nueva cohorte

La cohorte funcional de veinte casos está conservada en
[v7-go-auditor-evaluation-20261012.json](v7-go-auditor-evaluation-20261012.json).
No habilita riesgo alto; Sonnet conserva ese rol.

## Qué informa el servicio

El 12 de octubre de 2026, `GET /v1/models` permitió `0G-GLM-5.2` en
la cuenta Go, pero omitió contexto e infraestructura. El endpoint de detalle
`GET /v1/models/0G-GLM-5.2` tampoco añadió esos campos.

La [documentación de chat](https://docs.openadapter.dev/docs/endpoints/chat-completions)
describe selección automática de proveedor. Su lista de parámetros no documenta
selección de infraestructura. Esto no prueba que no exista otra opción: falta
un contrato público o una confirmación del proveedor.

El HTML público de `https://api.openadapter.dev/` también obtiene sus tarjetas de
modelos de `/v1/models`; no proporciona otra fuente de contexto para este alias.
No se consultaron cuentas ajenas ni se enviaron claves a otros proveedores.

## Controles implementados el 12 de octubre

Se admite una política empírica de carga acotada, independiente de `contextMax`,
que continúa en `null`. Cada candidato tiene proveedor y modelo de ruta exactos,
máximo de bytes de petición/respuesta, salida máxima y timeout. La sonda de carga
de esa misma ruta queda ligada por SHA256; herramientas y visión no se habilitan.

El proxy comprueba la petición completa antes de enviarla al Gateway, permite
una sola llamada por lease de auditor y retiene la respuesta hasta comprobar
integridad, terminación, uso informado e identidad de ruta. Persiste un recibo
ligado a decisión y fencing antes de entregar contenido. Una auditoría Go sin ese
recibo no puede aprobar una publicación. Una ruta diferente no se reintenta hasta
obtener la deseada: se difiere Go para esa evidencia y se vuelve a evaluar la
política ordinaria de Copilot, incluidos presupuesto, modo estricto y autorizaciones.

Administración: `node scripts/balance.mjs enroll-auditor EVIDENCE.json` registra
SHADOW solamente si la evidencia comparativa y la sonda verificable cumplen.
`node scripts/balance.mjs certify EVIDENCE.json --approve` exige además identidad
exacta de infraestructura, envolvente y comparador del tier. No se ejecutó ninguna
promoción Go con los resultados actuales. Standard conserva Grok y hard Sonnet.

## Comparación nueva: no certificable

Mismo corpus de veinte casos, Grok una vuelta y GLM dos; cada resultado y fallo se
conserva. No se mezclan infraestructuras ni la cohorte histórica 20/20. Go limita
la salida a4096tokens; Grok usa el presupuesto predeterminado del SDK, por lo que
no se afirma igualdad de ese parámetro.

| Ruta | Aceptaciones semánticas | Formato incorrecto | p50 aceptadas / p95 todas | Resultado |
| --- | --- | --- | --- | --- |
| Copilot Grok4.7 |20/20|0|18177 /34731ms|Comparador,30.636créditos|
| featherless2_256k /zai-org/GLM-5.2 |33/34|2/34 (5.88%)|17489 /40636ms|Supera el máximo2% de contrato; falta zero-defect; recall inferior|
| featherless /zai-org/GLM-5.2 |5/5|0|21153 /32517ms|Solo cinco casos distintos|
| Z.AI /glm-5.2 |1/1|0|73669 /73669ms|Muestra insuficiente, sin controles limpios; latencia excesiva|

`zero-defect` devolvió JSON con comillas sin escapar; `rollback-clean` produjo
dos objetos con una etiqueta mal escrita. El segundo identificó correctamente el
código limpio, pero sigue contando como incumplimiento de formato. Las repeticiones
son independientes: `withinTwo` se estima conservadoramente como `firstPass`,
no como reparaciones verificadas.

Dos sondas de unos34KB de petición en `featherless2_256k` pasaron lectura de
marcadores hasta el final real, clasificación y reproducción diferencial. Acreditan
esas cargas (19131/19134tokens de entrada), nunca el contexto máximo. Una llamada
adicional SDK→proxy de producción verificó el recibo real y la ruta, pero el modelo
entregó Markdown e imports duplicados: reproducción inválida, sin aceptación.

Los seis escenarios públicos controlados verifican aprobación con recibo válido,
rechazo de ruta/tamaño y recuperación Copilot, bloqueo estricto y Sonnet para riesgo
alto. Usan MCP y Git reales con respuestas SDK/Gateway simuladas, no certificaciones
ni publicaciones de modelos vivos.

Evidencia: [comparación íntegra](v7-bounded-auditor-comparison-20261012.json),
[sondas](v7-bounded-auditor-context-20261012.json),
[SDK real](v7-bounded-auditor-sdk-20261012.json),
[consumo y escenarios públicos](v7-bounded-auditor-validation-20261012.json).
Tanda nueva:44requests,64905tokens reportados,1request sin usage; cuota compartida
observada34%→59%. Solo Gateway; ninguna clave OpenRouter del usuario.

## Requisitos aún pendientes

- Contexto: límite garantizado para este alias y plan, incluidos los fallbacks
  internos; o una política explícita de carga acotada, con evidencia y control
  separados de `contextMax`. Una entrada aceptada no acredita la ventana máxima.
- Calidad por infraestructura: veinte casos distintos aceptados con detección,
  formato y latencia dentro de los umbrales del incumbente del tier. La nueva
  evidencia rechaza la ruta dominante; no ejecutar más repeticiones para diluir fallos.
- Después de una cohorte válida, alta y certificación verificables y comprobación
  pública con el modelo real. Los fixtures controlados no sustituyen esa evidencia.

La alternativa de carga acotada ya está implementada y probada. La ausencia de
contexto máximo garantizado no autoriza afirmar que sea256k por el nombre de ruta.
Una ruta aprobada puede no estar disponible: el Gateway conserva su selección
automática y una respuesta descartada puede consumir cuota.

## Consulta preparada para OpenAdapter (no enviada)

Para el alias exacto `0G-GLM-5.2` con plan Go:

1. ¿Cuál es el contexto mínimo garantizado entre todas las rutas internas?
   ¿Incluye entrada y salida, y dónde se publica ese dato en la API?
2. Observamos `x-route-provider: featherless2_256k` y `featherless`, ambos con
   `x-route-model: zai-org/GLM-5.2`, y posteriormente `Z.AI / glm-5.2`. ¿Esas cabeceras identifican de forma estable
   la infraestructura utilizada? ¿Pueden cambiar el modelo efectivo?
3. ¿Existe una opción documentada para limitar las rutas permitidas o rechazar
   el request cuando no están disponibles, manteniendo el consumo dentro del
   Gateway Go y sin claves BYOK de otros proveedores?
4. Si el routing debe permanecer automático, ¿qué contrato garantiza el modelo
   y el contexto del alias a través de sus fallbacks?

No incluir claves ni contenido de proyectos al enviar estas preguntas.
