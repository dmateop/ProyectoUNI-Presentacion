import { createHash } from "node:crypto";
import type {
  ExecutionEvent,
  ExecutionPlan,
  ExecutionRow,
  RunResult,
  ServiceDefinition,
} from "../domain/models";
import {
  WorkflowWorkspaceSchema,
  type FlowTemplate,
} from "../domain/workflow";
import { startFlowLoopbackFixture } from "../execution/FlowLoopbackFixture";
import {
  SyntheticFlowBackend,
  SyntheticFlowExecutor,
} from "../execution/SyntheticFlowBackend";
import { RequestMapper } from "../mapping/RequestMapper";
import type { DataValidator } from "../validation/DataValidator";
import { DependencyResolver } from "./DependencyResolver";
import { ExecutionPlanBuilder } from "./ExecutionPlanBuilder";
import { RegressionOrchestrator } from "./RegressionOrchestrator";
import type { RunJournal } from "./RunJournal";
import type { AuthSessionManager } from "../execution/AuthSession";
import type { RegressionCatalog } from "../regression/RegressionCatalog";
import { applyRegressionVariant } from "../regression/RegressionPlan";
import type {
  AssertionCatalogEntry,
  AssertionPolicy,
  ComparisonPolicy,
} from "../regression/schemas";

export interface PreparedFlow {
  plan: ExecutionPlan;
  rows: ExecutionRow[];
  digest: string;
}

/** Políticas de una variante, indexadas por operación y por ID. */
export interface RegressionRuntime {
  byOperation: ReadonlyMap<string, AssertionPolicy>;
  policyById: ReadonlyMap<string, AssertionPolicy>;
  catalog: readonly AssertionCatalogEntry[];
  comparisonPolicy?: ComparisonPolicy;
  variantKind: "POSITIVE" | "NEGATIVE";
}

/** Huella del plan congelado (pasos, bindings y filas). Detecta cambios entre preparar y ejecutar. */
export function planDigest(
  plan: ExecutionPlan,
  rows: readonly ExecutionRow[],
): string {
  return createHash("sha256")
    .update(JSON.stringify({ steps: plan.steps, rows }))
    .digest("hex");
}

export function prepareFlowPlan(input: {
  workspace: unknown;
  flowId: string;
  flows: readonly FlowTemplate[];
  services: readonly ServiceDefinition[];
  validator: DataValidator;
  runId: string;
}): PreparedFlow {
  const flow = input.flows.find((item) => item.id === input.flowId);
  if (!flow) throw new Error("Flujo no soportado.");
  const workspace = WorkflowWorkspaceSchema.parse(input.workspace);
  const { plan, rows } = new ExecutionPlanBuilder(
    input.validator,
    new DependencyResolver(),
  ).buildWorkflow(workspace, flow, input.services, input.runId);
  return { plan, rows, digest: planDigest(plan, rows) };
}

/**
 * Prepara una variante de regresión: plan de flujo + políticas por paso + mutación autorizada.
 * Un perfil pendiente o no ejecutable no se prepara.
 */
export function prepareRegressionRun(input: {
  workspace: unknown;
  profileId: string;
  variantId?: string;
  catalog: RegressionCatalog;
  flows: readonly FlowTemplate[];
  services: readonly ServiceDefinition[];
  validator: DataValidator;
  runId: string;
}): { prepared: PreparedFlow; runtime: RegressionRuntime; variantId: string; flowId: string } {
  const profile = input.catalog.profiles.find((item) => item.profileId === input.profileId);
  if (!profile) throw new Error("Perfil de regresión desconocido.");
  if (profile.status !== "EXECUTABLE") {
    throw new Error(`Perfil no ejecutable: ${profile.pendingReason ?? "pendiente"}`);
  }
  const variant =
    profile.variants.find((item) => item.variantId === input.variantId) ??
    profile.variants[0];
  const base = prepareFlowPlan({
    workspace: input.workspace,
    flowId: profile.workflowTemplateId,
    flows: input.flows,
    services: input.services,
    validator: input.validator,
    runId: input.runId,
  });
  const applied = applyRegressionVariant({
    prepared: { plan: base.plan, rows: base.rows },
    profileId: profile.profileId,
    variant,
    catalog: input.catalog,
    services: input.services,
    validator: input.validator,
  });
  const byOperation = new Map<string, AssertionPolicy>();
  const policyById = new Map(input.catalog.manifest.policies.map((item) => [item.policyId, item]));
  for (const ref of variant.policies) {
    const policy = policyById.get(ref.assertionPolicyId);
    if (policy) byOperation.set(ref.operationId, policy);
  }
  const comparisonPolicy = input.catalog.comparison.policies.find(
    (policy) => policy.comparisonPolicyId === profile.comparisonPolicyId,
  );
  const prepared: PreparedFlow = {
    plan: applied.plan,
    rows: applied.rows,
    digest: planDigest(applied.plan, applied.rows),
  };
  return {
    prepared,
    runtime: {
      byOperation,
      policyById,
      catalog: input.catalog.manifest.catalog,
      comparisonPolicy,
      variantKind: variant.kind,
    },
    variantId: variant.variantId,
    flowId: profile.workflowTemplateId,
  };
}

/**
 * Ejecuta un plan preparado. Solo acepta el plan si es válido y su huella coincide
 * con la de la preparación; el ejecutor es DEMO sin red o la fixture loopback.
 */
export async function runFlowPlan(input: {
  prepared: PreparedFlow;
  services: readonly ServiceDefinition[];
  validator: DataValidator;
  engine: "MOCK" | "LOOPBACK";
  digest: string;
  onEvent?: (event: ExecutionEvent) => void;
  signal?: AbortSignal;
  journal?: RunJournal;
  auth?: AuthSessionManager;
  regression?: RegressionRuntime;
  executionVersion?: string;
}): Promise<RunResult> {
  const { plan, rows } = input.prepared;
  if (!plan.valid) {
    throw new Error("Corrige los errores de validación antes de ejecutar.");
  }
  if (planDigest(plan, rows) !== input.digest) {
    throw new Error("El plan cambió desde su preparación; prepárelo de nuevo.");
  }
  const expectedToken = input.auth?.syntheticTokenForFixtures();
  const policies = input.regression?.byOperation;
  const fixture =
    input.engine === "LOOPBACK"
      ? await startFlowLoopbackFixture({
          services: input.services,
          ...(expectedToken !== undefined ? { expectedToken } : {}),
          ...(policies ? { regressionPolicies: policies } : {}),
        })
      : undefined;
  try {
    const executor =
      fixture?.engine ??
      new SyntheticFlowExecutor(
        new SyntheticFlowBackend(),
        input.services,
        undefined,
        expectedToken,
        policies,
      );
    return await new RegressionOrchestrator(
      new RequestMapper(),
      input.validator,
      input.journal,
      input.auth,
      input.regression
        ? {
            policyById: input.regression.policyById,
            catalog: input.regression.catalog,
            comparisonPolicy: input.regression.comparisonPolicy,
            variantKind: input.regression.variantKind,
          }
        : undefined,
    ).execute(
      plan,
      rows,
      input.services,
      executor,
      (event) =>
        input.onEvent?.(
          event.type === "finished"
            ? {
                ...event,
                result: { ...event.result, executionSource: input.engine },
              }
            : event,
        ),
      input.signal,
      input.executionVersion,
    );
  } finally {
    await fixture?.close();
  }
}
