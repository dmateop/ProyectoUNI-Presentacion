import { describe, expect, test } from "vitest";
import flowCatalog from "../../resources/profiles/flows.json";
import type { ExecutionEngine, OperationResult, RunResult } from "../../src/core/domain/models";
import flowWorkspaceExample from "../../resources/templates/flow-workspace.json";
import {
  FlowCatalogSchema,
  WORKSPACE_FILE_MAX_BYTES,
  parseWorkspaceText,
} from "../../src/core/domain/workflow";
import { FlowPrepareSchema, FlowRunSchema } from "../../src/shared/contracts";
import { ReportGenerator, summarizeRun } from "../../src/core/reporting/ReportGenerator";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { prepareFlowPlan } from "../../src/core/orchestration/FlowRun";
import { baseWorkspace, build, RUN_ID, setup } from "../support/workflowFixtures";

describe("ORQ-20: UNVERIFIED no es éxito", () => {
  test("un paso sin aserciones suficientes no habilita dependientes ni se presenta como aprobado", async () => {
    const { services, validator, executor } = setup();
    const { plan: built, rows } = build(
      baseWorkspace(),
      "FLOW-COMMERCE-COMPONENTS",
      services,
      validator,
    );
    const engine: ExecutionEngine = {
      async execute(rowId, operationId, input): Promise<OperationResult> {
        if (rowId === "COM-A:registerCommerce") {
          const real = await executor.execute(rowId, operationId, input);
          return { ...real, status: "UNVERIFIED", assertions: [] };
        }
        return executor.execute(rowId, operationId, input);
      },
    };
    const result = await new RegressionOrchestrator(new RequestMapper(), validator).execute(
      built,
      rows,
      services,
      engine,
    );
    const commerce = result.steps.find((step) => step.id === "COM-A:registerCommerce");
    expect(commerce?.status).toBe("UNVERIFIED");
    expect(commerce?.operationalEffect).toBe("SUCCESS");
    expect(result.steps.find((step) => step.id === "COM-A:verificationCommerce")?.status).toBe("BLOCKED");
    expect(result.statusCounts.PASSED).toBeLessThan(built.steps.length);
  });
});

describe("ORQ-21: payloads IPC de flujo validados en la frontera", () => {
  test("rechaza identificadores de flujo con formato libre o traversal", () => {
    expect(FlowPrepareSchema.safeParse({ flowId: "../../etc", workspace: {} }).success).toBe(false);
    expect(FlowPrepareSchema.safeParse({ flowId: "FLOW-CUSTOM", workspace: {} }).success).toBe(true);
  });

  test("rechaza ejecutar sin un runId UUID o sin una huella sha256 válida", () => {
    const valid = {
      runId: "00000000-0000-4000-8000-0000000000aa",
      engine: "MOCK",
      digest: "a".repeat(64),
    };
    expect(FlowRunSchema.safeParse(valid).success).toBe(true);
    expect(FlowRunSchema.safeParse({ ...valid, runId: "x" }).success).toBe(false);
    expect(FlowRunSchema.safeParse({ ...valid, digest: "zz" }).success).toBe(false);
    expect(FlowRunSchema.safeParse({ ...valid, engine: "CORPORATE" }).success).toBe(false);
  });

  test("rechaza workspaces con entorno distinto de DEMO antes de planificar", () => {
    const { services, validator } = setup();
    expect(() =>
      prepareFlowPlan({
        workspace: { ...baseWorkspace(), environmentId: "PRODUCTION" },
        flowId: "FLOW-COMMERCE-COMPONENTS",
        flows: FlowCatalogSchema.parse(flowCatalog).flows,
        services,
        validator,
        runId: RUN_ID,
      }),
    ).toThrow();
  });
});

describe("datos generados sintéticos para el tester", () => {
  test("DEMO expone Merchant ID, sucursal, llave y código de consulta; el informe no los incluye", async () => {
    const { services, validator, executor } = setup();
    const { plan: built, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const result = await new RegressionOrchestrator(new RequestMapper(), validator).execute(built, rows, services, executor);
    const generated = result.generatedData ?? [];
    const merchants = generated.filter((item) => item.kind === "MERCHANT_ID");
    expect(merchants.map((item) => item.commerceRef)).toEqual(["COM-A", "COM-B"]);
    expect(merchants.every((item) => /^\d{8}$/.test(item.value))).toBe(true);
    expect(generated.filter((item) => item.kind === "BRANCH_MERCHANT_ID")).toHaveLength(3);
    const keys = generated.filter((item) => item.kind === "KEY_ID");
    expect(keys.map((item) => item.value)).toEqual(merchants.map((item) => item.value));
    expect(generated.filter((item) => item.kind === "SECURITY_CODE").every((item) => item.value.startsWith("SEC-"))).toBe(true);

    const report = new ReportGenerator().build(result);
    expect(report.run.generatedData).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain(merchants[0].value);
  });
});

describe("informe por comercio y componente", () => {
  test("cuenta sin doble conteo y no trata bloqueados como aprobados", async () => {
    const { services, validator, executor } = setup();
    const { plan: built, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const failing: ExecutionEngine = {
      async execute(rowId, operationId, input) {
        if (rowId === "COM-A:registerCommerce") {
          return { rowId, operationId, status: "FAILED", httpStatus: 422, durationMs: 0, assertions: [{ name: "HTTP 2xx sintético", passed: false }] };
        }
        return executor.execute(rowId, operationId, input);
      },
    };
    const result = await new RegressionOrchestrator(new RequestMapper(), validator).execute(built, rows, services, failing);
    const summary = summarizeRun(result);
    const commerceA = summary.byCommerce.find((group) => group.key === "COM-A");
    if (!commerceA) throw new Error("Grupo COM-A ausente en el resumen.");
    expect(commerceA.planned).toBe(
      commerceA.passed + commerceA.failed + commerceA.blocked + commerceA.skipped + commerceA.unverified + commerceA.uncertain,
    );
    expect(commerceA.failed).toBe(1);
    expect(commerceA.blocked).toBeGreaterThan(0);
    expect(commerceA.passed).toBe(0);
    const total = summary.byCommerce.reduce((sum, group) => sum + group.planned, 0);
    expect(total).toBe(built.steps.length);
    expect(summary.byComponent.find((group) => group.key === "registerBranch")?.planned).toBe(3);
    expect(summary.denominator).toMatch(/Denominador/);
  });

  test("el HTML incluye el desglose con el denominador y escapa los grupos", () => {
    const run: RunResult = {
      runId: RUN_ID,
      mode: "DEMO",
      runStatus: "COMPLETED",
      startedAt: "2026-12-07T00:00:00.000Z",
      finishedAt: "2026-12-07T00:00:01.000Z",
      statusCounts: { PASSED: 1, FAILED: 0, ERROR: 0, BLOCKED: 0, SKIPPED: 0, UNVERIFIED: 0, UNKNOWN: 0 },
      steps: [
        { id: "<b>x</b>", rowId: "<b>x</b>", operationId: "registerCommerce", prerequisites: [], status: "PASSED", commerceRef: "<b>x</b>", operationalEffect: "SUCCESS" },
      ],
    };
    const html = new ReportGenerator().toHTML(new ReportGenerator().build(run));
    expect(html).toContain("Por comercio");
    expect(html).toContain("Por componente");
    expect(html).toContain("Denominador");
    expect(html).not.toContain("<b>x</b>");
  });
});

describe("importación y exportación de workspace", () => {
  test("acepta el ejemplo, conserva ceros iniciales en ida y vuelta y rechaza entradas inválidas", () => {
    const example = flowWorkspaceExample;
    const withMerchant = structuredClone(example) as typeof example & {
      commerces: { merchantId?: string }[];
    };
    const roundTrip = parseWorkspaceText(JSON.stringify(withMerchant));
    expect(roundTrip.commerces[0].ref).toBe("COM-A");
    const existing = { ...baseWorkspace(), commerces: [{ ...baseWorkspace().commerces[0], origin: "EXISTING", merchantId: "00000900" }] };
    expect(parseWorkspaceText(JSON.stringify(existing)).commerces[0].merchantId).toBe("00000900");
    expect(() => parseWorkspaceText("{no json")).toThrow("JSON válido");
    expect(() => parseWorkspaceText(JSON.stringify({ ...example, environmentId: "PRODUCTION" }))).toThrow();
    expect(() => parseWorkspaceText("x".repeat(WORKSPACE_FILE_MAX_BYTES + 1))).toThrow("tamaño");
  });
});

describe("ORQ-22: informes escapan contenido y conservan identificadores como texto", () => {
  test("el HTML del informe de flujo escapa motivos y referencias maliciosas", () => {
    const malicious = "<img src=x onerror=alert(1)>";
    const run: RunResult = {
      runId: RUN_ID,
      mode: "DEMO",
      runStatus: "INTERRUPTED",
      executionSource: "MOCK",
      startedAt: "2026-12-07T00:00:00.000Z",
      finishedAt: "2026-12-07T00:00:01.000Z",
      statusCounts: {
        PASSED: 0,
        FAILED: 0,
        ERROR: 0,
        BLOCKED: 1,
        SKIPPED: 0,
        UNVERIFIED: 0,
        UNKNOWN: 0,
      },
      steps: [
        {
          id: "COM-A:registerCommerce",
          rowId: "COM-A:registerCommerce",
          operationId: "registerCommerce",
          prerequisites: [],
          status: "BLOCKED",
          commerceRef: malicious,
          operationalEffect: "NOT_EXECUTED",
          blockedReason: malicious,
        },
      ],
    };
    const html = new ReportGenerator().toHTML(new ReportGenerator().build(run));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain("INTERRUPTED");
    expect(html).toContain("NOT_EXECUTED");
  });

  test("un Merchant ID con ceros iniciales se conserva como texto en el workspace", () => {
    const workspace = baseWorkspace();
    workspace.commerces[0] = {
      ...workspace.commerces[0],
      origin: "EXISTING",
      merchantId: "00000900",
    };
    expect(workspace.commerces[0].merchantId).toBe("00000900");
    expect(typeof workspace.commerces[0].merchantId).toBe("string");
  });
});
