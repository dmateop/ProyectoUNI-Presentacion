import definitions from "../../resources/services/phase2.json";
import flowCatalog from "../../resources/profiles/flows.json";
import assertionManifest from "../../resources/assertions/manifest.json";
import regressionProfiles from "../../resources/profiles/regression.json";
import type { ExecutionPlan, RunResult } from "../../src/core/domain/models";
import { FlowCatalogSchema, type WorkflowWorkspace } from "../../src/core/domain/workflow";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { REGRESSION_SCRIPT } from "../../src/core/execution/ApprovedCollection";
import { startFlowLoopbackFixture } from "../../src/core/execution/FlowLoopbackFixture";
import type { SyntheticScenario, SyntheticFlowBackend } from "../../src/core/execution/SyntheticFlowBackend";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { validateRegressionCatalog, type RegressionCatalog } from "../../src/core/regression/RegressionCatalog";
import { applyRegressionVariant } from "../../src/core/regression/RegressionPlan";
import { fingerprintResource } from "../../src/core/regression/baseline/Baseline";
import type { AssertionPolicy, RegressionVariant } from "../../src/core/regression/schemas";
import { baseWorkspace, build, setup } from "./workflowFixtures";

export function regressionCatalog(): RegressionCatalog {
  return validateRegressionCatalog({
    manifest: structuredClone(assertionManifest),
    profiles: structuredClone(regressionProfiles),
    operationIds: definitions.services.map((service) => service.id),
    flowIds: FlowCatalogSchema.parse(flowCatalog).flows.map((flow) => flow.id),
  });
}

export function variantOf(cat: RegressionCatalog, profileId: string): RegressionVariant {
  const profile = cat.profiles.find((item) => item.profileId === profileId);
  if (!profile) throw new Error(`Perfil ausente: ${profileId}`);
  return profile.variants[0];
}

export function policiesOf(cat: RegressionCatalog, profileId: string): Map<string, AssertionPolicy> {
  return new Map(
    variantOf(cat, profileId).policies.map((ref) => {
      const policy = cat.manifest.policies.find((item) => item.policyId === ref.assertionPolicyId);
      if (!policy) throw new Error(`Política ausente: ${ref.assertionPolicyId}`);
      return [ref.operationId, policy] as const;
    }),
  );
}

export const scriptFingerprints = () => ({
  assertionManifestSha256: fingerprintResource(JSON.stringify(assertionManifest)),
  assertionScriptSha256: fingerprintResource(REGRESSION_SCRIPT),
});

/** Solo alta de comercio NEW. */
export function commerceOnlyWorkspace(): WorkflowWorkspace {
  const workspace = baseWorkspace();
  workspace.branches.forEach((item) => (item.selected = false));
  workspace.keys.forEach((item) => (item.selected = false));
  workspace.qrs.forEach((item) => (item.selected = false));
  workspace.commerces[1].selected = false;
  return workspace;
}

/** Comercio, verificación de llave y QR estático (sin sucursales). */
export function qrWorkspace(): WorkflowWorkspace {
  const workspace = commerceOnlyWorkspace();
  workspace.keys[0].selected = true;
  workspace.qrs[0].selected = true;
  return workspace;
}

/** Comercio y una sucursal. */
export function branchWorkspace(): WorkflowWorkspace {
  const workspace = commerceOnlyWorkspace();
  workspace.branches[0].selected = true;
  return workspace;
}

export interface LoopbackRun {
  run: RunResult;
  plan: ExecutionPlan;
  backend: SyntheticFlowBackend;
  close: () => Promise<void>;
}

/** Ejecuta un perfil con Newman contra la fixture loopback del escenario indicado. */
export async function runLoopback(options: {
  cat: RegressionCatalog;
  profileId: string;
  workspace: WorkflowWorkspace;
  flowId: string;
  scenario?: SyntheticScenario;
}): Promise<LoopbackRun> {
  const { services, validator } = setup();
  const policies = policiesOf(options.cat, options.profileId);
  const fixture = await startFlowLoopbackFixture({
    services,
    scenario: options.scenario,
    regressionPolicies: policies,
  });
  const built = build(options.workspace, options.flowId, services, validator);
  const prepared = applyRegressionVariant({
    prepared: built,
    profileId: options.profileId,
    variant: variantOf(options.cat, options.profileId),
    catalog: options.cat,
    services,
    validator,
  });
  const run = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
    policyById: new Map(options.cat.manifest.policies.map((item) => [item.policyId, item])),
    catalog: options.cat.manifest.catalog,
  }).execute(prepared.plan, prepared.rows, services, fixture.engine);
  return { run: { ...run, executionSource: "LOOPBACK" }, plan: prepared.plan, backend: fixture.backend, close: fixture.close };
}
