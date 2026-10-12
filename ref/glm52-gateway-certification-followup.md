# GLM-5.2: evidencia pendiente para auditor rutinario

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

## Requisitos para cerrar la certificación

- Contexto: límite garantizado para este alias y plan, incluidos los fallbacks
  internos; o una política explícita de carga acotada, con evidencia y control
  separados de `contextMax`. Una entrada aceptada no acredita la ventana máxima.
- Infraestructura: identidad y garantía de estabilidad, o un conjunto de rutas
  admitidas que se compruebe antes de aceptar el resultado. El proxy actual
  registra las cabeceras de ruta pero no impone ese conjunto.
- Comparación: veinte aceptaciones para cada ruta admitida, con los mismos casos
  del incumbente. La cohorte original se repartió 18/2; no son veinte por ruta.
- Latencia: GLM tiene p50=17507,5 ms y p95=36129 ms. El resumen del incumbente
  conserva p95=33112 ms, pero no p50. No sustituirlo por la mediana de otro corpus.
- Flujo público: una respuesta de ruta no admitida nunca puede aprobar el cambio;
  una entrada fuera del alcance probado debe continuar con el auditor Copilot
  que permita la política de la tarea.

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
