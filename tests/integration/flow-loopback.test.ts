import { afterEach, describe, expect, test } from "vitest";
import { startFlowLoopbackFixture } from "../../src/core/execution/FlowLoopbackFixture";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { baseWorkspace, build, existingWorkspace, run, setup } from "../support/workflowFixtures";

const closers: Array<() => Promise<void>> = [];
const INTEGRATION_TIMEOUT_MS = 120_000;

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function loopback(scenario?: Parameters<typeof setup>[0]) {
  const { services, validator } = setup();
  const fixture = await startFlowLoopbackFixture({ services, scenario });
  closers.push(fixture.close);
  return { ...fixture, services, validator };
}

describe("flujo integrado con Newman contra fixture loopback sintética", () => {
  test(
    "ORQ-03: dos comercios, sucursales, llaves y QR; Newman ejecuta exactamente los pasos planificados",
    async () => {
      const fx = await loopback();
      const { plan, rows } = build(
        baseWorkspace(),
        "FLOW-COMMERCE-COMPONENTS",
        fx.services,
        fx.validator,
      );
      const result = await run(plan, rows, fx.services, fx.validator, fx.engine);

      expect(result.steps.map((step) => step.status)).toEqual(
        plan.steps.map(() => "PASSED"),
      );
      expect(fx.backend.invocations.map((item) => item.operationId)).toEqual(
        plan.steps.map((step) => step.operationId),
      );
      expect(result.steps.every((step) => step.operationalEffect === "SUCCESS")).toBe(true);

      const commerces = fx.backend.invocations.filter(
        (item) => item.operationId === "registerCommerce",
      );
      const [merchantA, merchantB] = [commerces[0].created, commerces[1].created];
      expect(merchantA).toMatch(/^\d{8}$/);
      expect(merchantA).not.toBe(merchantB);

      const branches = fx.backend.invocations.filter(
        (item) => item.operationId === "registerBranch",
      );
      expect(branches.map((item) => item.subject)).toEqual([merchantA, merchantA, merchantB]);
      expect(new Set(branches.map((item) => item.created)).size).toBe(3);

      const qrs = fx.backend.invocations.filter((item) => item.operationId === "registerQR");
      expect(qrs.map((item) => item.subject)).toEqual([merchantA, merchantB]);
      expect(qrs.map((item) => item.keyRef)).toEqual([merchantA, merchantB]);

      const queries = fx.backend.invocations.filter((item) => item.operationId === "queryQR");
      expect(queries.map((item) => item.subject)).toEqual(qrs.map((item) => item.created));
      expect(queries.every((item) => item.subject !== undefined && item.subject.startsWith("SEC-"))).toBe(true);

      expect(JSON.stringify(result)).not.toContain('"outputs"');
    },
    INTEGRATION_TIMEOUT_MS,
  );

  test(
    "ORQ-05 y ORQ-06: comercio existente verificado con dos llaves y dos QR; sin registerCommerce",
    async () => {
      const fx = await loopback({ existingMerchants: ["00000900"] });
      const { plan, rows } = build(
        existingWorkspace(),
        "FLOW-EXISTING-COMMERCE",
        fx.services,
        fx.validator,
      );
      const result = await run(plan, rows, fx.services, fx.validator, fx.engine);

      expect(result.steps.map((step) => step.status)).toEqual(
        plan.steps.map(() => "PASSED"),
      );
      expect(fx.backend.invocations.some((item) => item.operationId === "registerCommerce")).toBe(false);
      const qrs = fx.backend.invocations.filter((item) => item.operationId === "registerQR");
      expect(qrs.map((item) => item.keyRef)).toEqual(["00000900", "ALIAS-00000900"]);
      expect(qrs.every((item) => item.subject === "00000900")).toBe(true);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  test(
    "ORQ-04: QR sin sucursal ni terminal no crea sucursales ni recursos no seleccionados",
    async () => {
      const fx = await loopback();
      const workspace = baseWorkspace();
      workspace.branches.forEach((item) => (item.selected = false));
      workspace.commerces[1].selected = false;
      workspace.keys[1].selected = false;
      workspace.qrs[1].selected = false;
      const { plan, rows } = build(workspace, "FLOW-COMMERCE-QR", fx.services, fx.validator);
      const result = await run(plan, rows, fx.services, fx.validator, fx.engine);

      expect(result.steps.map((step) => step.status)).toEqual(
        plan.steps.map(() => "PASSED"),
      );
      const operations = fx.backend.invocations.map((item) => item.operationId);
      expect(operations).toEqual([
        "registerCommerce",
        "verificationCommerce",
        "registerQR",
        "queryQR",
      ]);
      expect(operations).not.toContain("registerBranch");
    },
    INTEGRATION_TIMEOUT_MS,
  );

  test(
    "ORQ-12: respuesta parcial 206 no alimenta dependientes y se clasifica como PARTIAL",
    async () => {
      const fx = await loopback({ partial: ["registerQR"] });
      const { plan, rows } = build(
        baseWorkspace(),
        "FLOW-COMMERCE-COMPONENTS",
        fx.services,
        fx.validator,
      );
      const result = await run(plan, rows, fx.services, fx.validator, fx.engine);
      const qr = result.steps.find((step) => step.id === "QR-A1:registerQR");

      expect(qr?.status).toBe("FAILED");
      expect(qr?.operationalEffect).toBe("PARTIAL");
      expect(result.steps.find((step) => step.id === "QR-A1:queryQR")?.status).toBe("BLOCKED");
      expect(fx.backend.invocations.some((item) => item.operationId === "queryQR")).toBe(false);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  test(
    "ORQ-15: pérdida de respuesta tras aplicar el estado produce UNKNOWN sin reintento ni rollback",
    async () => {
      const fx = await loopback({ dropResponse: ["registerCommerce"] });
      const { plan, rows } = build(
        baseWorkspace(),
        "FLOW-COMMERCE-COMPONENTS",
        fx.services,
        fx.validator,
      );
      const result = await run(plan, rows, fx.services, fx.validator, fx.engine);
      const commerceA = result.steps.find((step) => step.id === "COM-A:registerCommerce");

      expect(commerceA?.status).toBe("UNKNOWN");
      expect(commerceA?.operationalEffect).toBe("UNKNOWN");
      expect(result.steps.find((step) => step.id === "BR-A1:registerBranch")?.status).toBe("BLOCKED");
      const attempts = fx.backend.invocations.filter(
        (item) => item.operationId === "registerCommerce",
      );
      expect(attempts).toHaveLength(2);
      expect(attempts[0].status).toBe(201);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  test(
    "ORQ-16: cancelar tras el primer paso no envía nuevas peticiones al fixture",
    async () => {
      const fx = await loopback();
      const { plan, rows } = build(
        baseWorkspace(),
        "FLOW-COMMERCE-COMPONENTS",
        fx.services,
        fx.validator,
      );
      const controller = new AbortController();
      const result = await new RegressionOrchestrator(new RequestMapper(), fx.validator).execute(
        plan,
        rows,
        fx.services,
        fx.engine,
        (event) => {
          if (event.type === "progress" && event.completed === 1) controller.abort();
        },
        controller.signal,
      );

      expect(fx.backend.invocations).toHaveLength(1);
      expect(result.steps[0].status).toBe("PASSED");
      expect(result.steps.slice(1).every((step) => step.status === "SKIPPED")).toBe(true);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  test(
    "el fixture solo atiende rutas y métodos aprobados y se cierra sin dejar servicio activo",
    async () => {
      const fx = await loopback();
      const wrongMethod = await fetch(`${fx.origin}/registerCommerce`, { method: "GET" });
      const unknownPath = await fetch(`${fx.origin}/otra-ruta`, { method: "POST" });
      expect(wrongMethod.status).toBe(403);
      expect(unknownPath.status).toBe(403);
      await fx.close();
      await expect(fetch(`${fx.origin}/registerCommerce`, { method: "POST" })).rejects.toThrow();
      closers.splice(0);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
