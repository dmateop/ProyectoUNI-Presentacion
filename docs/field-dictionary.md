# Diccionario de campos - Fase 2

Generado con `npm run resources:manifest`. Solo subconjuntos sintéticos; ningún contrato corporativo completo o autorizado. Las rutas marcadas fixture no acreditan el gateway. Fuente funcional: matriz de contratos; originales no consultados.

## registerCommerce

NEEDS_REVIEW: Solo subconjunto sintético; contrato gateway pendiente.

| Campo | Origen | Tipo | Obligatorio/condición | Catálogo | Petición | Regla | Fuente | Revisión |
|---|---|---|---|---|---|---|---|---|
| companyId | manual | string | {"required":true} | BANKS | header: X-CompanyId | Entidad origen. Cinco códigos; no equivale al banco del comercio. | {"documentVersion":"4.17","sheet":"Operación1_Request","row":17} | NEEDS_REVIEW |
| requestId | generated | string | {"required":true} |  | header: X-Request-ID | UUID nuevo por invocación sintética. Header efectivo pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| nit | manual | string | {"required":false} |  | none: nit | Selector sintético para resolver la entidad local. Conserva el valor como texto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| clientRecordId | manual | string | {"required":false} |  | none: clientRecordId | Selector exacto de client_id_sintetico.json; no es el client_id secreto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| camera | manual | string | {"required":true} | CAMERAS | body: Commerce.Camera | Disponibilidad documental; no autorización real. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| commerceName | manual | string | {"required":true} |  | body: Commerce.Name | Ruta exclusivamente sintética. NameCommerce y NameEnterprise pendientes de conciliación. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| commerceBankId | manual | string | {"required":false} |  | body: Commerce.BankId | Semántica y codificación gateway pendientes; no comparte catálogo BANKS. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| partner | manual | boolean | {"required":false} |  | body: Demo.IncludePartner | Control de presencia exclusivo de la fixture. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| partnerBankId | manual | string | {"required":false,"requiredWhen":{"op":"equals","field":"partner","value":true},"applicableWhen":{"op":"equals","field":"partner","value":true}} |  | body: Partner.BankInfo.BankId | Hijo requerido solo cuando aplica Partner; codificación real pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |

Bindings de respuesta separados:

- merchantId: MerchantID, string, VERIFIED; {"documentVersion":"synthetic-v3","sheet":"fixture-stateful"}.
- enrollmentId: EnrollmentId, string, VERIFIED; {"documentVersion":"synthetic-v3","sheet":"fixture-stateful"}.

## updateCommerce

NEEDS_REVIEW: Conflicto PUT core / POST gateway; campos pendientes.

Campos: pendientes de contrato depurado aprobado.

## registerTerminal

DRAFT: No habilitado documentalmente.

Campos: pendientes de contrato depurado aprobado.

## updateTerminal

DRAFT: No habilitado documentalmente.

Campos: pendientes de contrato depurado aprobado.

## registerBranch

NEEDS_REVIEW: Solo subconjunto sintético; X-KeyAcctId pendiente de conciliación.

| Campo | Origen | Tipo | Obligatorio/condición | Catálogo | Petición | Regla | Fuente | Revisión |
|---|---|---|---|---|---|---|---|---|
| companyId | manual | string | {"required":true} | BANKS | header: X-CompanyId | Entidad origen. Cinco códigos; no equivale al banco del comercio. | {"documentVersion":"4.17","sheet":"Operación1_Request","row":17} | NEEDS_REVIEW |
| requestId | generated | string | {"required":true} |  | header: X-Request-ID | UUID nuevo por invocación sintética. Header efectivo pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| nit | manual | string | {"required":false} |  | none: nit | Selector sintético para resolver la entidad local. Conserva el valor como texto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| clientRecordId | manual | string | {"required":false} |  | none: clientRecordId | Selector exacto de client_id_sintetico.json; no es el client_id secreto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| camera | manual | string | {"required":true} | CAMERAS | body: Branch.Camera | Cámaras documentadas. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| merchantId | manual | string | {"required":false,"requiredWhen":{"op":"equals","field":"camera","value":"GOU"}} |  | header: X-KeyAcctId | Requerido para GOU en core. Binding gateway solo sintético. | {"documentVersion":"4.17","sheet":"Operación5_Request","row":14} | NEEDS_REVIEW |
| branchName | manual | string | {"required":true} |  | body: Branch.Name | Subconjunto sintético, no contrato completo. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |

Bindings de respuesta separados:

- branchMerchantId: MerchantID, string, VERIFIED; {"documentVersion":"synthetic-v3","sheet":"fixture-stateful"}.
- branchEnrollmentId: EnrollmentId, string, VERIFIED; {"documentVersion":"synthetic-v3","sheet":"fixture-stateful"}.

## registerQR

NEEDS_REVIEW: Solo subconjunto sintético; Channel y QRTerminal pendientes.

| Campo | Origen | Tipo | Obligatorio/condición | Catálogo | Petición | Regla | Fuente | Revisión |
|---|---|---|---|---|---|---|---|---|
| companyId | manual | string | {"required":true} | BANKS | header: X-CompanyId | Entidad origen. Cinco códigos; no equivale al banco del comercio. | {"documentVersion":"4.17","sheet":"Operación1_Request","row":17} | NEEDS_REVIEW |
| requestId | generated | string | {"required":true} |  | header: X-Request-ID | UUID nuevo por invocación sintética. Header efectivo pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| nit | manual | string | {"required":false} |  | none: nit | Selector sintético para resolver la entidad local. Conserva el valor como texto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| clientRecordId | manual | string | {"required":false} |  | none: clientRecordId | Selector exacto de client_id_sintetico.json; no es el client_id secreto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| camera | manual | string | {"required":true} | CAMERAS | body: Demo.Camera | Selector sintético; ubicación real pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| partyType | manual | string | {"required":true} | PARTY_TYPES | body: PartyType | Actor sintético; conciliación gateway pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| merchantId | manual | string | {"required":true,"applicableWhen":{"op":"equals","field":"partyType","value":"COMMERCE"}} |  | header: X-KeyAcctId | Aplica a COMMERCE. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| keyId | manual | string | {"required":true} |  | body: Demo.KeyId | Identificador de llave ya verificada del mismo comercio. Binding sintético; ubicación en gateway pendiente. No registra llaves. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| customerType | manual | string | {"required":true,"applicableWhen":{"op":"equals","field":"partyType","value":"PERSON"}} |  | header: X-CustIdentType | Catálogo del header pendiente; no reutiliza documentos de registro. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| customerId | manual | string | {"required":true,"applicableWhen":{"op":"equals","field":"partyType","value":"PERSON"}} |  | header: X-CustIdentNum | Identificador ficticio; excluido de previews. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| qrType | manual | string | {"required":true} | QR_TYPES | body: QRCodeInfo.Type | Binding sintético. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| amount | manual | decimal | {"required":true} |  | body: QRCodeInfo.Amount | Decimal string sin conversión flotante. DYNAMIC GOU positivo; regla solo sintética. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |

Bindings de respuesta separados:

- securityCode: securityCode, string, VERIFIED; {"documentVersion":"synthetic-v2","sheet":"fixture"}.

## physicalQR

NEEDS_REVIEW: Excluido de ejecución inicial por posibles efectos operativos.

Campos: pendientes de contrato depurado aprobado.

## queryCommerce

DRAFT: Campos y bindings pendientes.

Campos: pendientes de contrato depurado aprobado.

## queryTerminal

DRAFT: No habilitado documentalmente.

Campos: pendientes de contrato depurado aprobado.

## QRStatus

DRAFT: No habilitado documentalmente.

Campos: pendientes de contrato depurado aprobado.

## transactions

DRAFT: No habilitado documentalmente.

Campos: pendientes de contrato depurado aprobado.

## queryQR

NEEDS_REVIEW: Solo fixture; semántica securityCode y cámara gateway pendientes.

| Campo | Origen | Tipo | Obligatorio/condición | Catálogo | Petición | Regla | Fuente | Revisión |
|---|---|---|---|---|---|---|---|---|
| companyId | manual | string | {"required":true} | BANKS | header: X-CompanyId | Entidad origen. Cinco códigos; no equivale al banco del comercio. | {"documentVersion":"4.17","sheet":"Operación1_Request","row":17} | NEEDS_REVIEW |
| requestId | generated | string | {"required":true} |  | header: X-Request-ID | UUID nuevo por invocación sintética. Header efectivo pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| nit | manual | string | {"required":false} |  | none: nit | Selector sintético para resolver la entidad local. Conserva el valor como texto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| clientRecordId | manual | string | {"required":false} |  | none: clientRecordId | Selector exacto de client_id_sintetico.json; no es el client_id secreto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| securityCode | manual | string | {"required":true} |  | body: QRCodeId | Correspondencia aprobada solo en fixture, pendiente en gateway. | {"documentVersion":"4.17","sheet":"Operación12_Request","row":23} | NEEDS_REVIEW |

## verificationCommerce

NEEDS_REVIEW: Solo fixture; elegibilidad de llaves y cámara pendientes. No crea llaves.

| Campo | Origen | Tipo | Obligatorio/condición | Catálogo | Petición | Regla | Fuente | Revisión |
|---|---|---|---|---|---|---|---|---|
| companyId | manual | string | {"required":true} | BANKS | header: X-CompanyId | Entidad origen. Cinco códigos; no equivale al banco del comercio. | {"documentVersion":"4.17","sheet":"Operación1_Request","row":17} | NEEDS_REVIEW |
| requestId | generated | string | {"required":true} |  | header: X-Request-ID | UUID nuevo por invocación sintética. Header efectivo pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| nit | manual | string | {"required":false} |  | none: nit | Selector sintético para resolver la entidad local. Conserva el valor como texto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| clientRecordId | manual | string | {"required":false} |  | none: clientRecordId | Selector exacto de client_id_sintetico.json; no es el client_id secreto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| merchantId | manual | string | {"required":true} |  | query: merchantId | Binding de consulta sintético. No crea llaves. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |

Bindings de respuesta separados:

- merchantId: MerchantId, string, VERIFIED; {"documentVersion":"synthetic-v3","sheet":"fixture-stateful"}.
- keys: KeyInfo, array, VERIFIED; {"documentVersion":"synthetic-v3","sheet":"fixture-stateful"}.

## queryCommerceByMerchant

NEEDS_REVIEW: Solo consulta sintética; contrato gateway pendiente.

| Campo | Origen | Tipo | Obligatorio/condición | Catálogo | Petición | Regla | Fuente | Revisión |
|---|---|---|---|---|---|---|---|---|
| companyId | manual | string | {"required":true} | BANKS | header: X-CompanyId | Entidad origen. Cinco códigos; no equivale al banco del comercio. | {"documentVersion":"4.17","sheet":"Operación1_Request","row":17} | NEEDS_REVIEW |
| requestId | generated | string | {"required":true} |  | header: X-Request-ID | UUID nuevo por invocación sintética. Header efectivo pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| nit | manual | string | {"required":false} |  | none: nit | Selector sintético para resolver la entidad local. Conserva el valor como texto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| clientRecordId | manual | string | {"required":false} |  | none: clientRecordId | Selector exacto de client_id_sintetico.json; no es el client_id secreto. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |
| merchantId | manual | string | {"required":true} |  | query: merchantId | Binding sintético; solo ENT documentado, regla gateway pendiente. | {"documentVersion":"synthetic-v2","sheet":"fixture"} | NEEDS_REVIEW |

## updateBranch

DRAFT: Campos y plantilla estricta pendientes.

Campos: pendientes de contrato depurado aprobado.

