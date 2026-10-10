# Pareja uniforme MAI/Gemini y diagnóstico — 2026-10-10

Runtime ba52e4c, SDK1.0.19, Pro+, Agy1.3.1 y Codex0.161.0/GPT6LunaHigh. Estado: alcance original completo aún pendiente. [Recibos detallados](benchmark-uniform-2026-10-10.json).

| Caso | Cliente | Tiempo del cliente | Créditos workers | Resultado revisado |
|---|---|---:|---:|---|
| Review | agy | 195.1s | 1.225461 | Tres defectos/consumidores/tests comprobados; static audit |
| Review | codex | 135.8s | 1.215035 | Tres defectos/consumidores/tests comprobados; static audit |
| PT diagnóstico | codex | 273.2s | 2.567802 | Core fundado; referencias/certeza OTP con límites |
| PT diagnóstico | agy | 311.4s | 2.559784 | Core fundado; referencias/certeza OTP con límites |
| React MAI | agy | 900.0s | 7.622393 | Sin cierre; layout falla |
| React MAI | codex | 900.0s | 9.715673 | Sin cierre; layout falla |
| React Gemini | agy | 610.2s | 16.170486 | FINAL y tres checks pasan; hidratación extra falla |
| React Gemini | codex | 633.5s | 18.903762 | FINAL y tres checks pasan; hidratación extra falla |

Las cuatro implementaciones efectivamente recibieron repo-style, ui-core, image-to-code, react-best-practices y security-owasp, con rendering y mismo hash inicial. MAI/Codex omitió Scout; el resto no. Por ello se conservan implementación y fullworkflow separados: igual selección no equivale a prompts idénticos del supervisor. Ambos MAI acabaron en el límite900s, sin FINAL/publicación. Codex repitió repo/src frente a src; luego falló composición720px. Agy también falló la composición. No se aumentó el timeout para ocultar reparaciones.

Gemini corrigió la composición y cerró ambos casos, con una implementación y un Validator cada uno. Implementación Agy234861ms/15.0736275 créditos;Codex315648ms/17.0975475. MAI Agy dos turnos baratos(118366+37166ms) y dos Validators;Codex seis turnos baratos y cuatro Validators. La economía por turno no garantiza economía por tarea resuelta. Ambos modelos ejecutaron probes de dependencias pese a la instrucción de reservarlos al Validator.

Auditoría independiente adicional con renderToString/hydrateRoot y localStorage persistido detecta mismatch en ambos Gemini: SSR lista Alpha/Beta y primer render cliente Beta. No es Next build ni usa modelos. Este caso no estaba en los tres checks originales; no se borra el éxito original, pero no se acepta calidad completa para despliegue. El oráculo tiene control positivo(restauración en effect), negativo(inicializador storage) y UTF-8. /tmp/orch-hydration-oracle-smoke.log, /tmp/orch-gemini-hydration-audit-utf8.log.

Los contadores raw de tool failures del runtime incluyen lecturas de fallos históricos como nuevos fallos; es un bug de telemetry corregido después de la cohorte y regresionado. Se preservan raw y se advierte la contaminación; no se atribuyen esos duplicados al modelo. Nuevos8casos total59.9803965 créditosworkers. Créditos externos Agy/Codex no observados, no cero; tokens separados.

PT: ambos manejaron la raíz con repositorios anidados sin loops de Git/facade. Código confirma finding/report/alcance scoped y consultora, rol desconocido impide causa universal, propuestas SQL no ejecutadas. Codex citó ruta inexistente api/v1/security/rbac.py en vez de app/security/rbac.py. Agy describió un claim como UUID cuando la resolución real parte de public_id y afirmó OTP descartado con más certeza de la disponible. Se aceptan los hallazgos centrales con estas limitaciones; no se declara diagnosis perfecta. work_capabilities(debug) devuelve null cuando no hay pack, limitación de descubrimiento a corregir.

Frontera provisional: MAI para filtros/transformaciones/código acotado medido con calidad equivalente; Gemini preferible para esta familia imagen/React donde MAI no cerró. Mechanical sigue separado por naturaleza del trabajo: no ahorro extra probado. Sin evidencia de familia, conservar configured cheap; sin cambio silencioso de lane. Variantes explícitas y política auditable en implementación, no clasificación automática ni nueva autorización premium.
