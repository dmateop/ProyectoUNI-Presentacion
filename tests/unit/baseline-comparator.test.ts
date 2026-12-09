import { describe, expect, test } from "vitest";
import definitions from "../../resources/services/phase2.json";
import flowCatalog from "../../resources/profiles/flows.json";
import assertionManifest from "../../resources/assertions/manifest.json";
import regressionProfiles from "../../resources/profiles/regression.json";
import type { RunResult } from "../../src/core/domain/models";
import { FlowCatalogSchema } from "../../src/core/domain/workflow";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { REGRESSION_SCRIPT } from "../../src/core/execution/ApprovedCollection";
import { SyntheticFlowExecutor } from "../../src/core/execution/SyntheticFlowBackend";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { validateRegressionCatalog, type RegressionCatalog } from "../../src/core/regression/RegressionCatalog";
import { applyRegressionVariant } from "../../src/core/regression/RegressionPlan";
import { buildBaseline, fingerprintResource, projectRun, type Baseline } from "../../src/core/regression/baseline/Baseline";
import {
  compareToBaseline,
  type CurrentContext,
} from "../../src/core/regression/baseline/BaselineComparator";
import { baseWorkspace, build, setup } from "../support/workflowFixtures";

const catalog: RegressionCatalog = validateRegressionCatalog({
  manifest: structuredClone(assertionManifest),
  profiles: structuredClone(regressionProfiles),
  operationIds: definitions.services.map((service) => service.id),
  flowIds: FlowCatalogSchema.parse(flowCatalog).flows.map((flow) => flow.id),
});
const profile = catalog.profiles.find((item) => item.profileId === "REG-COMMERCE");
if (!profile) throw new Error("Perfil ausente.");
const fingerprints = {
  assertionManifestSha256: fingerprintResource(JSON.stringify(assertionManifest)),
  assertionScriptSha256: fingerprintResource(REGRESSION_SCRIPT),
};
const meta = {
  profileId: profile.profileId,
  profileVersion: profile.version,
  variantId: profile.variants[0].variantId,
  flowTemplateId: profile.workflowTemplateId,
};

async function run(): Promise<RunResult> {
  const { services, validator, backend } = setup();
  const workspace = baseWorkspace();
  workspace.branches.forEach((item) => (item.selected = false));
  workspace.keys.forEach((item) => (item.selected = false));
  workspace.qrs.forEach((item) => (item.selected = false));
  workspace.commerces[1].selected = false;
  const prepared = applyRegressionVariant({
    prepared: build(workspace, "FLOW-COMMERCE-ONLY", services, validator),
    profileId: profile.profileId,
    variant: profile.variants[0],
    catalog,
    services,
    validator,
  });
  const policies = new Map(
    profile.variants[0].policies.map((ref) => {
      const policy = catalog.manifest.policies.find((item) => item.policyId === ref.assertionPolicyId);
      if (!policy) throw new Error("Política ausente.");
      return [ref.operationId, policy] as const;
    }),
  );
  const executed = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
    policyById: new Map(catalog.manifest.policies.map((item) => [item.policyId, item])),
    catalog: catalog.manifest.catalog,
  }).execute(prepared.plan, prepared.rows, services, new SyntheticFlowExecutor(backend, services, undefined, undefined, policies));
  return { ...executed, executionSource: "MOCK" };
}

function baselineFrom(source: RunResult): Baseline {
  return buildBaseline({
    run: source,
    label: "referencia",
    approval: { confirmed: true, reason: "Aprobada en la prueba del comparador." },
    profile: meta,
    fingerprints,
  });
}

function contextOf(source: RunResult, overrides: Partial<CurrentContext> = {}): CurrentContext {
  return {
    mode: "DEMO",
    executionSource: source.executionSource as "MOCK" | "LOOPBACK",
    ...meta,
    resourceFingerprints: fingerprints,
    planFingerprint: projectRun(source, meta.variantId).planFingerprint,
    ...overrides,
  };
}

describe("comparador de líneas base", () => {
  test("REG-18: una ejecución equivalente con run y datos volátiles distintos queda UNCHANGED", async () => {
    const reference = await run();
    const again = { ...(await run()), runId: "00000000-0000-4000-8000-00000000beef" };
    const baseline = baselineFrom(reference);
    const result = compareToBaseline(baseline, projectRun(again, meta.variantId).entries, contextOf(again));
    expect(result.status).toBe("UNCHANGED");
    expect(result.findings).toEqual([]);
    expect(result.counts).toEqual({ unchanged: baseline.entries.length, deviation: 0, insufficient: 0 });
  });

  test("REG-19: un cambio de resultado de aserción se reporta como DEVIATION con evidencia depurada", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    const entry = entries.find((item) => item.operationId === "registerCommerce");
    if (!entry) throw new Error("Paso ausente.");
    entry.assertions = entry.assertions.map((item) =>
      item.assertionId === "COM.REG.HTTP" ? { ...item, outcome: "FAILED" as const } : item,
    );
    entry.status = "FAILED";
    const result = compareToBaseline(baseline, entries, contextOf(reference));
    expect(result.status).toBe("DEVIATION");
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ changeType: "ASSERTION", field: "COM.REG.HTTP", expected: "PASSED", observed: "FAILED" }),
        expect.objectContaining({ changeType: "VALUE", field: "status", expected: "PASSED", observed: "FAILED" }),
      ]),
    );
    expect(JSON.stringify(result)).not.toMatch(/00000001|SEC-/);
  });

  test("REG-20: un campo que deja de estar presente es PRESENCE, no un cambio de valor", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    delete entries[0].httpStatus;
    const result = compareToBaseline(baseline, entries, contextOf(reference));
    expect(result.findings).toEqual([
      expect.objectContaining({ changeType: "PRESENCE", field: "httpStatus", expected: "201", observed: "ausente" }),
    ]);
  });

  test("REG-25: un paso bloqueado no se declara igual ni desviado: evidencia insuficiente y sin resultado UNCHANGED", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    entries[0].status = "BLOCKED";
    const result = compareToBaseline(baseline, entries, contextOf(reference));
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
    expect(result.steps[0]).toEqual(expect.objectContaining({ status: "INSUFFICIENT_EVIDENCE", reasonCode: "BLOCKED" }));
  });

  test("una desviación prevalece sobre evidencia insuficiente y ambas condiciones se cuentan", async () => {
    const reference = await run();
    const base = structuredClone(baselineFrom(reference));
    const second = { ...base.entries[0], logicalKey: `${meta.variantId}|COM-B:registerCommerce`, stepId: "COM-B:registerCommerce" };
    const baseline = { ...base, entries: [base.entries[0], second] };
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    entries[0].status = "BLOCKED";
    const deviating = { ...entries[0], logicalKey: second.logicalKey, stepId: second.stepId, status: "FAILED" as const, assertions: entries[0].assertions.map((item) => ({ ...item, outcome: "FAILED" as const })) };
    const result = compareToBaseline(baseline, [entries[0], deviating], contextOf(reference));
    expect(result.status).toBe("DEVIATION");
    expect(result.counts).toEqual({ unchanged: 0, deviation: 1, insufficient: 1 });
  });

  test("REG-23: otro origen, perfil, versión o recursos de prueba no se comparan", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = projectRun(reference, meta.variantId).entries;
    const loopback = compareToBaseline(baseline, entries, contextOf(reference, { executionSource: "LOOPBACK" }));
    expect(loopback.status).toBe("NOT_COMPARABLE");
    expect(loopback.compatibility.reasons.join(" ")).toMatch(/Origen de ejecución/);
    expect(loopback.steps).toEqual([]);
    expect(compareToBaseline(baseline, entries, contextOf(reference, { profileVersion: 2 })).status).toBe("NOT_COMPARABLE");
    const changedRecords = compareToBaseline(
      baseline,
      entries,
      contextOf(reference, { resourceFingerprints: { ...fingerprints, assertionScriptSha256: "a".repeat(64) } }),
    );
    expect(changedRecords.compatibility.reasons.join(" ")).toMatch(/nueva línea base aprobada/);
  });

  test("un paso adicional o ausente se reporta como diferencia de alcance", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    const missing = compareToBaseline(baseline, entries.slice(1), contextOf(reference));
    expect(missing.findings).toEqual(expect.arrayContaining([expect.objectContaining({ changeType: "SCOPE", observed: "ausente" })]));
    const extra = compareToBaseline(
      baseline,
      [...entries, { ...entries[0], logicalKey: `${meta.variantId}|COM-Z:registerCommerce`, stepId: "COM-Z:registerCommerce" }],
      contextOf(reference),
    );
    expect(extra.status).toBe("DEVIATION");
    expect(extra.findings).toEqual(expect.arrayContaining([expect.objectContaining({ changeType: "SCOPE", observed: "presente" })]));
  });

  test("claves lógicas duplicadas hacen la comparación NOT_COMPARABLE, sin emparejar por orden", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = projectRun(reference, meta.variantId).entries;
    const result = compareToBaseline(baseline, [...entries, entries[0]], contextOf(reference));
    expect(result.status).toBe("NOT_COMPARABLE");
    expect(result.compatibility.reasons.join(" ")).toMatch(/duplicadas/);
  });

  test("REG-22: la política SET tolera orden de aserciones y SEQUENCE lo detecta", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    entries[0].assertions.reverse();
    const policy = {
      comparisonPolicyId: "DEMO-COMPARISON-V1",
      version: 1,
      reviewStatus: "DEMO_ONLY" as const,
      arrayRules: { assertions: "SET" as const, generatedKinds: "SET" as const },
      duplicateLogicalKeys: "REJECT" as const,
    };
    expect(compareToBaseline(baseline, entries, contextOf(reference, { comparisonPolicy: policy })).status).toBe("UNCHANGED");
    expect(compareToBaseline(baseline, entries, contextOf(reference, {
      comparisonPolicy: { ...policy, arrayRules: { ...policy.arrayRules, assertions: "SEQUENCE" } },
    })).status).toBe("DEVIATION");
  });

  test("REG-21/24: una relación fallida produce RELATION y cambiar la versión del servicio no invalida", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    entries[0].relationships = [{
      relationId: "COM-A:merchantId->merchantId",
      outcome: "FAILED",
    }];
    const result = compareToBaseline(
      baseline,
      entries,
      contextOf(reference, { executionVersion: "fixture-v2" }),
    );
    expect(result.status).toBe("DEVIATION");
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ changeType: "RELATION" }),
      ]),
    );
  });

  test("la desaparición de un tipo de identificador generado es PRESENCE", async () => {
    const reference = await run();
    const baseline = baselineFrom(reference);
    const entries = structuredClone(projectRun(reference, meta.variantId).entries);
    entries[0].generatedKinds = [];
    const result = compareToBaseline(baseline, entries, contextOf(reference));
    expect(result.findings).toEqual([
      expect.objectContaining({ changeType: "PRESENCE", field: "generado MERCHANT_ID", expected: "presente", observed: "ausente" }),
    ]);
  });
});
