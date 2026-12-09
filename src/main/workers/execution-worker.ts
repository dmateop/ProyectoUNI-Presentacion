import { z } from "zod";
import {
  ExecutionRowSchema,
  ServiceDefinitionSchema,
} from "../../core/domain/models";
import { MockExecutor } from "../../core/execution/MockExecutor";
import { RegressionOrchestrator } from "../../core/orchestration/RegressionOrchestrator";
import { startLoopbackFixture } from "../../core/execution/LoopbackFixture";
import { loadPhase2Resources } from "../../core/metadata/Phase2Resources";
import { DataValidator } from "../../core/validation/DataValidator";
import {
  LocalJsonRepository,
  toJsonOptionData,
} from "../../core/data/LocalJsonRepository";
import { JsonOptionProvider } from "../../core/catalog/JsonOptionProvider";
import { FlowCatalogSchema } from "../../core/domain/workflow";
import {
  prepareFlowPlan,
  prepareRegressionRun,
  runFlowPlan,
} from "../../core/orchestration/FlowRun";
import { validateRegressionCatalog } from "../../core/regression/RegressionCatalog";
import assertionManifest from "../../../resources/assertions/manifest.json";
import regressionProfiles from "../../../resources/profiles/regression.json";
import comparisonManifest from "../../../resources/comparison/manifest.json";
import { RunJournal } from "../../core/orchestration/RunJournal";
import {
  AuthSessionManager,
  SyntheticAuthConfigSchema,
} from "../../core/execution/AuthSession";
import syntheticAuth from "../../../resources/auth/synthetic-auth.json";
import { FileRunJournalStore } from "../../infrastructure/storage/RunJournalStore";
import inventory from "../../../resources/services/inventory.json";
import catalogs from "../../../resources/catalogs/phase2.json";
import definitions from "../../../resources/services/phase2.json";
import flowCatalog from "../../../resources/profiles/flows.json";
export { NewmanExecutor } from "../../core/execution/NewmanExecutor";

const StepSchema = z.object({
  id: z.string(),
  rowId: z.string(),
  operationId: z.string(),
  prerequisites: z.array(z.string()),
  status: z.literal("PENDING"),
});
const PlanSchema = z.object({
  runId: z.string().uuid(),
  selectedRowIds: z.array(z.string()),
  steps: z.array(StepSchema),
  valid: z.literal(true),
  issues: z.array(
    z.object({
      rowId: z.string(),
      field: z.string().optional(),
      message: z.string(),
    }),
  ),
});
const WorkerCommandSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("run"),
    engine: z.enum(["MOCK", "LOOPBACK"]),
    plan: PlanSchema,
    rows: ExecutionRowSchema.array(),
    services: ServiceDefinitionSchema.array(),
    jsonDirectory: z.string(),
    jsonVersion: z.string().min(1),
  }),
  z.object({
    type: z.literal("flow-run"),
    runId: z.string().uuid(),
    engine: z.enum(["MOCK", "LOOPBACK"]),
    workspace: z.unknown(),
    flowId: z.string().min(1).max(60),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    jsonDirectory: z.string(),
    jsonVersion: z.string().min(1),
    journalDirectory: z.string().min(1),
  }),
  z.object({
    type: z.literal("regression-run"),
    runId: z.string().uuid(),
    profileId: z.string().min(1).max(60),
    variantId: z.string().min(1).max(60).optional(),
    engine: z.enum(["MOCK", "LOOPBACK"]),
    workspace: z.unknown(),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    jsonDirectory: z.string(),
    jsonVersion: z.string().min(1),
    journalDirectory: z.string().min(1),
  }),
  z.object({ type: z.literal("cancel"), runId: z.string().uuid() }),
]);

let activeRunId: string | undefined;
let activeController: AbortController | undefined;

process.parentPort.on("message", (messageEvent) => {
  const parsed = WorkerCommandSchema.safeParse(messageEvent.data);
  if (!parsed.success)
    throw new Error("Mensaje interno de ejecución inválido.");
  const command = parsed.data;
  if (command.type === "cancel") {
    if (command.runId === activeRunId) activeController?.abort();
    return;
  }
  if (activeRunId) return;
  if (command.type === "flow-run") {
    activeRunId = command.runId;
    activeController = new AbortController();
    void runFlowCommand(command, activeController.signal);
    return;
  }
  if (command.type === "regression-run") {
    activeRunId = command.runId;
    activeController = new AbortController();
    void runRegressionCommand(command, activeController.signal);
    return;
  }
  activeRunId = command.plan.runId;
  activeController = new AbortController();
  void runDemo(
    command.plan,
    command.rows,
    command.services,
    activeController.signal,
    command.engine,
    command.jsonDirectory,
    command.jsonVersion,
  );
});

async function runDemo(
  plan: z.infer<typeof PlanSchema>,
  rows: z.infer<typeof ExecutionRowSchema>[],
  services: z.infer<typeof ServiceDefinitionSchema>[],
  signal: AbortSignal,
  engine: "MOCK" | "LOOPBACK",
  jsonDirectory: string,
  commandJsonVersion: string,
): Promise<void> {
  let fixture: Awaited<ReturnType<typeof startLoopbackFixture>> | undefined;
  try {
    const { registry, catalogManager, metadataManager } = loadPhase2Resources(
      inventory,
      catalogs,
      definitions,
    );
    if (services.length !== 1) throw new Error("Una operación por ejecución.");
    const snapshot = await new LocalJsonRepository(jsonDirectory).load();
    if (snapshot.version !== commandJsonVersion) {
      throw new Error("Las fuentes JSON cambiaron; prepare nuevamente el lote.");
    }
    const service = metadataManager.getService(services[0].id);
    registry.requireDemo(service.id);
    if (
      plan.steps.length !== rows.length ||
      new Set(rows.map((row) => row.id)).size !== rows.length ||
      new Set(plan.steps.map((step) => step.rowId)).size !== rows.length ||
      plan.selectedRowIds.length !== rows.length ||
      rows.some((row) => !plan.selectedRowIds.includes(row.id)) ||
      plan.steps.some(
        (step) =>
          step.operationId !== service.id ||
          step.prerequisites.length ||
          step.id !== `${step.rowId}:${service.id}` ||
          !rows.some((row) => row.id === step.rowId),
      ) ||
      new DataValidator(
        catalogManager,
        metadataManager,
        new JsonOptionProvider(toJsonOptionData(snapshot)),
      ).validatePlan(rows, [service]).length
    ) {
      throw new Error("Lote interno inválido.");
    }
    if (engine === "LOOPBACK") fixture = await startLoopbackFixture(service.id);
    await new RegressionOrchestrator().execute(
      plan,
      rows,
      [service],
      fixture?.engine ?? new MockExecutor(70),
      (event) =>
        process.parentPort.postMessage(
          event.type === "finished"
            ? { ...event, result: { ...event.result, executionSource: engine } }
            : event,
        ),
      signal,
    );
  } catch {
    process.parentPort.postMessage({
      type: "error",
      runId: plan.runId,
      message: "La simulación DEMO no pudo completarse.",
    });
  } finally {
    await fixture?.close();
  }
  setTimeout(() => process.exit(0), 100);
}

type FlowRunCommand = Extract<
  z.infer<typeof WorkerCommandSchema>,
  { type: "flow-run" }
>;

async function runFlowCommand(
  command: FlowRunCommand,
  signal: AbortSignal,
): Promise<void> {
  try {
    const { metadataManager, catalogManager } = loadPhase2Resources(
      inventory,
      catalogs,
      definitions,
    );
    const snapshot = await new LocalJsonRepository(command.jsonDirectory).load();
    if (snapshot.version !== command.jsonVersion) {
      throw new Error("Las fuentes JSON cambiaron; prepare nuevamente el flujo.");
    }
    const services = [...metadataManager.services];
    const validator = new DataValidator(
      catalogManager,
      metadataManager,
      new JsonOptionProvider(toJsonOptionData(snapshot)),
    );
    const prepared = prepareFlowPlan({
      workspace: command.workspace,
      flowId: command.flowId,
      flows: FlowCatalogSchema.parse(flowCatalog).flows,
      services,
      validator,
      runId: command.runId,
    });
    const journal = new RunJournal(
      new FileRunJournalStore(command.journalDirectory),
      {
        runId: command.runId,
        flowId: command.flowId,
        digest: command.digest,
        engine: command.engine,
      },
    );
    const auth = new AuthSessionManager(
      SyntheticAuthConfigSchema.parse(syntheticAuth),
      prepared.plan.environmentId ?? "DEMO",
    );
    await runFlowPlan({
      prepared,
      services,
      validator,
      engine: command.engine,
      digest: command.digest,
      journal,
      auth,
      onEvent: (event) => process.parentPort.postMessage(event),
      signal,
    });
  } catch {
    process.parentPort.postMessage({
      type: "error",
      runId: command.runId,
      message: "La simulación de flujo no pudo completarse.",
    });
  }
  setTimeout(() => process.exit(0), 100);
}

type RegressionRunCommand = Extract<
  z.infer<typeof WorkerCommandSchema>,
  { type: "regression-run" }
>;

async function runRegressionCommand(
  command: RegressionRunCommand,
  signal: AbortSignal,
): Promise<void> {
  try {
    const { metadataManager, catalogManager } = loadPhase2Resources(
      inventory,
      catalogs,
      definitions,
    );
    const snapshot = await new LocalJsonRepository(command.jsonDirectory).load();
    if (snapshot.version !== command.jsonVersion) {
      throw new Error("Las fuentes JSON cambiaron; prepare nuevamente la regresión.");
    }
    const services = [...metadataManager.services];
    const flows = FlowCatalogSchema.parse(flowCatalog).flows;
    const catalog = validateRegressionCatalog({
      manifest: assertionManifest,
      profiles: regressionProfiles,
      comparison: comparisonManifest,
      operationIds: services.map((service) => service.id),
      flowIds: flows.map((flow) => flow.id),
    });
    const validator = new DataValidator(
      catalogManager,
      metadataManager,
      new JsonOptionProvider(toJsonOptionData(snapshot)),
    );
    const prepared = prepareRegressionRun({
      workspace: command.workspace,
      profileId: command.profileId,
      variantId: command.variantId,
      catalog,
      flows,
      services,
      validator,
      runId: command.runId,
    });
    if (prepared.prepared.digest !== command.digest) {
      throw new Error("El plan de regresión cambió desde su preparación.");
    }
    const journal = new RunJournal(
      new FileRunJournalStore(command.journalDirectory),
      {
        runId: command.runId,
        flowId: prepared.flowId,
        digest: command.digest,
        engine: command.engine,
      },
    );
    const auth = new AuthSessionManager(
      SyntheticAuthConfigSchema.parse(syntheticAuth),
      prepared.prepared.plan.environmentId ?? "DEMO",
    );
    await runFlowPlan({
      prepared: prepared.prepared,
      services,
      validator,
      engine: command.engine,
      digest: command.digest,
      journal,
      auth,
      regression: prepared.runtime,
      executionVersion: "fixture-v1",
      onEvent: (event) => process.parentPort.postMessage(event),
      signal,
    });
  } catch {
    process.parentPort.postMessage({
      type: "error",
      runId: command.runId,
      message: "La regresión DEMO no pudo completarse.",
    });
  }
  setTimeout(() => process.exit(0), 100);
}
