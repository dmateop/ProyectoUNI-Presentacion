import { describe, expect, test } from "vitest";
import flowCatalog from "../../resources/profiles/flows.json";
import flowWorkspaceExample from "../../resources/templates/flow-workspace.json";
import type { ExecutionEvent } from "../../src/core/domain/models";
import { FlowCatalogSchema } from "../../src/core/domain/workflow";
import {
  planDigest,
  prepareFlowPlan,
  runFlowPlan,
} from "../../src/core/orchestration/FlowRun";
import { baseWorkspace, RUN_ID, setup } from "../support/workflowFixtures";

const flows = FlowCatalogSchema.parse(flowCatalog).flows;

function prepare(workspace: unknown = baseWorkspace(), flowId = "FLOW-COMMERCE-COMPONENTS") {
  const { services, validator } = setup();
  const prepared = prepareFlowPlan({
    workspace,
    flowId,
    flows,
    services,
    validator,
    runId: RUN_ID,
  });
  return { services, validator, prepared };
}

describe("preparación de flujos (núcleo)", () => {
  test("produce una huella estable para el mismo workspace y cambia si cambia la selección", () => {
    const first = prepare().prepared.digest;
    const second = prepare().prepared.digest;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toBe(first);

    const changed = baseWorkspace();
    changed.branches[0].selected = false;
    expect(prepare(changed).prepared.digest).not.toBe(first);
  });

  test("el ejemplo sintético que carga la interfaz produce un plan válido", () => {
    const { services, validator } = setup();
    const prepared = prepareFlowPlan({
      workspace: flowWorkspaceExample,
      flowId: "FLOW-COMMERCE-COMPONENTS",
      flows,
      services,
      validator,
      runId: RUN_ID,
    });
    expect(prepared.plan.valid).toBe(true);
    expect(prepared.plan.steps.map((step) => step.id)).toContain("QR-A1:queryQR");
  });

  test("rechaza flujos desconocidos y workspaces con formato inválido", () => {
    expect(() => prepare(baseWorkspace(), "FLOW-INVENTADO")).toThrow("Flujo no soportado");
    const broken = { ...baseWorkspace(), environmentId: "PRODUCTION" };
    expect(() => prepare(broken)).toThrow();
  });
});

describe("ejecución de flujos preparados", () => {
  test("rechaza ejecutar si la huella no coincide con la preparada, sin ejecutar nada", async () => {
    const { services, validator, prepared } = prepare();
    await expect(
      runFlowPlan({
        prepared,
        services,
        validator,
        engine: "MOCK",
        digest: "0".repeat(64),
      }),
    ).rejects.toThrow("prepárelo de nuevo");
  });

  test("rechaza planes con errores de validación", async () => {
    const workspace = baseWorkspace();
    workspace.commerces[0].fields.companyId = "1";
    const { services, validator, prepared } = prepare(workspace);
    expect(prepared.plan.valid).toBe(false);
    await expect(
      runFlowPlan({
        prepared,
        services,
        validator,
        engine: "MOCK",
        digest: prepared.digest,
      }),
    ).rejects.toThrow("Corrige los errores");
  });

  test("DEMO sin red: ejecuta el flujo integrado, emite progreso y marca el origen MOCK", async () => {
    const { services, validator, prepared } = prepare();
    const events: ExecutionEvent[] = [];
    const result = await runFlowPlan({
      prepared,
      services,
      validator,
      engine: "MOCK",
      digest: prepared.digest,
      onEvent: (event) => events.push(event),
    });
    expect(result.steps.every((step) => step.status === "PASSED")).toBe(true);
    expect(result.executionSource).toBeUndefined();
    const progress = events.filter((event) => event.type === "progress");
    expect(progress).toHaveLength(prepared.plan.steps.length);
    const finished = events.find((event) => event.type === "finished");
    expect(finished?.type === "finished" && finished.result.executionSource).toBe("MOCK");
    expect(JSON.stringify(events)).not.toContain('"outputs"');
  }, 60_000);

  test("Newman contra fixture loopback: ejecuta el mismo plan y marca el origen LOOPBACK", async () => {
    const { services, validator, prepared } = prepare();
    const events: ExecutionEvent[] = [];
    const result = await runFlowPlan({
      prepared,
      services,
      validator,
      engine: "LOOPBACK",
      digest: prepared.digest,
      onEvent: (event) => events.push(event),
    });
    expect(result.steps.map((step) => step.status)).toEqual(
      prepared.plan.steps.map(() => "PASSED"),
    );
    const finished = events.find((event) => event.type === "finished");
    expect(finished?.type === "finished" && finished.result.executionSource).toBe("LOOPBACK");
  }, 120_000);

  test("cancelación cooperativa: tras el primer paso no hay evento finished y los pasos restantes quedan SKIPPED", async () => {
    const { services, validator, prepared } = prepare();
    const controller = new AbortController();
    const events: ExecutionEvent[] = [];
    const result = await runFlowPlan({
      prepared,
      services,
      validator,
      engine: "MOCK",
      digest: prepared.digest,
      signal: controller.signal,
      onEvent: (event) => {
        events.push(event);
        if (event.type === "progress" && event.completed === 1) controller.abort();
      },
    });
    expect(result.steps[0].status).toBe("PASSED");
    expect(result.steps.slice(1).every((step) => step.status === "SKIPPED")).toBe(true);
    expect(events.some((event) => event.type === "cancelled")).toBe(true);
    expect(events.some((event) => event.type === "finished")).toBe(false);
  }, 60_000);

  test("la huella del plan cambia si se alteran bindings o filas", () => {
    const { prepared } = prepare();
    const tampered = structuredClone(prepared.plan);
    const dependent = tampered.steps.find((step) => step.prerequisites.length > 0);
    if (!dependent) throw new Error("El plan de prueba no tiene dependencias.");
    dependent.prerequisites = [];
    expect(planDigest(tampered, prepared.rows)).not.toBe(prepared.digest);
  });
});
