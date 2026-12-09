import { describe, expect, test } from "vitest";
import type { ExecutionPlan, RunResult } from "../../src/core/domain/models";
import { ReportGenerator } from "../../src/core/reporting/ReportGenerator";
import { computeCoverage } from "../../src/core/regression/CoverageCalculator";
import type { ComparisonResult } from "../../src/core/regression/baseline/BaselineComparator";
import { regressionCatalog } from "../support/regressionRuns";

const run: RunResult = {
  runId: "00000000-0000-4000-8000-0000000000cc",
  mode: "DEMO",
  runStatus: "COMPLETED",
  executionSource: "LOOPBACK",
  startedAt: "2026-12-08T00:00:00.000Z",
  finishedAt: "2026-12-08T00:00:01.000Z",
  statusCounts: { PASSED: 1, FAILED: 0, ERROR: 0, BLOCKED: 0, SKIPPED: 0, UNVERIFIED: 0, UNKNOWN: 0 },
  steps: [{ id: "COM-A:registerCommerce", rowId: "COM-A:registerCommerce", operationId: "registerCommerce", prerequisites: [], status: "PASSED", operationalEffect: "SUCCESS" }],
};

const plan = { runId: run.runId, selectedRowIds: [], steps: [], valid: true, issues: [] } as ExecutionPlan;

const comparison: ComparisonResult = {
  status: "DEVIATION",
  compatibility: { comparable: true, reasons: [] },
  steps: [],
  findings: [
    {
      logicalKey: "<img src=x onerror=alert(1)>",
      stepId: "COM-A:registerCommerce",
      operationId: "registerCommerce",
      changeType: "ASSERTION",
      field: "COM.REG.CODE",
      expected: "PASSED",
      observed: "FAILED",
    },
  ],
  counts: { unchanged: 0, deviation: 1, insufficient: 0 },
};

describe("informe con sección de regresión", () => {
  test("incluye cobertura y comparación con valores escapados y ámbito sintético", () => {
    const coverage = computeCoverage({ plan, run, variants: [], catalog: regressionCatalog() });
    const generator = new ReportGenerator();
    const report = generator.build(run, { coverage, comparison, baselineLabel: "<b>ref</b>" });
    const html = generator.toHTML(report);
    expect(html).toContain("Regresión (fixture sintética)");
    expect(html).toContain("DEVIATION");
    expect(html).toContain("Tasa de aprobación evaluada");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>ref</b>");
    expect(html).toContain("&lt;img");
    expect(JSON.parse(generator.toJSON(report)).regression.comparison.status).toBe("DEVIATION");
  });

  test("un informe de flujo sin regresión no añade la sección", () => {
    const generator = new ReportGenerator();
    const html = generator.toHTML(generator.build(run));
    expect(html).not.toContain("Regresión (fixture sintética)");
    expect(generator.build(run).regression).toBeUndefined();
  });
});
