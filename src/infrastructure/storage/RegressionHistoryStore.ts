import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import ExcelJS from "exceljs";
import {
  type RegressionHistoryRecord,
  type RegressionHistoryStep,
} from "../../core/regression/RegressionHistory";
import { BaselineEntrySchema } from "../../core/regression/baseline/Baseline";

const HISTORY_FILE = /^[0-9a-f-]{36}\.json$/;
const EvaluationSchema = z.object({
  aggregate: z.enum(["PASSED", "FAILED", "ERROR", "UNVERIFIED"]),
  results: z.array(
    z.object({
      assertionId: z.string(),
      policyId: z.string(),
      stepId: z.string(),
      variantId: z.string(),
      required: z.boolean(),
      level: z.enum(["TECHNICAL", "CONTRACT", "BUSINESS", "INTEGRATION"]),
      outcome: z.enum(["PASSED", "FAILED", "ERROR", "SKIPPED", "NOT_RUN"]),
      reasonCode: z
        .enum([
          "MISSING_REQUIRED",
          "NOT_OBSERVED_OPTIONAL",
          "DUPLICATE_CONFLICT",
          "SCRIPT_ERROR",
        ])
        .optional(),
    }),
  ),
  findings: z.array(z.string()),
});
const HistoryStepSchema = z.object({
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
    "CANCELLED",
  ]),
  commerceRef: z.string().optional(),
  assertionPolicyId: z.string().optional(),
  variantId: z.string().optional(),
  evaluation: EvaluationSchema.optional(),
  blockedReason: z.string().optional(),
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
    })
    .optional(),
  comparisonEvidence: z.array(
    z.object({
      path: z.string(),
      mode: z.enum([
        "EXACT",
        "SYMBOLIC_REFERENCE",
        "VOLATILE_FORMAT",
        "SET",
        "SEQUENCE",
      ]),
      required: z.boolean(),
      state: z.enum(["PRESENT", "MISSING", "INVALID"]),
      value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
      symbol: z.string().optional(),
      format: z.string().optional(),
    }),
  ).optional(),
}) satisfies z.ZodType<RegressionHistoryStep>;
const HistorySchema = z.object({
  schemaVersion: z.literal(1),
  runId: z.string().uuid(),
  profileId: z.string(),
  profileVersion: z.number().int().positive(),
  variantId: z.string(),
  flowTemplateId: z.string(),
  runStatus: z.enum(["COMPLETED", "CANCELLED", "INTERRUPTED"]).optional(),
  executionSource: z.enum(["MOCK", "LOOPBACK"]).optional(),
  executionVersion: z.string().optional(),
  startedAt: z.string(),
  finishedAt: z.string(),
  statusCounts: z.record(z.string(), z.number().int().nonnegative()),
  coverage: z.object({
    scope: z.literal("SYNTHETIC_FIXTURE"),
    planned: z.number().int().nonnegative(),
    invoked: z.number().int().nonnegative(),
    byStatus: z.record(z.string(), z.number().int().nonnegative()),
    evaluatedPassRate: z.object({
      numerator: z.number(),
      denominator: z.number(),
      display: z.string(),
    }),
    approvedOfPlanned: z.object({
      numerator: z.number(),
      denominator: z.number(),
      display: z.string(),
    }),
    requiredAssertions: z.object({
      numerator: z.number(),
      denominator: z.number(),
      display: z.string(),
    }),
    requiredNotRun: z.number().int().nonnegative(),
    variants: z.object({
      selected: z.number().int().nonnegative(),
      concluded: z.number().int().nonnegative(),
      positive: z.object({
        numerator: z.number(),
        denominator: z.number(),
        display: z.string(),
      }),
      negative: z.object({
        numerator: z.number(),
        denominator: z.number(),
        display: z.string(),
      }),
    }),
    services: z.object({
      inScope: z.number().int().nonnegative(),
      withSufficientPolicy: z.number().int().nonnegative(),
      withEvidence: z.number().int().nonnegative(),
      coverage: z.object({
        numerator: z.number(),
        denominator: z.number(),
        display: z.string(),
      }),
    }),
    note: z.string(),
  }),
  steps: z.array(HistoryStepSchema).max(500),
  comparisonPolicyId: z.string().default("LEGACY"),
  resourceFingerprints: z.object({
    assertionManifestSha256: z.string().default("0".repeat(64)),
    assertionScriptSha256: z.string().default("0".repeat(64)),
    comparisonPolicySha256: z.string().optional(),
  }).default({
    assertionManifestSha256: "0".repeat(64),
    assertionScriptSha256: "0".repeat(64),
  }),
  planFingerprint: z.string().default(""),
  entries: z.array(BaselineEntrySchema).max(500).default([]),
});

export class RegressionHistoryStore {
  constructor(private readonly directory: string) {}

  async save(record: RegressionHistoryRecord): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const target = this.fileFor(record.runId);
    const temporary = `${target}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(record, null, 2), "utf8");
    await rename(temporary, target);
  }

  async list(): Promise<RegressionHistoryRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if (this.isMissing(error)) return [];
      throw error;
    }
    const files = await Promise.all(
      names
        .filter((name) => HISTORY_FILE.test(name))
        .map(async (name) => ({
          name,
          modified: (await stat(path.join(this.directory, name))).mtimeMs,
        })),
    );
    const records: RegressionHistoryRecord[] = [];
    for (const file of files
      .sort((a, b) => b.modified - a.modified)
      .slice(0, 50)) {
      try {
        records.push(
          HistorySchema.parse(
            JSON.parse(
              await readFile(path.join(this.directory, file.name), "utf8"),
            ),
          ),
        );
      } catch {
        throw new Error(`Registro histórico inválido: ${file.name}.`);
      }
    }
    return records;
  }

  async read(runId: string): Promise<RegressionHistoryRecord> {
    return HistorySchema.parse(
      JSON.parse(await readFile(this.fileFor(runId), "utf8")),
    );
  }

  async export(
    record: RegressionHistoryRecord,
    filePath: string,
  ): Promise<void> {
    if (path.extname(filePath).toLowerCase() === ".xlsx") {
      await this.toExcel(record, filePath);
      return;
    }
    const contents =
      path.extname(filePath).toLowerCase() === ".html"
        ? this.toHtml(record)
        : JSON.stringify(record, null, 2);
    await writeFile(filePath, contents, "utf8");
  }

  private fileFor(runId: string): string {
    if (!/^[0-9a-f-]{36}$/.test(runId)) {
      throw new Error("Identificador de ejecución no válido.");
    }
    return path.join(this.directory, `${runId}.json`);
  }

  private toHtml(record: RegressionHistoryRecord): string {
    const escape = (value: unknown): string =>
      String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
    const rows = record.steps
      .map(
        (step) =>
          `<tr><td>${escape(step.id)}</td><td>${escape(step.operationId)}</td><td>${escape(step.status)}</td><td>${escape(step.evaluation?.aggregate ?? "—")}</td><td>${escape(step.operationalEffect ?? "—")}</td></tr>`,
      )
      .join("");
    return `<!doctype html><html lang="es"><meta charset="utf-8"><title>Histórico de regresión ${escape(record.runId)}</title><style>body{font:15px system-ui;margin:2rem;color:#1b2635}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd3dc;padding:.5rem;text-align:left}th{background:#edf2f7}</style><h1>Histórico de regresión DEMO</h1><p>Run: ${escape(record.runId)} · Perfil: ${escape(record.profileId)} · Estado: ${escape(record.runStatus ?? "UNKNOWN")}</p><p>Cobertura: ${escape(record.coverage.approvedOfPlanned.display)} · Aserciones obligatorias: ${escape(record.coverage.requiredAssertions.display)}</p><table><thead><tr><th>Paso</th><th>Operación</th><th>Estado</th><th>Evaluación</th><th>Efecto</th></tr></thead><tbody>${rows}</tbody></table></html>`;
  }

  private async toExcel(
    record: RegressionHistoryRecord,
    filePath: string,
  ): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const summary = workbook.addWorksheet("Resumen");
    summary.addRows([
      ["Run", record.runId],
      ["Perfil", record.profileId],
      ["Variante", record.variantId],
      ["Motor", record.executionSource ?? ""],
      ["Estado", record.runStatus ?? "UNKNOWN"],
      ["Aprobados / planificados", record.coverage.approvedOfPlanned.display],
      ["Aserciones obligatorias", record.coverage.requiredAssertions.display],
    ]);
    const steps = workbook.addWorksheet("Pasos");
    steps.addRow(["Paso", "Operación", "Estado", "Evaluación", "Efecto"]);
    for (const step of record.steps) {
      steps.addRow([
        this.safeCell(step.id),
        this.safeCell(step.operationId),
        this.safeCell(step.status),
        this.safeCell(step.evaluation?.aggregate ?? ""),
        this.safeCell(step.operationalEffect ?? ""),
      ]);
    }
    const coverage = workbook.addWorksheet("Cobertura");
    coverage.addRows([
      ["Métrica", "Resultado"],
      ["Planificados", record.coverage.planned],
      ["Invocados", record.coverage.invoked],
      ["Aprobación evaluada", record.coverage.evaluatedPassRate.display],
      ["Aprobados / planificados", record.coverage.approvedOfPlanned.display],
      ["Aserciones obligatorias", record.coverage.requiredAssertions.display],
      ["Obligatorias no ejecutadas", record.coverage.requiredNotRun],
    ]);
    await workbook.xlsx.writeFile(filePath);
  }

  private safeCell(value: string): string {
    return /^[=+\-@]/.test(value.trimStart()) ? `'${value}` : value;
  }

  private isMissing(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    );
  }
}
