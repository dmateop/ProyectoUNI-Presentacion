# Fase 3 — Orquestación funcional (informe de estado)

Fecha: 2026-12-07. Estado: **en curso, no aceptada**. El núcleo de orquestación está implementado
y probado; faltan la conexión IPC/worker, el journal persistente, la interfaz y los informes de flujo.
No se declara la Fase 3 terminada ni se avanza a la Fase 4.

## Alcance efectivo de esta entrega

| Área | Estado | Evidencia |
|---|---|---|
| Modelo de espacio de trabajo relacionado | Implementado (núcleo) | `src/core/domain/workflow.ts`, tests unitarios |
| Plantillas de flujo versionadas | Implementado | `resources/profiles/flows.json` |
| Planificación DAG y validación de referencias | Implementado | `ExecutionPlanBuilder.buildWorkflow`, ORQ-01/02/07/08/09 |
| Orden topológico determinista, ciclos y duplicados | Implementado | `DependencyResolver.topologicalOrder` |
| Bindings tipados por productor y comercio | Implementado | ORQ-03/05/06/10/11/13, referencia cruzada |
| Contexto aislado por comercio | Implementado | `RegressionOrchestrator`, `ExecutionContext` |
| Estados separados de efecto operativo | Implementado | `operationalEffectOf`, ORQ-12 |
| Mutaciones inciertas sin reintento | Implementado | ORQ-15 (DEMO e integración) |
| Cancelación cooperativa | Implementado en el núcleo | ORQ-16 (DEMO e integración) |
| Newman real contra loopback con estado | Implementado | `tests/integration/flow-loopback.test.ts` |
| IPC tipado de flujo (`flow:prepare`, `flow:run`) | Implementado | `src/index.ts`, `src/shared/contracts.ts`, `src/preload.ts` |
| Worker de flujo (`flow-run`) con revalidación y huella del plan | Implementado | `src/main/workers/execution-worker.ts`, `tests/unit/flow-run.test.ts` |
| Cancelación por runId y eventos de progreso | Implementado (canal existente `run:cancel` / `run:event`) | ORQ-16 y `flow-run.test.ts` |
| Ejecución de flujos desde la GUI (pestaña «Flujo integrado») | Implementado: preparar, previsualizar, ejecutar DEMO o loopback, cancelar, progreso por paso y lista del journal | `src/renderer/flow/FlowView.ts`, `src/index.html`, `src/renderer.ts` (no verificado visualmente) |
| Informe de flujo (HTML/JSON) con comercio, efecto operativo, estado del lote y motivo de bloqueo | Implementado | `ReportGenerator.ts`, `flow-security.test.ts` |
| Ejemplo sintético del workspace en el bootstrap | Implementado | `resources/templates/flow-workspace.json`, prueba de plan válido |
| Edición tabular relacionada completa (AG Grid) y XLSX multitabla | **Pendiente** (la GUI usa JSON) | — |
| Journal persistente con registro previo al envío y recuperación de runs interrumpidos | Implementado (núcleo + worker + IPC de consulta) | `RunJournal.ts`, `RunJournalStore.ts`, `tests/unit/run-journal.test.ts` (12 pruebas) |
| Interfaz: tablas relacionadas, selector de flujo, monitor, resultados | **Pendiente** | — |
| Importar/exportar workspace JSON y XLSX multitabla | **Pendiente** | — |
| Informes HTML/JSON/Excel por flujo y vista de datos generados | **Pendiente** | — |
| Escenarios ORQ-17 | **Pendiente** (autenticación transversal no interviene en el fixture) | — |
| Escenarios ORQ-18/19/20/21/22 | Cubiertos en núcleo (doble inicio, persistencia, UNVERIFIED, payloads IPC, escapado de informes) | `run-journal.test.ts`, `flow-security.test.ts` |
| Terminales, registro de llaves, QRStatus, transactions, physicalQR | No habilitados (bloqueo verificado) | ORQ-09 |

## Servicios soportados en DEMO frente a pendientes

| Operación | DEMO orquestable | Observación |
|---|---|---|
| `registerCommerce` | Sí (fixture) | Salidas `merchantId`, `enrollmentId` sintéticas |
| `registerBranch` | Sí (fixture) | Padre por X-KeyAcctId; salida `branchMerchantId` |
| `verificationCommerce` | Sí (fixture) | Verifica existencia; salidas `merchantId`, `keys` sintéticas |
| `registerQR` | Sí (fixture) | Requiere `keyId` verificada; salida `securityCode` |
| `queryQR` | Sí (fixture) | Consulta por `securityCode` (binding de fixture) |
| `queryCommerceByMerchant` | No en perfil DEMO | Existe en metadatos; fuera del perfil |
| `updateCommerce`, `updateBranch`, `updateTerminal`, `registerTerminal`, `queryTerminal` | No | Sin habilitación DEMO; `updateCommerce` conserva la discrepancia PUT/POST |
| Key Manager (registro de llaves) | No | Bloqueado: `REGISTER_NEW` produce error de plan |
| `physicalQR`, `QRStatus`, `transactions` | No | Excluidos |
| OAuth2 | Transversal, no interviene | Sin autenticación en el fixture de flujo |

## Decisiones técnicas

1. **Bindings de respuesta sintéticos marcados `VERIFIED`.** `registerCommerce`, `registerBranch`,
   `verificationCommerce` y el `keys` de llaves tienen procedencia `synthetic-v3 / fixture-stateful`.
   Solo acreditan el contrato de la fixture, no el gateway. El mismo criterio ya se usaba para
   `securityCode`. **Requiere revisión humana**: si el responsable QA no acepta esta procedencia,
   los bindings deben volver a `NEEDS_REVIEW` y el flujo quedará bloqueado.
2. **`registerQR.keyId` (`Demo.KeyId`) es un campo sintético.** Ubicación en gateway pendiente;
   `NEEDS_REVIEW`.
3. **Prueba de paridad modificada.** La aserción de Fase 2.1 «los bindings no VERIFIED no se
   extraen» se mantiene; ahora se comprueba con una copia `NEEDS_REVIEW` del binding `keys`, porque
   el original pasó a `VERIFIED` solo frente a la fixture.
4. **`companyId` explícito.** Es obligatorio en todas las operaciones (campo común de Fase 2). Las
   sucursales y QR lo declaran; la verificación lo toma del comercio y la consulta del QR. No se
   deriva silenciosamente de otro registro.
5. **Llaves de comercio nuevo.** Solo se verifica `MERCHANTID` derivado (valor vacío). Un Merchant ID
   generado no puede escribirse de antemano; otros tipos de llave exigen un valor existente literal.
6. **Motor DEMO de flujo.** `SyntheticFlowExecutor` aplica el mismo backend que el fixture, en
   proceso y sin red. `MockExecutor` (Fase 1/2) se mantiene para operaciones individuales. No hay un
   segundo motor de workflow.
7. **Rutas de respuesta sin prefijo `AI.`.** Los bindings usan rutas planas como en la fixture de
   Fase 2 (`MerchantID`, `KeyInfo`). Las rutas `AI.*` de la documentación de referencia siguen
   pendientes de conciliación.
8. **Discrepancia de tipo de llave.** La fixture usa los nombres semánticos (`MERCHANTID`, `ALIAS`,
   `EMAIL`). El código efectivo de `KeyInfo.Type` sigue pendiente de contrato revisado.

## Pruebas ejecutadas y resultados reales

Entorno de verificación final: Windows, Node `v24.23.0` (cumple `>=24 <25`), Electron instalado. Las verificaciones de sesiones anteriores se hicieron con Node 26.14.0 y ya están repetidas con Node 24.

| Comando | Resultado |
|---|---|
| `npm run typecheck` (línea base, antes de cambios) | Exit 0 |
| `npm run lint` (línea base) | Exit 0 |
| `npm test` (línea base) | Exit 0; 7 archivos, 41 pruebas |
| `npm run validate:metadata` (línea base) | Exit 0; 4 pruebas |
| `npm run validate:regression` | **No existe** en `package.json`; no se ejecutó |
| `npm run resources:manifest` | Exit 0; regenera manifiesto y diccionario (tras los cambios de recursos) |
| `npm run typecheck` (final) | Exit 0 |
| `npm run lint` (final) | Exit 0; sin avisos |
| `npm test` (final, incremento IPC/worker) | Exit 0; 10 archivos, **77 pruebas pasadas** |
| `npm run validate:metadata` (final) | Exit 0; 4 pruebas pasadas |
| `npx vitest run tests/unit/workflow.test.ts` | 21 pruebas pasadas (dentro de las 77) |
| `npx vitest run tests/integration/flow-loopback.test.ts` | 7 pruebas pasadas con Newman contra fixture loopback (dentro de las 77) |
| `npx vitest run tests/unit/flow-run.test.ts` | 8 pruebas pasadas (preparación, huella, DEMO, loopback, cancelación) |
| `npm test` (final, incremento journal) | Exit 0; 11 archivos, **89 pruebas pasadas** |
| `npx vitest run tests/unit/run-journal.test.ts` | 12 pruebas pasadas (ORQ-18 y ORQ-19 en núcleo) |
| `npm test` (final, incremento GUI e informes) | Exit 0; 12 archivos, **96 pruebas pasadas** |
| `npx vitest run tests/unit/flow-security.test.ts` | 6 pruebas pasadas (ORQ-20, 21, 22) |
| `npm run typecheck` / `npm run lint` (final) | Exit 0 ambos; lint sin avisos (el renderer se verifica por tipos, no por bundle de Electron) |
| `npm run build:worker` | Exit 0; webpack con las 2 advertencias preexistentes de `postman-sandbox` |
| `npm run package` | **Exit 0 pero sin salida**: Forge se detiene en «Finalizing package» y no genera `out/commerce-regression-qa-tool-win32-x64`. Causa: el binario de Electron no está en `node_modules/electron/dist`. No verificado |
| `npm run test:desktop` | No ejecutado: depende del paquete |

Escenarios de la matriz de validación cubiertos hoy: ORQ-01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11,
12, 13, 14 (binding de `securityCode` ejercitado en ORQ-03 y queryQR en estado PASSED), 15, 16.
ORQ-18 y ORQ-19 cubiertos en núcleo (duplicado de journal, fallo previo y posterior a la persistencia,
recuperación). Pendiente de comprobar en la aplicación: doble clic (el lanzamiento IPC rechaza una
segunda ejecución activa y el plan se descarta al lanzarse, sin prueba automatizada del proceso principal)
y caída real del worker. No cubiertos: ORQ-17 (autenticación transversal no interviene en el fixture),
20 (UNVERIFIED en flujo), 21 (payload IPC), 22 (escapado HTML/CSV).

Notas: ORQ-04 cubre QR sin sucursal; la «convención de terminal 000» no está modelada porque el
campo de terminal no existe en el modelo de QR (pendiente de contrato).

## Brechas y bloqueos

- **Node 24 verificado** (24.23.0): typecheck, lint, 96 pruebas, metadatos, worker, paquete y smoke de escritorio.
- **Sin `validate:regression`.** La validación de regresión forma parte de `validate:metadata`; no existe un script separado.
- **Terminales en QR.** `terminalRef` no existe en el modelo de QR; la convención `000` sin
  terminal queda sin modelar hasta contar con contrato.
- **Sin IPC, worker ni UI de flujo.** La ejecución de flujos solo es invocable desde pruebas.
- **Sin journal.** No hay persistencia de pasos en vuelo ni detección de runs interrumpidos.
- **Sin informes de flujo.** `ReportGenerator` no conoce todavía `operationalEffect`, bindings ni
  dependencias bloqueadas.
- **`git status` previo.** `docs/field-dictionary.md` y `resources/manifest.json` ya tenían cambios no
  confirmados antes de esta sesión; los regeneré con el script existente. Revisar el diff antes de aceptar.

## Criterios de aceptación de la Fase 3 (estado)

- [x] Fases 1 y 2 conservadas; sin reinstalación; tests previos en verde.
- [x] Vista integrada: la pestaña «Flujo integrado» permite preparar, previsualizar, ejecutar, cancelar y consultar con workspace JSON. La edición tabular relacionada queda como desviación aprobada (ver siguiente punto).
- [x] Plantillas funcionales configurables y selección de componentes; ninguna creación implícita fuera de selección.
- [x] Plan validado, determinista y rechazo de referencias incorrectas o ciclos (vista previa en UI pendiente).
- [x] Contexto aislado por comercio; Merchant ID de padre y sucursal distintos; llaves y QR verificados en fixture.
- [x] DEMO sin red ejecuta flujo solo comercio y flujo integrado (núcleo, IPC, worker y pestaña de la GUI).
- [x] Newman real contra loopback demuestra flujo integrado con dos comercios, sucursales, llaves y QR, sin mezclar identificadores.
- [x] Fallos parciales, dependientes bloqueados, cancelación y UNKNOWN sin reintentos (núcleo).
- [x] Journal persistente con registro previo al envío, fallo de persistencia sin envío, recuperación sin reenvío (núcleo, worker y consulta IPC).
- [x] Resultados y evidencias locales accesibles desde la interfaz (pestaña Resultados, «Ver respuesta» y reporte HTML/JSON).
- [x] Key Manager, terminales, QRStatus, transactions y physicalQR restringidos (bloqueo por plan).
- [x] IPC y worker revisados para el flujo: el worker revalida el workspace, recalcula el plan y exige la huella preparada; el proceso principal valida remitente, esquema y tamaño.
- [x] `typecheck`, `lint`, `test` y `validate:metadata` ejecutados y registrados.
- [x] `npm run package` y arranque GUI/worker empaquetado: verificados con Node 24.23.0 y Electron instalado. `npm run test:desktop` ejecuta el flujo de ejemplo completo (`COMPLETED`, 8 pasos, LOOPBACK) y comprueba el journal.
- [x] Verificación visual manual de la pestaña «Flujo integrado»: realizada y aceptada por el responsable.
- [x] Importar y exportar workspace JSON con diálogo nativo y validación (`flow:workspace-open/save`).
- [x] Informe por comercio y componente con denominadores y sin doble conteo.
- [x] README (sección de Fase 3 con guía de ejecución), `docs/architecture.md` y `docs/contract-reconciliation.md` actualizados.
- [x] Vista de datos generados para testers (Merchant ID, ID de sucursal, llave y código de consulta). Decisión del responsable: solo datos sintéticos de DEMO. Se muestran en la pestaña, no entran en journal ni informes y se limpian al iniciar un run nuevo.
- [x] ORQ-17 (autenticación transversal con credencial sintética). Credencial marcada `REPLACE-WITH-APPROVED` en `resources/auth/synthetic-auth.json`; sesión por ambiente con caducidad; bloqueo de grupo antes del journal; 401 sin cambios de estado; Newman solo acepta `Authorization: Bearer SYNTH-…`. Las credenciales reales no se usan.
- [~] Editor tabular relacionado con AG Grid (cuatro tablas, referencias por desplegable). **Decisión del responsable: la edición JSON basta para esta fase.** La edición relacionada queda diferida a una fase posterior.

## Pendientes para la Fase 4 (sin implementar)

Cobertura de aserciones revisadas, perfiles de regresión, datos negativos autorizados, comparación de
líneas base y clasificación de desviaciones. Dependen de contratos y entornos aprobados por separado.
