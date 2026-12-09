import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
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
import {
  buildBaseline,
  eligibilityOf,
  fingerprintResource,
  verifyBaseline,
} from "../../src/core/regression/baseline/Baseline";
import { FileBaselineRepository } from "../../src/infrastructure/storage/BaselineRepository";
import { baseWorkspace, build, setup } from "../support/workflowFixtures";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "baseline-test-"));
  dirs.push(dir);
  return dir;
}

const flowIds = FlowCatalogSchema.parse(flowCatalog).flows.map((flow) => flow.id);
const operationIds = definitions.services.map((service) => service.id);
const catalog: RegressionCatalog = validateRegressionCatalog({
  manifest: structuredClone(assertionManifest),
  profiles: structuredClone(regressionProfiles),
  operationIds,
  flowIds,
});
const profile = catalog.profiles.find((item) => item.profileId === "REG-COMMERCE");
if (!profile) throw new Error("Perfil ausente.");

const fingerprints = {
  assertionManifestSha256: fingerprintResource(JSON.stringify(assertionManifest)),
  assertionScriptSha256: fingerprintResource(REGRESSION_SCRIPT),
};
const profileMeta = {
  profileId: profile.profileId,
  profileVersion: profile.version,
  variantId: profile.variants[0].variantId,
  flowTemplateId: profile.workflowTemplateId,
};

async function realRun(): Promise<RunResult> {
  const { services, validator, backend } = setup();
  const workspace = baseWorkspace();
  workspace.branches.forEach((item) => (item.selected = false));
  workspace.keys.forEach((item) => (item.selected = false));
  workspace.qrs.forEach((item) => (item.selected = false));
  workspace.commerces[1].selected = false;
  const built = build(workspace, "FLOW-COMMERCE-ONLY", services, validator);
  const prepared = applyRegressionVariant({
    prepared: built,
    profileId: profile.profileId,
    variant: profile.variants[0],
    catalog,
    services,
    validator,
  });
  const policies = new Map(
    profile.variants[0].policies.map((ref) => {
      const policy = catalog.manifest.policies.find((item) => item.policyId === ref.assertionPolicyId);
      if (!policy) throw new Error(`Política ausente: ${ref.assertionPolicyId}`);
      return [ref.operationId, policy] as const;
    }),
  );
  const regressionExecutor = new SyntheticFlowExecutor(backend, services, undefined, undefined, policies);
  const run = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
    policyById: new Map(catalog.manifest.policies.map((item) => [item.policyId, item])),
    catalog: catalog.manifest.catalog,
  }).execute(prepared.plan, prepared.rows, services, regressionExecutor);
  // El worker informa el origen de ejecución; sin él el run no es elegible.
  return { ...run, executionSource: "MOCK" };
}

const approval = { confirmed: true as const, reason: "Revisado por el tester en la prueba." };

describe("elegibilidad de líneas base", () => {
  test("un run completo con todas las variantes PASSED es elegible", async () => {
    const run = await realRun();
    expect(run.steps.every((step) => step.status === "PASSED")).toBe(true);
    expect(eligibilityOf(run)).toEqual({ eligible: true, reasons: [] });
  });

  test("REG-17: un fallo, un UNKNOWN o una cancelación impiden aprobar la línea base", async () => {
    const run = await realRun();
    const failed = structuredClone(run);
    failed.steps[0].status = "FAILED";
    expect(eligibilityOf(failed).eligible).toBe(false);
    const unknown = structuredClone(run);
    unknown.steps[0].status = "UNKNOWN";
    expect(eligibilityOf(unknown).reasons.join(" ")).toMatch(/UNKNOWN/);
    const cancelled = structuredClone(run);
    cancelled.runStatus = "CANCELLED";
    expect(eligibilityOf(cancelled).reasons.join(" ")).toMatch(/no completado/);
    expect(() =>
      buildBaseline({ run: failed, label: "x", approval, profile: profileMeta, fingerprints }),
    ).toThrow("no elegible");
  });
});

describe("aprobación explícita, inmutabilidad e integridad", () => {
  test("sin confirmación explícita no se construye la línea base", async () => {
    const run = await realRun();
    expect(() =>
      buildBaseline({
        run,
        label: "x",
        approval: { confirmed: false as unknown as true, reason: "motivo suficiente" },
        profile: profileMeta,
        fingerprints,
      }),
    ).toThrow("confirmación explícita");
  });

  test("la línea base se guarda, se lee verificada y no se sobrescribe", async () => {
    const dir = await tempDir();
    const repository = new FileBaselineRepository(dir);
    const run = await realRun();
    const baseline = buildBaseline({ run, label: "Alta de comercio v1", approval, profile: profileMeta, fingerprints });
    await repository.approve(baseline);
    expect((await repository.read(baseline.baselineId)).entries).toEqual(baseline.entries);
    await expect(repository.approve(baseline)).rejects.toThrow("no se sobrescriben");
    expect(await repository.list()).toEqual([
      expect.objectContaining({ baselineId: baseline.baselineId, status: "VALID", label: "Alta de comercio v1" }),
    ]);
  });

  test("un documento alterado se rechaza al leer y aparece como INVALID en el listado", async () => {
    const dir = await tempDir();
    const repository = new FileBaselineRepository(dir);
    const run = await realRun();
    const baseline = buildBaseline({ run, label: "original", approval, profile: profileMeta, fingerprints });
    await repository.approve(baseline);
    const file = path.join(dir, `${baseline.baselineId}.json`);
    const altered = JSON.parse(await readFile(file, "utf8"));
    altered.label = "etiqueta alterada";
    await writeFile(file, JSON.stringify(altered), "utf8");
    await expect(repository.read(baseline.baselineId)).rejects.toThrow("Checksum");
    expect((await repository.list())[0].status).toBe("INVALID");
  });

  test("un identificador de línea base con formato libre se rechaza", async () => {
    const repository = new FileBaselineRepository(await tempDir());
    await expect(repository.read("../../etc")).rejects.toThrow("no válido");
  });
});

describe("contenido de la línea base", () => {
  test("no contiene valores generados ni secretos, solo tipos y resultados", async () => {
    const run = await realRun();
    expect(run.generatedData?.length).toBeGreaterThan(0);
    const baseline = buildBaseline({ run, label: "x", approval, profile: profileMeta, fingerprints });
    const serialized = JSON.stringify(baseline);
    for (const datum of run.generatedData ?? []) {
      expect(serialized).not.toContain(datum.value);
    }
    expect(serialized).not.toMatch(/SEC-|Bearer|SYNTH-|"outputs"/);
    expect(baseline.entries.find((entry) => entry.operationId === "registerCommerce")?.generatedKinds).toEqual(["MERCHANT_ID"]);
    expect(verifyBaseline(baseline).ok).toBe(true);
  });

  test("la misma alta en dos ejecuciones produce la misma proyección comparable con ids de run distintos", async () => {
    const first = buildBaseline({ run: await realRun(), label: "a", approval, profile: profileMeta, fingerprints });
    const second = buildBaseline({
      run: { ...(await realRun()), runId: randomUUID() },
      label: "b",
      approval,
      profile: profileMeta,
      fingerprints,
    });
    expect(first.sourceRunId).not.toBe(second.sourceRunId);
    expect(first.entries).toEqual(second.entries);
    expect(first.planFingerprint).toBe(second.planFingerprint);
  });
});
