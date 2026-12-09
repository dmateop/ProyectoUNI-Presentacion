import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, describe, expect, test } from "vitest";
import banks from "../../resources/catalogs/banks.json";
import cameras from "../../resources/catalogs/cameras.json";
import profile from "../../resources/profiles/demo.json";
import services from "../../resources/services/services.json";
import { CatalogManager } from "../../src/core/catalog/CatalogManager";
import type {
  ExecutionEngine,
  ExecutionRow,
} from "../../src/core/domain/models";
import { ExecutionContext } from "../../src/core/orchestration/ExecutionContext";
import { DependencyResolver } from "../../src/core/orchestration/DependencyResolver";
import { ExecutionPlanBuilder } from "../../src/core/orchestration/ExecutionPlanBuilder";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { ResponseMapper } from "../../src/core/mapping/ResponseMapper";
import { MetadataManager } from "../../src/core/metadata/MetadataManager";
import {
  getCatalogValuesForServicePlan,
  getDynamicFields,
} from "../../src/core/metadata/DynamicFields";
import { ReportGenerator } from "../../src/core/reporting/ReportGenerator";
import { ResultClassifier } from "../../src/core/results/ResultClassifier";
import { DataValidator } from "../../src/core/validation/DataValidator";
import { MockExecutor } from "../../src/core/execution/MockExecutor";
import { LocalStorageManager } from "../../src/infrastructure/storage/LocalStorageManager";

const catalogManager = new CatalogManager({ banks, cameras });
const metadataManager = new MetadataManager(services, profile);

function demoRow(id = "demo-test"): ExecutionRow {
  return {
    id,
    companyId: "0001",
    commerceName: "Comercio Sintetico",
    documentNumber: "900000003",
    commerceBankId: "0023",
    partnerBankId: "0052",
    camera: "ENT",
    merchantId: "",
    requestId: "",
    requestDate: "",
    branchName: "Sucursal Sintetica",
    commerceRef: "",
  };
}

describe("catálogos y metadatos", () => {
  test("preserva los códigos bancarios como strings con ceros a la izquierda", () => {
    expect(catalogManager.get("banks").map((entry) => entry.value)).toEqual([
      "0001",
      "0002",
      "0023",
      "0052",
      "0097",
    ]);
    expect(
      catalogManager
        .get("cameras", "registerCommerce")
        .map((item) => item.value),
    ).toContain("GOUENT");
    expect(
      catalogManager.get("cameras", "registerBranch").map((item) => item.value),
    ).not.toContain("GOUENT");
    const cameraField = metadataManager
      .getFields("registerCommerce")
      .find((field) => field.field === "camera");
    if (!cameraField) throw new Error("No existe el campo camera.");
    expect(
      getCatalogValuesForServicePlan(
        cameraField,
        "registerBranch",
        metadataManager.services,
        catalogManager.get("cameras"),
      ),
    ).toEqual(["ENT", "GOU"]);
    expect(metadataManager.getFields("registerCommerce")).toContainEqual(
      expect.objectContaining({
        field: "partnerBankId",
        apiField: "Partner.BankInfo.BankId",
      }),
    );
  });

  test("valida campos requeridos y restringe los valores al catálogo", () => {
    const validator = new DataValidator(catalogManager, metadataManager);
    const row = { ...demoRow(), companyId: "1", commerceName: "" };
    const issues = validator.validateRow(
      row,
      metadataManager.getService("registerCommerce"),
    );
    expect(issues.map((issue) => issue.field)).toContain("companyId");
    expect(issues.map((issue) => issue.field)).toContain("commerceName");
  });

  test("genera dinámicamente los campos del servicio y sus dependencias", () => {
    const fields = getDynamicFields("registerBranch", metadataManager.services);
    expect(fields.map((field) => field.field)).toContain("companyId");
    expect(fields.map((field) => field.field)).toContain("branchName");
    expect(fields.find((field) => field.field === "merchantId")?.editable).toBe(
      false,
    );
  });
});

describe("mapeo y planificación", () => {
  test("mapea headers, valores generados y body JSON anidado sin mezclar bancos", () => {
    const mapper = new RequestMapper();
    const request = mapper.map(
      metadataManager.getFields("registerCommerce"),
      demoRow(),
      {},
      new Date("2026-01-02T03:04:05.000Z"),
    );

    expect(request.headers["X-CompanyId"]).toBe("0001");
    expect(request.headers["X-Request-ID"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(request.body).toMatchObject({
      Commerce: {
        Name: "Comercio Sintetico",
        BankId: "0023",
        RequestDate: "2026-01-02T03:04:05.000Z",
      },
      Partner: { BankInfo: { BankId: "0052" } },
    });
  });

  test("ordena dependencias y bloquea dependientes si un requisito falla", async () => {
    const selected = [demoRow("demo-001"), demoRow("demo-002")];
    const validator = new DataValidator(catalogManager, metadataManager);
    const plan = new ExecutionPlanBuilder(
      validator,
      new DependencyResolver(),
    ).build(
      selected,
      selected.map((row) => row.id),
      ["registerBranch"],
      metadataManager.services,
    );
    expect(plan.valid).toBe(true);
    expect(plan.steps.slice(0, 2).map((step) => step.operationId)).toEqual([
      "registerCommerce",
      "registerBranch",
    ]);

    const engine: ExecutionEngine = {
      async execute(rowId, operationId) {
        return {
          rowId,
          operationId,
          status:
            rowId === "demo-001" && operationId === "registerCommerce"
              ? "ERROR"
              : "PASSED",
          httpStatus: 200,
          durationMs: 1,
          assertions: [{ name: "synthetic", passed: true }],
        };
      },
    };
    const run = await new RegressionOrchestrator().execute(
      plan,
      selected,
      metadataManager.services,
      engine,
    );
    expect(
      run.steps.find((step) => step.id === "demo-001:registerBranch")?.status,
    ).toBe("BLOCKED");
    expect(
      run.steps.find((step) => step.id === "demo-002:registerBranch")?.status,
    ).toBe("PASSED");
  });

  test("mantiene contextos separados por fila", () => {
    const first = new ExecutionContext("row-a", "run-a");
    const second = new ExecutionContext("row-b", "run-a");
    first.set("merchantId", "merchant-a");
    second.set("merchantId", "merchant-b");
    expect(first.get("merchantId")).toBe("merchant-a");
    expect(second.get("merchantId")).toBe("merchant-b");
  });

  test("cancela el plan y marca como SKIPPED los pasos que no iniciaron", async () => {
    const selected = [demoRow("demo-001"), demoRow("demo-002")];
    const plan = new ExecutionPlanBuilder(
      new DataValidator(catalogManager, metadataManager),
      new DependencyResolver(),
    ).build(
      selected,
      selected.map((row) => row.id),
      ["registerCommerce"],
      metadataManager.services,
    );
    const controller = new AbortController();
    const events: string[] = [];
    const result = await new RegressionOrchestrator().execute(
      plan,
      selected,
      metadataManager.services,
      new MockExecutor(1),
      (event) => {
        events.push(event.type);
        if (event.type === "progress" && event.completed === 1) {
          controller.abort();
        }
      },
      controller.signal,
    );
    expect(result.steps.map((step) => step.status)).toEqual([
      "PASSED",
      "SKIPPED",
    ]);
    expect(events).toContain("cancelled");
    expect(events).not.toContain("finished");
  });

  test("selecciona solo las filas pedidas y extrae salidas tipadas", () => {
    const rows = [demoRow("demo-001"), demoRow("demo-002")];
    const plan = new ExecutionPlanBuilder(
      new DataValidator(catalogManager, metadataManager),
      new DependencyResolver(),
    ).build(rows, ["demo-002"], ["registerCommerce"], metadataManager.services);
    expect(plan.selectedRowIds).toEqual(["demo-002"]);
    expect(plan.steps.map((step) => step.rowId)).toEqual(["demo-002"]);
    expect(
      new ResponseMapper().extract<string>(
        { Commerce: { MerchantId: "demo-merchant" } },
        "Commerce.MerchantId",
      ),
    ).toBe("demo-merchant");
  });
});

describe("clasificación y reportes", () => {
  test("clasifica aserciones, respuestas sin verificar y códigos negativos esperados", () => {
    const classifier = new ResultClassifier();
    expect(classifier.classify(200, [])).toBe("UNVERIFIED");
    expect(classifier.classify(200, [{ name: "status", passed: false }])).toBe(
      "FAILED",
    );
    expect(
      classifier.classify(
        400,
        [{ name: "expected 400", passed: true }],
        undefined,
        400,
      ),
    ).toBe("PASSED");
    expect(classifier.classify(undefined, [], "timeout", undefined, true)).toBe(
      "UNKNOWN",
    );
  });

  test("escapa HTML y depura credenciales antes de serializar reportes", () => {
    const result = {
      runId: randomUUID(),
      mode: "DEMO" as const,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      steps: [
        {
          id: "unsafe",
          rowId: "<img src=x>",
          operationId: "registerCommerce",
          prerequisites: [],
          status: "ERROR" as const,
          result: {
            rowId: "<img src=x>",
            operationId: "registerCommerce",
            status: "ERROR" as const,
            durationMs: 1,
            assertions: [
              {
                name: "auth check",
                passed: false,
                message: "Bearer very-secret-token",
              },
            ],
            error: "password=clear-secret",
          },
        },
      ],
      statusCounts: {
        PASSED: 0,
        FAILED: 0,
        ERROR: 1,
        BLOCKED: 0,
        SKIPPED: 0,
        UNVERIFIED: 0,
        UNKNOWN: 0,
      },
    };
    const generator = new ReportGenerator();
    const report = generator.build(result);
    const html = generator.toHTML(report);
    const json = generator.toJSON(report);
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).not.toContain("<img src=x>");
    expect(json).toContain("Bearer [REDACTED]");
    expect(json).not.toContain("very-secret-token");
    expect(json).toContain("password=[REDACTED]");
    expect(json).not.toContain("clear-secret");
  });
});

const temporaryFiles: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryFiles.splice(0).map((file) => unlink(file)));
});

test("protege exportaciones Excel y CSV frente a fórmulas", async () => {
  const fileBase = path.join(os.tmpdir(), `commerce-qa-${randomUUID()}`);
  const excelPath = `${fileBase}.xlsx`;
  const csvPath = `${fileBase}.csv`;
  temporaryFiles.push(excelPath, csvPath);
  const storage = new LocalStorageManager(os.tmpdir(), "unused-template.json");
  const rows: ExecutionRow[] = [
    { id: "export-test", value: "=1+1", note: " @SUM(A1:A2)" },
  ];

  await Promise.all([
    storage.exportRowsExcel(rows, excelPath),
    storage.exportRowsCsv(rows, csvPath),
  ]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(excelPath);
  expect(workbook.worksheets[0].getCell("B2").value).toBe("'=1+1");
  expect(await readFile(csvPath, "utf8")).toContain("'=1+1");
});
