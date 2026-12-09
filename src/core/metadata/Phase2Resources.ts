import { z } from "zod";
import {
  FieldDefinitionSchema,
  ServiceDefinitionSchema,
  ProvenanceSchema,
  ReviewStatusSchema,
} from "../domain/models";
import { CatalogManager } from "../catalog/CatalogManager";
import { MetadataManager } from "./MetadataManager";
import { ServiceRegistry } from "./ServiceRegistry";

const CatalogsSchema = z.object({
  schemaVersion: z.literal(2),
  catalogs: z.record(z.string(), z.unknown()),
  keyCorrespondence: z
    .array(
      z
        .object({
          number: z.enum(["1", "2", "3", "4", "5"]),
          name: z.enum([
            "USERIDENTIFICATION",
            "MSISDN",
            "EMAIL",
            "ALIAS",
            "MERCHANTID",
          ]),
          coreCode: z.enum(["NRIC", "M", "E", "O", "B"]),
        })
        .strict(),
    )
    .length(5),
  keyProvenance: ProvenanceSchema,
  keyReviewStatus: ReviewStatusSchema,
});
const DefinitionsSchema = z.object({
  schemaVersion: z.literal(2),
  commonFields: FieldDefinitionSchema.array(),
  services: ServiceDefinitionSchema.array(),
});

export function loadPhase2Resources(
  inventory: unknown,
  catalogs: unknown,
  definitions: unknown,
) {
  const registry = new ServiceRegistry(inventory);
  const parsedCatalogs = CatalogsSchema.parse(catalogs);
  const catalogManager = new CatalogManager(parsedCatalogs.catalogs);
  if (
    catalogManager
      .get("BANKS")
      .map((entry) => entry.value)
      .sort()
      .join(",") !== "0001,0002,0023,0052,0097"
  ) {
    throw new Error("BANKS: se requieren los cinco códigos documentados.");
  }
  for (const key of ["number", "name", "coreCode"] as const) {
    if (
      new Set(parsedCatalogs.keyCorrespondence.map((entry) => entry[key]))
        .size !== 5
    )
      throw new Error(`Correspondencia de llaves: ${key} duplicado.`);
  }
  const parsed = DefinitionsSchema.parse(definitions);
  const services = parsed.services.map((service) => ({
    ...service,
    fields: [...parsed.commonFields, ...service.fields].map((field) => ({
      provenance: { documentVersion: "synthetic-v2", sheet: "fixture" },
      reviewStatus: "NEEDS_REVIEW" as const,
      ...field,
    })),
  }));
  for (const service of services) {
    registry.requireDemo(service.id);
    const entry = registry.inventory.services.find(
      (item) => item.id === service.id,
    );
    if (
      !entry ||
      service.path !== entry.gateway.path ||
      service.method !== entry.gateway.method
    ) {
      throw new Error(
        `${service.id}: método/ruta de plantilla no conciliados.`,
      );
    }
  }
  const metadataManager = new MetadataManager(
    services,
    {
      id: "phase2-demo",
      label: "Fase 2 · subconjuntos sintéticos",
      mode: "DEMO",
      operations: services.map((service) => service.id),
    },
    catalogManager,
  );
  return { registry, catalogManager, metadataManager };
}
