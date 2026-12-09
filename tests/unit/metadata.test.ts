import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "vitest";
import inventory from "../../resources/services/inventory.json";
import definitions from "../../resources/services/phase2.json";
import catalogs from "../../resources/catalogs/phase2.json";
import templates from "../../resources/templates/phase2.json";
import collection from "../../resources/collections/phase2-demo.postman_collection.json";
import manifest from "../../resources/manifest.json";
import { loadPhase2Resources } from "../../src/core/metadata/Phase2Resources";
import { DataValidator } from "../../src/core/validation/DataValidator";
import { MetadataManager } from "../../src/core/metadata/MetadataManager";
import { CatalogManager } from "../../src/core/catalog/CatalogManager";
import { ServiceRegistry } from "../../src/core/metadata/ServiceRegistry";

const managers = loadPhase2Resources(inventory, catalogs, definitions);

describe("recursos Fase 2", () => {
  test("valida inventario, metadatos, plantillas y hashes sin leer fuentes privadas", async () => {
    const validator = new DataValidator(
      managers.catalogManager,
      managers.metadataManager,
    );
    for (const service of managers.metadataManager.services) {
      expect(service.dependencies, service.id).toEqual([]);
      for (const field of service.fields) {
        expect(
          field.provenance,
          `${service.id}.${field.field}: fuente`,
        ).toBeDefined();
        expect(
          field.reviewStatus,
          `${service.id}.${field.field}: revisión`,
        ).toBeDefined();
      }
      const rows = templates[service.id as keyof typeof templates];
      expect(validator.validatePlan(rows, [service]), service.id).toEqual([]);
      const item = collection.item.find(
        (item) => item.id === `demo-${service.id}`,
      );
      expect(item?.request.method, service.id).toBe(service.method);
      expect(item?.request.url, service.id).toBe(
        `{{env_baseUrl}}${service.path}`,
      );
    }
    for (const entry of manifest.files) {
      const data = await readFile(
        path.resolve(__dirname, "../../resources", entry.path),
      );
      expect(createHash("sha256").update(data).digest("hex"), entry.path).toBe(
        entry.sha256,
      );
    }
  });

  test("conserva 15 operaciones, auth transversal y conflicto PUT/POST", () => {
    const registry = managers.registry;
    expect(registry.inventory.services).toHaveLength(15);
    const update = registry.inventory.services.find(
      (service) => service.id === "updateCommerce",
    );
    expect(update?.core.method).toBe("PUT");
    expect(update?.gateway.method).toBe("POST");
    expect(registry.inventory.authentication.id).toBe("authentication");
    for (const entry of registry.inventory.services)
      expect(() => registry.requireReal(entry.id)).toThrow("deshabilitada");
    for (const id of [
      "physicalQR",
      "registerTerminal",
      "queryTerminal",
      "updateCommerce",
    ]) {
      expect(() => registry.requireDemo(id)).toThrow();
    }
    const duplicate = structuredClone(inventory);
    duplicate.services[1].id = duplicate.services[0].id;
    expect(() => new ServiceRegistry(duplicate)).toThrow("duplicado");
  });

  test("catálogo BANKS exacto y sin reutilización implícita de bancos", () => {
    expect(
      managers.catalogManager.get("BANKS").map((entry) => entry.value),
    ).toEqual(["0001", "0002", "0023", "0052", "0097"]);
    const fields = managers.metadataManager.getFields("registerCommerce");
    expect(fields.find((field) => field.field === "companyId")?.catalog).toBe(
      "BANKS",
    );
    expect(
      fields.find((field) => field.field === "commerceBankId")?.catalog,
    ).toBeUndefined();
    expect(
      fields.find((field) => field.field === "partnerBankId")?.catalog,
    ).toBeUndefined();
    expect(
      () =>
        new CatalogManager({
          banks: [
            { value: "0001", label: "a" },
            { value: "0001", label: "b" },
          ],
        }),
    ).toThrow("duplicados");
  });

  test("rechaza defaults, versiones, referencias y colisiones inválidas", () => {
    const service = structuredClone(managers.metadataManager.services[0]);
    const profile = {
      id: "test",
      label: "test",
      mode: "DEMO",
      operations: [service.id],
    };
    service.fields[0].defaultValue = "1";
    expect(
      () => new MetadataManager([service], profile, managers.catalogManager),
    ).toThrow("default");
    delete service.fields[0].defaultValue;
    service.fields.push({
      ...service.fields[0],
      field: "anotherCompany",
      apiField: "x-companyid",
    });
    expect(() => new MetadataManager([service], profile)).toThrow("colisión");
    expect(() =>
      loadPhase2Resources(
        inventory,
        { ...catalogs, schemaVersion: 3 },
        definitions,
      ),
    ).toThrow();
    service.fields.pop();
    service.fields[0].parent = "missing";
    expect(() => new MetadataManager([service], profile)).toThrow("referencia");
  });
});
