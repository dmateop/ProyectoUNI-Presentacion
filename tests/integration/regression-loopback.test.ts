import { afterEach, describe, expect, test } from "vitest";
import definitions from "../../resources/services/phase2.json";
import flowCatalog from "../../resources/profiles/flows.json";
import assertionManifest from "../../resources/assertions/manifest.json";
import regressionProfiles from "../../resources/profiles/regression.json";
import { FlowCatalogSchema } from "../../src/core/domain/workflow";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { REGRESSION_SCRIPT, buildApprovedCollection } from "../../src/core/execution/ApprovedCollection";
import { NewmanExecutor } from "../../src/core/execution/NewmanExecutor";
import { startFlowLoopbackFixture } from "../../src/core/execution/FlowLoopbackFixture";
import { SyntheticFlowExecutor } from "../../src/core/execution/SyntheticFlowBackend";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { validateRegressionCatalog, type RegressionCatalog } from "../../src/core/regression/RegressionCatalog";
import { applyRegressionVariant } from "../../src/core/regression/RegressionPlan";
import type { AssertionPolicy } from "../../src/core/regression/schemas";
import { baseWorkspace, build, setup } from "../support/workflowFixtures";

const flowIds = FlowCatalogSchema.parse(flowCatalog).flows.map((flow) => flow.id);
const operationIds = definitions.services.map((service) => service.id);
const closers: Array<() => Promise<void>> = [];
const TIMEOUT = 120_000;

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

function catalog(): RegressionCatalog {
  return validateRegressionCatalog({
    manifest: structuredClone(assertionManifest),
    profiles: structuredClone(regressionProfiles),
    operationIds,
    flowIds,
  });
}

function variantOf(profileId: string) {
  const found = catalog().profiles.find((item) => item.profileId === profileId);
  if (!found) throw new Error(`Perfil ausente: ${profileId}`);
  return found.variants[0];
}

function policiesFor(cat: RegressionCatalog, profileId: string, overrides: Record<string, Partial<AssertionPolicy>> = {}) {
  return new Map(
    variantOf(profileId).policies.map((ref) => {
      const base = cat.manifest.policies.find((item) => item.policyId === ref.assertionPolicyId);
      if (!base) throw new Error("Política ausente.");
      return [ref.operationId, { ...base, ...(overrides[ref.operationId] ?? {}) }];
    }),
  );
}

function qrWorkspace() {
  const workspace = baseWorkspace();
  workspace.branches.forEach((item) => (item.selected = false));
  workspace.commerces[1].selected = false;
  workspace.keys[1].selected = false;
  workspace.qrs[1].selected = false;
  return workspace;
}

function commerceOnlyWorkspace() {
  const workspace = baseWorkspace();
  workspace.branches.forEach((item) => (item.selected = false));
  workspace.keys.forEach((item) => (item.selected = false));
  workspace.qrs.forEach((item) => (item.selected = false));
  workspace.commerces[1].selected = false;
  return workspace;
}

describe("regresión con Newman contra fixture loopback", () => {
  test(
    "REG-QR-STATIC: cada paso se evalúa con su política y el run completo pasa",
    async () => {
      const cat = catalog();
      const { services, validator } = setup();
      const policies = policiesFor(cat, "REG-QR-STATIC");
      const fixture = await startFlowLoopbackFixture({ services, regressionPolicies: policies });
      closers.push(fixture.close);
      const built = build(qrWorkspace(), "FLOW-COMMERCE-QR", services, validator);
      const prepared = applyRegressionVariant({
        prepared: built,
        profileId: "REG-QR-STATIC",
        variant: variantOf("REG-QR-STATIC"),
        catalog: cat,
        services,
        validator,
      });
      expect(prepared.plan.valid).toBe(true);
      const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
        policyById: new Map(cat.manifest.policies.map((item) => [item.policyId, item])),
        catalog: cat.manifest.catalog,
      }).execute(prepared.plan, prepared.rows, services, fixture.engine);

      expect(result.steps.map((step) => step.status)).toEqual(prepared.plan.steps.map(() => "PASSED"));
      expect(result.steps.every((step) => step.evaluation?.aggregate === "PASSED")).toBe(true);
      expect(fixture.backend.invocations).toHaveLength(prepared.plan.steps.length);
      expect(JSON.stringify(result)).not.toContain('"outputs"');
    },
    TIMEOUT,
  );

  test(
    "paridad: DEMO y Newman producen las mismas aserciones y evaluación para la misma alta",
    async () => {
      const cat = catalog();
      const { services, validator, backend } = setup();
      const policies = policiesFor(cat, "REG-COMMERCE");
      const prepare = () =>
        applyRegressionVariant({
          prepared: build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator),
          profileId: "REG-COMMERCE",
          variant: variantOf("REG-COMMERCE"),
          catalog: cat,
          services,
          validator,
        });
      const runWith = async (engine: import("../../src/core/domain/models").ExecutionEngine) => {
        const prepared = prepare();
        return new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
          policyById: new Map(cat.manifest.policies.map((item) => [item.policyId, item])),
          catalog: cat.manifest.catalog,
        }).execute(prepared.plan, prepared.rows, services, engine);
      };
      const demo = await runWith(new SyntheticFlowExecutor(backend, services, undefined, undefined, policies));
      const fixture = await startFlowLoopbackFixture({ services, regressionPolicies: policies });
      closers.push(fixture.close);
      const newman = await runWith(fixture.engine);

      const outcomes = (run: typeof demo) => run.steps[0].evaluation?.results.map((item) => [item.assertionId, item.outcome]);
      expect(newman.steps[0].status).toBe(demo.steps[0].status);
      expect(outcomes(newman)).toEqual(outcomes(demo));
      expect(backend.invocations).toHaveLength(1);
    },
    TIMEOUT,
  );

  test(
    "REG-06 y REG-07: un script que comprueba un HTTP distinto detecta el incumplimiento real y deja FAILED",
    async () => {
      const cat = catalog();
      const { services, validator } = setup();
      const policies = policiesFor(cat, "REG-COMMERCE", {
        registerCommerce: { expectedHttp: [200] },
      });
      const registerPolicy = policies.get("registerCommerce");
      if (!registerPolicy) throw new Error("Política de alta ausente.");
      const fixture = await startFlowLoopbackFixture({ services, regressionPolicies: policies });
      closers.push(fixture.close);
      const prepared = applyRegressionVariant({
        prepared: build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator),
        profileId: "REG-COMMERCE",
        variant: variantOf("REG-COMMERCE"),
        catalog: cat,
        services,
        validator,
      });
      const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
        policyById: new Map([[registerPolicy.policyId, registerPolicy]]),
        catalog: cat.manifest.catalog,
      }).execute(prepared.plan, prepared.rows, services, fixture.engine);
      expect(result.steps[0].status).toBe("FAILED");
      expect(result.steps[0].evaluation?.results.find((item) => item.assertionId === "COM.REG.HTTP")?.outcome).toBe("FAILED");
    },
    TIMEOUT,
  );

  test(
    "REG-13: la negativa de omisión se rechaza con 400 y aprueba su política sin producir identificador",
    async () => {
      const cat = catalog();
      const { services, validator } = setup();
      const policies = policiesFor(cat, "REG-NEGATIVE");
      const fixture = await startFlowLoopbackFixture({ services, regressionPolicies: policies });
      closers.push(fixture.close);
      const prepared = applyRegressionVariant({
        prepared: build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator),
        profileId: "REG-NEGATIVE",
        variant: variantOf("REG-NEGATIVE"),
        catalog: cat,
        services,
        validator,
      });
      const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
        policyById: new Map(cat.manifest.policies.map((item) => [item.policyId, item])),
        catalog: cat.manifest.catalog,
      }).execute(prepared.plan, prepared.rows, services, fixture.engine);
      expect(result.steps[0].status).toBe("PASSED");
      expect(result.steps[0].operationalEffect).toBe("REJECTED");
      expect(result.steps[0].result?.httpStatus).toBe(400);
      expect(fixture.backend.invocations[0].created).toBeUndefined();
    },
    TIMEOUT,
  );

  test("REG-29: una política alterada en la variable reservada se rechaza antes de cualquier envío", async () => {
    const cat = catalog();
    const { services, backend } = setup();
    const fixture = await startFlowLoopbackFixture({ services });
    closers.push(fixture.close);
    const policy = cat.manifest.policies.find((item) => item.policyId === "DEMO-REGISTER-COMMERCE-POS-V1");
    if (!policy) throw new Error("Política ausente.");
    const origin = fixture.origin;
    const collection = buildApprovedCollection(
      "registerCommerce",
      {
        headers: { "X-CompanyId": "0097" },
        body: { Commerce: { Name: "Comercio Sintetico", Camera: "ENT" } },
        query: {},
        path: {},
      },
      origin,
      [REGRESSION_SCRIPT],
      [{ key: "qaAssertionPolicy", value: JSON.stringify({ ...policy, expectedHttp: "todo" }) }],
    );
    const executor = new NewmanExecutor(() => collection, undefined, 5000, 1000, {
      origin,
      path: "/registerCommerce",
      method: "POST",
      assertions: [REGRESSION_SCRIPT],
    });
    await expect(executor.execute("row", "registerCommerce", {})).rejects.toThrow("Política de aserciones no válida");
    expect(backend.invocations).toHaveLength(0);
  });
});
