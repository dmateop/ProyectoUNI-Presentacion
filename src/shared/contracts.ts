import { z } from "zod";
import {
  ExecutionProfileSchema,
  ExecutionRowSchema,
  ServiceDefinitionSchema,
  CatalogEntrySchema,
  type ExecutionPlan,
  type ExecutionProfile,
  type ExecutionRow,
  type ExecutionStep,
  type ValidationIssue,
  type ServiceDefinition,
  type CatalogEntry,
  type MappedRequest,
  type RunResult,
} from "../core/domain/models";
import type { JsonOptionDto } from "../core/catalog/JsonOptionProvider";
import type { JournalSummary } from "../core/orchestration/RunJournal";
import type { RegressionHistoryRecord } from "../core/regression/RegressionHistory";
import {
  FlowTemplateSchema,
  type FlowTemplate,
} from "../core/domain/workflow";
import {
  InventorySchema,
  type Inventory,
} from "../core/metadata/ServiceRegistry";
import { KeySchema } from "../core/metadata/Rules";

export const IpcChannels = {
  bootstrap: "app:bootstrap",
  saveRows: "data:save",
  loadRows: "data:load",
  importRows: "data:import",
  saveJson: "data:export-json",
  exportExcel: "results:export-excel",
  loadLatestReport: "results:load-latest",
  prepareRun: "run:prepare",
  executeDemo: "run:demo",
  cancelRun: "run:cancel",
  exportReport: "report:export",
  runEvent: "run:event",
  reloadJson: "json:reload",
  prepareFlow: "flow:prepare",
  runFlow: "flow:run",
  flowJournal: "flow:journal",
  saveFlowWorkspace: "flow:workspace-save",
  openFlowWorkspace: "flow:workspace-open",
  regressionProfiles: "regression:profiles",
  regressionRun: "regression:run",
  regressionPrepare: "regression:prepare",
  regressionApprove: "regression:baseline-approve",
  regressionBaselines: "regression:baselines",
  regressionCompare: "regression:compare",
  regressionHistory: "regression:history",
  regressionExport: "regression:export",
} as const;

export const RegressionRunSchema = z.object({
  profileId: z.string().regex(/^REG-[A-Z0-9-]{2,40}$/),
  variantId: z.string().regex(/^[a-z][a-z0-9-]{2,40}$/).optional(),
  engine: z.enum(["MOCK", "LOOPBACK"]),
  workspace: z.unknown().refine(
    (value) => JSON.stringify(value).length <= 1_000_000,
    "El workspace supera el tamaño local permitido.",
  ),
});

export const RegressionPrepareSchema = z.object({
  profileId: z.string().regex(/^REG-[A-Z0-9-]{2,40}$/),
  variantId: z.string().regex(/^[a-z][a-z0-9-]{2,40}$/).optional(),
  workspace: z.unknown().refine(
    (value) => JSON.stringify(value).length <= 1_000_000,
    "El workspace supera el tamaño local permitido.",
  ),
});

export const RegressionApproveSchema = z.object({
  runId: z.string().uuid(),
  label: z.string().min(1).max(80),
  reason: z.string().min(5).max(200),
});

export const RegressionCompareSchema = z.object({
  runId: z.string().uuid(),
  baselineId: z.string().uuid(),
});

export const RegressionHistoryExportSchema = z.object({
  runId: z.string().uuid(),
});

export interface RegressionRunStart {
  runId?: string;
  valid: boolean;
  issues: ValidationIssue[];
}

export interface RegressionPrepareResponse {
  runId: string;
  valid: boolean;
  steps: ExecutionStep[];
  issues: ValidationIssue[];
}

export interface RegressionBaselineListing {
  baselineId?: string;
  file: string;
  status: "VALID" | "INVALID";
  label?: string;
  reason?: string;
}

export interface RegressionComparisonView {
  status:
    | "NOT_REQUESTED"
    | "NOT_COMPARABLE"
    | "UNCHANGED"
    | "DEVIATION"
    | "INSUFFICIENT_EVIDENCE";
  compatibilityReasons: string[];
  counts: { unchanged: number; deviation: number; insufficient: number };
  findings: {
    logicalKey: string;
    stepId: string;
    operationId: string;
    changeType: "VALUE" | "PRESENCE" | "ASSERTION" | "RELATION" | "SCOPE";
    field: string;
    expected?: string;
    observed?: string;
  }[];
}

export type { RegressionHistoryRecord };

export interface RegressionProfileSummary {
  profileId: string;
  label: string;
  status: "EXECUTABLE" | "PENDING";
  pendingReason?: string;
  workflowTemplateId: string;
  variants: {
    variantId: string;
    kind: "POSITIVE" | "NEGATIVE";
    policies: { operationId: string; assertionPolicyId: string }[];
    mutation?: { fieldId: string; kind: "OMIT_FIELD" };
  }[];
}

const FLOW_WORKSPACE_MAX_BYTES = 1_000_000;

export const FlowPrepareSchema = z.object({
  flowId: z.string().regex(/^FLOW-[A-Z0-9-]{1,40}$/),
  workspace: z.unknown().refine(
    (value) => JSON.stringify(value).length <= FLOW_WORKSPACE_MAX_BYTES,
    "El workspace supera el tamaño local permitido.",
  ),
});

export const FlowRunSchema = z.object({
  runId: z.string().uuid(),
  engine: z.enum(["MOCK", "LOOPBACK"]),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});

export const SaveRowsSchema = z
  .object({
    operationId: KeySchema,
    rows: z.array(ExecutionRowSchema).max(500),
  })
  .refine(
    ({ rows }) => new Set(rows.map((row) => row.id)).size === rows.length,
    "IDs de fila duplicados.",
  );
export const OperationSchema = z.object({ operationId: KeySchema });

export const PrepareRunSchema = z.object({
  selectedIds: z.array(z.string().min(1)).min(1).max(500),
  operationId: z.string().min(1).max(80),
});

export const RunIdSchema = z.object({ runId: z.string().uuid() });
export const ExecuteSchema = RunIdSchema.extend({
  engine: z.enum(["MOCK", "LOOPBACK"]),
});

export const ExecutionStepSchema = z.object({
  id: z.string(),
  rowId: z.string(),
  operationId: z.string(),
  prerequisites: z.array(z.string()),
  status: z.enum([
    "PENDING",
    "RUNNING",
    "PASSED",
    "FAILED",
    "ERROR",
    "BLOCKED",
    "SKIPPED",
    "UNVERIFIED",
    "UNKNOWN",
  ]),
  commerceRef: z.string().optional(),
  assertionPolicyId: z.string().max(80).optional(),
  variantId: z.string().max(60).optional(),
  evaluation: z
    .object({
      aggregate: z.enum(["PASSED", "FAILED", "ERROR", "UNVERIFIED"]),
      results: z
        .array(
          z.object({
            assertionId: z.string().max(80),
            policyId: z.string().max(80),
            stepId: z.string().max(200),
            variantId: z.string().max(60),
            required: z.boolean(),
            level: z.enum(["TECHNICAL", "CONTRACT", "BUSINESS", "INTEGRATION"]),
            outcome: z.enum(["PASSED", "FAILED", "ERROR", "SKIPPED", "NOT_RUN"]),
            reasonCode: z
              .enum(["MISSING_REQUIRED", "NOT_OBSERVED_OPTIONAL", "DUPLICATE_CONFLICT", "SCRIPT_ERROR"])
              .optional(),
  relationshipChecks: z
              .array(
                z.object({
                  relationId: z.string().max(200),
                  outcome: z.enum(["PASSED", "FAILED", "NOT_RUN"]),
                }),
              )
              .max(50)
              .optional(),
  comparisonEvidence: z
              .array(
                z.object({
                  path: z.string().max(160),
                  mode: z.enum([
                    "EXACT",
                    "SYMBOLIC_REFERENCE",
                    "VOLATILE_FORMAT",
                    "SET",
                    "SEQUENCE",
                  ]),
                  required: z.boolean(),
                  state: z.enum(["PRESENT", "MISSING", "INVALID"]),
                  value: z.union([z.string().max(300), z.number(), z.boolean(), z.null()]).optional(),
                  symbol: z.string().max(80).optional(),
                  format: z.string().max(80).optional(),
                }),
              )
              .max(50)
              .optional(),
          }),
        )
        .max(100),
      findings: z.array(z.string().max(300)).max(50),
    })
    .optional(),
  blockedReason: z.string().max(500).optional(),
  operationalEffect: z
    .enum([
      "NOT_EXECUTED",
      "SUCCESS",
      "PARTIAL",
      "REJECTED",
      "ERROR",
      "UNKNOWN",
    ])
    .optional(),
  result: z
    .object({
      rowId: z.string(),
      operationId: z.string(),
      status: z.enum([
        "PASSED",
        "FAILED",
        "ERROR",
        "BLOCKED",
        "SKIPPED",
        "UNVERIFIED",
        "UNKNOWN",
      ]),
      httpStatus: z.number().optional(),
      durationMs: z.number(),
      assertions: z.array(
        z.object({
          name: z.string(),
          passed: z.boolean(),
          message: z.string().optional(),
        }),
      ),
      error: z.string().optional(),
      evidence: z
        .object({
          schemaVersion: z.number().int().positive(),
          runId: z.string().optional(),
          stepId: z.string().optional(),
          invocationId: z.string().uuid(),
          rowId: z.string(),
          operationId: z.string(),
          mode: z.enum(["DEMO", "INTEGRATION_TEST", "CORPORATE_QA"]),
          httpStatus: z.number().optional(),
          statusText: z.string().optional(),
          elapsedMs: z.number().optional(),
          responseHeaders: z.array(
            z.object({ name: z.string(), value: z.string() }),
          ),
          request: z
            .object({
              headers: z.array(
                z.object({ name: z.string(), value: z.string() }),
              ),
              body: z.string().optional(),
            })
            .optional(),
          responseBody: z.object({
            kind: z.enum([
              "json",
              "text",
              "xml",
              "binary",
              "empty",
              "unavailable",
            ]),
            contentType: z.string().optional(),
            byteLength: z.number().int().nonnegative().optional(),
            representation: z.string().optional(),
            redacted: z.boolean(),
            complete: z.boolean(),
            unavailableReason: z.string().optional(),
          }),
        })
        .optional(),
    })
    .optional(),
});

export const ExecutionEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("progress"),
    runId: z.string(),
    completed: z.number(),
    total: z.number(),
    step: ExecutionStepSchema,
  }),
  z.object({
    type: z.literal("finished"),
    result: z.object({
      runId: z.string(),
      mode: z.literal("DEMO"),
      runStatus: z
        .enum(["COMPLETED", "CANCELLED", "INTERRUPTED"])
        .optional(),
      generatedData: z
        .array(
          z.object({
            commerceRef: z.string().optional(),
            stepId: z.string(),
            kind: z.enum([
              "MERCHANT_ID",
              "BRANCH_MERCHANT_ID",
              "KEY_ID",
              "SECURITY_CODE",
            ]),
            value: z.string().max(200),
          }),
        )
        .max(500)
        .optional(),
      executionSource: z.enum(["MOCK", "LOOPBACK"]).optional(),
      executionVersion: z.string().max(80).optional(),
      startedAt: z.string(),
      finishedAt: z.string(),
      steps: z.array(ExecutionStepSchema),
      statusCounts: z.record(
        z.enum([
          "PASSED",
          "FAILED",
          "ERROR",
          "BLOCKED",
          "SKIPPED",
          "UNVERIFIED",
          "UNKNOWN",
        ]),
        z.number(),
      ),
    }),
  }),
  z.object({ type: z.literal("cancelled"), runId: z.string() }),
  z.object({
    type: z.literal("error"),
    runId: z.string(),
    message: z.string(),
  }),
]);

export interface BootstrapData {
  inventory: Inventory;
  resourceErrors: string[];
  services: ServiceDefinition[];
  catalogs: Record<string, CatalogEntry[]>;
  rows: ExecutionRow[];
  profile: ExecutionProfile;
  dataDirectory: string;
  safeStorageAvailable: boolean;
  jsonDirectory?: string;
  jsonDiagnostics?: ReadonlyArray<{
    name: string;
    path: string;
    sha256?: string;
    status: "loaded" | "missing" | "invalid" | "unknown";
    recordCount?: number;
    loadedAt?: string;
    message?: string;
  }>;
  jsonOptions?: {
    entities: readonly JsonOptionDto[];
    companyIds: readonly JsonOptionDto[];
    clients: readonly JsonOptionDto[];
    version: string;
  };
  jsonExecutionBlocked?: string;
  flows: FlowTemplate[];
  flowWorkspaceExample?: unknown;
}

export interface JsonReloadResponse {
  jsonDirectory: string;
  jsonDiagnostics: BootstrapData["jsonDiagnostics"];
  jsonOptions?: BootstrapData["jsonOptions"];
  jsonExecutionBlocked?: string;
}

export interface PrepareRunResponse {
  plan: ExecutionPlan;
  previews: { rowId: string; request: MappedRequest }[];
}

export interface PrepareFlowResponse {
  runId: string;
  digest: string;
  flowId: string;
  steps: ExecutionStep[];
  valid: boolean;
  issues: ValidationIssue[];
  warnings: string[];
}

export type RunEventPayload = z.infer<typeof ExecutionEventSchema>;

export interface DesktopApi {
  getBootstrap(): Promise<BootstrapData>;
  loadRows(operationId: string): Promise<ExecutionRow[]>;
  saveRows(rows: ExecutionRow[], operationId: string): Promise<void>;
  importRows(operationId: string): Promise<ExecutionRow[] | null>;
  exportJson(operationId: string): Promise<void>;
  exportExcel(operationId: string): Promise<void>;
  loadLatestReport(): Promise<RunResult | null>;
  prepareRun(
    selectedIds: string[],
    operationId: string,
  ): Promise<PrepareRunResponse>;
  executeDemo(runId: string, engine: "MOCK" | "LOOPBACK"): Promise<void>;
  prepareFlow(flowId: string, workspace: unknown): Promise<PrepareFlowResponse>;
  runFlow(
    runId: string,
    digest: string,
    engine: "MOCK" | "LOOPBACK",
  ): Promise<void>;
  cancelRun(runId: string): Promise<void>;
  listFlowJournal(): Promise<JournalSummary[]>;
  saveFlowWorkspace(workspace: unknown): Promise<boolean>;
  openFlowWorkspace(): Promise<unknown | null>;
  listRegressionProfiles(): Promise<RegressionProfileSummary[]>;
  runRegression(
    profileId: string,
    workspace: unknown,
    engine: "MOCK" | "LOOPBACK",
    variantId?: string,
  ): Promise<RegressionRunStart>;
  prepareRegression(
    profileId: string,
    workspace: unknown,
    variantId?: string,
  ): Promise<RegressionPrepareResponse>;
  approveRegressionBaseline(runId: string, label: string, reason: string): Promise<{ baselineId: string }>;
  listRegressionBaselines(): Promise<RegressionBaselineListing[]>;
  compareRegressionRun(runId: string, baselineId: string): Promise<RegressionComparisonView>;
  listRegressionHistory(): Promise<RegressionHistoryRecord[]>;
  exportRegressionHistory(runId: string): Promise<void>;
  exportReport(): Promise<void>;
  reloadJson(): Promise<JsonReloadResponse>;
  onRunEvent(
    callback: (event: z.infer<typeof ExecutionEventSchema>) => void,
  ): () => void;
}

export const bootstrapSchema = z.object({
  inventory: InventorySchema,
  resourceErrors: z.array(z.string()),
  services: ServiceDefinitionSchema.array(),
  catalogs: z.record(z.string(), CatalogEntrySchema.array()),
  rows: ExecutionRowSchema.array(),
  profile: ExecutionProfileSchema,
  dataDirectory: z.string(),
  safeStorageAvailable: z.boolean(),
  jsonDirectory: z.string().optional(),
  jsonDiagnostics: z
    .array(
      z.object({
        name: z.string(),
        path: z.string(),
        sha256: z.string().optional(),
        status: z.enum(["loaded", "missing", "invalid", "unknown"]),
        recordCount: z.number().int().nonnegative().optional(),
        loadedAt: z.string().optional(),
        message: z.string().optional(),
      }),
    )
    .optional(),
  jsonOptions: z
    .object({
      entities: z.array(
        z.object({
          value: z.string(),
          label: z.string(),
          sourceFile: z.string(),
          sourceKey: z.string(),
          snapshotVersion: z.string(),
          relationValue: z.string().optional(),
          metadata: z.record(z.string(), z.string()).optional(),
        }),
      ),
      companyIds: z.array(
        z.object({
          value: z.string(),
          label: z.string(),
          sourceFile: z.string(),
          sourceKey: z.string(),
          snapshotVersion: z.string(),
          relationValue: z.string().optional(),
          metadata: z.record(z.string(), z.string()).optional(),
        }),
      ),
      clients: z.array(
        z.object({
          value: z.string(),
          label: z.string(),
          sourceFile: z.string(),
          sourceKey: z.string(),
          snapshotVersion: z.string(),
          relationValue: z.string().optional(),
          metadata: z.record(z.string(), z.string()).optional(),
        }),
      ),
      version: z.string(),
    })
    .optional(),
  jsonExecutionBlocked: z.string().optional(),
  flows: FlowTemplateSchema.array(),
  flowWorkspaceExample: z.unknown().optional(),
});
