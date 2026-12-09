# Evidencia de ejecución — Fase 2.1

`NewmanExecutor` captura la respuesta del evento `request`, antes de que `ResponseMapper` extraiga bindings. La evidencia incluye identificador de invocación, fila, operación, HTTP, duración, headers de respuesta depurados, request depurado y un body con tipo, tamaño, representación y completitud.

JSON se formatea después de una redacción recursiva; texto/XML se mantiene como texto seguro; un body vacío es distinto de una respuesta no recibida. Si Newman no expone body o no hubo respuesta, se marca `unavailable` y no se inventa HTTP. Mock produce una evidencia equivalente marcada `DEMO`.

Los reportes locales guardan resumen y evidencia en archivos separados por ejecución lógica. El visor usa `details/summary`, `textContent` y `<pre>`; no ejecuta HTML, XML ni scripts. Tokens, Authorization, cookies, client secrets, API keys y valores con nombres sensibles se redactan antes de IPC, persistencia, copia y exportación. Las ejecuciones históricas creadas antes de esta versión muestran “Evidencia no capturada en esta versión”.
