import { describe, expect, test } from "vitest";
import path from "node:path";
import {
  ClientConfigurationResolver,
  EntityResolver,
  FixedPersonProvider,
  HostConfigurationResolver,
  LocalJsonRepository,
  RequestDataResolver,
} from "../../src/core/data/LocalJsonRepository";
import { JsonOptionProvider } from "../../src/core/catalog/JsonOptionProvider";
import { FieldDefinitionSchema } from "../../src/core/domain/models";

const directory = path.resolve("Json");

describe("resolución de JSON sintéticos", () => {
  test("carga los seis archivos, conserva ceros y resuelve NIT -> FIID -> id", async () => {
    const snapshot = await new LocalJsonRepository(directory).load();
    expect(snapshot.entities).toHaveLength(12);
    expect(snapshot.clients).toHaveLength(12);
    expect(new EntityResolver(snapshot).byNIT("900000097").fiid).toBe("0097");
    expect(new EntityResolver(snapshot).byFIID("0001").nit).toBe("900000001");
    expect(new EntityResolver(snapshot).byFIID("0002").fiid).toBe("0002");
    expect(
      new ClientConfigurationResolver(snapshot).resolve(
        "0097",
        new EntityResolver(snapshot).byNIT("900000097"),
      ).id,
    ).toBe("0097");
  });

  test("usa id como selector aun cuando client_id se repite y conserva claves literales de persona", async () => {
    const snapshot = await new LocalJsonRepository(directory).load();
    const entity = new EntityResolver(snapshot).byNIT("901000101");
    const resolved = new RequestDataResolver(snapshot).resolve({
      nit: entity.nit,
      clientRecordId: "OA01",
    });
    expect(resolved.client.id).toBe("OA01");
    expect(resolved.client.client_id).toBe("6f708192a3b4c5d6e7f8091a2b3c4d56");
    expect(new FixedPersonProvider(snapshot).get()["FirstName.Origin"]).toBe(
      "Mariana",
    );
  });

  test("rechaza host ausente y no trata Auth o ws como ruta de Commerce", async () => {
    const snapshot = await new LocalJsonRepository(directory).load();
    const resolver = new HostConfigurationResolver(snapshot);
    expect(() => resolver.resolve("B2P", "0001", "900000001")).toThrow(
      "No existe host",
    );
    const qr = resolver.resolve("RECAUDOS_QR", "0097", "900000097");
    expect("ws" in qr && qr.ws).toMatch(/^wss:/);
    expect("transaction" in qr).toBe(false);
  });

  test("diagnósticos incluyen hashes y nombres de archivos", async () => {
    const diagnostics = await new LocalJsonRepository(directory).diagnostics();
    expect(diagnostics.files).toHaveLength(6);
    expect(diagnostics.files.every((file) => file.status === "loaded")).toBe(
      true,
    );
    expect(diagnostics.files.every((file) => file.sha256)).toBe(true);
    expect(
      diagnostics.files.find(
        (file) => file.name === "entidades_sinteticas.json",
      )?.recordCount,
    ).toBe(12);
  });

  test("genera opciones desde el snapshot y filtra el cliente por NIT", async () => {
    const snapshot = await new LocalJsonRepository(directory).load();
    const provider = new JsonOptionProvider(snapshot);
    const nitField = FieldDefinitionSchema.parse({
      field: "nit",
      label: "NIT",
      apiField: "nit",
      location: "none",
      dataType: "string",
      editor: "select",
      required: false,
      editable: true,
      source: "manual",
      description: "fixture",
      optionSource: {
        file: "entidades_sinteticas.json",
        valueField: "nit",
        labelFields: ["nit", "nombre", "fiid"],
      },
    });
    const clientField = FieldDefinitionSchema.parse({
      field: "clientRecordId",
      label: "Cliente",
      apiField: "clientRecordId",
      location: "none",
      dataType: "string",
      editor: "select",
      required: false,
      editable: true,
      source: "manual",
      description: "fixture",
      optionSource: {
        file: "client_id_sintetico.json",
        valueField: "id",
        labelFields: ["id", "nombre_entidad"],
        dependsOn: { field: "nit", relation: "entityFiid" },
      },
    });
    expect(provider.getFieldOptions(nitField)).toHaveLength(12);
    expect(provider.getFieldOptions(nitField)[0]?.label).toContain("·");
    expect(
      provider.getFieldOptions(clientField, { nit: "901000101" }),
    ).toEqual([
      expect.objectContaining({ value: "OA01", label: "OA01 · GOU" }),
    ]);
    expect(provider.getFieldOptions(clientField, { nit: "900000097" })[0]?.value)
      .toBe("0097");
  });
});
