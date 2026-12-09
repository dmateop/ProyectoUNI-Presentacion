# Mapeo de campos: GouPayments/Json ↔ docs/Documentacion_Rieles Commerces v4.17

Fuente de documentación: `docs/Documentacion_Rieles Commerces v4.17 1.xlsx`.
Las referencias indican la hoja donde aparece el campo en el Excel.

## Catálogo de códigos de banco (BankId)

| Código | Banco | fiid / id en JSON | NIT (entidades.json) |
|---|---|---|---|
| 0001 | BBOG (Banco de Bogotá) | 0001 | 860002964 |
| 0002 | BPOP (Banco Popular) | 0002 | 860007738 |
| 0023 | BOCC (Banco de Occidente) | 0023 | 890300279 |
| 0052 | BAVV (Av Villas) | 0052 | 860035827 |
| 0097 | DALE (AVAL Soluciones Digitales) | 0097 | 901140552 |

Docs: "Codigo de banco corto: BBOG: 0001 / BPOP: 0002 / BOCC: 0023 / BAVV: 0052 / DALE: 0097" (hojas Operación1_Request, Operación5_Request, Operación13_Request, entre otras).

## entidades.json

| Campo JSON | Equivale en docs | Hoja / referencia | Notas |
|---|---|---|---|
| `fiid` | `Commerce.BankId`, `Partner.BankInfo.BankId`, `Bank-Id`, `OriginBank`, `X-CompanyId` | Operación1_Request, Operación13_Request y Operación13_Response | Para los 5 bancos el valor coincide con el código de banco. Para los demás (OA04, BA01, OA01, OA02, AA01, BA02, OA05) la documentación no los menciona. |
| `nit` | `X-IdentSerialNum` ("Número de NIT de banco origen de transacción", sin dígito de verificación) | Operación6_Request | Es el NIT de la entidad. |
| `nombre` | Sin campo equivalente | - | Solo informativo. La documentación no tiene un campo con el nombre de la entidad. |
| `nodo` = "Gou Payments" | `X-camera-reference` / `X-Receiver-Camera` ("ENT" o "GOU") | Operación1_Request, Operación6_Request | Aproximado: el nodo corresponde a la cámara GOU. |
| `sponsor` | **`BankId` (código de banco del patrocinador)**. Es el mismo valor que `X-CompanyId` | Operación1_Request (`Commerce.BankId`), Operación5_Request (`BankId`) | Confirma tu ejemplo: `sponsor` ∈ {0001, 0002, 0023, 0052, 0097}, todos del catálogo de BankId. |
| `nitSponsor` | `X-IdentSerialNum` del banco patrocinador | Operación6_Request | Es el NIT del banco que aparece en `sponsor`. |

## client_id.json

| Campo JSON | Equivale en docs | Hoja / referencia | Notas |
|---|---|---|---|
| `id` | Código de banco (`BankId` / `X-CompanyId`) | Operación1_Request | Igual que `fiid` de entidades.json. |
| `nombre_entidad` | Sin campo equivalente | - | "GOU" para las entidades no bancarias. |
| `entidad` | Sin campo equivalente | - | Nombre del API en el gateway. No aparece en docs. |
| `client_id` | Sin campo equivalente | - | Credencial OAuth. No aparece en docs. |
| `host` | Sin campo equivalente | - | Host del gateway. No aparece en docs. |
| `_comentario` | Sin campo equivalente | - | Nombre de la entidad (solo informativo). |

## hosts_b2p.json

| Campo JSON | Equivale en docs | Hoja / referencia | Notas |
|---|---|---|---|
| clave (`0097`, `0023`, ...) | `BankId` / `X-CompanyId` | Operación1_Request | Código de banco. |
| `nit` | `X-IdentSerialNum` | Operación6_Request | NIT del banco. |
| `apigw_api_id` | **`X-API-Key`** | Operación1_Request (ambiente QA = `ebw26jkhzf`) | En el JSON original tiene el valor `ebw26jkhzf`, igual al `X-API-Key` QA de docs. |
| `acct_validate` / `transaction` | Sin URL en docs | - | Se refieren a endpoints de B2P (QueryKey y payments). No aparecen como URLs en docs. |
| `entorno`, `descripcion` | Sin campo equivalente | - | Solo informativos. |

## hosts_recaudos.json y hosts_recaudos_qr.json

| Campo JSON | Equivale en docs | Hoja / referencia | Notas |
|---|---|---|---|
| clave (código de banco) | `BankId` / `X-CompanyId` | Operación1_Request | |
| `nit` | `X-IdentSerialNum` | Operación6_Request | Ver inconsistencia 1 más abajo. |
| `apigw_api_id` (solo recaudos) | `X-API-Key` | Operación1_Request | Mismo valor `ebw26jkhzf` en QA. |
| `client_id`, `client_secret`, `Auth` | Sin campo equivalente | - | Credenciales OAuth del banco. No aparecen en docs. |
| `transaction` | Sin URL en docs | - | Endpoint de pagos de recaudo. |
| `key_validate` | Sin URL en docs | - | Validación de llave. Se relaciona con `KeyInfo` / `X-KeyAcctId`, pero no es el mismo campo. |
| `ws` (solo QR) | Sin URL en docs | - | WebSocket de QR dinámico. Se relaciona con la hoja "QR code handling". |

## person.json (ejemplo de pago)

| Campo JSON | Equivale en docs | Hoja / referencia | Notas |
|---|---|---|---|
| `FirstName.Origin` | `PersonName.FirstName` ("Nombre del cliente") | Operación11_Response | Equivalente de respuesta. El nombre del campo JSON tiene el sufijo `.Origin`. |
| `LastName.Origin` | `PersonName.LastName` ("Apellido del cliente") | Operación11_Response | |
| `PersonType.Origin` = "PN" | `EnterpriseType` ("PN" persona natural / "PJ" persona jurídica) | Operación1_Request, Operación8_Response | Equivalente inferido: PN = persona natural. |
| `MainDirectoryValLlave` = "ENT" | `X-camera-reference: ENT` / "Rieles - ENT -> GOU" en `KeyInfo.Type` | Operación6_Request | Aproximado: indica la cámara de origen. |
| `Body.Amt` | `CurAmt.Amt` ("Monto de la transacción") | Operación6_Request, Operación11_Response | En docs el tipo es String y en el JSON es numérico. |

## Inconsistencias detectadas

1. **NIT de BBOG (0001) mal asignado en hosts_recaudos.json y hosts_recaudos_qr.json.** Ambos tienen `"nit": "860007738"` para la clave `0001`. Ese NIT es de BPOP (0002). En entidades.json, BBOG tiene `860002964`. Revisa si es un error de copia.
2. **Ejemplo de docs con banco inconsistente.** En Operación6_Request (fila 642 del dump) aparece `X-CompanyId:0052` junto con `X-IdentSerialNum:860002964`. El `860002964` es el NIT de BBOG y el `0052` es BAVV, que tiene NIT `860035827`. Probablemente es un ejemplo copiado.
3. **Entidades no bancarias fuera de la documentación.** OA04, BA01, OA01, OA02, AA01, BA02 y OA05 no aparecen en docs. Sólo se validan contra entidades.json y client_id.json.
4. **Tipo de `Body.Amt`.** Docs lo define como String, pero person.json lo tiene como número.
5. **Secretos en texto plano.** Los hosts_recaudos*.json de los datos reales tienen `client_secret` en claro. Los archivos sintéticos usan valores ficticios (`SECRET_SINTETICO_*`).

## Archivos sintéticos generados

- `entidades_sinteticas.json`: 12 entidades con NIT ficticios (rango 9000000xx para los bancos). Los `sponsor` son códigos reales del catálogo.
- `client_id_sintetico.json`: 12 entradas, misma estructura que el original.
- `hosts_b2p_sintetico.json`: 4 claves de banco, misma estructura.
- `hosts_recaudos_sintetico.json`: 5 claves de banco, misma estructura.
- `hosts_recaudos_qr_sintetico.json`: 5 claves de banco, misma estructura.
- `person_sintetico.json`: 10 registros de persona (en el original es un objeto único; aquí es un arreglo).

Los NIT sintéticos de bancos son: 0001→900000001, 0002→900000002, 0023→900000023, 0052→900000052, 0097→900000097. Los `sponsor` y `nitSponsor` de los archivos sintéticos son consistentes entre sí.
