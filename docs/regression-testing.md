# Regresión automatizada (Fase 4): diseño y guía QA

Ámbito: fixtures sintéticas DEMO y fixture loopback de Newman. Ninguna política aquí certifica un contrato
corporativo ni habilita APIs reales. Todos los códigos esperados proceden de la fixture sintética.

## 1. Componentes

```mermaid
flowchart TD
  R[resources/profiles/regression.json] --> RC[RegressionCatalog<br/>validación cruzada]
  A[resources/assertions/manifest.json] --> RC
  F[resources/profiles/flows.json] --> RC
  RC --> RP[applyRegressionVariant<br/>políticas por operación y mutación]
  PB[ExecutionPlanBuilder / DAG de Fase 3] --> RP
  RP --> OR[RegressionOrchestrator]
  OR --> SX[SyntheticFlowExecutor<br/>DEMO sin red]
  OR --> NE[NewmanExecutor + REGRESSION_SCRIPT<br/>loopback 127.0.0.1]
  NE --> FX[fixture-v1 / fixture-v2]
  SX --> AC[observeAssertions<br/>réplica DEMO]
  NE --> EV[evaluateAssertions<br/>AssertionResultCollector]
  AC --> EV
  EV --> OR
  OR --> BL[Baseline inmutable]
  OR --> CMP[compareToBaseline]
  OR --> COV[computeCoverage]
  BL --> CMP
  CMP --> RPT[ReportGenerator]
  COV --> RPT
```

Secuencia de una variante con Newman:

```mermaid
sequenceDiagram
  participant T as Tester (tests / futura UI)
  participant C as RegressionCatalog
  participant P as applyRegressionVariant
  participant O as RegressionOrchestrator
  participant N as NewmanExecutor
  participant F as Fixture loopback
  T->>C: cargar perfil y políticas
  C-->>T: validado o error (cierra)
  T->>P: variante + plan DAG
  P-->>O: plan con política por paso (sin invocaciones)
  loop cada paso en orden topológico
    O->>N: item planificado + qaAssertionPolicy
    N->>F: una sola petición
    F-->>N: respuesta sintética
    N-->>O: aserciones por ID
    O->>O: evaluateAssertions (NOT_RUN, duplicados, ERROR)
  end
  O-->>T: resultado con evaluación, efecto y cobertura
```

## 2. Perfiles

| Perfil | Versión | Estado | Flujo | Variantes |
|---|---|---|---|---|
| `REG-COMMERCE` | 1 | EXECUTABLE | `FLOW-COMMERCE-ONLY` | positiva |
| `REG-BRANCH` | 1 | EXECUTABLE | `FLOW-COMMERCE-BRANCHES` | positiva |
| `REG-QR-STATIC` | 1 | EXECUTABLE | `FLOW-COMMERCE-QR` | positiva |
| `REG-QR-DYNAMIC` | 1 | PENDING: sin políticas revisadas de QR dinámico | `FLOW-COMMERCE-QR` | — |
| `REG-NEGATIVE` | 1 | EXECUTABLE | `FLOW-COMMERCE-ONLY` | negativa: omisión de `commerceName` |

Los perfiles pendientes se muestran como no ejecutables con su motivo; no se ejecutan.

## 3. Matriz de políticas por operación y variante

Todas las políticas son `DEMO_ONLY`. La fuente es la fixture stateful; no hay contrato revisado.

| Política | Variante | Operación | HTTP esperado | Códigos de negocio | Obligatorias | Opcionales |
|---|---|---|---|---|---|---|
| `DEMO-REGISTER-COMMERCE-POS-V1` | POSITIVE | registerCommerce | 201 | `OK` | COM.REG.HTTP, COM.REG.JSON, COM.REG.CODE, COM.REG.MERCHANT_ID | — |
| `DEMO-REGISTER-BRANCH-POS-V1` | POSITIVE | registerBranch | 201 | `OK` | BRA.REG.HTTP, BRA.REG.JSON, BRA.REG.CODE, BRA.REG.MERCHANT_ID | — |
| `DEMO-VERIFY-COMMERCE-POS-V1` | POSITIVE | verificationCommerce | 200 | — | VER.REG.HTTP, VER.REG.JSON, VER.REG.MERCHANT_ID, VER.REG.KEYS | — |
| `DEMO-REGISTER-QR-POS-V1` | POSITIVE | registerQR | 201 | `ACTIVE` | QRS.REG.HTTP, QRS.REG.JSON, QRS.REG.CODE, QRS.REG.SECURITY_CODE | — |
| `DEMO-QUERY-QR-POS-V1` | POSITIVE | queryQR | 200 | — | QRQ.REG.HTTP, QRQ.REG.JSON, QRQ.REG.QR_CODE_ID | — |
| `DEMO-REGISTER-COMMERCE-NEG-V1` | NEGATIVE | registerCommerce | 400 | — | NEG.REG.HTTP, NEG.REG.NO_RECORD | — |

Reglas de evaluación:

- Una obligatoria ausente es `NOT_RUN` y la evaluación es `UNVERIFIED`. Nunca `PASSED`.
- Un duplicado idéntico cuenta una vez. Un duplicado contradictorio, un error de script o una aserción
  no declarada dan `ERROR`.
- Un fallo prevalece sobre una ausencia (`FAILED`).
- Un `UNKNOWN` o `ERROR` del motor no se convierte en aprobado por sus aserciones.
- Un HTTP 2xx no basta: la política declara el código esperado.

## 4. Variantes negativas

- Solo se admite `OMIT_FIELD`, sobre campos de cuerpo declarados con `negativeMutations` en los metadatos
  (hoy: `commerceName`).
- La mutación se aplica a una copia de la fila. Se comprueba que la petición resultante difiere de la base
  exactamente en el campo declarado; si no, el plan se bloquea sin invocaciones.
- La validación local se mantiene. La excepción es declarativa y solo para el campo declarado.
- Solo en DEMO y fixture.
- Un rechazo esperado aprueba la variante, pero no produce identificadores ni habilita dependientes.
  Un flujo con sucursales no admite la negativa: su paso no tiene política y el plan se rechaza.
- Una aceptación inesperada se evalúa como `FAILED`, con el efecto operativo (`SUCCESS`) separado.

## 5. Ejecutar la regresión

La regresión se ejecuta desde código y pruebas. **La interfaz de regresión no está implementada todavía.**

```powershell
npm run validate:metadata                                             # recursos de regresión incluidos
npm test -- tests/unit/regression-run.test.ts                         # evaluación, variantes y límites
npm test -- tests/integration/regression-loopback.test.ts             # Newman contra loopback
npm test -- tests/integration/regression-scenarios.test.ts            # regresión inducida, línea base y cobertura
```

## 6. Cobertura

`computeCoverage` calcula con denominadores explícitos y muestra `N/A` cuando el denominador es cero:

- pasos planificados e invocados;
- tasa de aprobación evaluada: `PASSED / (PASSED + FAILED)`;
- aprobados sobre planificados;
- aserciones obligatorias ejecutadas sobre aplicables; las ausentes o bloqueadas no salen del denominador;
- variantes concluidas por tipo;
- servicios con política suficiente y evidencia ejecutada.

La cobertura declara su ámbito como fixture sintética. No es cobertura de contratos corporativos.

## 7. Límites

- El script de Postman no distingue en el evento de aserción un error de script de un fallo; ambos se
  registran como `FAILED`.
- `resources/comparison/manifest.json` versiona el tratamiento de arrays y el rechazo de claves lógicas duplicadas;
  su hash participa en la compatibilidad de líneas base.
- Sin validación de relaciones entre Merchant ID, llave y QR (REG-21), salvo el caso de verificación.
- El orden de arrays se trata según la política (`SET` en DEMO), las claves duplicadas producen
  `NOT_COMPARABLE` y un cambio de versión del servicio no invalida por sí solo la comparación.
- El histórico, dashboard, exportación HTML/JSON/XLSX e IPC de regresión están disponibles; no hay sincronización.
