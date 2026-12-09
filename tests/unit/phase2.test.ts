import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, describe, expect, test } from "vitest";
import inventory from "../../resources/services/inventory.json";
import definitions from "../../resources/services/phase2.json";
import catalogs from "../../resources/catalogs/phase2.json";
import templates from "../../resources/templates/phase2.json";
import { loadPhase2Resources } from "../../src/core/metadata/Phase2Resources";
import { DataValidator } from "../../src/core/validation/DataValidator";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { ResponseMapper } from "../../src/core/mapping/ResponseMapper";
import {
  FieldDefinitionSchema,
  type ExecutionRow,
} from "../../src/core/domain/models";
import { LocalStorageManager } from "../../src/infrastructure/storage/LocalStorageManager";
import { buildColumns } from "../../src/renderer/components/DynamicGridBuilder";
import { ResultClassifier } from "../../src/core/results/ResultClassifier";
import { matches } from "../../src/core/metadata/Rules";

const { catalogManager, metadataManager } = loadPhase2Resources(
  inventory,
  catalogs,
  definitions,
);
const validator = new DataValidator(catalogManager, metadataManager);
const mapper = new RequestMapper();
const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(
    temporary
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});
const baseField = FieldDefinitionSchema.parse({
  field: "value",
  label: "Synthetic",
  apiField: "Nested.Value",
  location: "body",
  dataType: "string",
  editor: "text",
  required: false,
  editable: true,
  source: "manual",
  description: "fixture",
});

describe("reglas, mapeo y editor Fase 2", () => {
  test("rechaza banco inválido y exige Merchant ID solo para sucursal GOU", () => {
    const service = metadataManager.getService("registerBranch");
    const row = {
      ...templates.registerBranch[0],
      merchantId: "",
      companyId: "1",
    };
    expect(
      validator.validateRow(row, service).map((issue) => issue.field),
    ).toEqual(expect.arrayContaining(["companyId", "merchantId"]));
    expect(
      validator.validateRow(
        { ...row, companyId: "0001", camera: "ENT" },
        service,
      ),
    ).toEqual([]);
  });

  test("actor, monto string y Partner opcional no se extrapolan por analogía", () => {
    const service = metadataManager.getService("registerQR");
    const row = { ...templates.registerQR[0], qrType: "DYNAMIC" };
    expect(
      validator
        .validateRow(row, service)
        .some((issue) => issue.field === "amount"),
    ).toBe(true);
    expect(validator.validateRow({ ...row, amount: "0.01" }, service)).toEqual(
      [],
    );
    expect(
      validator.validateRow(
        { ...row, qrType: "STATIC", amount: "42" },
        service,
      ),
    ).toEqual([]);
    expect(
      validator
        .validateRow({ ...row, partyType: "PERSON" }, service)
        .map((issue) => issue.field),
    ).toEqual(
      expect.arrayContaining(["merchantId", "customerId", "customerType"]),
    );
    const commerce = metadataManager.getService("registerCommerce");
    expect(
      validator.validateRow(
        {
          id: "x",
          companyId: "0001",
          camera: "ENT",
          commerceName: "fixture",
          partner: false,
        },
        commerce,
      ),
    ).toEqual([]);
    expect(
      validator
        .validateRow(
          {
            id: "x",
            companyId: "0001",
            camera: "ENT",
            commerceName: "fixture",
            partner: true,
          },
          commerce,
        )
        .map((issue) => issue.field),
    ).toContain("partnerBankId");
    expect(
      matches(
        {
          op: "all",
          rules: [
            { op: "in", field: "camera", values: ["GOU"] },
            { op: "equals", field: "partner", value: false },
          ],
        },
        { camera: "GOU", partner: false },
      ),
    ).toBe(true);
  });

  test("preserva false, cero, null, objetos, arrays, ausencia y caracteres escapados", () => {
    const fields = [
      { ...baseField, field: "text", apiField: "Nested.Text" },
      {
        ...baseField,
        field: "flag",
        apiField: "Nested.Flag",
        dataType: "boolean" as const,
      },
      {
        ...baseField,
        field: "count",
        apiField: "Nested.Count",
        dataType: "integer" as const,
      },
      {
        ...baseField,
        field: "nullable",
        apiField: "Nested.Null",
        nullable: true,
      },
      { ...baseField, field: "missing", apiField: "Absent" },
      {
        ...baseField,
        field: "array",
        apiField: "Items",
        dataType: "array" as const,
      },
    ];
    const result = mapper.map(fields, {
      text: 'a"\\\nb',
      flag: false,
      count: 0,
      nullable: null,
      array: [{ id: "0001" }],
    });
    expect(JSON.parse(JSON.stringify(result.body))).toEqual({
      Nested: { Text: 'a"\\\nb', Flag: false, Count: 0, Null: null },
      Items: [{ id: "0001" }],
    });
    expect(
      mapper.map([{ ...baseField, apiField: "Items.0.Id" }], { value: "0001" })
        .body,
    ).toEqual({ Items: [{ Id: "0001" }] });
  });

  test("objeto opcional no exige hijos hasta estar presente", () => {
    const service = {
      ...metadataManager.getService("queryQR"),
      schemaVersion: undefined,
      fields: [
        {
          ...baseField,
          field: "parent",
          apiField: "Container",
          dataType: "object" as const,
        },
        { ...baseField, parent: "parent", required: true },
      ],
    };
    expect(validator.validateRow({ id: "x" }, service)).toEqual([]);
    expect(
      validator
        .validateRow({ id: "x", parent: {} }, service)
        .map((issue) => issue.field),
    ).toContain("value");
  });

  test("rechaza prototipos, headers duplicados, secretos y spoofing runtime", () => {
    expect(() =>
      mapper.map([{ ...baseField, apiField: "__proto__.polluted" }], {
        value: "x",
      }),
    ).toThrow();
    expect(() =>
      mapper.map([baseField], JSON.parse('{"__proto__":{"polluted":true}}')),
    ).toThrow();
    expect(() =>
      mapper.map(
        [
          { ...baseField, location: "header", apiField: "X-Test" },
          { ...baseField, location: "header", apiField: "x-test" },
        ],
        { value: "x" },
      ),
    ).toThrow();
    expect(() =>
      mapper.map(
        [{ ...baseField, location: "header", apiField: "Authorization" }],
        { value: "Bearer test" },
      ),
    ).toThrow();
    const service = metadataManager.getService("registerCommerce");
    expect(
      validator
        .validateRow(
          { ...templates.registerCommerce[0], requestId: "fixed" },
          service,
        )
        .some((issue) => issue.field === "requestId"),
    ).toBe(true);
    const first = mapper.map(service.fields, templates.registerCommerce[0]);
    const second = mapper.map(service.fields, templates.registerCommerce[0]);
    expect(first.headers["X-Request-ID"]).not.toBe(
      second.headers["X-Request-ID"],
    );
  });

  test("preview excluye campos sensibles y columnas dependen de la operación", () => {
    const service = metadataManager.getService("registerQR");
    const preview = mapper.preview(service.fields, {
      ...templates.registerQR[0],
      partyType: "PERSON",
      customerType: "TEST",
      customerId: "do-not-show",
    });
    expect(JSON.stringify(preview)).not.toContain("do-not-show");
    expect(
      buildColumns(
        service.fields,
        () => [],
        () => [],
      ).length,
    ).toBeGreaterThan(2);
    const columns = JSON.stringify(
      buildColumns(
        metadataManager.getFields("queryQR"),
        () => [],
        () => [],
      ),
    );
    expect(columns).toContain("securityCode");
    expect(columns).not.toContain("branchName");
  });

  test("bindings de salida explícitos, revisados y tipados", () => {
    const responses = metadataManager.getService("registerQR").responses ?? [];
    expect(
      new ResponseMapper().map(
        { securityCode: "synthetic-security", QRCodeId: "different" },
        responses,
      ),
    ).toEqual({ securityCode: "synthetic-security" });
    const request = mapper.map(metadataManager.getFields("queryQR"), {
      companyId: "0001",
      securityCode: "synthetic-security",
    });
    expect(request.body).toEqual({ QRCodeId: "synthetic-security" });
    expect(() =>
      new ResponseMapper().map({ securityCode: 123 }, responses),
    ).toThrow("tipo");
    const keyBindings = (
      metadataManager.getService("verificationCommerce").responses ?? []
    ).map((binding) => ({ ...binding, reviewStatus: "NEEDS_REVIEW" as const }));
    expect(() => new ResponseMapper().map({}, keyBindings)).toThrow("revisión");
  });

  test("sin aserciones es UNVERIFIED; RC02 parcial no se trata como éxito automático", () => {
    const classifier = new ResultClassifier();
    expect(classifier.classify(200, [])).toBe("UNVERIFIED");
    expect(
      classifier.classify(
        206,
        [{ name: "Escenario sintético espera parcial RC02", passed: true }],
        undefined,
        206,
      ),
    ).toBe("PASSED");
    expect(
      classifier.classify(200, [
        { name: "Escenario requiere RC01; recibido RC02", passed: false },
      ]),
    ).toBe("FAILED");
    expect(
      classifier.classify(
        undefined,
        [],
        "timeout posterior al envío",
        undefined,
        true,
      ),
    ).toBe("UNKNOWN");
  });
});

describe("importación y aislamiento persistente", () => {
  test("CSV/JSON/Excel mantienen códigos string y rechazan fórmulas o números ambiguos", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "phase2-"));
    temporary.push(directory);
    const storage = new LocalStorageManager(directory, "unused");
    const fields = metadataManager.getFields("registerCommerce");
    const rows: ExecutionRow[] = [
      {
        id: randomUUID(),
        companyId: "0001",
        commerceName: "Synthetic",
        camera: "ENT",
        partner: false,
      },
    ];
    const csv = path.join(directory, "input.csv");
    const json = path.join(directory, "input.json");
    const xlsx = path.join(directory, "input.xlsx");
    await storage.exportRowsCsv(rows, csv);
    await writeFile(json, JSON.stringify(rows));
    await storage.exportRowsExcel(rows, xlsx);
    for (const filename of [csv, json, xlsx]) {
      expect((await storage.importRows(filename, fields))[0].companyId).toBe(
        "0001",
      );
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("input");
    sheet.addRow(["companyId"]);
    sheet.addRow([1]);
    await workbook.xlsx.writeFile(xlsx);
    await expect(storage.importRows(xlsx, fields)).rejects.toThrow(
      "código numérico",
    );
    sheet.getCell("A2").value = { formula: "1+1" };
    await workbook.xlsx.writeFile(xlsx);
    await expect(storage.importRows(xlsx, fields)).rejects.toThrow("fórmulas");
    await writeFile(json, "{invalid");
    await expect(storage.importRows(json, fields)).rejects.toThrow();
    await writeFile(csv, "id,unknown\nrow,value");
    await expect(storage.importRows(csv, fields)).rejects.toThrow("Columna");
  });

  test("filas separadas por operación y bloqueo de traversal", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "phase2-"));
    temporary.push(directory);
    const storage = new LocalStorageManager(directory, "unused");
    await storage.saveRows(templates.registerCommerce, "registerCommerce");
    await storage.saveRows(templates.registerBranch, "registerBranch");
    expect(await storage.loadRows("registerCommerce")).toEqual(
      templates.registerCommerce,
    );
    expect(await storage.loadRows("registerBranch")).toEqual(
      templates.registerBranch,
    );
    await expect(storage.loadRows("../escape")).rejects.toThrow();
  });
});
