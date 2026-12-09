import catalogs from "../../resources/catalogs/phase2.json";
import definitions from "../../resources/services/phase2.json";
import inventory from "../../resources/services/inventory.json";
import flowCatalog from "../../resources/profiles/flows.json";
import type { ExecutionEngine, ExecutionPlan } from "../../src/core/domain/models";
import {
  FlowCatalogSchema,
  WorkflowWorkspaceSchema,
  type FlowTemplate,
  type WorkflowWorkspace,
} from "../../src/core/domain/workflow";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { DependencyResolver } from "../../src/core/orchestration/DependencyResolver";
import { ExecutionPlanBuilder } from "../../src/core/orchestration/ExecutionPlanBuilder";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import {
  SyntheticFlowBackend,
  SyntheticFlowExecutor,
  type SyntheticScenario,
} from "../../src/core/execution/SyntheticFlowBackend";
import { loadPhase2Resources } from "../../src/core/metadata/Phase2Resources";
import { DataValidator } from "../../src/core/validation/DataValidator";

export const RUN_ID = "00000000-0000-4000-8000-0000000000aa";
const flows = FlowCatalogSchema.parse(flowCatalog).flows;

export function flow(id: string): FlowTemplate {
  const found = flows.find((item) => item.id === id);
  if (!found) throw new Error(`Flujo inexistente en el test: ${id}`);
  return found;
}

export function setup(scenario?: SyntheticScenario) {
  const resources = loadPhase2Resources(inventory, catalogs, definitions);
  const services = [...resources.metadataManager.services];
  const validator = new DataValidator(
    resources.catalogManager,
    resources.metadataManager,
  );
  const backend = new SyntheticFlowBackend(scenario);
  const executor = new SyntheticFlowExecutor(backend, services);
  return { services, validator, backend, executor };
}

export function baseWorkspace(): WorkflowWorkspace {
  return WorkflowWorkspaceSchema.parse({
    schemaVersion: 1,
    environmentId: "DEMO",
    commerces: [
      {
        ref: "COM-A",
        selected: true,
        origin: "NEW",
        fields: {
          companyId: "0097",
          camera: "ENT",
          commerceName: "Comercio Sintetico A",
        },
      },
      {
        ref: "COM-B",
        selected: true,
        origin: "NEW",
        fields: {
          companyId: "0001",
          camera: "GOU",
          commerceName: "Comercio Sintetico B",
        },
      },
    ],
    branches: [
      {
        ref: "BR-A1",
        commerceRef: "COM-A",
        selected: true,
        fields: { companyId: "0097", camera: "ENT", branchName: "Norte" },
      },
      {
        ref: "BR-A2",
        commerceRef: "COM-A",
        selected: true,
        fields: { companyId: "0097", camera: "ENT", branchName: "Sur" },
      },
      {
        ref: "BR-B1",
        commerceRef: "COM-B",
        selected: true,
        fields: { companyId: "0001", camera: "GOU", branchName: "Centro" },
      },
    ],
    keys: [
      {
        ref: "KEY-A",
        commerceRef: "COM-A",
        selected: true,
        mode: "VERIFY_EXISTING",
        keyType: "MERCHANTID",
        keyValue: "",
      },
      {
        ref: "KEY-B",
        commerceRef: "COM-B",
        selected: true,
        mode: "VERIFY_EXISTING",
        keyType: "MERCHANTID",
        keyValue: "",
      },
    ],
    qrs: [
      {
        ref: "QR-A1",
        commerceRef: "COM-A",
        keyRef: "KEY-A",
        selected: true,
        queryAfterCreation: true,
        fields: {
          companyId: "0097",
          camera: "ENT",
          partyType: "COMMERCE",
          qrType: "STATIC",
          amount: "0",
        },
      },
      {
        ref: "QR-B1",
        commerceRef: "COM-B",
        keyRef: "KEY-B",
        selected: true,
        queryAfterCreation: true,
        fields: {
          companyId: "0001",
          camera: "GOU",
          partyType: "COMMERCE",
          qrType: "STATIC",
          amount: "0",
        },
      },
    ],
    terminals: [],
  });
}

export function existingWorkspace(): WorkflowWorkspace {
  return WorkflowWorkspaceSchema.parse({
    schemaVersion: 1,
    environmentId: "DEMO",
    commerces: [
      {
        ref: "COM-E",
        selected: true,
        origin: "EXISTING",
        merchantId: "00000900",
        fields: { companyId: "0097" },
      },
    ],
    branches: [
      {
        ref: "BR-E1",
        commerceRef: "COM-E",
        selected: true,
        fields: { companyId: "0097", camera: "ENT", branchName: "Existente" },
      },
    ],
    keys: [
      {
        ref: "KEY-E1",
        commerceRef: "COM-E",
        selected: true,
        mode: "VERIFY_EXISTING",
        keyType: "MERCHANTID",
        keyValue: "",
      },
      {
        ref: "KEY-E2",
        commerceRef: "COM-E",
        selected: true,
        mode: "VERIFY_EXISTING",
        keyType: "ALIAS",
        keyValue: "ALIAS-00000900",
      },
    ],
    qrs: [
      {
        ref: "QR-E1",
        commerceRef: "COM-E",
        keyRef: "KEY-E1",
        selected: true,
        queryAfterCreation: false,
        fields: {
          companyId: "0097",
          camera: "ENT",
          partyType: "COMMERCE",
          qrType: "STATIC",
          amount: "0",
        },
      },
      {
        ref: "QR-E2",
        commerceRef: "COM-E",
        keyRef: "KEY-E2",
        selected: true,
        queryAfterCreation: false,
        fields: {
          companyId: "0097",
          camera: "ENT",
          partyType: "COMMERCE",
          qrType: "STATIC",
          amount: "0",
        },
      },
    ],
    terminals: [],
  });
}

export function build(
  workspace: WorkflowWorkspace,
  flowId: string,
  services: ReturnType<typeof setup>["services"],
  validator: DataValidator,
) {
  return new ExecutionPlanBuilder(validator, new DependencyResolver()).buildWorkflow(
    workspace,
    flow(flowId),
    services,
    RUN_ID,
  );
}

export function run(
  plan: ExecutionPlan,
  rows: ReturnType<typeof build>["rows"],
  services: ReturnType<typeof setup>["services"],
  validator: DataValidator,
  engine: ExecutionEngine,
  signal?: AbortSignal,
) {
  return new RegressionOrchestrator(new RequestMapper(), validator).execute(
    plan,
    rows,
    services,
    engine,
    () => undefined,
    signal,
  );
}

export function stepIds(plan: ExecutionPlan): string[] {
  return plan.steps.map((step) => step.id);
}
