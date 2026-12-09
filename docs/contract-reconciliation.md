# Conciliación de contratos — Fase 2

## Fuentes y alcance de la revisión

Fuente disponible: inventario y reglas de la matriz de Fase 2, versión documental 4.17. **No se leyeron los originales corporativos ni copias privadas.** No hay contrato de gateway aprobado en esta entrega. Las seis definiciones ejecutables son subconjuntos sintéticos de demostración, no implementaciones completas de servicios reales.

La capa objetivo es Administration Commerce. El inventario guarda por separado método/ruta core y gateway, clave Postman exacta `METHOD /relativePath`, operación Excel, cámaras, revisión y autorización. La autenticación es transversal, no la operación 16. Todas las autorizaciones reales son `false`. `UNKNOWN` para cámara no equivale a cualquier cámara permitida.

## Matriz de cobertura

Los conteos de campos mapeados se refieren exclusivamente a la fixture (incluyen dos headers comunes). Los campos documentados completos no se pueden contar sin un contrato depurado autorizado. Las 90 respuestas de ejemplo descritas en la documentación de referencia no son pruebas, baseline ni evidencia de disponibilidad.

| Operación               | Campos documentados disponibles                     | Campos DEMO mapeados | Conflictos/pendientes                               | Revisión     | Ejecución       |
| ----------------------- | --------------------------------------------------- | -------------------: | --------------------------------------------------- | ------------ | --------------- |
| registerCommerce        | Referencias parciales de Op.1; total pendiente      |                    7 | Nombres, bancos, Partner y condiciones por cámara   | NEEDS_REVIEW | Mock y loopback |
| updateCommerce          | Total pendiente                                     |                    0 | **PUT core / POST gateway**; body y reglas          | NEEDS_REVIEW | Bloqueada       |
| registerTerminal        | Total pendiente                                     |                    0 | No habilitado documentalmente                       | DRAFT        | Bloqueada       |
| updateTerminal          | Total pendiente                                     |                    0 | No habilitado documentalmente                       | DRAFT        | Bloqueada       |
| registerBranch          | X-KeyAcctId, Op.5 fila 14; total pendiente          |                    5 | Required GOU y body gateway                         | NEEDS_REVIEW | Mock y loopback |
| registerQR              | Reglas parciales de Op.6; total pendiente           |                    9 | Actor, Channel, QRTerminal, fechas, llaves          | NEEDS_REVIEW | Mock y loopback |
| physicalQR              | Total pendiente                                     |                    0 | Efectos operativos; exclusión inicial expresa       | NEEDS_REVIEW | Bloqueada       |
| queryCommerce           | Total pendiente                                     |                    0 | Campos, headers, query, respuesta                   | DRAFT        | Bloqueada       |
| queryTerminal           | Total pendiente                                     |                    0 | No habilitado documentalmente                       | DRAFT        | Bloqueada       |
| QRStatus                | Total pendiente                                     |                    0 | No habilitado documentalmente                       | DRAFT        | Bloqueada       |
| transactions            | Total pendiente                                     |                    0 | No habilitado documentalmente                       | DRAFT        | Bloqueada       |
| queryQR                 | QRCodeId, Op.12 fila 23; total pendiente            |                    3 | securityCode de entrada; cámara no especificada     | NEEDS_REVIEW | Mock y loopback |
| verificationCommerce    | MerchantId/KeyInfo, Op.13 respuesta filas 23, 31–37 |                    3 | Elegibilidad de llaves, ubicación de inputs, cámara | NEEDS_REVIEW | Mock y loopback |
| queryCommerceByMerchant | Método/ruta, ENT; campos pendientes                 |                    3 | Merchant ID como query solo sintético               | NEEDS_REVIEW | Mock y loopback |
| updateBranch            | Total pendiente                                     |                    0 | JSON estricto y bindings                            | DRAFT        | Bloqueada       |

El diccionario generado en `field-dictionary.md` identifica cada campo de los subconjuntos. Ninguna columna sintética acredita la ubicación del campo en el gateway.

## Registro de discrepancias y reglas pendientes

| Referencia                     | Hecho transcrito / conflicto                                                   | Tratamiento actual                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| updateCommerce                 | PUT `/commerce/update-commerce` vs POST `/updateCommerce`                      | Ambos conservados; no corrección automática; operación bloqueada.                                                                                        |
| Op.1 fila 17                   | X-CompanyId: cinco entidades BANKS                                             | Validación en UI, core y worker. Default no obligatorio.                                                                                                 |
| Op.1 bancos                    | X-CompanyId, Commerce.BankId y Partner.BankInfo.BankId no son equivalentes     | Campos separados. Solo X-CompanyId recibe BANKS; bancos DEMO son strings sin catálogo real inferido.                                                     |
| Op.1 nombres                   | NameEnterprise y Commerce.NameCommerce, máximo 25 en GOU/GOUENT                | Pendiente de conciliación con gateway. Commerce.Name de la fixture no se presenta como esos campos.                                                      |
| Op.1 representante/dirección   | Requeridos según cámara; “Sí GOU” no acredita GOUENT                           | No se inventan campos ni se extrapolan condiciones. Pendientes.                                                                                          |
| Op.1 Partner / TagAval         | Partner opcional con hijos requeridos; TagAval no prueba creación de llave     | Fixture demuestra aplicabilidad con un indicador booleano explícitamente sintético; TagAval pendiente.                                                   |
| Op.5 fila 14                   | X-KeyAcctId requerido GOU                                                      | Merchant ID de prueba manual; condición DEMO trazada; no encadenamiento.                                                                                 |
| Op.6 actor                     | PERSON: X-CustIdentType/Num; COMMERCE: X-KeyAcctId                             | Condiciones declarativas en fixture; catálogo de identificación del header pendiente, no se reutiliza el de registro.                                    |
| Op.6 fila 49                   | 1 USERIDENTIFICATION↔NRIC; 2 MSISDN↔M; 3 EMAIL↔E; 4 ALIAS↔O; 5 MERCHANTID↔B    | Correspondencia registrada en catálogo, NEEDS_REVIEW. No usada automáticamente como encoding gateway.                                                    |
| Op.6 QRTerminal                | Texto `000` sin terminal vs ejemplo `0`                                        | Conflicto abierto por capa; sin default inferido.                                                                                                        |
| Op.6 QRChannel                 | Core QRCodeInfo.QRChannel vs Postman QRCodeInfo.Channel                        | Abierto, no renombrado automático ni binding real.                                                                                                       |
| Op.6 monto                     | STATIC cero es base, también hay STATIC con valor; DYNAMIC GOU positivo        | Fixture permite STATIC con valor y valida DYNAMIC GOU positivo sin conversión flotante. Tipo/ubicación reales pendientes.                                |
| Op.6 expiración / QuantityUses | Dependen de tipo/opciones                                                      | Pendientes; no reglas inventadas.                                                                                                                        |
| Op.12 fila 23                  | Entrada QRCodeId se relaciona con securityCode core, no con QRCodeId de salida | Fixture usa binding explícito securityCode→QRCodeId. Gateway NEEDS_REVIEW.                                                                               |
| Op.13 respuesta                | MerchantId y KeyInfo con tipos, IDs, estados y fechas; ejemplo BLOQUEADO       | Binding de KeyInfo separado y pendiente; no se interpreta toda llave como activa ni se reduce el catálogo de estados.                                    |
| IDs / fechas                   | X-RqUID, X-Request-ID, X-ClientDt, Date, RequestDateTime no intercambiables    | Solo UUID nuevo X-Request-ID sintético; zona/formatos efectivos pendientes. No resta fija de cinco horas.                                                |
| Códigos de negocio             | RC01 exitoso, RC02 parcial                                                     | Sin path de respuesta aprobado no se inventa extractor funcional. Tests demuestran aserciones explícitas por escenario; HTTP 200 solo no acredita éxito. |
| Colección original             | Variables DALE y dos tokens, scripts, bodies comentados, ejemplos              | No leída ni modificada. Colección sintética nueva, JSON estricto, scripts propios permitidos exactamente.                                                |
| Autenticación                  | Scopes/audiencias de dos tokens sin conciliar                                  | No tokens ni credenciales; fixture sin autenticación, no OAuth simulado presentado como real.                                                            |
| Key Manager                    | Sin contrato/colección disponibles                                             | Integración pendiente sin endpoint inventado; verificationCommerce consulta, no crea llaves.                                                             |

## Incorporación de contratos autorizados

El responsable QA debe confirmar la política corporativa **antes** de exponer incluso una copia depurada a servicios externos. `inputs/` está ignorado por Git; eso no garantiza anonimización ni confidencialidad. Esta sesión no ejecuta importadores sobre originales.

En el entorno local aprobado: extraer solo atributos estructurales necesarios (nombres, tipos, ubicación, cardinalidad, condiciones, referencias de hoja/fila y versión); excluir credenciales, hosts, ejemplos personales, observaciones libres y scripts. Revisar manualmente el resultado. No hay un importador corporativo automático en esta entrega.

Conciliar cada discrepancia por capa, documentar la aprobación y modificar el JSON sintético únicamente cuando corresponda a un contrato aprobado para su uso. Mantener campos de respuesta separados y estados de revisión explícitos. Generar/revisar manifiesto y diccionario, ejecutar validaciones, y volver a empaquetar. Cambiar `reviewStatus` no habilita ejecución real: la autorización permanece bloqueada en el esquema y el runtime de esta fase.

## Fase 3 — Hallazgos de conciliación para orquestación

Estos hallazgos no acreditan el contrato corporativo. Se usan solo para la fixture sintética y quedan `NEEDS_REVIEW` salvo indicación.

| Hallazgo | Estado | Evidencia y tratamiento |
|---|---|---|
| Bindings de salida de registro de comercio (`MerchantID`, `EnrollmentId`), sucursal (`MerchantID`, `EnrollmentId`), verificación (`MerchantId`, `KeyInfo`) | `VERIFIED` solo frente a fixture (`synthetic-v3`) | Decisión confirmada por el responsable. No equivale a revisión contractual. |
| Rutas sin prefijo `AI.` en la fixture | `NEEDS_REVIEW` | La documentación de referencia usa `AI.MerchantID` y similares. Pendiente de conciliación. |
| Código efectivo de `KeyInfo.Type` | `NEEDS_REVIEW` | La fixture usa nombres semánticos (`MERCHANTID`, `ALIAS`, `EMAIL`). El código del gateway no está confirmado. |
| Estado elegible de llave (`ACTIVE`) | `NEEDS_REVIEW` | Regla mínima sintética; los estados reales no están documentados en los adjuntos analizados. |
| `registerQR.keyId` (`Demo.KeyId`) | `NEEDS_REVIEW` | Campo sintético; la ubicación en el gateway está pendiente. |
| `securityCode` frente a `QRCodeId` en `queryQR` | `NEEDS_REVIEW` | El binding de consulta usa `securityCode` como entrada en la fixture; no se usa fallback entre ambos. |
| QR sin terminal (`QRTerminal` `000` o `0`) | Pendiente | El modelo de QR no tiene `terminalRef`. Sin decisión. |
| Terminales y registro de llaves (Key Manager) | No habilitados | El planificador los rechaza con causa; no se inventa endpoint. |
| `updateCommerce` (PUT core, POST gateway) | Sin cambio | Se mantiene la discrepancia de Fase 2; no se usa en flujos. |
