# Commerce Regression QA Tool

Para ejecutar un instalador en otra máquina Windows sin dependencias de desarrollo, consulta
[README-APLICACION.md](README-APLICACION.md).

Aplicación local de escritorio para preparar datos sintéticos, planificar regresiones de comercios y consultar reportes locales. Versión inicial `0.1.0`. El modo predeterminado es **DEMO**: usa un executor simulado, no realiza llamadas de red y no permite habilitar APIs reales.

Esta fase no incluye gestor de requerimientos/casos de prueba, Selenium, backend web, base de datos centralizada, infraestructura cloud, ejecución de colecciones importadas, terminales ni registro de nuevas llaves. Los metadatos de demostración son parciales y deben conciliarse con contratos aprobados antes de habilitar una integración real.

## Arquitectura

Aplicación Electron de monolito modular y local-first. La interfaz no accede a Node.js, filesystem, secretos ni Newman. Main valida solicitudes IPC y rutas; un `utilityProcess` ejecuta la simulación sin bloquear la interfaz. El núcleo TypeScript no depende de Electron ni AG Grid.

Consulta [`docs/architecture.md`](docs/architecture.md) para los diagramas y los límites C01–C10.

## Requisitos y versiones

- Windows x64 para desarrollo y creación del instalador; Git.
- Node.js `24.x` LTS (referencia comprobada: `v24.15.0`) y npm `>=10` (referencia comprobada: `11.21.2`).
- Registro npm accesible con los permisos aprobados. Si se usa un registro corporativo, configura autenticación vigente, proxy y certificados corporativos según las instrucciones internas. No desactives la verificación TLS para resolver errores de certificados.
- Las herramientas de desarrollo no son necesarias para ejecutar el instalador.

Comprobar el entorno:

```powershell
node -v
npm -v
git --version
```

Las versiones instaladas en esta entrega incluyen Electron `45.6.1`, Electron Forge y maker Squirrel `7.11.2`, TypeScript `5.9.3`, AG Grid Community `36.3.0`, Newman `6.2.3`, Zod `4.6.7`, PapaParse `5.7.1`, ExcelJS `4.4.0`, electron-log `5.4.4`, Vitest `5.1.2`, ESLint `8.57.1` y Prettier `3.10.2`. `package-lock.json` fija el árbol reproducible; usa `npm ci` para instalar las versiones bloqueadas.

## Desarrollo

Desde el directorio de este proyecto:

```powershell
npm ci
npm start
npm run typecheck
npm run lint
npm test
npm run package
npm run make
```

`npm start` y los comandos de empaquetado compilan primero `src/main/workers/execution-worker.ts`. Si la instalación devuelve errores de autenticación del registro, proxy o certificados, resuelve el acceso aprobado al registro y vuelve a ejecutar `npm ci`; no uses `npm audit fix --force` ni reduzcas validaciones de seguridad.

Validación histórica de Fase 1 en Node.js `24.15.0` y npm `11.21.2`: `npm run typecheck`, `npm run lint`, `npm test` (13 pruebas), `npm run package` y `npm run make` finalizaron correctamente. Los resultados actuales de Fase 2 están en `docs/phase-2.md`. El empaquetado del worker muestra dos advertencias de Webpack porque `postman-sandbox` busca `browserify` y `browserify/lib/builtins`; los scripts admitidos de la fixture se verificaron en el worker, pero ampliar scripts requiere nueva revisión. La instalación de Fase 1 reportó 75 vulnerabilidades del árbol de dependencias, incluidas 3 críticas; quedan pendientes de evaluación y no se aplicó una actualización forzada.

## Prueba rápida DEMO

1. Ejecuta `npm start`; la ventana local abre en DEMO con APIs reales bloqueadas y Mock seleccionado.
2. En **Editor**, edita las dos filas sintéticas o agrega filas. `X-CompanyId` usa desplegable; `Commerce.BankId` y `Partner.BankInfo.BankId` son strings distintos y no heredan su catálogo.
3. Selecciona una o más filas y abre **Regresiones**.
4. Pulsa **Preparar lote y simular**. Se validan campos/metadatos y el worker reporta progreso; la simulación no accede a la red.
5. Consulta los estados en **Resultados** y exporta el reporte HTML/JSON o Excel. Los errores y las aserciones se depuran y el reporte HTML escapa contenido.
6. Para pegar texto tabular usa **Pegar TSV**; la selección de celdas, el pegado de portapapeles de AG Grid y las funciones Enterprise no se requieren.

La Fase 2 permite seleccionar una fixture Newman sintética desde la interfaz, además de Mock. El servidor efímero se liga exclusivamente a `127.0.0.1` en un puerto dinámico y se cierra al finalizar. Las APIs reales siguen bloqueadas.

## Archivos locales y recursos

- Datos y configuraciones de trabajo: `%LOCALAPPDATA%\CommerceRegressionQaTool\data`.
- Reportes de historial: `%LOCALAPPDATA%\CommerceRegressionQaTool\reports`.
- Logs: `%LOCALAPPDATA%\CommerceRegressionQaTool\logs`.
- Catálogos, metadatos, perfil DEMO, plantilla y colección sintética: directorio `resources/` del proyecto o del paquete de solo lectura.

El directorio modificable se mantiene separado de los recursos de solo lectura. El renderer no recibe rutas arbitrarias; importar/exportar usa diálogos nativos. No se guardan tokens, credenciales, headers de autorización ni cuerpos sensibles. Si `safeStorage` no está disponible, no se persisten secretos en texto plano; en esta fase no hay campos para introducir secretos.

### Añadir recursos sintéticos

- Añade catálogos versionados en `resources/catalogs/phase2.json`; `CatalogManager` valida entradas y duplicados.
- Edita `resources/services/phase2.json`; Zod valida campos, tipos, ubicaciones, origen, obligatoriedad y reglas. `services.json` se conserva para compatibilidad de Fase 1.
- Mantén `X-CompanyId`, `Commerce.BankId` y `Partner.BankInfo.BankId` como campos separados. Los catálogos de demostración no representan un contrato de producción.
- Solo conserva fixtures Postman sintéticas. No importes colecciones corporativas ni ejecutes archivos de origen no confiable.

## Empaquetado y uso final

`npm run package` genera el paquete sin instalador bajo `out/commerce-regression-qa-tool-win32-x64/`. `npm run make` usa el maker Squirrel para producir el instalador bajo `out/make/squirrel.windows/x64/`. Comprueba los directorios al ejecutar los comandos: no se afirma que exista un instalador firmado. La firma corporativa queda pendiente de certificados y procedimiento aprobados.

Cuando se entrega un paquete construido correctamente, el tester final no necesita Node.js, Newman global ni Postman. El paquete debe incluir la aplicación, Newman como dependencia local y el worker compilado; verifica el contenido de `resources/` antes de distribuirlo. Esta entrega no se publica ni sincroniza a servicios externos.

## Solución de problemas y límites

- **Instalación:** confirma Node/npm, acceso autorizado al registro y que `npm ci` termine sin errores. Conserva el `package-lock.json`.
- **Proxy o certificados:** configura el proxy y CA aprobados para Node/npm; no cambies `strict-ssl`, desactives TLS ni uses un registro no autorizado.
- **TypeScript o lint:** ejecuta `npm run typecheck` y `npm run lint` desde este directorio y atiende el primer error completo.
- **Worker:** `npm start`, `npm run package` y `npm run make` lo compilan. Si falta `dist/main/workers/execution-worker.js`, ejecuta `npm run build:worker`.
- **Paquete/instalador:** ejecuta `npm run package` antes de `npm run make`, confirma arquitectura Windows x64 y permisos de escritura en `out/`. La firma no está configurada.
- **GUI:** se necesita una sesión Windows interactiva para comprobar el arranque visual.

La comparación avanzada de líneas base, decodificación QR específica del core y validación automatizada Oracle/logs quedan previstas para otra fase. La ejecución futura de APIs requiere revisión de scripts Postman, destinos permitidos, controles de egreso y aprobación del acceso; no es una opción de configuración en esta versión.

## Fase 2 — Parametrización de servicios

La interfaz muestra **15 operaciones inventariadas**, pero solo seis tienen subconjuntos sintéticos de demostración: registro de comercio, sucursal y QR; consulta QR; verificación de llaves existentes; consulta por Merchant ID. Ninguno representa un contrato corporativo completo. Las operaciones restantes muestran su motivo de bloqueo; autenticación es transversal, physicalQR queda excluida y Key Manager continúa pendiente.

Se conservan Node 24.x, npm >=10 y las dependencias bloqueadas. No se añadieron dependencias. Usa `npm ci`, `npm start`, `npm run typecheck`, `npm run lint`, `npm test` y `npm run package`. Comandos adicionales:

```powershell
npm run resources:manifest
npm run validate:metadata
npm run package
npm run test:desktop
npm test -- tests/integration/phase2-loopback.test.ts
npm test -- tests/unit/phase2.test.ts -t "actor"
```

`resources:manifest` regenera hashes y el diccionario a partir de JSON sintético; revisar los cambios antes de aceptarlos. `validate:metadata` comprueba versiones, inventario, campos, plantillas, colección y hashes. `test:desktop` requiere el paquete Windows creado previamente: usa Electron de desarrollo como harness de los assets y worker empaquetados, con perfil aislado bajo `out/phase2-smoke-profile`, sin tocar las filas del usuario. En PowerShell con scripts bloqueados usa `npm.cmd`, con Node 24 al inicio del PATH. No desactives la política ni TLS.

### Uso del editor

1. Selecciona un servicio: cada operación conserva sus propias filas, también al cambiar de pestaña/servicio. Las bloqueadas siguen visibles con revisión y motivo.
2. Edita directamente las celdas, usa desplegables y checkboxes, agrega/duplica/elimina o mueve filas. Los grupos de columnas, campos de solo lectura y tooltips proceden de metadatos. Los errores aparecen por celda y en el contador.
3. Importa CSV/XLSX/JSON mediante diálogo nativo o pega TSV con encabezados de claves estables (`companyId`, `commerceName`, etc.). No se asigna por posición. Los identificadores son texto; corrige un XLSX que ya convirtió `0001` en número, no se adivinan ceros. Fórmulas y formatos distintos de CSV/XLSX/JSON se rechazan.
4. Selecciona filas y pulsa **Validar y previsualizar sin envío**. Se muestran headers/query/path/body depurados. El ID generado se renueva en cada invocación; no hay peticiones en este paso.
5. Elige **Mock sin red** o **Newman · fixture loopback sintética** y ejecuta. Solo se ejecuta la operación seleccionada, no sus dependencias. Newman comprueba valores recibidos por fila con aserciones propias, sin APIs corporativas.
6. Guarda los datos bajo `%LOCALAPPDATA%\CommerceRegressionQaTool\data\rows-<servicio>.json`; reportes en `reports`, logs en `logs`. Usa un perfil local aprobado, no sincronizado. Exporta JSON/Excel/HTML con los controles locales existentes.

## Fase 2.1 — Resolución JSON y visor de respuestas

Fase 2.1 conserva el alcance DEMO de Fase 2 y añade resolución local opcional y evidencia efectiva de Newman. Las seis fixtures sintéticas se leen desde `Json/`:

```text
Json/
  entidades_sinteticas.json       # fiid, nit, nombre, nodo, sponsor, nitSponsor
  client_id_sintetico.json        # id, client_id y configuración asociada
  hosts_b2p_sintetico.json        # hosts B2P por código
  hosts_recaudos_sintetico.json   # Auth, key_validate y transaction
  hosts_recaudos_qr_sintetico.json# Auth y ws; no son rutas Commerce
  person_sintetico.json           # exactamente una persona, con claves literales
```

Una fila puede introducir `nit` y, opcionalmente, `clientRecordId`. Main valida la relación `NIT -> FIID -> id`, conserva códigos como texto y deriva `companyId` solo cuando la relación coincide. El `client_id`, `client_secret`, hosts y tokens permanecen protegidos y no llegan al renderer. Las filas antiguas sin esos campos siguen usando el contrato DEMO anterior; no hay fallback entre entidades ni ambientes. En paquete Windows, los JSON sintéticos aprobados se incluyen como recurso de solo lectura y la ubicación se muestra en Configuración; una configuración local futura debe vivir bajo `%LOCALAPPDATA%\CommerceRegressionQaTool\Json`.

Cada resultado con respuesta tiene **Ver respuesta**. El detalle se captura desde el evento `request` de Newman, conserva el body completo permitido, campos no mapeados, arrays, errores HTTP, headers depurados, tipo, tamaño, duración y marca DEMO. Body vacío, respuesta ausente y truncamiento se distinguen. El contenido se renderiza como texto seguro y se conserva en reportes locales HTML/JSON; no se reconstruye desde `ResponseMapper` ni desde ejemplos de la colección. Consulta [resolución JSON](docs/json-data-resolution.md), [cobertura](docs/field-coverage.md) y [evidencia](docs/execution-evidence.md).

### Extender metadatos de forma aprobada

Los recursos activos de Fase 2 son `resources/services/inventory.json`, `resources/services/phase2.json`, `resources/catalogs/phase2.json`, `resources/templates/phase2.json` y `resources/collections/phase2-demo.postman_collection.json`. Los recursos anteriores se conservan para compatibilidad. Consulta [diccionario](docs/field-dictionary.md), [conciliación/cobertura](docs/contract-reconciliation.md) y [notas de implementación](docs/phase-2.md).

Para un catálogo, añade una clave y entradas string únicas; asígnalo solo al campo/operación cuya semántica esté aprobada. Para un campo, declara clave estable, tipo, ubicación/API path, grupo, origen, sensibilidad, fuente y revisión. Usa `requiredWhen`, `applicableWhen` y `constraintsWhen` declarativos; no scripts. Defaults se aplican solo al crear filas, no sobrescriben valores existentes. Los aliases deben ser explícitos y únicos.

Ejemplo **sintético**: una fila de `registerCommerce` con `companyId: "0001"`, `camera: "ENT"`, `commerceName: "Comercio Sintetico"` y `partner: false` produce el header `X-CompanyId: 0001` y el body DEMO `Commerce.Name`. Cambiar a `"0097"` en otra fila no modifica la anterior. BANKS contiene exactamente `0001`, `0002`, `0023`, `0052`, `0097`; no se reutiliza implícitamente para Commerce.BankId ni Partner.BankInfo.BankId.

Una operación necesita entrada de inventario y definición, template de filas y un item Postman estable. Mantén método/ruta de la capa gateway, headers/query/path/body y bindings coherentes; GET no recibe body salvo contrato explícito (las fixtures actuales no lo usan). Los bindings de respuesta se declaran aparte con path/tipo/revisión; solo los VERIFIED pueden extraerse. Cambiar la colección requiere revisión de sus scripts y del adaptador de aprobación, no solo editar JSON. Regenera manifiesto/diccionario, ejecuta validación/tests y reconstruye el paquete.

Los originales corporativos no deben incorporarse al repositorio ni al paquete. El responsable QA debe confirmar la política antes de usar incluso copias depuradas. `inputs/` está ignorado, pero esto no garantiza anonimización. La guía de conciliación describe un proceso local autorizado para extraer estructura sin ejemplos, scripts ni secretos; esta entrega no lee esos archivos ni los envía fuera.

### Cobertura, resultados y diagnóstico

DOCUMENTED/NOT_ENABLED/UNKNOWN describen disponibilidad documental; DRAFT/NEEDS_REVIEW/VERIFIED describen revisión; la autorización real es independiente y permanece `false`. “Sin cámara específica” no equivale a admitir todas. `updateCommerce` conserva PUT core y POST gateway. QRChannel/Channel, QRTerminal `000`/`0`, securityCode y elegibilidad de llaves están trazados en conciliación.

PASSED en loopback acredita el contrato sintético de la fixture, no una API real. HTTP 200 sin aserciones es UNVERIFIED; RC02 representa parcial según escenario y no se transforma en éxito automático. No hay reintentos de mutaciones.

Si un recurso falla, se muestra el error y se bloquea la ejecución manteniendo el inventario visible cuando su manifiesto es válido. Corrige el recurso, revisa y regenera el manifiesto; no desactives validaciones. Para worker/paquete usa `npm run build:worker` o `npm run package`. Firma e instalador no se consideran verificados por el mero empaquetado.

## Fase 2.1.1 — Selectores JSON dinámicos

Las opciones de entidad, NIT, cliente y `X-CompanyId` se generan del snapshot
validado de `Json/`; no existe una segunda lista de registros hardcodeada. Los
selectores son cerrados y conservan identificadores como texto. `X-CompanyId`
aplica la intersección entre las entidades presentes y el catálogo contractual
`0001`, `0002`, `0023`, `0052`, `0097`; una entidad GOU como `OA01` no se
convierte automáticamente en CompanyId ni en su sponsor.

En desarrollo la carpeta es `<proyecto>\Json`. En un paquete se usa primero
`%LOCALAPPDATA%\CommerceRegressionQaTool\Json` si existe y, en caso contrario,
la copia sintética de solo lectura incluida en el paquete. La pestaña
**Configuración** muestra conteos, hash, versión de snapshot y errores, y
permite **Recargar JSON** sin recompilar. Los JSON adicionales se reportan como
no configurados y no se importan automáticamente.

`clientRecordId` se filtra por la relación `NIT -> FIID -> id`; el
`client_id`, secretos, hosts y URLs nunca se envían como opciones al renderer.
CSV/XLSX/JSON, TSV, IPC, guardado y ejecución pasan por la misma validación.
Consulta la [matriz de selectores dinámicos](docs/dynamic-json-selectors.md)
para los campos manuales, derivados y pendientes.

La Fase 4 añade perfiles negativos, regresión exhaustiva y líneas base locales.

## Fase 3 — Orquestación funcional (en curso)

Estado: **núcleo, IPC, worker, journal e interfaz implementados y probados en pruebas automatizadas; la aplicación empaquetada no está verificada en este entorno** (ver «Límites»). La aceptación de Fase 3 es condicional y Fase 4 continúa en desarrollo.

### Objetivo y alcance

Preparar un lote relacionado de comercios, sucursales, llaves y QR sintéticos, previsualizarlo sin envío y ejecutarlo en uno de estos modos:

| Modo | Qué hace | Red |
|---|---|---|
| DEMO Mock | Ejecutor sintético en proceso (`SyntheticFlowExecutor`) | Ninguna |
| Newman loopback | Fixture HTTP efímera en `127.0.0.1` con estado; cada operación pasa por Newman | Solo loopback |
| Corporativo | **Deshabilitado** | — |

No se llama a APIs corporativas ni a hosts de ejemplo. Terminales, registro de nuevas llaves, `QRStatus`, `transactions` y QR físico **no se ejecutan**: el plan los rechaza con su causa. OAuth2 es transversal y no cuenta como una de las 15 operaciones.

### Prerrequisitos y versiones

- Windows x64, Git, Node.js **24.x** (el proyecto declara `>=24 <25`; las verificaciones de esta entrega se hicieron con Node 26, ver «Límites»).
- npm `>=10`. Acceso al registro npm autorizado y a la descarga del binario de Electron durante `npm ci`.

```powershell
node -v
npm -v
git --version
```

### 1. Instalar dependencias reproducibles

```powershell
cd "<ruta-del-proyecto>\ProyectoUNI"
npm ci
```

`npm ci` instala las versiones bloqueadas y descarga el binario de Electron. Si el binario falta, `npm run package` termina sin error visible pero **sin generar el paquete**; en ese caso repite `npm ci` con acceso a la descarga. No uses `npm audit fix --force` ni desactives TLS.

### 2. Comprobar la base antes de abrir la aplicación

```powershell
npm run typecheck
npm run lint
npm test
npm run validate:metadata
npm run build:worker
```

### 3. Arrancar la aplicación

```powershell
npm start
```

Se compila el worker y se abre la ventana en modo DEMO. Si los recursos o el worker fallan, la interfaz lo indica en el aviso superior; corrige el recurso y ejecuta `npm run resources:manifest` (revisando el diff) o `npm run build:worker`.

### 4. Flujo integrado paso a paso

1. Abre la pestaña **Flujo integrado**.
2. En **Flujo**, elige la plantilla (por ejemplo `FLOW-COMMERCE-COMPONENTS`). Las plantillas están en `resources/profiles/flows.json`.
3. Pulsa **Cargar ejemplo sintético**. Se rellena el workspace JSON con dos comercios NEW, sucursales, llaves MERCHANTID derivadas y un QR con consulta posterior. Puedes editarlo; cualquier cambio invalida la previsualización.
4. Pulsa **Preparar y previsualizar sin envío**. Verás:
   - los pasos del DAG en orden topológico, con sus prerrequisitos;
   - los errores (si hay, el plan no se puede ejecutar y se indica la causa);
   - un mensaje que confirma que todavía no se ha invocado ningún servicio.
5. En **Regresiones**, en «Motor DEMO», elige **Simulación sin red (Mock)** o **Newman · fixture loopback sintética**. La misma selección se usa en la vista de flujo.
6. Vuelve a **Flujo integrado** y pulsa **Ejecutar flujo**. El botón **Cancelar** solicita no iniciar pasos nuevos; una mutación ya enviada queda como resultado incierto.
7. Revisa la tabla de pasos: estado, efecto operativo y motivo de bloqueo o error depurado. Un paso `BLOCKED` no se invocó.
8. Consulta **Resultados** para el informe del último run (también disponible como HTML/JSON con **Exportar reporte**).
9. Revisa la tabla **Journal de flujos**. Un run `INTERRUPTED` con pasos `UNCERTAIN` debe conciliarse manualmente.

### 5. Ejemplo mínimo de comercio existente

Para validar un Merchant ID existente, usa `FLOW-EXISTING-COMMERCE` con un comercio `origin: "EXISTING"` y `merchantId` como texto (por ejemplo `"00000900"`). En DEMO, el comercio debe existir en la fixture; si no, la verificación falla y sus dependientes quedan bloqueados. No se ejecuta ningún registro de comercio.

### 6. Cómo leer estados

| Campo | Significado |
|---|---|
| Estado (`PASSED`, `FAILED`, `ERROR`, `BLOCKED`, `SKIPPED`, `UNVERIFIED`, `UNKNOWN`) | Evaluación del paso |
| Efecto operativo | Lo que hizo el servicio: `SUCCESS` (2xx), `PARTIAL` (206), `REJECTED` (4xx), `ERROR`, `UNKNOWN`, `NOT_EXECUTED` |
| `UNVERIFIED` | Respuesta sin aserciones suficientes. **No** cuenta como éxito ni habilita dependientes |
| `UNKNOWN` | Mutación sin respuesta concluyente. **No se reintenta**; sus dependientes quedan bloqueados |
| `runStatus` | `COMPLETED`, `CANCELLED` o `INTERRUPTED` |

Un HTTP 2xx no acredita éxito funcional: una salida requerida ausente o inválida convierte el paso en `FAILED`.

### 7. Cancelar y cerrar la aplicación

- **Cancelar** no revierte nada. Los pasos no iniciados quedan `SKIPPED`; una mutación en vuelo queda `UNKNOWN` si no hay respuesta.
- Si cierras la aplicación durante un run, al volver a abrirla el journal marca el run como `INTERRUPTED`. **No se reanuda ni se reenvía ninguna mutación.** Concilia con el procedimiento del equipo y prepara un plan nuevo.

### 8. Dónde quedan los archivos locales

| Contenido | Ubicación |
|---|---|
| Datos de filas y workspace guardados | `%LOCALAPPDATA%\CommerceRegressionQaTool\data` |
| Journal de flujos | `%LOCALAPPDATA%\CommerceRegressionQaTool\data\journal\<runId>.json` |
| Reportes | `%LOCALAPPDATA%\CommerceRegressionQaTool\reports` |
| Logs | `%LOCALAPPDATA%\CommerceRegressionQaTool\logs` |

El journal contiene estados, códigos HTTP y efectos. No contiene cuerpos de respuesta, salidas, tokens ni identificadores generados. Los archivos son locales y no deben sincronizarse ni subirse a Git.

### 9. Pruebas

```powershell
npm test                                               # 96 pruebas, incluidas las de Newman loopback
npm test -- tests/integration/flow-loopback.test.ts    # solo flujo con Newman contra loopback
npm test -- tests/unit/run-journal.test.ts             # journal y recuperación
npm test -- tests/unit/workflow.test.ts                # planificación y bindings
```

Las pruebas no usan red corporativa ni datos reales. El fixture de integración se liga a `127.0.0.1` con puerto dinámico y se cierra al terminar.

### 10. Empaquetado (cuando el entorno lo permita)

```powershell
npm run package
npm run test:desktop
```

Requiere el binario de Electron presente (ver paso 1). Si `out\commerce-regression-qa-tool-win32-x64` no aparece tras `npm run package`, el binario falta: repite `npm ci`. `npm run make` no se ha ejecutado en esta fase y no se afirma que exista un instalador.

### Límites conocidos

- **Node 26** fue la versión usada en las verificaciones de esta entrega; el proyecto exige Node 24. Repite las verificaciones con Node 24 LTS antes de aceptar la fase.
- **Aplicación empaquetada y GUI no verificadas** en este entorno: el binario de Electron no estaba instalado. Las pruebas automatizadas cubren el núcleo, el IPC validado y el worker compilado, pero no el arranque visual.
- **Interfaz de flujo basada en JSON.** La edición tabular relacionada completa, la importación/exportación XLSX multitabla y los informes específicos de flujo por comercio siguen pendientes.
- **Metadatos parciales.** Los bindings de respuesta de registro, sucursal, verificación y QR son sintéticos (`synthetic-v3`, fixture stateful) y requieren conciliación con contratos aprobados antes de cualquier uso real. `registerQR.keyId` tiene ubicación de gateway pendiente.
- **Sin terminales ni registro de llaves.** Quedan bloqueados por diseño.
- **Credencial sintética.** `resources/auth/synthetic-auth.json` contiene una credencial falsa con el marcador `REPLACE-WITH-APPROVED`. Es el único punto a sustituir si algún día se aprobara otra fuente; el sistema solo acepta valores con prefijo `SYNTH-`.
- **Datos generados.** Los identificadores de la última ejecución DEMO (Merchant ID, ID de sucursal, llave y código de consulta) se muestran en la pestaña del flujo. Son sintéticos, no se guardan en el journal ni en los informes, y se borran al iniciar otro run.
- **Sin reanudación automática** de runs interrumpidos.
- **Doble clic y caída real del worker** no tienen prueba automatizada en el proceso Electron.

### Estado de la Fase 4

El núcleo, IPC, worker y la pestaña **Regresión automatizada** están implementados en modo DEMO/loopback.

## Fase 4 — Regresión automatizada (en curso)

Estado: **Fase 4 cerrada en alcance DEMO/loopback**: perfiles, políticas, aserciones por script, variantes,
líneas base, comparador, cobertura, histórico persistente e informes/exportaciones están implementados.

### 1. Propósito y modos

La regresión ejecuta perfiles sintéticos positivos y negativos, evalúa aserciones por operación, aprueba
líneas base locales y compara ejecuciones con esas referencias. Modos:

| Modo | Qué hace | Red |
|---|---|---|
| DEMO sin red | Ejecutor sintético en proceso | Ninguna |
| Newman loopback | Fixture HTTP efímera en `127.0.0.1` con estado; cada paso con su item y script aprobados | Solo loopback |
| APIs reales | **No habilitadas**; requieren autorización externa y controles posteriores | — |

Los resultados DEMO son simulaciones sintéticas, no contratos certificados.

### 2. Prerrequisitos e instalación

Igual que en Fases 1 a 3: Windows x64, Git, Node.js 24.x, `npm ci`. No se añadieron dependencias.

```powershell
npm ci
npm start
```

### 3. Comandos de verificación

```powershell
npm run typecheck
npm run lint
npm test                    # incluye regresión unitaria, de integración y de escenarios
npm run validate:metadata   # perfiles, políticas y manifiestos de regresión
npm run build:worker
```

Pruebas por bloque:

```powershell
npm test -- tests/unit/regression-resources.test.ts        # validación cruzada de perfiles y políticas
npm test -- tests/unit/regression-run.test.ts              # evaluación de aserciones y variantes
npm test -- tests/integration/regression-loopback.test.ts  # Newman contra loopback
npm test -- tests/integration/regression-scenarios.test.ts # regresión inducida, línea base y cobertura
npm test -- tests/unit/baseline.test.ts                    # líneas base inmutables
npm test -- tests/unit/baseline-comparator.test.ts         # comparador
npm test -- tests/unit/regression-report.test.ts           # informe con sección de regresión
```

`npm run validate:regression` no existe; la validación de perfiles y políticas va dentro de `validate:metadata`.

### 4. Ejemplo guiado (desde código)

1. Elegir un perfil de `resources/profiles/regression.json`, por ejemplo `REG-QR-STATIC`.
2. Construir el workspace (ver `tests/support/regressionRuns.ts`: `qrWorkspace()`).
3. Aplicar la variante con `applyRegressionVariant`: asigna políticas por paso y deja el plan válido o bloqueado.
4. Ejecutar con `RegressionOrchestrator` y el motor Newman loopback (`startFlowLoopbackFixture` con `regressionPolicies`).
5. Revisar la evaluación de cada paso (`step.evaluation`) y la cobertura (`computeCoverage`).
6. Aprobar una línea base solo si el run es elegible (`buildBaseline`, con confirmación explícita y motivo).
7. Comparar una ejecución posterior (`compareToBaseline`) y generar el informe (`ReportGenerator.build(run, { coverage, comparison })`).

Una variante negativa de ejemplo: `REG-NEGATIVE` omite `commerceName` en una copia de la fila; el servicio rechaza con
400; la política aprueba el rechazo y no se crea ningún identificador.

### 5. Añadir un perfil, una política o una aserción

- **Perfil:** añadir en `resources/profiles/regression.json` con `profileId`, versión, plantilla de flujo y
  variantes. Un perfil sin soporte suficiente se marca `PENDING` con motivo.
- **Política:** añadir en `resources/assertions/manifest.json` con `policyId` versionado (`-V<n>`), operación,
  tipo, HTTP esperado, códigos de negocio y aserciones obligatorias y opcionales. Cada aserción debe existir en el catálogo.
- **Comprobación:** una aserción nueva requiere su comprobación en `REGRESSION_SCRIPT` (`ApprovedCollection.ts`)
  **y** su réplica DEMO en `assertionChecks.ts`. Un test de paridad compara ambas.
- Ejecutar `npm run resources:manifest` (revisando el diff) y `npm run validate:metadata`.

Qué se mantiene en Postman: las peticiones y el script aprobado de aserciones. Qué se mantiene en TypeScript:
orden, dependencias, autorizaciones, políticas, evaluación, líneas base y comparación.

### 6. Líneas base

- Solo se aprueba un run `COMPLETED` con **todos** los pasos `PASSED` y evaluación de aserciones donde hay política.
- La aprobación es explícita (`confirmed: true` y motivo). No se autoaprueba ni se reemplaza una referencia.
- Las líneas base son inmutables: no se sobrescriben. Una nueva versión es un documento nuevo.
- Una línea base alterada se rechaza al leer (checksum). No contiene valores generados, tokens ni cuerpos.
- No se compara DEMO con Newman, ni dos perfiles o variantes distintos, ni recursos de prueba distintos.
- La ubicación está en el directorio de datos del perfil de usuario; la interfaz permite aprobarlas y compararlas sin editarlas.

Detalle: [docs/baseline-comparison.md](docs/baseline-comparison.md).

### 7. Estados y métricas

| Concepto | Significado |
|---|---|
| `PASSED` / `FAILED` / `ERROR` / `UNVERIFIED` | Evaluación de aserciones del paso |
| Efecto operativo | Lo que hizo el servicio: `SUCCESS`, `PARTIAL`, `REJECTED`, `ERROR`, `UNKNOWN`, `NOT_EXECUTED` |
| `UNVERIFIED` | Falta una obligatoria; **nunca** equivale a aprobado |
| `UNKNOWN` | Mutación sin respuesta concluyente; sin reintento |
| `UNCHANGED` / `DEVIATION` / `INSUFFICIENT_EVIDENCE` / `NOT_COMPARABLE` | Resultado de comparar con una línea base |

Las métricas usan denominadores explícitos; cuando el denominador es cero se muestra `N/A`.
Una desviación no es un defecto confirmado: requiere revisión humana.

Detalle y matriz de escenarios: [docs/regression-testing.md](docs/regression-testing.md).

### 8. Directorios y protección de información

- Recursos de regresión, sintéticos y versionados: `resources/profiles/regression.json`,
  `resources/assertions/manifest.json`.
- Líneas base y resultados del usuario: directorio local del perfil de usuario, fuera de Git. Los ejemplos
  sintéticos no se usan como líneas base reales.
- Los informes no incluyen valores generados ni credenciales; las credenciales de prueba son sintéticas
  (`resources/auth/synthetic-auth.json`, con el marcador `REPLACE-WITH-APPROVED`).
- No hay telemetría, sincronización ni envíos a terceros.

### 9. Límites y pendientes

- **Histórico:** persistido como DTO sanitizado; los runs no se reanudan como procesos activos al reiniciar.
- **Ámbito DEMO:** la cobertura no certifica contratos corporativos y no compara duraciones ni tolerancias de negocio.
- Un error de script de Postman se registra como `FAILED`, no como `ERROR`.
- Las reglas de comparación están en código; falta `resources/comparison/` versionado.
- Sin validación de relaciones Merchant ID / llave / QR (REG-21), salvo verificación.
- Sin pruebas de orden de arrays ni de claves duplicadas (REG-22), versión de servicio (REG-24),
  manipulación IPC (REG-29) ni doble inicio desde la interfaz (REG-31).
- Pendientes de Fase 5: distribución interna, firma, endurecimiento final, habilitación real y pruebas de aceptación con QA.
- Los bloqueos de contratos y entornos reales siguen vigentes; esta fase no consume APIs corporativas.
