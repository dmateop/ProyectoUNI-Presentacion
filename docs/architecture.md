# Arquitectura

Monolito modular de escritorio y almacenamiento local. Las flechas muestran dependencias de código; el renderer solo conversa con Main mediante la API tipada del preload. Los datos y reportes de trabajo se guardan bajo `%LOCALAPPDATA%`; catálogos y definiciones son recursos locales de solo lectura.

## Componentes C01–C10

| Componente                                  | Responsabilidad                                                                                                                        | Directorios reales                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| C01 Interfaz                                | Editor AG Grid Community, metadatos dinámicos, selección, monitor, resultados y configuración. Pegado TSV se realiza en diálogo local. | `src/renderer.ts`, `src/index.html`, `src/index.css`               |
| C02 CatalogManager                          | Validación Zod, consulta de bancos/cámaras y compatibilidad por operación.                                                             | `src/core/catalog/`, `resources/catalogs/`                         |
| C03 MetadataManager                         | Valida servicios, campos, dependencias y perfil DEMO.                                                                                  | `src/core/metadata/`, `resources/services/`, `resources/profiles/` |
| C04 DataValidator                           | Reglas de obligatoriedad, tipo, catálogos y condiciones antes de generar el plan.                                                      | `src/core/validation/`                                             |
| C05 RegressionOrchestrator                  | Ordena operaciones, mantiene contexto separado por fila y bloquea dependientes no satisfechos.                                         | `src/core/orchestration/`                                          |
| C06 RequestMapper / ResponseMapper          | Mapeo tipado entre campos/metadatos, objetos JSON anidados y salidas.                                                                  | `src/core/mapping/`                                                |
| C07 NewmanExecutor / MockExecutor           | Fase 2: Mock o Newman con fixture loopback efímera, ambos en utilityProcess; una operación por fila. Nunca APIs reales.                | `src/core/execution/`, `src/main/workers/`, `tests/integration/`   |
| C08 ResultClassifier / ReportGenerator      | Clasificación, estados, aserciones y sanitización/escape HTML de reportes.                                                             | `src/core/results/`, `src/core/reporting/`                         |
| C09 LocalStorageManager                     | Datos JSON locales, importación CSV/XLSX y exportación JSON/Excel/CSV e historial de reportes.                                         | `src/infrastructure/storage/`                                      |
| C10 CredentialManager / DestinationPolicy   | Verifica disponibilidad de `safeStorage`, no guarda secretos en esta fase y conserva política HTTPS para destinos futuros.             | `src/infrastructure/security/`                                     |
| C11 LocalJsonRepository / EvidenceCollector | Valida snapshots de `Json/`, resuelve selectores protegidos y captura la respuesta efectiva antes de ResponseMapper.                   | `src/core/data/`, `src/core/execution/`                            |

```mermaid
flowchart LR
  subgraph UI["Proceso renderer (sandbox)"]
    C01["C01 Interfaz<br/>AG Grid Community"]
  end
  subgraph Bridge["Proceso renderer: preload"]
    P["contextBridge<br/>API IPC tipada"]
  end
  subgraph Main["Proceso main Electron"]
    IPC["IPC validado con Zod<br/>diálogos y ciclo de vida"]
    C02["C02 CatalogManager"]
    C03["C03 MetadataManager"]
    C04["C04 DataValidator"]
    C05["C05 RegressionOrchestrator<br/>ExecutionPlanBuilder / DependencyResolver"]
    C06["C06 RequestMapper / ResponseMapper"]
    C08["C08 ResultClassifier / ReportGenerator"]
    C09["C09 LocalStorageManager"]
    C10["C10 CredentialManager / DestinationPolicy"]
    C11["C11 JSON resolver / evidencia"]
  end
  subgraph Utility["Proceso utilityProcess aislado"]
    C07["C07 MockExecutor o Newman loopback<br/>una operación por fila"]
  end
  RES["resources/ solo lectura"]
  JSON["Json/ sintético<br/>solo lectura"]
  LOCAL["%LOCALAPPDATA%<br/>datos / reportes / logs"]

  C01 --> P --> IPC
  IPC --> C02
  IPC --> C03
  C03 --> C04 --> C05
  C05 --> C06
  IPC -->|mensajes sanitizados y tipados| C07
  C07 -->|progreso / resultados DEMO| IPC
  C05 --> C08
  IPC --> C09 --> LOCAL
  C08 --> C09
  C10 -. "sin secretos persistidos" .-> IPC
  RES --> C02
  RES --> C03
  JSON --> C11 --> C04
  C07 --> C11
  C11 --> C08
```

## Secuencia de ejecución DEMO

```mermaid
sequenceDiagram
  autonumber
  participant UI as C01 Renderer sandbox
  participant Preload as Preload contextBridge
  participant Main as Main / IPC
  participant Core as C02–C05 Core
  participant Worker as C07 utilityProcess
  participant Storage as C08–C09 reportes locales

  UI->>Preload: getBootstrap / saveRows
  Preload->>Main: canales IPC concretos
  Main->>Main: valida remitente, Zod y límites
  Main->>Storage: lee/escribe datos por ruta interna
  UI->>Preload: prepareRun(selectedIds, operationId)
  Preload->>Main: payload serializable sin rutas
  Main->>Core: metadatos, filas guardadas, snapshot JSON y perfil DEMO
  Core->>Core: valida, resuelve dependencias y construye plan
  Main-->>Preload: plan e incidencias
  UI->>Preload: executeDemo(runId)
  Preload->>Main: identificador del plan en memoria
  Main->>Worker: snapshot validado de plan, filas sintéticas y servicio, sin credenciales
  loop ejecución simulada secuencial
    Worker-->>Main: evento de progreso tipado
    Main-->>Preload: evento validado
    Preload-->>UI: callback con función de desuscripción
  end
  Worker-->>Main: resultados DEMO con evidencia efectiva
  Main->>Storage: reporte JSON/HTML depurado
  Main-->>UI: resultado final
```

## Newman loopback de integración

`NewmanExecutor` implementa `ExecutionEngine` y recibe un proveedor de colecciones por inyección. Valida la forma positiva, un único item, scripts aprobados, variables, headers, origen/método/ruta y URL efectiva. Configura tiempos finitos, `insecure: false` y no sigue redirects. El worker Fase 2 puede abrir/cerrar una fixture efímera en `127.0.0.1` con puerto dinámico y seleccionar exactamente el item sintético autorizado. El renderer solo elige MOCK/LOOPBACK mediante IPC; no puede enviar colecciones, scripts ni destinos.

El inventario y los recursos de Fase 2 están versionados con manifiesto SHA-256. Main valida el manifiesto y Zod; el worker valida nuevamente el lote contra metadatos incluidos en su bundle. Las filas se guardan por operación. La UI presenta errores por celda, previsualiza sin enviar y conserva la selección de motor explícita. Los planes usan snapshots, no recargan filas editadas durante la ejecución. El núcleo de dependencias de Fase 1 sigue disponible pero no encadena operaciones en esta fase.

Las llamadas a APIs corporativas, secretos, scripts o colecciones importadas no forman parte del flujo actual. La activación futura requiere revisión de colección y destinos, política de egreso y aprobación de acceso.

## Fase 3 — Orquestación de flujos (componentes añadidos)

- `src/core/domain/workflow.ts`: workspace relacionado (comercios, sucursales, llaves, QR, terminales), plantillas `FLOW-*` y lectura validada de archivos.
- `src/core/orchestration/ExecutionPlanBuilder.ts` (`buildWorkflow`) y `DependencyResolver.topologicalOrder`: DAG determinista y validado.
- `src/core/orchestration/RegressionOrchestrator.ts`: bindings por productor y comercio, salidas validadas, efecto operativo, cancelación, UNKNOWN sin reintento y journal previo a cada mutación.
- `src/core/orchestration/RunJournal.ts` y `src/infrastructure/storage/RunJournalStore.ts`: journal por run con escritura atómica y recuperación sin reenvío.
- `src/core/orchestration/FlowRun.ts`: preparación y ejecución con huella del plan; usado por el proceso principal y el worker.
- `src/core/execution/SyntheticFlowBackend.ts` y `FlowLoopbackFixture.ts`: backend sintético con estado compartido por DEMO y por la fixture loopback de Newman.
- `src/core/reporting/ReportGenerator.ts`: resumen por comercio y componente con denominadores.

Flujo de datos: renderer (`src/renderer/flow/FlowView.ts`) → preload tipado → IPC validado en `src/index.ts` (remitente, esquema, tamaño) → worker `flow-run` (revalida y compara huella) → orquestador → motor (DEMO o Newman loopback). Las salidas (identificadores generados) no salen del orquestador hacia el renderer.

Diagrama de componentes detallado: [workflow-orchestration.md](workflow-orchestration.md).

## Fase 4 — Regresión (componentes añadidos)

- `src/core/regression/RegressionCatalog.ts`, `schemas.ts`: perfiles, políticas y catálogo de aserciones con validación cruzada que falla cerrado.
- `src/core/regression/RegressionPlan.ts`: asignación de políticas por paso y mutaciones negativas autorizadas, con verificación de exactitud.
- `src/core/regression/AssertionResultCollector.ts` y `assertionChecks.ts`: evaluación de aserciones y réplica DEMO de las comprobaciones.
- `src/core/execution/ApprovedCollection.ts` (`REGRESSION_SCRIPT`): script estático aprobado; `NewmanExecutor` valida la variable reservada `qaAssertionPolicy`.
- `src/core/regression/baseline/`: líneas base inmutables, proyección comparable, comparador.
- `src/core/regression/CoverageCalculator.ts`: cobertura con denominadores explícitos.
- `src/infrastructure/storage/BaselineRepository.ts`: repositorio de ficheros inmutable con verificación de checksum.
- `src/core/reporting/ReportGenerator.ts`: sección de regresión opcional.

Diagramas de componentes y secuencia: [regression-testing.md](regression-testing.md) y [baseline-comparison.md](baseline-comparison.md).
La interfaz y el IPC de regresión no están implementados.
