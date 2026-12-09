# Orquestación de flujos integrados (Fase 3)

Estado: **núcleo implementado y probado en DEMO y en Newman contra loopback**. La interfaz de
workspace relacionado, el canal IPC de ejecución de flujos, el journal persistente y los
informes de flujo **todavía no están conectados** (ver [phase-3.md](phase-3.md)).

Ninguna parte de este documento implica ejecución corporativa, contratos certificados ni
llamadas a APIs reales. Los identificadores y respuestas son sintéticos.

## Componentes

```mermaid
flowchart LR
  WS[WorkflowWorkspace<br/>workflow.ts] --> PB[ExecutionPlanBuilder.buildWorkflow]
  FT[resources/profiles/flows.json<br/>FlowTemplate] --> PB
  PB --> DR[DependencyResolver.topologicalOrder]
  PB --> DV[DataValidator.validateRow]
  PB --> PLAN[ExecutionPlan + rows<br/>DAG inmutable]
  PLAN --> RO[RegressionOrchestrator.execute]
  RO --> RM[RequestMapper]
  RO --> ENG{ExecutionEngine}
  ENG --> SFE[SyntheticFlowExecutor<br/>DEMO sin red]
  ENG --> NE[NewmanExecutor<br/>por operación]
  NE --> FX[startFlowLoopbackFixture<br/>127.0.0.1 efímero]
  FX --> BE[SyntheticFlowBackend<br/>estado en memoria]
  SFE --> BE
  NE --> RM2[ResponseMapper<br/>bindings VERIFIED sintéticos]
  SFE --> RM2
  RO --> OC[operationalEffectOf<br/>ResultClassifier]
```

Reutilizados sin duplicación: `ExecutionPlanBuilder`, `DependencyResolver`, `DataValidator`,
`RequestMapper`, `ResponseMapper`, `ResultClassifier`, `NewmanExecutor`, `ApprovedCollection`,
`ExecutionContext` y `RegressionOrchestrator`. Nuevos: `workflow.ts` (modelo y esquemas),
`SyntheticFlowBackend` (compartido por DEMO y loopback), `FlowLoopbackFixture` y la plantilla
`flows.json`.

## Modelo de espacio de trabajo relacionado

Tablas mínimas (ver `src/core/domain/workflow.ts`), todas con referencias locales estables
(`ref`), sin índice de fila ni Merchant ID como identidad:

| Tabla | Campos de coordinación |
|---|---|
| Comercios | `ref`, `selected`, `origin` NEW/EXISTING, `merchantId` (texto, solo EXISTING), `fields` |
| Sucursales | `ref`, `commerceRef`, `selected`, `fields` |
| Llaves | `ref`, `commerceRef`, `selected`, `mode` VERIFY_EXISTING/REGISTER_NEW, `keyType`, `keyValue` |
| QR | `ref`, `commerceRef`, `keyRef`, `selected`, `queryAfterCreation`, `fields` |
| Terminales | `ref`, `commerceRef`, `selected` (pendiente: se bloquea al planificar) |

`fields` contiene solo columnas declaradas por la operación en Fase 2. `companyId` (X-CompanyId)
es obligatorio en todas las operaciones: cada sucursal y QR lo declara; la verificación de
comercio lo toma del comercio y la consulta de QR lo toma del QR. No hay derivación silenciosa.

## Plantillas de flujo

`resources/profiles/flows.json` define `FLOW-COMMERCE-ONLY`, `FLOW-COMMERCE-BRANCHES`,
`FLOW-COMMERCE-QR`, `FLOW-COMMERCE-COMPONENTS`, `FLOW-EXISTING-COMMERCE` y `FLOW-CUSTOM`, cada
uno con `version`, orígenes de comercio admitidos y componentes admitidos. El planificador
rechaza componentes fuera del alcance de la plantilla. No son casos de prueba.

## DAG de invocaciones y matriz de dependencias

Cada paso es **una invocación lógica** con `id` estable (`<ref>:<operationId>`) y una fila
propia (`rowId = stepId`). Dependencias (`prerequisites`):

| Paso | Prerrequisitos | Bindings de entrada |
|---|---|---|
| `C:registerCommerce` (NEW) | — | — |
| `C:verificationCommerce` (NEW con llaves o QR) | `C:registerCommerce` | `merchantId` ← salida del registro |
| `C:verificationCommerce` (EXISTING) | — | `merchantId` literal (expectativa de igualdad) |
| `B:registerBranch` | comercio padre | `merchantId` (X-KeyAcctId) ← Merchant ID del padre |
| `Q:registerQR` | comercio + verificación de llave del mismo comercio | `merchantId` ← comercio; `keyId` ← `keys` filtradas por tipo y valor |
| `Q:queryQR` (opcional) | `Q:registerQR` | `securityCode` ← salida del QR |

Una sucursal **no** es prerrequisito de un QR. Los ciclos, prerrequisitos inexistentes e
identificadores duplicados se rechazan en `DependencyResolver.topologicalOrder`. El orden es
topológico y determinista: en empate conserva el orden de entrada.

Ejemplo (flujo de componentes con dos comercios):

```text
COM-A:registerCommerce, COM-B:registerCommerce,
COM-A:verificationCommerce, COM-B:verificationCommerce,
BR-A1:registerBranch, BR-A2:registerBranch, BR-B1:registerBranch,
QR-A1:registerQR, QR-B1:registerQR, QR-A1:queryQR, QR-B1:queryQR
```

## Esquema de bindings

```ts
type InputBinding = {
  fieldId: string;           // campo de la operación destino
  source: "output";
  producerStepId: string;    // paso productor del mismo comercio
  outputName: string;        // salida validada del productor
  select?: {                 // solo para listas de llaves
    keyType: KeyType;
    keyValue?: string;       // literal, o bien:
    keyValueFrom?: { producerStepId: string; outputName: string };
  };
};
```

Reglas de resolución (`RegressionOrchestrator.resolveBinding`):

1. El productor debe existir y pertenecer **al mismo comercio** (`commerceRef`); si no, el paso se bloquea con «Referencia cruzada».
2. El productor debe estar `PASSED` y haber producido la salida tras la validación de
   `requiredOutputs` y `expectations`.
3. Para llaves: solo cuentan coincidencias exactas de `KeyType` y `KeyId` con estado elegible
   (`ACTIVE`). Cero o más de una coincidencia bloquea el paso; nunca se elige la primera.
4. El valor se inyecta en una **copia** de la fila del paso; el workspace no se modifica.
5. La petición efectiva se vuelve a validar con `DataValidator` antes de invocar.

Los valores de salida (Merchant ID, `securityCode`, llaves) **no** se devuelven en
`OperationResult`: el orquestador los consume internamente y el resultado público no los incluye.

## Máquina de estados

Progreso, efecto operativo y evaluación se registran por separado:

| Dimensión | Valores |
|---|---|
| Estado (evaluación) | `PASSED`, `FAILED`, `ERROR`, `BLOCKED`, `SKIPPED`, `UNVERIFIED`, `UNKNOWN` |
| `operationalEffect` | `NOT_EXECUTED` (BLOCKED/SKIPPED), `SUCCESS` (2xx), `PARTIAL` (206), `REJECTED` (4xx), `ERROR` (5xx), `UNKNOWN` |

Transiciones relevantes:

- Un paso con prerrequisito no `PASSED` pasa a `BLOCKED` con `blockedReason` y **no se invoca**.
- Un 2xx con salida requerida ausente o inválida pasa a `FAILED` con efecto `SUCCESS`: el servicio
  respondió, pero el dato no puede alimentar dependientes.
- Un 206 no alimenta salidas (`PARTIAL`, `FAILED` si el paso produce dependientes).
- Una mutación sin respuesta concluyente (timeout, socket perdido, error de Newman, excepción
  tras enviar) pasa a `UNKNOWN`. **No se reintenta.** Sus dependientes quedan bloqueados.
- Una cancelación con mutación en vuelo sin resultado concluyente pasa a `UNKNOWN`; un resultado
  `PASSED` o `FAILED` concluyente se conserva.
- Los pasos no iniciados tras una cancelación quedan `SKIPPED`.

## Aislamiento por comercio y paso

- `ExecutionContext` se crea por `commerceRef` y `runId`; no hay diccionario global de
  `merchantId`/`keyId`.
- Las salidas se guardan por `stepId` y solo se leen desde el mismo comercio.
- Una llave de otro comercio o una referencia cruzada se rechazan antes de invocar.

## Política de cancelación y ausencia de reintentos

- Antes de cada paso se comprueba la señal de cancelación; los pasos restantes pasan a `SKIPPED`
  y se emite `cancelled` (no `finished`).
- No hay reintentos automáticos de mutaciones, ni por timeout ni por fallo de aserción.
- No hay rollback: un worker o una petición cancelada no implica que el servidor haya revertido nada.
  La conciliación con el procedimiento del equipo es manual.

## Journal y recuperación

Cada run escribe un documento en `%LOCALAPPDATA%\CommerceRegressionQaTool\data\journal\<runId>.json`
(escritura temporal + renombrado; el nombre solo se deriva de un UUID validado). Contiene identificadores
de paso, operación, comercio, efecto, estado, código HTTP y efecto operativo. **No** contiene cuerpos,
salidas, tokens ni identificadores generados.

Orden de uso (`RunJournal`):

1. `start`: crea el documento RUNNING. Si ya existe (duplicado) o no se puede escribir, no se ejecuta nada.
2. `dispatch` antes de **cada mutación**: el paso queda `DISPATCHED`. Si la escritura falla, la petición
   **no se envía**, el paso queda `BLOCKED` y el lote se interrumpe.
3. `settle` tras cada paso: `CONCLUDED` si el motor llegó a invocarse, `NOT_DISPATCHED` en otro caso. Si falla,
   el lote se interrumpe y no se envían más pasos.
4. `finish`: estado final `COMPLETED`, `CANCELLED` o `INTERRUPTED`. Los pasos sin resultado pasan a `NOT_DISPATCHED`.
   Si esta escritura falla, el documento queda RUNNING y la recuperación lo marcará después.

Al arrancar la aplicación, `recoverInterruptedJournals` procesa los documentos RUNNING: los pasos `DISPATCHED`
pasan a `UNCERTAIN`, los `PENDING` a `NOT_DISPATCHED` y el run a `INTERRUPTED`. **No reenvía ni reanuda nada.**
Un documento corrupto se rechaza en lectura y no impide arrancar la aplicación (se registra en el log).

Consulta de solo lectura: IPC `flow:journal` devuelve resúmenes (`runId`, `flowId`, estado, contadores).

## Fixture y modos de ejecución

| Modo | Mecanismo | Red |
|---|---|---|
| DEMO | `SyntheticFlowExecutor` + `SyntheticFlowBackend` en proceso | No |
| Integración | `startFlowLoopbackFixture` (HTTP efímero en `127.0.0.1`, puerto dinámico) + `NewmanExecutor` por operación | Solo loopback |
| Corporativo | **Deshabilitado** | — |

La fixture solo atiende las rutas y métodos aprobados (`approvedRoute`) y responde 403 al resto.
Se cierra con `close()` en `afterEach`/`finally`. Las aserciones de la colección para flujo son
`HTTP 2xx sintético` y `modo sintético con estado`; no reutilizan el eco de Fase 2.

## Pruebas

Ver [phase-3.md](phase-3.md#pruebas-ejecutadas-y-resultados-reales) para comandos y resultados.
