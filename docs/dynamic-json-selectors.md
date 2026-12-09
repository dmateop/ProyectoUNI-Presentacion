# Selectores dinámicos basados en JSON

La aplicación carga seis fuentes sintéticas conocidas desde `Json/` y publica
un snapshot inmutable con hash SHA-256. Solo se convierten en opciones los
campos declarados mediante `optionSource` en `resources/services/phase2.json`.
Los archivos `.json` adicionales se muestran como **no configurados** y no se
interpretan como configuración.

## Matriz de resolución

| Campo | Fuente | Clave de selección | Etiqueta | Filtro y reglas |
| --- | --- | --- | --- | --- |
| `nit` | `entidades_sinteticas.json` | `nit` | NIT, nombre, FIID | Todos los registros válidos; búsqueda por texto en el selector. |
| `companyId` / `X-CompanyId` | `entidades_sinteticas.json` + catálogo `BANKS` | `fiid` | FIID, nombre, NIT | Intersección con `0001`, `0002`, `0023`, `0052`, `0097`. `OA01` y otros FIID GOU no son CompanyId por sponsor. |
| `clientRecordId` | `client_id_sintetico.json` | `id` | id y `nombre_entidad` | Solo el registro cuyo `id` coincide con el FIID de la entidad seleccionada por NIT. El `client_id` técnico no es opción ni etiqueta. |
| `fiid`, `nombre`, `nodo`, `sponsor`, `nitSponsor` | `entidades_sinteticas.json` | NIT seleccionado | Datos derivados | Se resuelven desde el registro de entidad; no se seleccionan por separado. |
| Host B2P | `hosts_b2p_sintetico.json` | FIID de entidad | No expuesto al renderer | Familia, FIID, NIT y ambiente deben coincidir; una ausencia bloquea B2P. |
| Host Recaudos | `hosts_recaudos_sintetico.json` | FIID de entidad | No expuesto al renderer | Solo se usa la propiedad declarada por la operación (`Auth`, `key_validate` o `transaction`). |
| Host Recaudos QR | `hosts_recaudos_qr_sintetico.json` | FIID de entidad | No expuesto al renderer | `Auth` y `ws` permanecen limitados a su protocolo; no son URL de Commerce. |
| Persona fija | `person_sintetico.json` | Registro único | No hay selector | Exactamente una entrada; cero, varias o campos requeridos ausentes bloquean la resolución. Las claves con punto son literales. |

## Fuentes, diagnóstico y recarga

En desarrollo se usa `<proyecto>\Json`. En un paquete se prefiere
`%LOCALAPPDATA%\CommerceRegressionQaTool\Json` cuando existe; de lo contrario
se usa la copia incluida como recurso de solo lectura. El directorio no puede
ser un enlace simbólico, los seis archivos deben ser archivos regulares y cada
archivo está limitado a 5 MB.

El diagnóstico muestra ruta, estado, cantidad de registros, fecha de carga y
hash. Detecta JSON malformado, raíz incorrecta, campos ausentes, duplicados,
referencias huérfanas, relaciones NIT/FIID/sponsor inconsistentes, persona no
única y archivos adicionales no configurados. **Recargar JSON** publica un
nuevo snapshot; si falla, las nuevas ejecuciones quedan bloqueadas y una
ejecución preparada conserva la versión que se validó. El worker compara la
versión antes de ejecutar para no mezclar snapshots.

## Limitaciones deliberadas

- Los datos de JSON no implican autorización contractual o de ambiente.
- `Commerce.BankId`, `Partner.BankInfo.BankId` y `X-CompanyId` son campos
  distintos. Los dos primeros siguen siendo manuales mientras no exista una
  fuente y política aprobadas.
- No se muestran `client_id`, `client_secret`, `apigw_api_id`, hosts, tokens ni
  URLs como opciones del renderer, en IPC de catálogos, previsualizaciones,
  reportes o logs.
- No se inventan documentos, contacto, URLs de Administration Commerce ni
  valores de archivos faltantes.
- Cambiar NIT recalcula las opciones de cliente y limpia un `clientRecordId`
  incompatible. Cambiar una fila no cambia las opciones de otra.
- Las selecciones importadas, pegadas o recibidas por IPC deben pertenecer al
  snapshot activo; un valor nuevo no puede introducirse como opción libre.
