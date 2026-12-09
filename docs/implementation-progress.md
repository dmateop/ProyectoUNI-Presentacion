# Registro de progreso de implementación

## Sesión 2026-12-08 — Cierre de Fase 4 DEMO/loopback

- Implementados dashboard de cobertura, histórico persistente sanitizado y exportaciones HTML/JSON/XLSX.
- Añadida política declarativa `resources/comparison/manifest.json`, validación cruzada y huella de compatibilidad.
- Cubiertos REG-22, REG-25, REG-29, REG-30, REG-31 y REG-32 en pruebas unitarias/integración/smoke; REG-24
  queda cubierto por compatibilidad explícita de versión.
- Verificación Node 24.23.0: typecheck, lint, 178 pruebas, metadata, worker, package y smoke desktop pasan.
- Fase 4 cerrada en alcance DEMO/loopback; contratos corporativos, tolerancias de negocio y Fase 5 fuera de alcance.

## Sesión 2026-12-07 — Fase activa: 3 (Orquestación funcional)

### Inventario de funcionalidades existentes (auditoría inicial)

- Fase 1/2/2.1/2.1.1 presentes: catálogos, metadatos, editor por servicio, `DataValidator`,
  `RequestMapper`, `ResponseMapper`, `ExecutionPlanBuilder` y `RegressionOrchestrator` de una
  operación por fila, `NewmanExecutor` con colección aprobada, `MockExecutor`, `LoopbackFixture`
  de eco, `ResultClassifier`, `ReportGenerator`, `LocalStorageManager`, resolución JSON y selectores.
- Ausente antes de esta sesión: flujos declarativos, modelo de workspace relacionado, DAG con
  bindings, contexto por comercio, fixture con estado, clasificación de efecto operativo.
- `resources/services/phase2.json` no tenía bindings de respuesta para registro de comercio,
  sucursal ni verificación.

### Línea base (antes de cambios)

| Comando | Resultado |
|---|---|
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 |
| `npm test` | Exit 0; 41 pruebas |
| `npm run validate:metadata` | Exit 0; 4 pruebas |
| `npm run validate:regression` | No existe en `package.json` |

Node usado: `v26.14.0` (desde `C:\Program Files\nodejs`, no estaba en el PATH de la sesión).
El proyecto declara `>=24 <25`. Pendiente repetir con Node 24.

### Plan por incrementos

1. Modelo de workspace, plantillas `flows.json`, planificador DAG y validación. **Hecho.**
2. Bindings tipados, contexto por comercio, salidas validadas, efecto operativo. **Hecho (núcleo).**
3. Backend sintético con estado, ejecutor DEMO y fixture loopback para Newman. **Hecho.**
4. Pruebas unitarias e integración (Newman contra loopback). **Hecho.**
5. IPC tipado, worker de flujo, cancelación por runId y eventos. **Hecho (sesión 2 — ver abajo).**
6. Journal persistente, recuperación de runs interrumpidos. **Pendiente.**
7. Interfaz de flujo: tablas relacionadas, selector, previsualización, monitor, resultados. **Pendiente.**
8. Importación/exportación de workspace JSON (y XLSX multitabla si es viable). **Pendiente.**
9. Informes de flujo HTML/JSON/Excel con protección de inyección. **Pendiente.**
10. Escenarios ORQ-17/18/19/20/21/22, `npm run package` y arranque del worker empaquetado. **Pendiente.**

### Archivos creados

- `src/core/domain/workflow.ts` — esquemas del workspace relacionado, plantillas y constantes de elegibilidad y cámara.
- `src/core/execution/SyntheticFlowBackend.ts` — backend sintético con estado; `SyntheticFlowExecutor` (DEMO sin red).
- `src/core/execution/FlowLoopbackFixture.ts` — fixture HTTP efímera en `127.0.0.1` que usa `NewmanExecutor` por operación.
- `resources/profiles/flows.json` — plantillas de flujo `FLOW-*` versionadas.
- `tests/unit/workflow.test.ts` — 21 pruebas unitarias.
- `tests/integration/flow-loopback.test.ts` — 7 pruebas con Newman contra loopback.
- `tests/support/workflowFixtures.ts` — espacios de trabajo y helpers sintéticos compartidos.
- `docs/workflow-orchestration.md`, `docs/phase-3.md`, `docs/implementation-progress.md`.

### Archivos modificados

- `src/core/domain/models.ts` — `OperationResult.outputs`, `ExecutionStep` (commerceRef, bindings, requiredOutputs, expectations, blockedReason, operationalEffect), `ExecutionPlan` (flowId, flowVersion, warnings), `InputBinding`, `KeyTypeSchema`.
- `src/core/orchestration/RegressionOrchestrator.ts` — reescrito conservando el comportamiento legado; añade bindings, validación de salidas, UNKNOWN para mutaciones inciertas, cancelación con petición en vuelo.
- `src/core/orchestration/ExecutionPlanBuilder.ts` — `build` sin cambios; nuevo `buildWorkflow`.
- `src/core/orchestration/DependencyResolver.ts` — nuevo `topologicalOrder`.
- `src/core/execution/NewmanExecutor.ts` — proveedor opcional de bindings de respuesta, aserciones por destino, extracción de salidas solo de 2xx no parciales.
- `src/core/execution/ApprovedCollection.ts` — aserciones de flujo (`flowAssertions`) y parámetro de aserciones.
- `src/core/results/ResultClassifier.ts` — `operationalEffectOf`.
- `src/shared/contracts.ts` — `ExecutionStepSchema` acepta motivo de bloqueo y efecto operativo.
- `resources/services/phase2.json` — bindings sintéticos de registro de comercio, sucursal y verificación; `keyId` en `registerQR`.
- `resources/templates/phase2.json` — `keyId` sintético en la fila de QR (campo ahora obligatorio).
- `scripts/resources.cjs` — incluye `profiles/flows.json` en el manifiesto.
- `resources/manifest.json`, `docs/field-dictionary.md` — regenerados con `npm run resources:manifest`.
- `tests/unit/phase2.test.ts` — una aserción reformulada (ver decisiones).

### Decisiones

1. Bindings de respuesta sintéticos marcados `VERIFIED` solo frente a la fixture (procedencia `synthetic-v3`). Pendiente de revisión humana.
2. Un paso = una invocación con fila propia (`rowId = stepId`), para reutilizar el `rowById` del orquestador.
3. Las salidas (Merchant ID, `securityCode`, llaves) no viajan en `OperationResult` público.
4. `companyId` se declara explícitamente en cada fila; no se deriva del padre.
5. Llaves de comercio nuevo: solo `MERCHANTID` derivado; el resto exige valor literal existente.
6. Un único backend sintético para DEMO y loopback, para no duplicar lógica de flujo.
7. Cambio de aserción en Fase 2.1 (`phase2.test.ts`): el mismo binding con `NEEDS_REVIEW` debe seguir rechazándose.

### Pruebas ejecutadas (resultados reales)

| Comando | Resultado final |
|---|---|
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0, sin avisos |
| `npm test` | Exit 0; 9 archivos; 69 pruebas pasadas |
| `npm run validate:metadata` | Exit 0; 4 pruebas pasadas |

Durante el desarrollo hubo 3 fallos previos a la versión final, todos atribuibles a cambios
intencionales (campo `keyId` obligatorio, binding `keys` pasado a `VERIFIED` y `companyId`
requerido en verificación y consulta). Se corrigieron con la plantilla, la aserción reformulada y el
planificador respectivamente. Ninguna prueba se marcó como omitida.

### Sesión 13 — Fase 4, incremento 8 (parcial: informe, documentación y README)

- Hecho: sección de regresión en el informe (HTML y JSON, escapado), `docs/regression-testing.md`, `docs/baseline-comparison.md`, sección de Fase 4 en el README y en `docs/architecture.md`.
- No hecho: interfaz de regresión (pantallas de perfiles, resultados, histórico, aprobación de líneas base y diferencias) e IPC de regresión. Sin ellos la fase no cumplía el checklist inicial.
- Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **173 pruebas en 21 archivos**; `validate:metadata` 0; `build:worker` 0.
- Fase 4 **no cerrada**. No se ha subido nada a git.

## Sesión 12 — Fase 4, incremento 7 (fixtures v1/v2, cobertura y escenarios)

- Fixtures `fixture-v1`/`fixture-v2` con cuatro desviaciones inducidas de forma determinista; cobertura con denominadores explícitos; siete escenarios REG con Newman contra loopback.
- Matriz REG con estado real en `docs/phase-4.md` (cubiertos, parciales y no cubiertos).
- Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **171 pruebas en 20 archivos**.
- Pendiente: incremento 8 (vistas, reportes, documentación y README). No se ha subido nada a git.

## Sesión 11 — Fase 4, incremento 6 (comparador semántico)

- Comparabilidad, correlación por clave lógica, estados `UNCHANGED`/`DEVIATION`/`INSUFFICIENT_EVIDENCE`/`NOT_COMPARABLE`, y prevalencia de la desviación. Proyección compartida con la línea base.
- Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **164 pruebas en 19 archivos**; `build:worker` 0.
- Pendiente en esta fase: reglas de comparación declarativas versionadas, validación de relaciones (REG-21), fixtures v1/v2 (incremento 7), vistas, reportes y documentación (incremento 8).
- No se ha subido nada a git.

## Sesión 10 — Fase 4, incremento 5 (líneas base inmutables)

- Modelo de línea base, elegibilidad estricta, checksum de integridad y repositorio de ficheros inmutable con aprobación explícita. Detalle en `docs/phase-4.md`.
- Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **155 pruebas en 18 archivos**.
- Incrementos completados de Fase 4: 5 de 8. Pendientes: comparador (6), fixtures v1/v2 y cobertura (7), vistas, reportes y documentación (8).
- No se ha subido nada a git.

## Sesión 9 — Fase 4, incrementos 3 y 4 (aserciones y variantes)

- Aserciones por política mediante script aprobado (`REGRESSION_SCRIPT`), variable reservada validada, evaluador con reglas de `NOT_RUN`, duplicados y `ERROR`, paridad DEMO/Newman.
- Variantes: asignación de políticas por operación, mutación `OMIT_FIELD` autorizada por metadatos sobre copia, verificación de exactitud, excepción declarativa en el validador, restricción a DEMO.
- Pruebas nuevas: `regression-run.test.ts` y `regression-loopback.test.ts`.

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **147 pruebas en 17 archivos**; `validate:metadata` 0 (17); `build:worker` 0; `npm run package` 0; `npm run test:desktop` 0.

Limitaciones: errores de script se presentan como fallo; regresión no conectada a IPC ni UI; sin baselines ni comparador.

Incrementos completados de Fase 4: 4 de 8. No se ha subido nada a git: la subida a la rama `Fase 4` se hará al cerrar la fase.

## Sesión 8 — Fase 4, incremento 2 (perfiles, políticas y manifiestos)

Fase 3 considerada cerrada por la aprobación del responsable. Hecho: esquemas Zod de regresión, validación cruzada que falla cerrado, recursos `resources/assertions/manifest.json` y `resources/profiles/regression.json`, pruebas en `tests/unit/regression-resources.test.ts` y `validate:metadata` ampliado.

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0; `npm test` 0 con **121 pruebas en 15 archivos**; `validate:metadata` 0 (17 pruebas); `resources:manifest` 0.

Detalle y pendientes en `docs/phase-4.md`. Incrementos completados: 2 de 8.

## Sesión 7 — Inicio de Fase 4 (auditoría)

- Diseño de Fase 4 revisado íntegramente antes de implementar.
- Línea base: typecheck 0, lint 0, `npm test` 0 con 108 pruebas, `validate:metadata` 0. `validate:regression` no existe.
- Auditoría y plan por 8 incrementos en `docs/phase-4.md`. Incrementos completados: 1 de 8.
- Supuesto a confirmar: la Fase 3 se considera cerrada por la aprobación condicionada del responsable.

## Sesión 6 — Cierre de puntos pendientes de Fase 3 (decisiones del responsable)

Decisiones registradas:
- Editor tabular relacionado: no requerido en esta fase; la edición JSON basta (desviación aprobada).
- Datos generados: solo sintéticos de DEMO; no persisten en journal ni informes.
- Credenciales: solo sintéticas. El responsable pidió tokens con forma parecida a los originales para localizar el punto de sustitución; **no se usan ni se han consultado originales**. La credencial por defecto lleva el marcador `REPLACE-WITH-APPROVED` y prefijo `SYNTH-`. Para acercar la forma, el responsable puede indicar solo la estructura (longitud, prefijo, caracteres), nunca el valor.
- Revisión visual manual de la pestaña «Flujo integrado»: realizada por el responsable, cerrada.

Hecho:
- Datos generados sintéticos en la pestaña del flujo (`generatedData`), excluidos de informes; prueba de política.
- ORQ-17: `AuthSessionManager` (sesión por ambiente, caducidad con reloj inyectable), bloqueo de grupo antes del journal, 401 sin cambios de estado, guardas de Newman (solo `Authorization: Bearer SYNTH-…`), credencial ausente de resultados.
- Pruebas: `auth-session.test.ts` (6 pruebas) e `flow-auth-loopback.test.ts` (2 pruebas, Newman loopback).

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **108 pruebas en 14 archivos**; `validate:metadata` 0; `build:worker` 0; `npm run package` 0 (incluye `resources/auth/synthetic-auth.json`); `npm run test:desktop` 0.


## Sesión 5 — Cierre parcial de Fase 3 y verificación con Node 24

Entorno verificado: Node 24.23.0, Electron instalado.

Hecho en esta sesión:
- Importar/exportar workspace JSON con diálogo nativo (IPC validado, límite de 1 MB, sin rutas en el renderer).
- Informe por comercio y componente con denominadores; HTML escapado.
- Documentación: `docs/architecture.md` y `docs/contract-reconciliation.md` (sección Fase 3), README con guía de ejecución.
- Smoke de escritorio (`scripts/smoke-desktop.cjs`) amplia el flujo integrado: prepara, ejecuta en worker con Newman loopback y verifica el journal.

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **99 pruebas en 12 archivos**; `validate:metadata` 0 (4); `build:worker` 0; `npm run package` 0 (paquete generado con worker y recursos); `npm run test:desktop` 0.

Pendiente antes de aceptar la Fase 3 (no completado):
1. Editor tabular relacionado con AG Grid.
2. Vista de datos generados: requiere decisión de política.
3. ORQ-17: requiere decisión (implementar token sintético o declarar no aplicable).
4. Revisión visual manual de la pestaña de flujo.

La Fase 3 **no está aceptada** y la Fase 4 **no ha comenzado**.

## Sesión 4 — Interfaz de flujo, informes y guía de ejecución (autorizada)

Hecho:
- Pestaña «Flujo integrado» (`src/renderer/flow/FlowView.ts`, `index.html`, `renderer.ts`): workspace JSON, preparación sin envío, ejecución DEMO/loopback con el selector de motor existente, progreso por paso, cancelación y lista del journal. Los eventos se filtran por `runId`.
- Bootstrap incluye `flows` (desde `resources/profiles/flows.json`) y `flowWorkspaceExample` (`resources/templates/flow-workspace.json`, con hash en el manifiesto).
- Informe de flujo con comercio, efecto operativo, estado del lote y motivo de bloqueo; motivo redactado.
- README: sección «Fase 3 — Orquestación funcional» con el paso a paso de ejecución, estados, límites y pruebas.
- Pruebas nuevas: `flow-security.test.ts` (ORQ-20, 21, 22) y prueba de que el ejemplo de la GUI produce un plan válido.

Pruebas (resultados reales): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **96 pruebas en 12 archivos**; `validate:metadata` 0 (4); `build:worker` 0.

No verificado: la ventana de Electron (no hay binario de Electron en el entorno), el bundle del renderer y `npm run package`. Se verifica el renderer por tipos (incluido en `tsconfig`).

Pendiente para cerrar la Fase 3: verificación con Node 24 LTS; arranque y `test:desktop` con el binario de Electron instalado; edición tabular relacionada (AG Grid) y XLSX multitabla; escenario ORQ-17; actualización de `docs/architecture.md` y `docs/contract-reconciliation.md`. La Fase 3 no está aceptada.

## Sesión 3 — Journal persistente y recuperación (autorizada)

Hecho:
- `src/core/orchestration/RunJournal.ts`: documento validado, transiciones start/dispatch/settle/finish y recuperación pura (sin reenvío).
- `src/infrastructure/storage/RunJournalStore.ts`: almacén de ficheros con escritura atómica y validación de UUID.
- `RegressionOrchestrator`: compuerta de persistencia antes de cada mutación, `settle` por paso, `finish` por lote, `runStatus` en el resultado (`COMPLETED`, `CANCELLED`, `INTERRUPTED`).
- Worker crea el journal en el directorio pasado por el proceso principal; `flow:run` incluye `journalDirectory`.
- Arranque: recuperación de journals en RUNNING con registro en log; un error no impide arrancar.
- IPC `flow:journal` (solo lectura, resúmenes).
- Tests: `tests/unit/run-journal.test.ts` (12 pruebas).

Pruebas (resultados reales): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **89 pruebas en 11 archivos**; `validate:metadata` 0 (4); `build:worker` 0.

Pendiente: interfaz (lista de journals y acción de conciliación), pruebas de proceso principal (doble clic real y caída de worker), y empaquetado (bloqueado por el binario de Electron).

## Sesión 2 — IPC y worker de flujo (confirmada la decisión 1)

Decisión 1 aceptada por el responsable: bindings sintéticos `VERIFIED` frente a fixture.

Hecho:
- `src/core/orchestration/FlowRun.ts`: `prepareFlowPlan`, `runFlowPlan`, `planDigest` (huella sha256 de pasos y filas).
- IPC: `flow:prepare` (valida flujo y workspace, devuelve plan sin valores de salida) y `flow:run` (exige runId, huella y motor `MOCK`/`LOOPBACK`). Cancelación y eventos reutilizan `run:cancel` y `run:event`.
- `src/index.ts`: extraída `launchWorker` (antes dentro de `executeDemo`) y reutilizada por la ejecución de flujos; `executeDemo` conserva su comportamiento.
- Worker: comando `flow-run`; vuelve a planificar desde el workspace, compara la huella y ejecuta.
- Preload y `DesktopApi` actualizados.
- `tests/unit/flow-run.test.ts`: 8 pruebas.

Pruebas (resultados reales): `typecheck` 0, `lint` 0 sin avisos, `npm test` 0 con **77 pruebas en 10 archivos**, `validate:metadata` 0 (4), `build:worker` 0 (2 advertencias preexistentes).

Bloqueo verificado: `npm run package` termina con código 0 sin generar el paquete porque falta `node_modules/electron/dist/electron.exe`. Por tanto **no hay verificación de arranque GUI/worker empaquetado**. Para resolverlo hace falta reinstalar dependencias (`npm ci`) con acceso a la descarga del binario de Electron; no lo hice sin autorización.

Pendiente: interfaz de flujo, journal persistente y recuperación, informes de flujo, importación/exportación de workspace, escenarios ORQ-17/18/19/20/21/22, README y `docs/architecture.md`.

### Brechas

- Node 26 frente a `engines` `>=24 <25`.
- `npm run package` no verificable: binario de Electron ausente (ver sesión 2).
- `validate:regression` inexistente.
- Sin IPC, worker, journal, UI ni informes de flujo.
- Modelo de QR sin terminal (`terminalRef`).
- `docs/contract-reconciliation.md` y `docs/architecture.md` no se han actualizado todavía.
- `docs/field-dictionary.md` y `resources/manifest.json` tenían cambios no confirmados antes de la sesión; se regeneraron con el script existente. Revisar antes de aceptar.

### Bloqueos

- Ninguno técnico. Se requiere **decisión del responsable QA** sobre la procedencia `VERIFIED` sintética de los bindings (decisión 1) antes de considerar Fase 3 aceptable.

### Criterios de aceptación

Ver [phase-3.md](phase-3.md#criterios-de-aceptación-de-la-fase-3-estado): 8 de 14 criterios marcados como cumplidos; los 6 restantes dependen de UI, IPC, journal, empaquetado y documentación final.

### Siguiente paso

Siguiente incremento propuesto: interfaz de flujo (selección de componentes, previsualización, monitor, resultados y lista de journals con avisos de estado incierto). Antes, reinstalar dependencias con acceso a Electron para desbloquear `npm run package` y `test:desktop`.
