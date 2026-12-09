# Cobertura de campos — Fase 2.1

La cobertura se mide sobre campos representados en metadatos, no sobre columnas visibles. La matriz documental completa de Core Rieles Commerces v4.17 y la colección corporativa depurada no están disponibles en este workspace; por eso no se declara 100% de cobertura contractual.

| Grupo                                               |       Representado | Fuente                              | Estado                                  |
| --------------------------------------------------- | -----------------: | ----------------------------------- | --------------------------------------- |
| Campos del subconjunto DEMO de Fase 2               |               100% | `resources/services/phase2.json`    | `NEEDS_REVIEW`                          |
| Selectores JSON (`nit`, `clientRecordId`)           |                  2 | `Json/*.json`                       | implementado, DEMO                      |
| Persona fija                                        | 5 claves literales | `person_sintetico.json`             | implementado, DEMO                      |
| 15 operaciones del inventario                       |   15 inventariadas | `resources/services/inventory.json` | seis subconjuntos, cinco no habilitadas |
| Campos aplicables del contrato corporativo completo |      no calculable | fuentes aprobadas ausentes          | pendiente                               |

Pendientes explícitos: datos obligatorios de comercio/persona no presentes en las fixtures, contratos Core/gateway completos, reglas de sponsor/cámara, OAuth2 autorizado, Key Manager y las cinco operaciones no habilitadas. La documentación no atribuye esos campos a NIT, FIID, sponsor o persona fija por analogía.
