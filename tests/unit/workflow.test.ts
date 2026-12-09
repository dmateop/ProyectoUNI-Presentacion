import { describe, expect, test } from "vitest";
import flowCatalog from "../../resources/profiles/flows.json";
import type { ExecutionEngine } from "../../src/core/domain/models";
import { FlowCatalogSchema, WorkflowWorkspaceSchema } from "../../src/core/domain/workflow";
import { DependencyResolver } from "../../src/core/orchestration/DependencyResolver";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import {
  baseWorkspace,
  build,
  existingWorkspace,
  run,
  setup,
  stepIds,
} from "../support/workflowFixtures";

const flows = FlowCatalogSchema.parse(flowCatalog).flows;
describe("plantillas de flujo y espacio de trabajo", () => {
  test("las plantillas versionadas cubren los seis flujos y marcan lo pendiente", () => {
    expect(flows.map((item) => item.id)).toEqual([
      "FLOW-COMMERCE-ONLY",
      "FLOW-COMMERCE-BRANCHES",
      "FLOW-COMMERCE-QR",
      "FLOW-COMMERCE-COMPONENTS",
      "FLOW-EXISTING-COMMERCE",
      "FLOW-CUSTOM",
    ]);
    expect(flowCatalog.pending.keyRegistration).toMatch(/Key Manager/);
    expect(flowCatalog.pending.terminals).toMatch(/Terminales/);
  });

  test("rechaza referencias duplicadas en el workspace", () => {
    const workspace = baseWorkspace();
    const result = WorkflowWorkspaceSchema.safeParse({
      ...workspace,
      branches: [workspace.branches[0], workspace.branches[0]],
    });
    expect(result.success).toBe(false);
  });
});

describe("planificación DAG (ExecutionPlanBuilder + DependencyResolver)", () => {
  test("ORQ-01: prepara un plan determinista sin invocaciones y con el orden esperado", () => {
    const { services, validator, backend } = setup();
    const first = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const second = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    expect(first.plan.valid).toBe(true);
    expect(first.plan.issues).toEqual([]);
    expect(stepIds(first.plan)).toEqual(stepIds(second.plan));
    expect(stepIds(first.plan)).toEqual([
      "COM-A:registerCommerce",
      "COM-B:registerCommerce",
      "COM-A:verificationCommerce",
      "COM-B:verificationCommerce",
      "BR-A1:registerBranch",
      "BR-A2:registerBranch",
      "BR-B1:registerBranch",
      "QR-A1:registerQR",
      "QR-B1:registerQR",
      "QR-A1:queryQR",
      "QR-B1:queryQR",
    ]);
    expect(backend.invocations).toHaveLength(0);
  });

  test("una sucursal no es prerrequisito de QR; QR depende de comercio y verificación de llave", () => {
    const { services, validator } = setup();
    const { plan } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const qr = plan.steps.find((step) => step.id === "QR-A1:registerQR");
    expect(qr?.prerequisites).toEqual([
      "COM-A:registerCommerce",
      "COM-A:verificationCommerce",
    ]);
    expect(qr?.prerequisites.some((id) => id.startsWith("BR-"))).toBe(false);
  });

  test("ORQ-02: solo comercio no dispara sucursales, llaves, QR ni consultas", () => {
    const { services, validator } = setup();
    const workspace = baseWorkspace();
    workspace.branches.forEach((item) => (item.selected = false));
    workspace.keys.forEach((item) => (item.selected = false));
    workspace.qrs.forEach((item) => (item.selected = false));
    workspace.commerces[1].selected = false;
    const { plan } = build(workspace, "FLOW-COMMERCE-ONLY", services, validator);
    expect(plan.valid).toBe(true);
    expect(stepIds(plan)).toEqual(["COM-A:registerCommerce"]);
  });

  test("ORQ-07: padre no seleccionado, referencia huérfana o cruzada impiden el plan sin pasos de red", () => {
    const { services, validator, backend } = setup();
    const parentMissing = baseWorkspace();
    parentMissing.commerces[0].selected = false;
    const missing = build(parentMissing, "FLOW-COMMERCE-COMPONENTS", services, validator);
    expect(missing.plan.valid).toBe(false);
    expect(missing.plan.issues.map((issue) => issue.message).join(" ")).toMatch(
      /comercio padre/,
    );

    const orphan = baseWorkspace();
    orphan.branches[0].commerceRef = "COM-X";
    const orphanResult = build(orphan, "FLOW-COMMERCE-COMPONENTS", services, validator);
    expect(orphanResult.plan.valid).toBe(false);
    expect(orphanResult.plan.issues.map((issue) => issue.message).join(" ")).toMatch(
      /Comercio padre inexistente/,
    );

    const crossed = baseWorkspace();
    crossed.qrs[0].keyRef = "KEY-B";
    const crossedResult = build(crossed, "FLOW-COMMERCE-COMPONENTS", services, validator);
    expect(crossedResult.plan.valid).toBe(false);
    expect(crossedResult.plan.issues.map((issue) => issue.message).join(" ")).toMatch(
      /Referencia cruzada/,
    );
    expect(backend.invocations).toHaveLength(0);
  });

  test("ORQ-08: X-CompanyId inválido y cámara incompatible se rechazan antes de ejecutar; ceros preservados", () => {
    const { services, validator } = setup();
    const badCompany = baseWorkspace();
    badCompany.commerces[0].fields.companyId = "1";
    const result = build(badCompany, "FLOW-COMMERCE-COMPONENTS", services, validator);
    expect(result.plan.valid).toBe(false);
    expect(result.plan.issues.some((issue) => issue.field === "companyId")).toBe(true);

    const badCamera = baseWorkspace();
    badCamera.qrs[0].fields.camera = "GOU";
    const cameraResult = build(badCamera, "FLOW-COMMERCE-COMPONENTS", services, validator);
    expect(cameraResult.plan.valid).toBe(false);
    expect(cameraResult.plan.issues.some((issue) => issue.field === "camera")).toBe(true);

    const existing = build(existingWorkspace(), "FLOW-EXISTING-COMMERCE", services, validator);
    const verify = existing.rows.find((row) => row.id === "COM-E:verificationCommerce");
    expect(verify?.merchantId).toBe("00000900");
    expect(typeof verify?.merchantId).toBe("string");
  });

  test("ORQ-09: registro de llave nueva y terminales quedan bloqueados con causa", () => {
    const { services, validator } = setup();
    const workspace = baseWorkspace();
    workspace.keys[0].mode = "REGISTER_NEW";
    workspace.terminals = [
      { ref: "TER-1", commerceRef: "COM-A", selected: true, fields: {} },
    ];
    const result = build(workspace, "FLOW-COMMERCE-COMPONENTS", services, validator);
    const messages = result.plan.issues.map((issue) => issue.message).join(" ");
    expect(result.plan.valid).toBe(false);
    expect(messages).toMatch(/Key Manager/);
    expect(messages).toMatch(/Terminales/);
  });

  test("las plantillas no permiten componentes fuera de su alcance", () => {
    const { services, validator } = setup();
    const result = build(baseWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
    expect(result.plan.valid).toBe(false);
    expect(result.plan.issues.map((issue) => issue.message).join(" ")).toMatch(
      /no incluye sucursales|no admite comercios|no incluye QR/,
    );
  });

  test("la llave de comercio nuevo solo admite MERCHANTID derivado", () => {
    const { services, validator } = setup();
    const workspace = baseWorkspace();
    workspace.keys[0].keyType = "ALIAS";
    workspace.keys[0].keyValue = "ALIAS-LITERAL";
    const result = build(workspace, "FLOW-COMMERCE-COMPONENTS", services, validator);
    expect(result.plan.valid).toBe(false);
    expect(result.plan.issues.some((issue) => issue.rowId === "KEY-A")).toBe(true);
  });

  test("DependencyResolver: orden topológico estable y rechazo de ciclos, duplicados y referencias inexistentes", () => {
    const resolver = new DependencyResolver();
    expect(
      resolver.topologicalOrder([
        { id: "c", prerequisites: ["a"] },
        { id: "a", prerequisites: [] },
        { id: "b", prerequisites: [] },
      ]),
    ).toEqual(["a", "b", "c"]);
    expect(() =>
      resolver.topologicalOrder([
        { id: "a", prerequisites: ["b"] },
        { id: "b", prerequisites: ["a"] },
      ]),
    ).toThrow("Ciclo");
    expect(() =>
      resolver.topologicalOrder([{ id: "a", prerequisites: ["zz"] }]),
    ).toThrow("inexistente");
    expect(() =>
      resolver.topologicalOrder([
        { id: "a", prerequisites: [] },
        { id: "a", prerequisites: [] },
      ]),
    ).toThrow("duplicado");
  });
});

describe("ejecución DEMO sin red con bindings y contextos aislados", () => {
  test("ORQ-02 (ejecución): solo comercio ejecuta exactamente una invocación", async () => {
    const { services, validator, backend, executor } = setup();
    const workspace = baseWorkspace();
    workspace.branches.forEach((item) => (item.selected = false));
    workspace.keys.forEach((item) => (item.selected = false));
    workspace.qrs.forEach((item) => (item.selected = false));
    workspace.commerces[1].selected = false;
    const { plan, rows } = build(workspace, "FLOW-COMMERCE-ONLY", services, validator);
    const result = await run(plan, rows, services, validator, executor);
    expect(result.steps.map((step) => step.status)).toEqual(["PASSED"]);
    expect(backend.invocations.map((item) => item.operationId)).toEqual([
      "registerCommerce",
    ]);
    expect(result.steps[0].operationalEffect).toBe("SUCCESS");
  });

  test("ORQ-03 (DEMO): cada sucursal y QR recibe el Merchant ID de su propio comercio", async () => {
    const { services, validator, backend, executor } = setup();
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const result = await run(plan, rows, services, validator, executor);
    expect(result.steps.every((step) => step.status === "PASSED")).toBe(true);
    expect(backend.invocations).toHaveLength(plan.steps.length);

    const commerces = backend.invocations.filter(
      (item) => item.operationId === "registerCommerce",
    );
    const [merchantA, merchantB] = [commerces[0].created, commerces[1].created];
    expect(merchantA).not.toBe(merchantB);

    const branches = backend.invocations.filter((item) => item.operationId === "registerBranch");
    expect(branches.map((item) => item.subject)).toEqual([merchantA, merchantA, merchantB]);
    const branchIds = branches.map((item) => item.created);
    expect(new Set(branchIds).size).toBe(3);
    expect(branchIds).not.toContain(merchantA);
  });

  test("ORQ-05 (DEMO): dos llaves del mismo comercio y dos QR; cada QR usa su llave por referencia", async () => {
    const { services, validator, backend, executor } = setup({
      existingMerchants: ["00000900"],
    });
    const { plan, rows } = build(existingWorkspace(), "FLOW-EXISTING-COMMERCE", services, validator);
    const result = await run(plan, rows, services, validator, executor);
    expect(result.steps.map((step) => step.status)).toEqual(
      plan.steps.map(() => "PASSED"),
    );
    const qrs = backend.invocations.filter((item) => item.operationId === "registerQR");
    expect(qrs.map((item) => item.keyRef)).toEqual(["00000900", "ALIAS-00000900"]);
    expect(backend.invocations.some((item) => item.operationId === "registerCommerce")).toBe(false);
  });

  test("ORQ-10 y ORQ-11: fallo de sucursal no bloquea el QR independiente; fallo de comercio bloquea solo sus descendientes", async () => {
    const { services, validator, backend, executor } = setup();
    const failing: ExecutionEngine = {
      async execute(rowId, operationId, input) {
        if (rowId === "BR-A1:registerBranch") {
          return {
            rowId,
            operationId,
            status: "ERROR",
            durationMs: 0,
            assertions: [],
            error: "Fallo sintético de sucursal.",
          };
        }
        return executor.execute(rowId, operationId, input);
      },
    };
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const result = await run(plan, rows, services, validator, failing);
    const status = (id: string) => result.steps.find((step) => step.id === id)?.status;
    expect(status("BR-A1:registerBranch")).toBe("ERROR");
    expect(status("QR-A1:registerQR")).toBe("PASSED");
    expect(status("BR-B1:registerBranch")).toBe("PASSED");
    expect(backend.invocations.some((item) => item.operationId === "registerQR")).toBe(true);

    const commerceFails: ExecutionEngine = {
      async execute(rowId, operationId, input) {
        if (rowId === "COM-A:registerCommerce") {
          return {
            rowId,
            operationId,
            status: "FAILED",
            httpStatus: 422,
            durationMs: 0,
            assertions: [{ name: "HTTP 2xx sintético", passed: false }],
          };
        }
        return executor.execute(rowId, operationId, input);
      },
    };
    const second = await run(plan, rows, services, validator, commerceFails);
    const blocked = second.steps.find((step) => step.id === "BR-A2:registerBranch");
    expect(blocked?.status).toBe("BLOCKED");
    expect(blocked?.blockedReason).toMatch(/COM-A:registerCommerce/);
    expect(second.steps.find((step) => step.id === "QR-A1:registerQR")?.status).toBe("BLOCKED");
    expect(second.steps.find((step) => step.id === "BR-B1:registerBranch")?.status).toBe("PASSED");
  });

  test("ORQ-12: respuesta parcial 206 o sin identificador no alimenta dependientes", async () => {
    const { services, validator, executor } = setup({ partial: ["registerQR"] });
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const result = await run(plan, rows, services, validator, executor);
    const qr = result.steps.find((step) => step.id === "QR-A1:registerQR");
    expect(qr?.status).toBe("FAILED");
    expect(qr?.result?.error).toMatch(/securityCode/);
    expect(qr?.operationalEffect).toBe("PARTIAL");
    expect(result.steps.find((step) => step.id === "QR-A1:queryQR")?.status).toBe("BLOCKED");
  });

  test("ORQ-06 (asociación no validada): Merchant ID existente no verificable bloquea sus dependientes", async () => {
    const { services, validator, backend, executor } = setup();
    const { plan, rows } = build(existingWorkspace(), "FLOW-EXISTING-COMMERCE", services, validator);
    const result = await run(plan, rows, services, validator, executor);
    expect(result.steps.find((step) => step.id === "COM-E:verificationCommerce")?.status).toBe("FAILED");
    expect(result.steps.find((step) => step.id === "BR-E1:registerBranch")?.status).toBe("BLOCKED");
    expect(result.steps.find((step) => step.id === "QR-E1:registerQR")?.status).toBe("BLOCKED");
    expect(backend.invocations.some((item) => item.operationId === "registerQR")).toBe(false);
    expect(backend.invocations.some((item) => item.operationId === "registerBranch")).toBe(false);
  });

  test("ORQ-13: llave bloqueada o ausente impide el QR sin elegir otra llave", async () => {
    const { services, validator, backend, executor } = setup({
      existingMerchants: ["00000900"],
    });
    const workspace = existingWorkspace();
    workspace.keys[1].keyType = "EMAIL";
    workspace.keys[1].keyValue = "alias-00000900@synthetic.test";
    workspace.qrs[1].queryAfterCreation = false;
    const { plan, rows } = build(workspace, "FLOW-EXISTING-COMMERCE", services, validator);
    const result = await run(plan, rows, services, validator, executor);
    const qr = result.steps.find((step) => step.id === "QR-E2:registerQR");
    expect(qr?.status).toBe("BLOCKED");
    expect(qr?.blockedReason).toMatch(/no elegible/);
    expect(backend.invocations.filter((item) => item.operationId === "registerQR")).toHaveLength(1);
  });

  test("ORQ-15: pérdida de respuesta tras mutación produce UNKNOWN, bloquea dependientes y no reintenta", async () => {
    const { services, validator, backend, executor } = setup({
      dropResponse: ["registerCommerce"],
    });
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const result = await run(plan, rows, services, validator, executor);
    expect(result.steps.find((step) => step.id === "COM-A:registerCommerce")?.status).toBe("UNKNOWN");
    expect(result.steps.find((step) => step.id === "BR-A1:registerBranch")?.status).toBe("BLOCKED");
    expect(
      backend.invocations.filter((item) => item.operationId === "registerCommerce"),
    ).toHaveLength(2);
  });

  test("ORQ-16: cancelar tras el primer paso no envía peticiones nuevas y marca SKIPPED", async () => {
    const { services, validator, backend, executor } = setup();
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const controller = new AbortController();
    const events: string[] = [];
    const result = await new RegressionOrchestrator(new RequestMapper(), validator).execute(
      plan,
      rows,
      services,
      executor,
      (event) => {
        events.push(event.type);
        if (event.type === "progress" && event.completed === 1) controller.abort();
      },
      controller.signal,
    );
    expect(backend.invocations).toHaveLength(1);
    expect(result.steps[0].status).toBe("PASSED");
    expect(result.steps.slice(1).every((step) => step.status === "SKIPPED")).toBe(true);
    expect(events).toContain("cancelled");
    expect(events).not.toContain("finished");
  });

  test("referencia cruzada entre comercios en el orquestador se bloquea sin invocar", async () => {
    const { services, validator, backend, executor } = setup();
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const tampered = structuredClone(plan);
    const branch = tampered.steps.find((step) => step.id === "BR-B1:registerBranch");
    if (!branch?.bindings) throw new Error("Paso de prueba ausente.");
    branch.bindings[0].producerStepId = "COM-A:registerCommerce";
    branch.prerequisites = ["COM-A:registerCommerce"];
    const result = await run(tampered, rows, services, validator, executor);
    const blocked = result.steps.find((step) => step.id === "BR-B1:registerBranch");
    expect(blocked?.status).toBe("BLOCKED");
    expect(blocked?.blockedReason).toMatch(/Referencia cruzada/);
    expect(
      backend.invocations.filter((item) => item.operationId === "registerBranch").length,
    ).toBe(2);
  });
});
