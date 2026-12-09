# Líneas base y comparación (Fase 4)

Una línea base es un conjunto **inmutable y versionado** de resultados comparables, aprobado explícitamente
por el tester a partir de una ejecución elegible. No es el último resultado, ni un conjunto de ejemplos Postman,
ni una copia de cuerpos de respuesta.

## 1. Esquema

Cada documento (`src/core/regression/baseline/Baseline.ts`) contiene:

| Campo | Contenido |
|---|---|
| `baselineId`, `schemaVersion`, `label`, `createdAt` | Identidad y versión del esquema |
| `approval` | `kind: LOCAL_EXPLICIT`, fecha y motivo (no afirma identidad corporativa) |
| `sourceRunId` | Run de origen |
| `mode`, `executionSource`, `environmentId`, `syntheticOnly`, `reviewStatus` | Modo DEMO o integración; origen MOCK o LOOPBACK; `DEMO_ONLY` |
| `profileId`, `profileVersion`, `variantId`, `flowTemplateId` | Perfil y variante |
| `resourceFingerprints` | SHA-256 del manifiesto de aserciones y del script aprobado |
| `planFingerprint` | SHA-256 de la identidad lógica del plan (identificadores de paso, operación, prerrequisitos, política, mutación) |
| `entries` | Proyección por paso (ver §4) |
| `checksum` | SHA-256 de la representación canónica del documento |

El checksum detecta alteraciones accidentales. **No es una firma criptográfica** y no afirma autenticidad.

## 2. Elegibilidad

Solo se aprueba una línea base de un run que cumpla **todo** lo siguiente:

- `runStatus = COMPLETED` (no `CANCELLED`, `INTERRUPTED`, ni desconocido);
- origen de ejecución informado (`MOCK` o `LOOPBACK`);
- al menos un paso;
- **todos** los pasos incluidos en `PASSED`;
- los pasos con política tienen evaluación de aserciones.

Un run con `FAILED`, `UNKNOWN`, `BLOCKED`, `SKIPPED` o `UNVERIFIED` no es elegible. El motivo se muestra
y la operación lanza un error. No se pueden excluir fallos a posteriori.

## 3. Aprobación, inmutabilidad y lectura

- La aprobación exige `confirmed: true` y un motivo de 5 a 200 caracteres. No hay aprobación automática.
- El repositorio (`FileBaselineRepository`) crea cada documento con escritura exclusiva. Si el identificador
  existe, falla: las líneas base no se sobrescriben. Una nueva versión es un documento nuevo.
- Cada lectura verifica esquema y checksum. Un documento alterado no se usa; el listado lo muestra como
  `INVALID` con su motivo.
- El identificador se valida como UUID antes de construir cualquier ruta.

## 4. Proyección comparable

La proyección usa una **lista positiva** de campos (`projectRun`):

| Campo | Tratamiento |
|---|---|
| `logicalKey` | `variantId` + `stepId`. El `stepId` deriva de referencias del workspace, no de identificadores generados |
| `operationId`, `assertionPolicyId`, `status`, `operationalEffect`, `httpStatus` | Valores comparados de forma exacta |
| `assertions` | Pares `assertionId` y resultado, ordenados por ID |
| `generatedKinds` | **Solo tipos** de identificadores generados (`MERCHANT_ID`, `BRANCH_MERCHANT_ID`, `KEY_ID`, `SECURITY_CODE`); nunca valores |

No se guardan tokens, cabeceras, cuerpos de respuesta, rutas, imágenes QR ni valores de llaves o códigos de consulta.
Un test verifica que la serialización no contiene los valores generados ni ningún marcador de credencial.

## 5. Comparabilidad antes de comparar

`checkCompatibility` exige coincidencia de:

- modo y origen de ejecución (DEMO no se compara con Newman);
- perfil y versión de perfil, variante y plantilla de flujo;
- huellas del manifiesto de aserciones y del script aprobado. Un cambio en ellas exige una nueva línea base aprobada;
- huella del plan lógico.

La versión del servicio bajo prueba no es un criterio de incompatibilidad. Si no es comparable, el resultado
es `NOT_COMPARABLE` con el motivo y no se compara ningún paso.

## 6. Correlación

- Los pasos se emparejan **solo** por `logicalKey`. Nunca por ID generado, índice de tabla, posición ni orden de llegada.
- Claves duplicadas en la ejecución: `NOT_COMPARABLE`.
- Un paso de la línea base ausente en la ejecución, o un paso adicional, es una diferencia de alcance (`SCOPE`).

## 7. Estados

| Estado por paso | Significado |
|---|---|
| `UNCHANGED` | Sin diferencias en los campos comparados |
| `DEVIATION` | Diferencias relevantes (valor, presencia, resultado de aserción o alcance) |
| `INSUFFICIENT_EVIDENCE` | El paso no se pudo evaluar: `UNKNOWN`, `BLOCKED`, `SKIPPED` o `ERROR` |

| Estado global | Regla |
|---|---|
| `NOT_COMPARABLE` | Incompatibilidad, o claves duplicadas |
| `DEVIATION` | Al menos un paso con desviación (prevalece sobre la evidencia insuficiente) |
| `INSUFFICIENT_EVIDENCE` | Sin desviaciones y al menos un paso sin evaluar |
| `UNCHANGED` | Todos los pasos iguales |

Un resultado `UNCHANGED` nunca se muestra cuando hay pasos sin evaluar. Ambas condiciones se cuentan.

Los tipos de cambio son `VALUE`, `PRESENCE`, `ASSERTION` y `SCOPE`. Cada hallazgo contiene solo identificadores
lógicos, el campo y los valores de estado o resultado; nunca valores generados.

## 8. Diferencia no es defecto

Una desviación es una diferencia respecto de la referencia aprobada. Puede deberse a un cambio intencional,
a datos no equivalentes o a un problema del entorno. El comparador no aprueba diferencias ni actualiza la
línea base. Una ejecución `PASSED` puede tener una desviación; ambas dimensiones se muestran por separado.

## 9. Casos no comparables

- Origen distinto (DEMO frente a Newman).
- Perfil, versión, variante o plantilla distinta.
- Recursos de prueba o políticas distintos.
- Plan lógico distinto.
- Claves lógicas duplicadas o ambiguas.

## 10. Límites abiertos

- `resources/comparison/manifest.json` declara el tratamiento de arrays (`SET` o `SEQUENCE`) y el rechazo de
  claves lógicas duplicadas. Su huella invalida referencias cuando cambia la política.
- Las relaciones Merchant ID/llave/QR se validan en la fixture; la línea base no conserva valores literales.
- No hay tolerancias para montos ni umbrales de duración.
- No hay compensación ni rollback: una línea base describe la fixture, no el comportamiento real del servicio.
