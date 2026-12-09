# Fase 2 — Implementación y límites

## Entrega

Se reutilizan Electron/Forge, el preload tipado, el core, almacenamiento local, Newman, PapaParse, ExcelJS y AG Grid Community. No se agregaron dependencias. Node se mantiene en 24.x; en esta sesión Node 24.15.0 y npm 10.9.10. Los JSON sintéticos del worker se incluyen en su bundle; `tsconfig.worker.json` habilita `resolveJsonModule` y ajusta `rootDir` para comprobarlos.

15 operaciones inventariadas + autenticación transversal. Seis subconjuntos DEMO independientes: registerCommerce, registerBranch, verificationCommerce, registerQR, queryQR y queryCommerceByMerchant. Cero contratos corporativos completos/verificados. Las otras nueve operaciones están visibles con motivo de bloqueo; physicalQR y terminales no se ejecutan. Key Manager no tiene endpoint.

El flujo anterior de dependencias sigue disponible en clases y pruebas de Fase 1, pero la UI de Fase 2 crea **una operación por fila**, sin encadenamiento. Cada ejecución usa un snapshot de filas y recursos; la edición posterior no altera un plan preparado. Los recursos de Fase 1 se conservan; las filas antiguas en `data/rows.json` no se migran indiscriminadamente entre servicios.

## Recursos y contratos internos

- `resources/services/inventory.json`: disponibilidad documental, cámaras, revisión, contratos core/gateway y autorización real independiente.
- `resources/services/phase2.json`: campos comunes, seis subconjuntos sintéticos, reglas declarativas y bindings de salida separados.
- `resources/catalogs/phase2.json`: BANKS, cámaras, personas, documentos de registro, cuentas, booleanos, QR, actores y correspondencia documental de llaves.
- `resources/collections/phase2-demo.postman_collection.json`: seis items estables; cada invocación extrae exactamente uno en memoria.
- `resources/templates/phase2.json`: filas iniciales separadas por operación.
- `resources/manifest.json`: hashes SHA-256 de recursos aprobados para la fixture. Main verifica integridad al cargar. Regenerar el manifiesto requiere revisar el cambio y reconstruir el paquete; un hash no es aprobación funcional.

Predicados soportados: `equals`, `in`, `present`, `all`, `any` (composición acotada). `requiredWhen`, `applicableWhen`, `parent` y `constraintsWhen` no ejecutan código. Restricciones: longitud, límites numéricos, cardinalidad, formatos acotados y patrones anclados de una clase de caracteres (sin grupos, backtracking compuesto ni expresiones arbitrarias). `decimal` es string; `integer` es número seguro; objetos y arrays conservan tipos JSON. Ausencia, null autorizado, false y cero son diferentes.

La UI usa agrupaciones de columnas y validación por celda. Los campos sensibles se ocultan y se excluyen del preview; los secretos no son entradas editables. TSV usa primera fila con claves estables o aliases declarados, nunca posición. XLSX con números en campos string requiere corrección del archivo original: no se reconstruyen ceros.

## Ejecución y seguridad

Mock no usa red. Newman arranca en el `utilityProcess` un servidor HTTP efímero ligado exclusivamente a `127.0.0.1`, puerto dinámico. Valida origen exacto, método y ruta; no acepta hosts desde filas. El servidor se cierra tras el lote incluso ante error/cancelación. No hay backend persistente.

Convención: `env_baseUrl` se resuelve en runtime autorizado; `input_bodyJson` se serializa una vez; `runtime_expectedJson` pertenece solo a la fixture y se crea por invocación. Ningún CSV puede sobrescribir ambiente, secretos o variables runtime. No se mantienen globals ni environments Newman. Request IDs son nuevos por invocación, por lo que preview y envío no prometen el mismo UUID.

Los scripts permitidos son constantes exactas del adaptador, con dos aserciones: HTTP y JSON recibido, incluyendo headers de entrada, query y body. No se ejecutan scripts de fuentes importadas ni se aceptan eventos heredados, `pm.sendRequest`, selección de flujo, auth, proxy, certificados o redirects arbitrarios. Se comprueba estructura positiva y se normaliza la URL al texto validado. No se guardan respuestas crudas ni mensajes de aserción que contengan el payload.

Los resultados identifican MOCK o LOOPBACK y conservan los estados originales. Las aserciones verifican la **fixture**, no RC01/RC02 de APIs reales. Sin aserciones el resultado es UNVERIFIED. Timeout posterior al envío puede ser UNKNOWN; no hay reintentos de operaciones mutantes. La allowlist del adaptador no se presenta como sandbox de red: para una fase real hacen falta revisión de scripts y control corporativo de egreso.

## Estado inicial y reproducción

Antes de modificar: `typecheck` y `lint` pasaron; `test` no arrancó por ausencia de `@rolldown/binding-win32-x64-msvc` 1.3.4. `npm ci` no recuperó ese opcional. La instalación dirigida en el registro configurado devolvió E401; se recuperó el tarball exacto ya presente en caché, totalmente offline, sin modificar lockfile ni cambiar registro/TLS.

En esta máquina PowerShell bloquea `npm.ps1`, y `npm.cmd` del PATH inicial usa Node 18 aunque `node` apunta a un shim de Node 24. Usar una consola con Node 24 al inicio del PATH y el ejecutable `npm.cmd`; no modificar políticas de ejecución ni seguridad globales.

```powershell
npm.cmd run resources:manifest
npm.cmd run validate:metadata
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run package
npm.cmd run test:desktop
```

Para una prueba: `npm.cmd test -- tests/integration/phase2-loopback.test.ts`; para un caso: `npm.cmd test -- tests/unit/phase2.test.ts -t "actor"`.

`test:desktop` requiere el paquete Windows bajo `out/commerce-regression-qa-tool-win32-x64`. El harness usa Electron de desarrollo con los assets ASAR, recursos y worker empaquetados; configura las rutas de paquete solo dentro de ese proceso de prueba. Comprueba inventario visible, cuadrícula, cambio de servicio, previsualización, IPC real y dos pasos Newman. Su perfil aislado queda bajo `out/phase2-smoke-profile`; no es el perfil del usuario.

## Resultados de entrega

| Comprobación                | Resultado                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`         | Correcto, app y worker                                                                                                    |
| `npm run lint`              | Correcto                                                                                                                  |
| `npm test`                  | 34 pruebas correctas: 13 previas y 21 nuevas                                                                              |
| `npm run validate:metadata` | 4 pruebas de recursos correctas (incluidas en las 34)                                                                     |
| `npm run package`           | Correcto, Windows x64, worker y recursos incluidos                                                                        |
| `npm run test:desktop`      | Correcto: 15 operaciones visibles, cambio de cuadrícula por servicio, 2 pasos LOOPBACK PASSED mediante IPC/utilityProcess |
| Ejecutable Windows real     | Arrancó y mostró ventana `Commerce Regression QA`; cerrado después de comprobarla, con perfil de prueba aislado           |
| Instalador / firma          | No generados ni verificados para Fase 2                                                                                   |

Paquete: `out/commerce-regression-qa-tool-win32-x64/commerce-regression-qa-tool.exe`. Recursos: subdirectorio `resources/resources`; worker: `resources/execution-worker.js`. El harness de escritorio generó reportes JSON/HTML sintéticos en su perfil temporal; se retiraron los perfiles temporales al terminar la sesión.

Las seis operaciones con metadatos se probaron en loopback con dos filas, bancos distintos y campos variables; esto no acredita disponibilidad de servicios corporativos. Persisten dos advertencias de Webpack sobre `browserify`/`browserify/lib/builtins` y una deprecación de `safeStorage.isEncryptionAvailable`; no impidieron ejecutar los scripts aprobados dentro del worker. No se ampliaron dependencias ni se aplicó `audit fix`.

No hay bloqueo técnico pendiente para la demostración entregada. Sí hay bloqueos funcionales para uso real: contratos privados no consultados/aprobados, discrepancias abiertas, autenticación/audiencias, reglas de disponibilidad y controles de egreso. Todas las APIs reales siguen deshabilitadas.

## Fases posteriores

Fase 3: conciliar contratos de gateway, referencias entre operaciones, Merchant ID/EnrollmentId/sucursal/securityCode, autenticación autorizada y separación de audiencias/scopes. Terminales y Key Manager dependen de disponibilidad y contratos. No basta cambiar una bandera de esta entrega.

Fase 4: perfiles y variantes negativas aprobadas, criterios de negocio por operación, aserciones exhaustivas y comparación de baselines. No se implementa un bypass general de catálogos ni un gestor de casos.
