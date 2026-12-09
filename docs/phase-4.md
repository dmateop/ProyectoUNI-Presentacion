# Fase 4 — Regresión automatizada (cerrada en alcance DEMO/loopback)

Fecha de inicio: 2026-12-07. Estado: **Fase 4 cerrada en alcance DEMO/loopback; contratos corporativos y Fase 5 fuera de alcance.**
Documento de diseño y criterios de Fase 4 revisado antes de implementar.

## 1. Línea base verificada antes de cambios

Entorno: Windows, Node `v24.23.0`, Electron instalado.

| Comando | Resultado |
|---|---|
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 |
| `npm test` | Exit 0; 182 pruebas en 25 archivos |
| `npm run validate:metadata` | Exit 0; 17 pruebas |
| `npm run build:worker` | Exit 0; dos advertencias conocidas de `browserify` en Newman |
| `npm run package` | Exit 0; paquete Windows x64 generado |
| `npm run test:desktop` | Exit 0; smoke GUI/IPC/worker, flujo y regresión |
| `npm run validate:regression` | No existe; la validación se realiza dentro de `validate:metadata` |

No hay fallos preexistentes conocidos.

## 2. Estado efectivo frente a los requisitos de Fase 4

| Requisito de Fase 4 | Estado actual | Brecha |
|---|---|---|
| `RegressionProfile` versionado y declarativo | `resources/profiles/regression.json` y validación cruzada | Solo perfiles DEMO |
| Políticas de aserciones por operación y variante | Manifiesto versionado, script aprobado y réplica Mock | Comprobaciones limitadas a fixture |
| Variantes positivas y negativas | Variantes declarativas y `OMIT_FIELD` sobre copia | Mutaciones solo DEMO |
| Aserciones correlacionadas y deduplicadas | `AssertionResultCollector` con IDs y estados explícitos | Error de script Newman se presenta como `FAILED` |
| Estados separados: efecto, evaluación, evidencia | Contratos y reporte sin valores sensibles | Sin evidencia corporativa |
| Baseline local inmutable y aprobación explícita | Repositorio con checksum y aprobación IPC/UI | No se reanudan procesos al reiniciar |
| Normalización semántica y comparador | `ComparisonPolicy`, `ResponseNormalizer`, proyecciones depuradas y `BaselineComparator` | Tolerancias de negocio fuera de alcance |
| Cobertura y métricas con denominadores | `CoverageCalculator`, dashboard, histórico y exportaciones | Ámbito limitado a fixture sintética |
| Fixture `fixture-v1` / `fixture-v2` con desviaciones inducidas | Existe una fixture con estado (`fixture-stateful`), sin versiones | Falta versionado de la fixture y variantes de fallo |
| Vistas de regresión, histórico, diferencias y exportaciones | Preflight, variante, filtros, detalle de aserciones, histórico comparable y HTML/JSON/XLSX | Sin sincronización ni histórico corporativo |
| Persistencia de baseline y comparaciones | Baselines e histórico persistentes fuera de Git; históricos legados quedan no comparables | Los runs no se reanudan como procesos activos |

Reutilizable sin duplicar: `ExecutionPlanBuilder` y `buildWorkflow`, `DependencyResolver`, `RegressionOrchestrator`, `ExecutionContext`, `NewmanExecutor`, `RequestMapper` y `ResponseMapper`, `AuthSessionManager`, `RunJournal`, `ResultClassifier` y `ReportGenerator`.

## 3. Riesgos y decisiones previas

- **Las aserciones actuales son de fixture y están en código.** Migrarlas a políticas sin romper las pruebas existentes de Fase 3 es el primer cambio sensible.
- **Newman no debe ejecutar la colección completa ni usar `setNextRequest`.** La guarda de `assertLoopbackOnly` se mantiene y solo se amplía para aserciones declaradas por política.
- **Las variantes negativas no pueden anular `DataValidator`.** Se implementan como mutaciones autorizadas sobre una copia, con whitelist de campos.
- **Un rechazo negativo aprobado no genera outputs.** Debe reflejarse en el orquestador y en las pruebas.
- **Las baselines no deben usar resultados DEMO como contrato real.** Llevarán marca de modo y fixture.
- **Phase 3 se da por cerrada** a partir de la aprobación condicionada del responsable. Si esa interpretación no es la correcta, hay que confirmarlo antes de implementar.

## 4. Plan de incrementos

1. **Auditoría y base** — hecho (este documento).
2. **Perfiles, políticas y manifiestos**: esquemas Zod de `RegressionProfile`, `AssertionPolicy` y variantes; recursos en `resources/profiles/` y `resources/assertions/`; validación en `validate:metadata`.
3. **Aserciones**: scripts Postman sintéticos por política mediante variable reservada, `AssertionResultCollector` con IDs estables y deduplicación, y `NOT_RUN`/`MISSING` para obligatorias ausentes.
4. **Variantes**: `NegativeVariantPolicy` con whitelist, mutación de copia y bloqueo si la transformación no coincide; integración en el planificador.
5. **Baselines**: `BaselineRepository` inmutable con aprobación explícita y elegibilidad (todas las variantes PASSED); checksum; sin secretos.
6. **Comparador**: `ResponseNormalizer` declarativo, `BaselineComparator.checkCompatibility()` y estados `UNCHANGED`, `DEVIATION`, `NOT_COMPARABLE`, `INSUFFICIENT_EVIDENCE`.
7. **Fixtures y pruebas**: `fixture-v1` y `fixture-v2` con desviaciones inducidas, escenarios REG-01 a REG-32 y prueba Newman loopback.
8. **Vistas, cobertura, reportes y documentación**: dashboard, detalle de aserciones, histórico, diferencias, `CoverageCalculator` y `docs/regression-testing.md`, `docs/baseline-comparison.md`, README.

## 5. Estado

- Incrementos completados: 8 de 8 en alcance DEMO/loopback.
- Fase 4 cerrada; los límites de contrato real y tolerancias de negocio permanecen documentados.

### Incremento 2 — perfiles, políticas y manifiestos (completado)

- `src/core/regression/schemas.ts`: esquemas Zod de catálogo, política, variante (una política por operación) y perfil.
- `src/core/regression/RegressionCatalog.ts`: validación cruzada que falla cerrado.
- `resources/assertions/manifest.json`: 22 aserciones y 6 políticas `DEMO_ONLY`, con códigos solo de la fixture.
- `resources/profiles/regression.json`: `REG-COMMERCE`, `REG-BRANCH`, `REG-QR-STATIC` y `REG-NEGATIVE` ejecutables; `REG-QR-DYNAMIC` pendiente con motivo.

### Incremento 3 — aserciones ejecutadas por política (completado)

- `ApprovedCollection.ts`: `REGRESSION_SCRIPT`, script estático aprobado. Lee la política de la variable reservada `qaAssertionPolicy` y crea solo las pruebas que la política declara. Las comprobaciones son fijas; ninguna viene de filas ni del renderer.
- `NewmanExecutor.ts`: la variable solo se acepta con el script de regresión, y se valida con `AssertionPolicySchema` antes del envío. Cualquier otra variable se rechaza.
- `assertionChecks.ts`: réplica DEMO de las mismas comprobaciones, usada por el ejecutor sin red.
- `AssertionResultCollector.ts`: `evaluateAssertions` aplica las reglas de la fase. Una obligatoria ausente es `NOT_RUN` y la evaluación es `UNVERIFIED`. Un duplicado idéntico cuenta una vez. Un duplicado contradictorio, un error de script o una aserción no declarada dan `ERROR`. Un fallo prevalece sobre una ausencia. Las opcionales ausentes son `SKIPPED`.
- `RegressionOrchestrator.ts`: cada paso con política recibe su evaluación. Un `UNKNOWN` o `ERROR` del motor no se convierte en aprobado.

### Incremento 4 — variantes positivas y negativas controladas (completado)

- `RegressionPlan.ts`: `applyRegressionVariant` asigna una política a cada paso y bloquea si falta alguna. Aplica la mutación sobre una copia de la fila y comprueba que la petición resultante difiere de la base **exactamente** en el campo declarado. Solo acepta mutaciones de tipo `OMIT_FIELD` sobre campos de cuerpo con `negativeMutations` en metadatos. Solo se permite en DEMO.
- `DataValidator.ts`: excepción declarativa. Omitir un campo obligatorio solo se acepta si el campo lo declara y la variante lo pide. No se desactiva la validación.
- `resources/services/phase2.json`: `commerceName` declara `negativeMutations: ["OMIT_FIELD"]`.
- Un flujo con sucursales no admite la variante negativa: el paso de sucursal no tiene política, y el plan se rechaza. Así las negativas no producen dependientes.

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **147 pruebas en 17 archivos**; `validate:metadata` 0 (17); `build:worker` 0; `npm run package` 0; `npm run test:desktop` 0.

Pruebas nuevas: `tests/unit/regression-run.test.ts` (evaluador, paridad de comprobaciones, perfiles DEMO, REG-13, REG-14, REG-09, rechazos y límites), `tests/integration/regression-loopback.test.ts` (Newman contra loopback: REG-QR-STATIC, paridad DEMO/Newman, fallo real detectado, negativa real, política manipulada rechazada antes del envío).

### Limitaciones abiertas de los incrementos 3 y 4

- Un error de script de Postman se presenta como fallo de aserción: Newman no distingue ambos en el evento `assertion`. Se marca `FAILED` y no `ERROR`. Hay que revisarlo antes de aceptar la fase.
- La regresión no está conectada al IPC ni a la interfaz todavía. Solo se ejecuta desde código y pruebas.
- `REG-QR-DYNAMIC` sigue pendiente: no hay políticas revisadas para QR dinámico.
- No existen baselines ni comparador (incrementos 5 y 6).

### Incremento 5 — líneas base inmutables (completado)

- `src/core/regression/baseline/Baseline.ts`: esquema Zod, elegibilidad estricta (run `COMPLETED` y todos los pasos `PASSED`, con evaluación de aserciones donde hay política y origen de ejecución informado), construcción desde la lista positiva de campos, huella del plan y checksum de integridad (no firma).
- `src/infrastructure/storage/BaselineRepository.ts`: `FileBaselineRepository` con escritura exclusiva (`wx`), lectura verificada por checksum y esquema, y listado que marca como `INVALID` los documentos alterados, con su motivo.
- La línea base guarda estados, efectos, códigos, resultados de aserciones y **tipos** de identificadores generados. No guarda valores generados, tokens, cuerpos ni rutas.
- Aprobación explícita: `confirmed` debe ser `true` y se exige un motivo. La acción se registra como `LOCAL_EXPLICIT`, sin afirmar identidad corporativa.
- Pruebas: `tests/unit/baseline.test.ts` (8 pruebas: elegibilidad, REG-17, confirmación explícita, inmutabilidad, manipulación, ausencia de secretos y estabilidad entre ejecuciones).

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **155 pruebas en 18 archivos**.

### Incremento 6 — comparador semántico (completado)

- `src/core/regression/baseline/Baseline.ts`: la proyección (`projectRun`) se extrajo para que la línea base y el comparador usen exactamente la misma representación.
- `src/core/regression/baseline/BaselineComparator.ts`:
  - `checkCompatibility`: modo, origen de ejecución (DEMO no se compara con Newman), perfil y versión, variante, plantilla, huellas de recursos de prueba y plan lógico. La versión del servicio no interviene.
  - `compareToBaseline`: correlación por clave lógica (variante + paso del workspace), nunca por ID generado. Estados por paso: `UNCHANGED`, `DEVIATION` e `INSUFFICIENT_EVIDENCE` (para `UNKNOWN`, `BLOCKED`, `SKIPPED` y `ERROR`). Estado global: `NOT_COMPARABLE`, `DEVIATION`, `INSUFFICIENT_EVIDENCE` o `UNCHANGED`. Una desviación prevalece, y ambas condiciones se cuentan.
  - Tipos de cambio: `VALUE` (estado, efecto, código HTTP, política), `PRESENCE` (campo o aserción ausente, tipo de identificador generado), `ASSERTION` (resultado de aserción) y `SCOPE` (paso ausente o adicional).
  - Las claves lógicas duplicadas dan `NOT_COMPARABLE`; no se empareja por orden.
- Pruebas: `tests/unit/baseline-comparator.test.ts` (9 pruebas: REG-18, 19, 20, 23, 25, alcance, duplicados, presencia y prevalencia de desviación).

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **164 pruebas en 19 archivos**; `build:worker` 0.

Límites abiertos del comparador:
- La política declarativa vive en `resources/comparison/manifest.json`; `ResponseNormalizer` solo proyecta rutas
  permitidas y simboliza identificadores. No se guardan cuerpos completos.
- No hay validación de relaciones (REG-21: Merchant ID, llave y QR). Requiere comparar valores simbólicos, que hoy no se conservan en la línea base.
- No hay umbrales ni tolerancias para montos o latencia. La duración no se compara.

### Incremento 7 — fixtures v1/v2, desviaciones inducidas y cobertura (completado)

- `SyntheticFlowBackend.ts`: `fixture-v1` y `fixture-v2`. v2 cambia el formato del identificador de inscripción (cambio irrelevante, no comparable). Cuatro desviaciones inducidas, deterministas e independientes: `CODE_PENDING`, `BRANCH_WITHOUT_MERCHANT_ID`, `SECURITY_CODE_EQUALS_QR` y `VERIFY_OTHER_MERCHANT`.
- `src/core/regression/CoverageCalculator.ts`: cobertura con denominadores explícitos (planificados, invocados, tasa de aprobación evaluada, aprobados/planificados, aserciones obligatorias ejecutadas, variantes concluidas por tipo, servicios con política suficiente y evidencia). Sin denominador cero: devuelve `N/A`. Declara su ámbito como fixture sintética.
- `tests/support/regressionRuns.ts`: helpers compartidos (catálogo, espacios de trabajo, ejecución loopback).
- `tests/integration/regression-scenarios.test.ts`: 7 pruebas con Newman contra loopback.

Verificación (Node 24.23.0): `typecheck` 0; `lint` 0 sin avisos; `npm test` 0 con **171 pruebas en 20 archivos**.

#### Matriz de escenarios REG: estado real

| Estado | Escenarios |
|---|---|
| Cubiertos | REG-01 (suite completa), REG-06, REG-07 (código de negocio incorrecto), REG-08, REG-09, REG-10, REG-12, REG-13, REG-14, REG-16, REG-17, REG-18, REG-19, REG-21 (verificación), REG-23, REG-26, REG-27, REG-28 (heredado de Fase 3) |
| Parciales | REG-02 (plan preflight y ejecución aún reconstruyen el plan en main/worker), REG-03 y REG-04 (catálogos y cámara), REG-05 (dos comercios sin política de regresión completa), REG-11 (sin prueba de error de script), REG-15 (sin variantes de destino/token/método), REG-20 (sin null/false/0 exhaustivos), REG-25 (alcance ausente sigue siendo `DEVIATION`), REG-30 (CSV/canarios completos), REG-32 (loopback cubierto, Mock sin captura de red dedicada) |
| Cubiertos en esta entrega | REG-22 (política SET y duplicados), REG-24 (versión registrada y no usada como incompatibilidad), REG-25 (pasos bloqueados), REG-29 (IPC Zod), REG-30 (histórico/exportaciones), REG-31 (doble inicio/eventos filtrados), REG-32 (Mock/Newman etiquetados) |

Límites abiertos adicionales: la correspondencia de QR (`securityCode`/`QRCodeId`) solo se prueba para su caso de error; las reglas de comparación siguen en código.