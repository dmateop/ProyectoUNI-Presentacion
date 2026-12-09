# Resolución de datos JSON — Fase 2.1

`LocalJsonRepository` valida los seis archivos sintéticos, calcula SHA-256, comprueba duplicados y valida relaciones NIT/FIID/cliente/host. La carga es explícita y produce un snapshot inmutable para una ejecución.

## Reglas

- El NIT y el id de cliente se comparan como strings después de quitar únicamente espacios externos.
- La búsqueda primaria es `entidades_sinteticas.nit`; FIID es una búsqueda secundaria y `client_id_sintetico.id` es el selector de configuración.
- Un `client_id` repetido entre entidades GOU no es selector válido.
- `sponsor` y `nitSponsor` se comprueban contra la entidad referenciada; no se convierten automáticamente en `X-CompanyId`.
- La familia de host se selecciona por configuración de servicio (`B2P`, `RECAUDOS` o `RECAUDOS_QR`). `Auth` y `ws` no son rutas de Commerce.
- `person_sintetico.json` debe contener exactamente una entrada. Sus claves con punto son literales (`FirstName.Origin`, `Body.Amt`).
- No se inventan documentos, credenciales, endpoints ni defaults faltantes. Una ausencia bloquea la configuración afectada con la ruta y origen esperados.

Las fixtures actuales son sintéticas y sus URLs `example.com` nunca se invocan. La ausencia de una fuente no usada permite conservar operaciones DEMO heredadas; una fila que solicite resolución JSON requiere las seis fuentes válidas.
