import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { RunResult } from "../../src/core/domain/models";
import { toRegressionHistoryRecord } from "../../src/core/regression/RegressionHistory";
import { RegressionHistoryStore } from "../../src/infrastructure/storage/RegressionHistoryStore";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

function coverage() {
  return {
    scope: "SYNTHETIC_FIXTURE" as const,
    planned: 1,
    invoked: 1,
    byStatus: { PASSED: 1 },
    evaluatedPassRate: { numerator: 1, denominator: 1, display: "1/1 (100 %)" },
    approvedOfPlanned: { numerator: 1, denominator: 1, display: "1/1 (100 %)" },
    requiredAssertions: {
      numerator: 1,
      denominator: 1,
      display: "1/1 (100 %)",
    },
    requiredNotRun: 0,
    variants: {
      selected: 1,
      concluded: 1,
      positive: { numerator: 1, denominator: 1, display: "1/1 (100 %)" },
      negative: { numerator: 0, denominator: 0, display: "N/A" },
    },
    services: {
      inScope: 1,
      withSufficientPolicy: 1,
      withEvidence: 1,
      coverage: { numerator: 1, denominator: 1, display: "1/1 (100 %)" },
    },
    note: "fixture",
  };
}

describe("histórico sanitizado de regresión", () => {
  test("persiste lectura atómica sin generatedData, evidence ni valores sensibles", async () => {
    const directory = await mkdtemp(
      path.join(os.tmpdir(), "regression-history-"),
    );
    directories.push(directory);
    const run: RunResult = {
      runId: "00000000-0000-4000-8000-0000000000aa",
      mode: "DEMO",
      runStatus: "COMPLETED",
      executionSource: "MOCK",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "2026-01-01T00:00:01.000Z",
      generatedData: [
        {
          stepId: "COM-A:registerCommerce",
          kind: "MERCHANT_ID",
          value: "SECRET-123",
        },
      ],
      statusCounts: {
        PASSED: 1,
        FAILED: 0,
        ERROR: 0,
        BLOCKED: 0,
        SKIPPED: 0,
        UNVERIFIED: 0,
        UNKNOWN: 0,
      },
      steps: [
        {
          id: "COM-A:registerCommerce",
          rowId: "COM-A:registerCommerce",
          operationId: "registerCommerce",
          prerequisites: [],
          status: "PASSED",
          assertionPolicyId: "DEMO-REGISTER-COMMERCE-POS-V1",
          variantId: "positive-commerce",
          operationalEffect: "SUCCESS",
          result: {
            rowId: "COM-A:registerCommerce",
            operationId: "registerCommerce",
            status: "PASSED",
            durationMs: 1,
            assertions: [
              {
                name: "SAFE",
                passed: true,
                message: "<script>alert(1)</script>",
              },
            ],
            evidence: {
              schemaVersion: 1,
              invocationId: "00000000-0000-4000-8000-0000000000ab",
              rowId: "COM-A:registerCommerce",
              operationId: "registerCommerce",
              mode: "DEMO",
              responseHeaders: [],
              responseBody: {
                kind: "json",
                representation: "SECRET-123",
                redacted: false,
                complete: true,
              },
            },
          },
        },
      ],
    };
    const record = toRegressionHistoryRecord({
      run,
      profileId: "REG-COMMERCE",
      profileVersion: 1,
      variantId: "positive-commerce",
      flowTemplateId: "FLOW-COMMERCE-ONLY",
      coverage: coverage(),
      comparisonPolicyId: "DEMO-COMPARISON-V1",
      resourceFingerprints: {
        assertionManifestSha256: "a".repeat(64),
        assertionScriptSha256: "b".repeat(64),
      },
      planFingerprint: "c".repeat(64),
      entries: [],
    });
    expect(JSON.stringify(record)).not.toContain("SECRET-123");
    expect(JSON.stringify(record)).not.toContain("responseBody");
    expect(record.steps[0].result?.assertions[0].message).toContain("<script>");

    const store = new RegressionHistoryStore(directory);
    await store.save(record);
    const listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.runId).toBe(run.runId);

    const exportPath = path.join(directory, "history.html");
    await store.export(record, exportPath);
    const exported = await readFile(exportPath, "utf8");
    expect(exported).not.toContain("<script>");
    expect(exported).not.toContain("SECRET-123");

    const excelPath = path.join(directory, "history.xlsx");
    await store.export(record, excelPath);
    expect((await stat(excelPath)).size).toBeGreaterThan(0);
  });
});
