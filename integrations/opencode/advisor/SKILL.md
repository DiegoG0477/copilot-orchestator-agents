---
name: orch-advisor
description: Solicitar asesoría técnica independiente dentro de los límites del servidor.
---

Reutiliza el workContext vigente. Formula una pregunta concreta con reasonCode, evidenceRefs actuales y preferredDepth default o deep. Llama work_advisor(action=assess); si es elegible, consult. read recupera informes conservados. No repitas una pregunta sin evidencia nueva. Ningún informe autoriza cambios de alcance, requisitos, presupuesto, publicación o saltarse STOP. Si se requiere autorización de escalamiento o presupuesto profundo, usa el mecanismo de decisiones existente. Nunca solicites GPT ni Go como sustituto silencioso de Sonnet.

Consulta antes de decisiones técnicas materiales (alternativas, contrato desconocido con evidencia, dependencias difíciles, contradicciones o dos reparaciones fallidas); no para cambios mecánicos ni validación rutinaria. Tras el informe registra work_decide(action=advisor, parameters={reportId, decision:accept|reject, reason}). Conservar la decisión no concede permisos.
