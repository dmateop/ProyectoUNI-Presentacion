import { app, BrowserWindow, dialog, ipcMain, utilityProcess } from "electron";
import log from "electron-log/main";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import resourceManifest from "../resources/manifest.json";
import { ServiceRegistry } from "./core/metadata/ServiceRegistry";
import { redactText } from "./core/reporting/Redaction";
import {
  ExecutionRowSchema,
  type ExecutionPlan,
  type ExecutionRow,
  type RunResult,
  type ServiceDefinition,
} from "./core/domain/models";
import { loadPhase2Resources } from "./core/metadata/Phase2Resources";
import { RequestMapper } from "./core/mapping/RequestMapper";
import { ExecutionPlanBuilder } from "./core/orchestration/ExecutionPlanBuilder";
import { DependencyResolver } from "./core/orchestration/DependencyResolver";
import { prepareFlowPlan, prepareRegressionRun } from "./core/orchestration/FlowRun";
import {
  validateRegressionCatalog,
  type RegressionCatalog,
} from "./core/regression/RegressionCatalog";
import {
  buildBaseline,
  fingerprintResource,
  projectRun,
} from "./core/regression/baseline/Baseline";
import { compareToBaseline } from "./core/regression/baseline/BaselineComparator";
import { computeCoverage } from "./core/regression/CoverageCalculator";
import { toRegressionHistoryRecord } from "./core/regression/RegressionHistory";
import { REGRESSION_SCRIPT } from "./core/execution/ApprovedCollection";
import { FileBaselineRepository } from "./infrastructure/storage/BaselineRepository";
import { RegressionHistoryStore } from "./infrastructure/storage/RegressionHistoryStore";
import {
  recoverInterruptedJournals,
  summarize,
} from "./core/orchestration/RunJournal";
import { FileRunJournalStore } from "./infrastructure/storage/RunJournalStore";
import {
  FlowCatalogSchema,
  WORKSPACE_FILE_MAX_BYTES,
  WorkflowWorkspaceSchema,
  parseWorkspaceText,
} from "./core/domain/workflow";
import { DataValidator } from "./core/validation/DataValidator";
import { JsonOptionProvider } from "./core/catalog/JsonOptionProvider";
import { ReportGenerator } from "./core/reporting/ReportGenerator";
import { LocalStorageManager } from "./infrastructure/storage/LocalStorageManager";
import { CredentialManager } from "./infrastructure/security/CredentialManager";
import {
  LocalJsonRepository,
  RequestDataResolver,
  toJsonOptionData,
  type LocalJsonSnapshot,
  type JsonDiagnostics,
} from "./core/data/LocalJsonRepository";
import {
  ExecutionEventSchema,
  FlowPrepareSchema,
  FlowRunSchema,
  IpcChannels,
  PrepareRunSchema,
  RegressionApproveSchema,
  RegressionCompareSchema,
  RegressionHistoryExportSchema,
  RegressionRunSchema,
  RegressionPrepareSchema,
  RunIdSchema,
  ExecuteSchema,
  OperationSchema,
  SaveRowsSchema,
  bootstrapSchema,
  type BootstrapData,
  type JsonReloadResponse,
  type PrepareFlowResponse,
  type RegressionBaselineListing,
  type RegressionComparisonView,
  type RegressionProfileSummary,
  type RegressionRunStart,
  type RegressionPrepareResponse,
} from "./shared/contracts";

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

interface ActiveRun {
  worker: Electron.UtilityProcess;
  plan: ExecutionPlan;
}

let mainWindow: BrowserWindow | undefined;
let storage: LocalStorageManager;
let latestReport: ReturnType<ReportGenerator["build"]> | undefined;
const reportGenerator = new ReportGenerator();
const credentialManager = new CredentialManager();
const plans = new Map<
  string,
  {
    plan: ExecutionPlan;
    rows: ExecutionRow[];
    services: readonly ServiceDefinition[];
    jsonVersion: string;
  }
>();
const activeRuns = new Map<string, ActiveRun>();
const flowPlans = new Map<
  string,
  {
    plan: ExecutionPlan;
    flowId: string;
    workspace: unknown;
    digest: string;
    jsonVersion: string;
  }
>();
interface RememberedRegression {
  run: RunResult;
  profileId: string;
  profileVersion: number;
  variantId: string;
  flowTemplateId: string;
  comparisonPolicyId: string;
  fingerprints: {
    assertionManifestSha256: string;
    assertionScriptSha256: string;
    comparisonPolicySha256?: string;
  };
  coverage: ReturnType<typeof computeCoverage>;
}
const regressionRuns = new Map<string, RememberedRegression>();
let jsonExecutionBlocked: string | undefined;

const profileDirectory = path.join(
  process.env.LOCALAPPDATA || app.getPath("userData"),
  "CommerceRegressionQaTool",
);

function journalDirectory(): string {
  return path.join(profileDirectory, "data", "journal");
}

function resourcesDirectory(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "resources")
    : path.join(app.getAppPath(), "resources");
}

function jsonDirectory(): string {
  const packagedDirectory = path.join(process.resourcesPath, "Json");
  const localDirectory = path.join(profileDirectory, "Json");
  if (app.isPackaged)
    return existsSync(localDirectory) ? localDirectory : packagedDirectory;
  return path.join(app.getAppPath(), "Json");
}

async function getJsonDiagnostics(): Promise<JsonDiagnostics> {
  return new LocalJsonRepository(jsonDirectory()).diagnostics();
}

async function reloadJsonSnapshot(): Promise<{
  diagnostics: JsonDiagnostics;
  snapshot?: LocalJsonSnapshot;
}> {
  const repository = new LocalJsonRepository(jsonDirectory());
  try {
    const snapshot = await repository.load();
    jsonExecutionBlocked = undefined;
    return { diagnostics: await repository.diagnostics(), snapshot };
  } catch (error) {
    jsonExecutionBlocked = redactText(
      error instanceof Error ? error.message : "Fuentes JSON inválidas.",
    );
    return { diagnostics: await repository.diagnostics() };
  }
}

async function requireJsonSnapshot(): Promise<LocalJsonSnapshot> {
  const result = await reloadJsonSnapshot();
  if (!result.snapshot) {
    throw new Error(
      jsonExecutionBlocked ?? "Las fuentes JSON no están disponibles.",
    );
  }
  return result.snapshot;
}

async function loadResource<T>(relativePath: string): Promise<T> {
  const contents = await readFile(
    path.join(resourcesDirectory(), relativePath),
    "utf8",
  );
  const expected = resourceManifest.files.find(
    (entry) => entry.path === relativePath,
  );
  if (
    !expected ||
    createHash("sha256").update(contents).digest("hex") !== expected.sha256
  ) {
    throw new Error(
      `Recurso ${relativePath}: hash no coincide; revisar y regenerar manifiesto.`,
    );
  }
  return JSON.parse(contents) as T;
}

async function getManagers() {
  const [inventory, catalogs, definitions] = await Promise.all([
    loadResource<unknown>("services/inventory.json"),
    loadResource<unknown>("catalogs/phase2.json"),
    loadResource<unknown>("services/phase2.json"),
  ]);
  return loadPhase2Resources(inventory, catalogs, definitions);
}

async function loadOperationRows(operationId: string): Promise<ExecutionRow[]> {
  const { registry } = await getManagers();
  registry.requireDemo(operationId);
  const templates = await loadResource<Record<string, unknown>>(
    "templates/phase2.json",
  );
  return storage.loadRows(
    operationId,
    ExecutionRowSchema.array().parse(templates[operationId]),
  );
}

async function loadFlowTemplates() {
  return FlowCatalogSchema.parse(
    await loadResource<unknown>("profiles/flows.json"),
  ).flows;
}

function baselinesDirectory(): string {
  return path.join(profileDirectory, "data", "baselines");
}

function regressionHistoryDirectory(): string {
  return path.join(profileDirectory, "data", "regression-history");
}

async function loadRegressionCatalog(): Promise<{
  catalog: RegressionCatalog;
  fingerprints: RememberedRegression["fingerprints"];
}> {
  const [{ metadataManager }, flows, manifest, profiles, comparison] =
    await Promise.all([
    getManagers(),
    loadFlowTemplates(),
    loadResource<unknown>("assertions/manifest.json"),
    loadResource<unknown>("profiles/regression.json"),
    loadResource<unknown>("comparison/manifest.json"),
  ]);
  const catalog = validateRegressionCatalog({
    manifest,
    profiles,
    comparison,
    operationIds: [...metadataManager.services].map((service) => service.id),
    flowIds: flows.map((flow) => flow.id),
  });
  return {
    catalog,
    fingerprints: {
      assertionManifestSha256: fingerprintResource(JSON.stringify(manifest)),
      assertionScriptSha256: fingerprintResource(REGRESSION_SCRIPT),
      comparisonPolicySha256: fingerprintResource(JSON.stringify(comparison)),
    },
  };
}

async function resolveExecutionRows(
  rows: readonly ExecutionRow[],
  snapshot: LocalJsonSnapshot,
): Promise<ExecutionRow[]> {
  const usesJson = rows.some(
    (row) =>
      (typeof row.nit === "string" && row.nit.trim().length > 0) ||
      (typeof row.clientRecordId === "string" &&
        row.clientRecordId.trim().length > 0),
  );
  if (!usesJson) return [...rows];
  const resolver = new RequestDataResolver(snapshot);
  return rows.map((row) => {
    if (typeof row.nit !== "string" || row.nit.trim().length === 0) {
      throw new Error(
        `${row.id}: clientRecordId requiere un NIT de entidad explícito.`,
      );
    }
    const resolved = resolver.resolve({
      nit: row.nit,
      clientRecordId:
        typeof row.clientRecordId === "string" ? row.clientRecordId : undefined,
    });
    return {
      ...row,
      clientRecordId: resolved.client.id,
    };
  });
}

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  const actualUrl = event.senderFrame?.url;
  if (!actualUrl) throw new Error("Solicitante IPC no autorizado.");
  const expected = new URL(MAIN_WINDOW_WEBPACK_ENTRY);
  const actual = new URL(actualUrl);
  if (
    actual.origin !== expected.origin ||
    actual.pathname !== expected.pathname
  ) {
    throw new Error("Solicitante IPC no autorizado.");
  }
}

function requireWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error("La ventana principal no está disponible.");
  }
  return mainWindow;
}

function sendRunEvent(event: unknown): void {
  const parsed = ExecutionEventSchema.safeParse(event);
  if (!parsed.success) {
    log.error("Se descartó un mensaje interno inválido.");
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IpcChannels.runEvent, parsed.data);
  }
}

async function getBootstrap(): Promise<BootstrapData> {
  const inventory = new ServiceRegistry(
    await loadResource<unknown>("services/inventory.json"),
  ).inventory;
  try {
    const jsonState = await reloadJsonSnapshot();
    const [
      { registry, catalogManager, metadataManager },
      rows,
      flows,
      flowWorkspaceExample,
    ] = await Promise.all([
      getManagers(),
      loadOperationRows("registerCommerce"),
      loadFlowTemplates(),
      loadResource<unknown>("templates/flow-workspace.json"),
    ]);
    const jsonOptions = jsonState.snapshot
      ? new JsonOptionProvider(toJsonOptionData(jsonState.snapshot)).toDTO()
      : undefined;
    return bootstrapSchema.parse({
      inventory: registry.inventory,
      resourceErrors: [],
      services: [...metadataManager.services],
      catalogs: catalogManager.toJSON() as BootstrapData["catalogs"],
      rows,
      profile: metadataManager.profile,
      dataDirectory: path.join(profileDirectory, "data"),
      safeStorageAvailable: credentialManager.canEncryptInMemory(),
      jsonDirectory: jsonDirectory(),
      jsonDiagnostics: jsonState.diagnostics.files,
      jsonOptions,
      jsonExecutionBlocked,
      flows,
      flowWorkspaceExample,
    });
  } catch (error) {
    const message = redactText(
      error instanceof Error ? error.message : "Recursos inválidos.",
    );
    log.error(message);
    return {
      inventory,
      resourceErrors: [message],
      services: [],
      catalogs: {},
      rows: [],
      profile: {
        id: "invalid",
        label: "RECURSOS INVÁLIDOS · ejecución bloqueada",
        mode: "DEMO",
        operations: [],
      },
      dataDirectory: path.join(profileDirectory, "data"),
      safeStorageAvailable: credentialManager.canEncryptInMemory(),
      jsonDirectory: jsonDirectory(),
      jsonDiagnostics: (await getJsonDiagnostics()).files,
      jsonExecutionBlocked,
      flows: [],
    };
  }
}

function launchWorker(
  runId: string,
  plan: ExecutionPlan,
  message: Record<string, unknown>,
  onFinished?: (result: RunResult) => void | Promise<void>,
): void {
  if (activeRuns.size) throw new Error("Ya existe una ejecución activa.");
  const workerPath = app.isPackaged
    ? path.join(process.resourcesPath, "execution-worker.js")
    : path.join(app.getAppPath(), "dist", "main", "workers", "execution-worker.js");
  if (!existsSync(workerPath)) {
    throw new Error("No se encontró el worker compilado. Ejecuta build:worker.");
  }

  const modulesPath = path.join(app.getAppPath(), "node_modules");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  env.NODE_PATH = [modulesPath, env.NODE_PATH].filter(Boolean).join(path.delimiter);
  const worker = utilityProcess.fork(workerPath, [], {
    env,
    serviceName: "Commerce Regression DEMO",
  });
  activeRuns.set(runId, { worker, plan });
  worker.on("message", async (raw: unknown) => {
    const parsed = ExecutionEventSchema.safeParse(raw);
    if (!parsed.success) {
      log.error("Se descartó un mensaje no válido del worker.");
      return;
    }
    if (parsed.data.type === "finished") {
      latestReport = reportGenerator.build(parsed.data.result);
      try {
        await onFinished?.(parsed.data.result);
        await storage.saveReport(latestReport);
        sendRunEvent(parsed.data);
      } catch {
        sendRunEvent({
          type: "error",
          runId,
          message:
            "La simulación terminó, pero no se pudo guardar el reporte local.",
        });
      }
      plans.delete(runId);
      activeRuns.delete(runId);
      return;
    }
    if (parsed.data.type === "cancelled") {
      plans.delete(runId);
      activeRuns.delete(runId);
    }
    sendRunEvent(parsed.data);
  });
  worker.on("error", () => {
    sendRunEvent({
      type: "error",
      runId,
      message: "El proceso de ejecución DEMO terminó con un error.",
    });
    activeRuns.delete(runId);
  });
  worker.on("exit", (code) => {
    if (code !== 0 && activeRuns.has(runId)) {
      sendRunEvent({
        type: "error",
        runId,
        message: "El proceso de ejecución DEMO terminó inesperadamente.",
      });
    }
    activeRuns.delete(runId);
  });
  worker.postMessage(message);
}

function setupIpc(): void {
  ipcMain.handle(IpcChannels.prepareFlow, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const request = FlowPrepareSchema.parse(payload);
    const [{ metadataManager, catalogManager }, flows, snapshot] =
      await Promise.all([
        getManagers(),
        loadFlowTemplates(),
        requireJsonSnapshot(),
      ]);
    const validator = new DataValidator(
      catalogManager,
      metadataManager,
      new JsonOptionProvider(toJsonOptionData(snapshot)),
    );
    const runId = randomUUID();
    const prepared = prepareFlowPlan({
      workspace: request.workspace,
      flowId: request.flowId,
      flows,
      services: [...metadataManager.services],
      validator,
      runId,
    });
    if (flowPlans.size >= 20) flowPlans.delete(flowPlans.keys().next().value as string);
    flowPlans.set(runId, {
      plan: prepared.plan,
      flowId: request.flowId,
      workspace: structuredClone(request.workspace),
      digest: prepared.digest,
      jsonVersion: snapshot.version,
    });
    const response: PrepareFlowResponse = {
      runId,
      digest: prepared.digest,
      flowId: request.flowId,
      steps: prepared.plan.steps,
      valid: prepared.plan.valid,
      issues: prepared.plan.issues,
      warnings: prepared.plan.warnings ?? [],
    };
    return response;
  });

  ipcMain.handle(IpcChannels.runFlow, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { runId, digest, engine } = FlowRunSchema.parse(payload);
    const stored = flowPlans.get(runId);
    if (!stored || stored.digest !== digest) {
      throw new Error("El plan ya no está disponible; prepáralo de nuevo.");
    }
    if (!stored.plan.valid) {
      throw new Error("Corrige los errores de validación antes de ejecutar.");
    }
    launchWorker(runId, stored.plan, {
      type: "flow-run",
      runId,
      engine,
      workspace: stored.workspace,
      flowId: stored.flowId,
      digest,
      jsonDirectory: jsonDirectory(),
      jsonVersion: stored.jsonVersion,
      journalDirectory: journalDirectory(),
    });
    flowPlans.delete(runId);
  });

  ipcMain.handle(IpcChannels.flowJournal, async (event) => {
    assertTrustedSender(event);
    const documents = await new FileRunJournalStore(journalDirectory()).list();
    return documents.map((document) => summarize(document));
  });

  ipcMain.handle(
    IpcChannels.saveFlowWorkspace,
    async (event, payload: unknown) => {
      assertTrustedSender(event);
      const workspace = WorkflowWorkspaceSchema.parse(
        (payload as { workspace?: unknown } | null)?.workspace,
      );
      const serialized = JSON.stringify(workspace, null, 2);
      if (Buffer.byteLength(serialized, "utf8") > WORKSPACE_FILE_MAX_BYTES) {
        throw new Error("El workspace supera el tamaño permitido.");
      }
      const result = await dialog.showSaveDialog(requireWindow(), {
        title: "Guardar workspace de flujo",
        defaultPath: path.join(profileDirectory, "flow-workspace.json"),
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return false;
      await writeFile(result.filePath, serialized, "utf8");
      return true;
    },
  );

  ipcMain.handle(IpcChannels.openFlowWorkspace, async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog(requireWindow(), {
      title: "Abrir workspace de flujo",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const stats = await stat(result.filePaths[0]);
    if (stats.size > WORKSPACE_FILE_MAX_BYTES) {
      throw new Error("El archivo de workspace supera el tamaño permitido.");
    }
    return parseWorkspaceText(await readFile(result.filePaths[0], "utf8"));
  });

  ipcMain.handle(
    IpcChannels.regressionProfiles,
    async (event): Promise<RegressionProfileSummary[]> => {
      assertTrustedSender(event);
      const { catalog } = await loadRegressionCatalog();
      return catalog.profiles.map((profile) => ({
        profileId: profile.profileId,
        label: profile.label,
        status: profile.status,
        ...(profile.pendingReason ? { pendingReason: profile.pendingReason } : {}),
        workflowTemplateId: profile.workflowTemplateId,
        variants: profile.variants.map((variant) => ({
          variantId: variant.variantId,
          kind: variant.kind,
          policies: variant.policies.map((ref) => ({
            operationId: ref.operationId,
            assertionPolicyId: ref.assertionPolicyId,
          })),
          ...(variant.mutation
            ? {
                mutation: {
                  fieldId: variant.mutation.fieldId,
                  kind: variant.mutation.kind,
                },
              }
            : {}),
        })),
      }));
    },
  );

  ipcMain.handle(
    IpcChannels.regressionPrepare,
    async (event, payload: unknown): Promise<RegressionPrepareResponse> => {
      assertTrustedSender(event);
      const request = RegressionPrepareSchema.parse(payload);
      const [{ metadataManager, catalogManager }, flows, snapshot, loaded] =
        await Promise.all([
          getManagers(),
          loadFlowTemplates(),
          requireJsonSnapshot(),
          loadRegressionCatalog(),
        ]);
      const validator = new DataValidator(
        catalogManager,
        metadataManager,
        new JsonOptionProvider(toJsonOptionData(snapshot)),
      );
      const prepared = prepareRegressionRun({
        workspace: request.workspace,
        profileId: request.profileId,
        variantId: request.variantId,
        catalog: loaded.catalog,
        flows,
        services: [...metadataManager.services],
        validator,
        runId: randomUUID(),
      });
      return {
        runId: prepared.prepared.plan.runId,
        valid: prepared.prepared.plan.valid,
        steps: prepared.prepared.plan.steps,
        issues: prepared.prepared.plan.issues,
      };
    },
  );

  ipcMain.handle(
    IpcChannels.regressionRun,
    async (event, payload: unknown): Promise<RegressionRunStart> => {
      assertTrustedSender(event);
      const request = RegressionRunSchema.parse(payload);
      if (activeRuns.size) throw new Error("Ya existe una ejecución activa.");
      const [{ metadataManager, catalogManager }, flows, snapshot, loaded] =
        await Promise.all([
          getManagers(),
          loadFlowTemplates(),
          requireJsonSnapshot(),
          loadRegressionCatalog(),
        ]);
      const { catalog, fingerprints } = loaded;
      const validator = new DataValidator(
        catalogManager,
        metadataManager,
        new JsonOptionProvider(toJsonOptionData(snapshot)),
      );
      const runId = randomUUID();
      const prepared = prepareRegressionRun({
        workspace: request.workspace,
        profileId: request.profileId,
        variantId: request.variantId,
        catalog,
        flows,
        services: [...metadataManager.services],
        validator,
        runId,
      });
      if (!prepared.prepared.plan.valid) {
        return { valid: false, issues: prepared.prepared.plan.issues };
      }
      const profile = catalog.profiles.find(
        (item) => item.profileId === request.profileId,
      );
      if (!profile) throw new Error("Perfil de regresión desconocido.");
      const meta = {
        profileId: profile.profileId,
        profileVersion: profile.version,
        variantId: prepared.variantId,
        flowTemplateId: prepared.flowId,
        comparisonPolicyId: profile.comparisonPolicyId,
      };
      launchWorker(
        runId,
        prepared.prepared.plan,
        {
          type: "regression-run",
          runId,
          profileId: request.profileId,
          engine: request.engine,
          workspace: request.workspace,
          digest: prepared.prepared.digest,
          jsonDirectory: jsonDirectory(),
          jsonVersion: snapshot.version,
          journalDirectory: journalDirectory(),
        },
        async (run) => {
          const coverage = computeCoverage({
            plan: prepared.prepared.plan,
            run,
            variants: [{
              variantId: prepared.variantId,
              kind: profile.variants[0].kind,
              policies: profile.variants[0].policies,
            }],
            catalog,
          });
          const projected = projectRun(run, prepared.variantId);
          await new RegressionHistoryStore(regressionHistoryDirectory()).save(
            toRegressionHistoryRecord({
              run,
              ...meta,
              coverage,
              comparisonPolicyId: meta.comparisonPolicyId,
              resourceFingerprints: fingerprints,
              planFingerprint: projected.planFingerprint,
              entries: projected.entries,
            }),
          );
          latestReport = reportGenerator.build(run, { coverage });
          if (regressionRuns.size >= 10) {
            regressionRuns.delete(regressionRuns.keys().next().value as string);
          }
          regressionRuns.set(runId, {
            run: structuredClone(run),
            ...meta,
            fingerprints,
            coverage,
          });
        },
      );
      return { runId, valid: true, issues: [] };
    },
  );

  ipcMain.handle(
    IpcChannels.regressionApprove,
    async (event, payload: unknown): Promise<{ baselineId: string }> => {
      assertTrustedSender(event);
      const request = RegressionApproveSchema.parse(payload);
      const remembered = regressionRuns.get(request.runId);
      if (!remembered) {
        throw new Error("La ejecución de regresión ya no está disponible.");
      }
      const baseline = buildBaseline({
        run: remembered.run,
        label: request.label,
        approval: { confirmed: true, reason: request.reason },
        profile: {
          profileId: remembered.profileId,
          profileVersion: remembered.profileVersion,
          variantId: remembered.variantId,
          flowTemplateId: remembered.flowTemplateId,
          comparisonPolicyId: remembered.comparisonPolicyId,
        },
        fingerprints: remembered.fingerprints,
      });
      await new FileBaselineRepository(baselinesDirectory()).approve(baseline);
      return { baselineId: baseline.baselineId };
    },
  );

  ipcMain.handle(
    IpcChannels.regressionBaselines,
    async (event): Promise<RegressionBaselineListing[]> => {
      assertTrustedSender(event);
      return new FileBaselineRepository(baselinesDirectory()).list();
    },
  );

  ipcMain.handle(IpcChannels.regressionHistory, async (event) => {
    assertTrustedSender(event);
    return new RegressionHistoryStore(regressionHistoryDirectory()).list();
  });

  ipcMain.handle(
    IpcChannels.regressionExport,
    async (event, payload: unknown): Promise<void> => {
      assertTrustedSender(event);
      const { runId } = RegressionHistoryExportSchema.parse(payload);
      const store = new RegressionHistoryStore(regressionHistoryDirectory());
      const record = await store.read(runId);
      const result = await dialog.showSaveDialog(requireWindow(), {
        title: "Exportar histórico de regresión",
        defaultPath: path.join(profileDirectory, `${record.profileId}-${record.runId}.html`),
        filters: [
          { name: "HTML", extensions: ["html"] },
          { name: "JSON", extensions: ["json"] },
          { name: "Excel", extensions: ["xlsx"] },
        ],
      });
      if (result.canceled || !result.filePath) return;
      await store.export(record, result.filePath);
    },
  );

  ipcMain.handle(
    IpcChannels.regressionCompare,
    async (event, payload: unknown): Promise<RegressionComparisonView> => {
      assertTrustedSender(event);
      const request = RegressionCompareSchema.parse(payload);
      const remembered = regressionRuns.get(request.runId);
      const historical = remembered
        ? undefined
        : await new RegressionHistoryStore(regressionHistoryDirectory()).read(
            request.runId,
          );
      if (!remembered && !historical) {
        throw new Error("La ejecución histórica ya no está disponible.");
      }
      const baseline = await new FileBaselineRepository(
        baselinesDirectory(),
      ).read(request.baselineId);
      const { catalog } = await loadRegressionCatalog();
      const view = (result: ReturnType<typeof compareToBaseline>): RegressionComparisonView => ({
        status: result.status,
        compatibilityReasons: result.compatibility.reasons,
        counts: result.counts,
        findings: result.findings,
      });
      if (remembered) {
        const projected = projectRun(remembered.run, remembered.variantId);
        const result = compareToBaseline(baseline, projected.entries, {
            mode: "DEMO" as const,
            executionSource: remembered.run.executionSource as
              | "MOCK"
              | "LOOPBACK",
            profileId: remembered.profileId,
            profileVersion: remembered.profileVersion,
            variantId: remembered.variantId,
            flowTemplateId: remembered.flowTemplateId,
            comparisonPolicyId: remembered.comparisonPolicyId,
            comparisonPolicy: catalog.comparison.policies.find(
              (policy) =>
                policy.comparisonPolicyId === remembered.comparisonPolicyId,
            ),
            executionVersion: remembered.run.executionVersion,
            resourceFingerprints: remembered.fingerprints,
            planFingerprint: projected.planFingerprint,
          });
        return view(result);
      }
      if (!historical) throw new Error("La ejecución histórica ya no está disponible.");
      const result = compareToBaseline(baseline, historical.entries, {
        mode: "DEMO",
        executionSource: historical.executionSource as "MOCK" | "LOOPBACK",
        profileId: historical.profileId,
        profileVersion: historical.profileVersion,
        variantId: historical.variantId,
        flowTemplateId: historical.flowTemplateId,
        comparisonPolicyId: historical.comparisonPolicyId,
        comparisonPolicy: catalog.comparison.policies.find(
          (policy) => policy.comparisonPolicyId === historical.comparisonPolicyId,
        ),
        executionVersion: historical.executionVersion,
        resourceFingerprints: historical.resourceFingerprints,
        planFingerprint: historical.planFingerprint,
      });
      return view(result);
    },
  );

  ipcMain.handle(IpcChannels.loadRows, async (event, payload: unknown) => {
    assertTrustedSender(event);
    return loadOperationRows(OperationSchema.parse(payload).operationId);
  });
  ipcMain.handle(IpcChannels.bootstrap, async (event) => {
    assertTrustedSender(event);
    return getBootstrap();
  });

  ipcMain.handle(IpcChannels.saveRows, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const parsed = SaveRowsSchema.parse(payload);
    const { registry, metadataManager, catalogManager } = await getManagers();
    registry.requireDemo(parsed.operationId);
    const fields = metadataManager.getFields(parsed.operationId);
    const rows = storage.normalizeRows(parsed.rows, fields);
    if (JSON.stringify(parsed.rows).length > 1_000_000) {
      throw new Error("El lote supera el tamaño local permitido.");
    }
    const snapshot = await requireJsonSnapshot();
    const allIssues = rows.flatMap((row) =>
      new DataValidator(
        catalogManager,
        metadataManager,
        new JsonOptionProvider(toJsonOptionData(snapshot)),
      ).validateRow(row, metadataManager.getService(parsed.operationId)),
    );
    if (allIssues.length)
      throw new Error(allIssues[0]?.message ?? "Fila inválida.");
    await storage.saveRows(rows, parsed.operationId);
  });

  ipcMain.handle(IpcChannels.importRows, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { operationId } = OperationSchema.parse(payload);
    const { registry, metadataManager, catalogManager } = await getManagers();
    registry.requireDemo(operationId);
    const result = await dialog.showOpenDialog(requireWindow(), {
      title: "Importar datos sintéticos",
      properties: ["openFile"],
      filters: [
        { name: "CSV, Excel o JSON", extensions: ["csv", "xlsx", "json"] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const rows = await storage.importRows(
      result.filePaths[0],
      metadataManager.getFields(operationId),
    );
    const snapshot = await requireJsonSnapshot();
    const validator = new DataValidator(
      catalogManager,
      metadataManager,
      new JsonOptionProvider(toJsonOptionData(snapshot)),
    );
    const issues = rows.flatMap((row) =>
      validator.validateRow(row, metadataManager.getService(operationId)),
    );
    if (issues.length) throw new Error(issues[0].message);
    return rows;
  });

  ipcMain.handle(IpcChannels.saveJson, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { operationId } = OperationSchema.parse(payload);
    const rows = await loadOperationRows(operationId);
    const result = await dialog.showSaveDialog(requireWindow(), {
      title: "Exportar datos a JSON",
      defaultPath: path.join(profileDirectory, "commerce-data.json"),
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePath) return;
    const { writeFile } = await import("node:fs/promises");
    await writeFile(result.filePath, JSON.stringify(rows, null, 2), "utf8");
  });

  ipcMain.handle(IpcChannels.exportExcel, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { operationId } = OperationSchema.parse(payload);
    const savedRows = await loadOperationRows(operationId);
    const result = await dialog.showSaveDialog(requireWindow(), {
      title: "Exportar resultados tabulares",
      defaultPath: path.join(profileDirectory, "commerce-results.xlsx"),
      filters: [{ name: "Excel", extensions: ["xlsx"] }],
    });

    if (result.canceled || !result.filePath) return;
    const rows = latestReport
      ? latestReport.run.steps.map((step) => ({
          id: step.rowId,
          operation: step.operationId,
          status: step.status,
          httpStatus: step.result?.httpStatus ?? "",
          durationMs: step.result?.durationMs ?? "",
          assertions: step.result?.assertions.length ?? 0,
          error: step.result?.error ?? "",
        }))
      : savedRows;
    await storage.exportRowsExcel(rows as ExecutionRow[], result.filePath);
  });

  ipcMain.handle(IpcChannels.loadLatestReport, async (event) => {
    assertTrustedSender(event);
    return storage.loadLatestReport();
  });

  ipcMain.handle(IpcChannels.prepareRun, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const request = PrepareRunSchema.parse(payload);
    const [{ registry, catalogManager, metadataManager }, loadedRows, snapshot] =
      await Promise.all([
        getManagers(),
        loadOperationRows(request.operationId),
        requireJsonSnapshot(),
      ]);
    const rows = await resolveExecutionRows(loadedRows, snapshot);
    registry.requireDemo(request.operationId);
    if (!metadataManager.profile.operations.includes(request.operationId)) {
      throw new Error("La operación no está habilitada en el perfil DEMO.");
    }
    const validator = new DataValidator(
      catalogManager,
      metadataManager,
      new JsonOptionProvider(toJsonOptionData(snapshot)),
    );
    const builder = new ExecutionPlanBuilder(
      validator,
      new DependencyResolver(),
    );
    const plan = builder.build(
      rows,
      request.selectedIds,
      [request.operationId],
      [metadataManager.getService(request.operationId)],
    );
    if (plans.size >= 20) plans.delete(plans.keys().next().value as string);
    const selected = rows.filter((row) => plan.selectedRowIds.includes(row.id));
    const services = [metadataManager.getService(request.operationId)];
    plans.set(plan.runId, {
      plan,
      rows: structuredClone(selected),
      services,
      jsonVersion: snapshot.version,
    });
    const previews = plan.valid
      ? selected.map((row) => ({
          rowId: row.id,
          request: new RequestMapper().preview(services[0].fields, row),
        }))
      : [];
    return { plan, previews };
  });

  ipcMain.handle(
    IpcChannels.reloadJson,
    async (event): Promise<JsonReloadResponse> => {
      assertTrustedSender(event);
      const state = await reloadJsonSnapshot();
      return {
        jsonDirectory: jsonDirectory(),
        jsonDiagnostics: state.diagnostics.files,
        jsonOptions: state.snapshot
          ? new JsonOptionProvider(toJsonOptionData(state.snapshot)).toDTO()
          : undefined,
        jsonExecutionBlocked,
      };
    },
  );

  ipcMain.handle(IpcChannels.executeDemo, async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { runId, engine } = ExecuteSchema.parse(payload);
    const prepared = plans.get(runId);
    if (!prepared)
      throw new Error("El plan ya no está disponible; prepáralo de nuevo.");
    const { plan, rows, services, jsonVersion } = prepared;
    if (activeRuns.size) throw new Error("Ya existe una ejecución activa.");
    if (!plan.valid)
      throw new Error("Corrige los errores de validación antes de ejecutar.");
    launchWorker(runId, plan, {
      type: "run",
      engine,
      plan,
      rows,
      services,
      jsonDirectory: jsonDirectory(),
      jsonVersion,
    });
    plans.delete(runId);
  });

  ipcMain.handle(IpcChannels.cancelRun, (event, payload: unknown) => {
    assertTrustedSender(event);
    const { runId } = RunIdSchema.parse(payload);
    const active = activeRuns.get(runId);
    if (active) active.worker.postMessage({ type: "cancel", runId });
  });

  ipcMain.handle(IpcChannels.exportReport, async (event) => {
    assertTrustedSender(event);
    if (!latestReport)
      throw new Error("Todavía no hay un reporte de ejecución.");
    const result = await dialog.showSaveDialog(requireWindow(), {
      title: "Exportar reporte local",
      defaultPath: path.join(
        profileDirectory,
        `${latestReport.run.runId}.html`,
      ),
      filters: [
        { name: "HTML", extensions: ["html"] },
        { name: "JSON", extensions: ["json"] },
      ],
    });
    if (result.canceled || !result.filePath) return;
    await storage.exportReport(latestReport, result.filePath);
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== MAIN_WINDOW_WEBPACK_ENTRY) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, url) => {
    if (url !== MAIN_WINDOW_WEBPACK_ENTRY) event.preventDefault();
  });
  window.once("ready-to-show", () => window.show());
  void window.loadURL(MAIN_WINDOW_WEBPACK_ENTRY).catch(() => {
    dialog.showErrorBox(
      "No se pudo abrir la aplicación",
      "Falló la carga de la interfaz local.",
    );
    app.quit();
  });
  return window;
}

app.on("ready", async () => {
  try {
    await mkdir(path.join(profileDirectory, "logs"), { recursive: true });
    storage = new LocalStorageManager(
      profileDirectory,
      path.join(resourcesDirectory(), "templates", "demo-rows.json"),
    );
    await storage.initialize();
    try {
      const recovered = await recoverInterruptedJournals(
        new FileRunJournalStore(journalDirectory()),
      );
      if (recovered.length > 0) {
        log.warn(
          `Runs de flujo interrumpidos al cerrar la aplicación: ${recovered.length}. No se reanudan automáticamente.`,
        );
      }
    } catch {
      log.error("No se pudo revisar el journal de flujos; revise el directorio data/journal.");
    }
    log.transports.file.resolvePathFn = () =>
      path.join(profileDirectory, "logs", "main.log");
    setupIpc();
    mainWindow = createWindow();
  } catch {
    dialog.showErrorBox(
      "No se pudo iniciar",
      "La configuración o los recursos locales no están disponibles.",
    );
    app.quit();
  }
});

app.on("window-all-closed", () => {
  activeRuns.forEach(({ worker }) => worker.kill());
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
});
