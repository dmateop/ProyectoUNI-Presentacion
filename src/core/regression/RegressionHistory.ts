import type { RunResult } from "../domain/models";
import type { CoverageReport } from "./CoverageCalculator";
import type { BaselineEntry } from "./baseline/Baseline";
import { redactText } from "../reporting/Redaction";

type RegressionStep = RunResult["steps"][number];

export interface RegressionHistoryStep {
  id: string;
  rowId: string;
  operationId: string;
  prerequisites: string[];
  status: RunResult["steps"][number]["status"];
  commerceRef?: string;
  assertionPolicyId?: string;
  variantId?: string;
  evaluation?: RunResult["steps"][number]["evaluation"];
  blockedReason?: string;
  operationalEffect?: RunResult["steps"][number]["operationalEffect"];
  result?: {
    status: NonNullable<RegressionStep["result"]>["status"];
    httpStatus?: number;
    durationMs: number;
    assertions: { name: string; passed: boolean; message?: string }[];
    error?: string;
  };
  comparisonEvidence?: RunResult["steps"][number]["comparisonEvidence"];
}

export interface RegressionHistoryRecord {
  schemaVersion: 1;
  runId: string;
  profileId: string;
  profileVersion: number;
  variantId: string;
  flowTemplateId: string;
  runStatus?: RunResult["runStatus"];
  executionSource?: RunResult["executionSource"];
  executionVersion?: string;
  startedAt: string;
  finishedAt: string;
  statusCounts: RunResult["statusCounts"];
  coverage: CoverageReport;
  steps: RegressionHistoryStep[];
  comparisonPolicyId: string;
  resourceFingerprints: {
    assertionManifestSha256: string;
    assertionScriptSha256: string;
    comparisonPolicySha256?: string;
  };
  planFingerprint: string;
  entries: BaselineEntry[];
}

export function toRegressionHistoryRecord(input: {
  run: RunResult;
  profileId: string;
  profileVersion: number;
  variantId: string;
  flowTemplateId: string;
  coverage: CoverageReport;
  comparisonPolicyId: string;
  resourceFingerprints: RegressionHistoryRecord["resourceFingerprints"];
  planFingerprint: string;
  entries: BaselineEntry[];
}): RegressionHistoryRecord {
  return {
    schemaVersion: 1,
    runId: input.run.runId,
    profileId: input.profileId,
    profileVersion: input.profileVersion,
    variantId: input.variantId,
    flowTemplateId: input.flowTemplateId,
    runStatus: input.run.runStatus,
    executionSource: input.run.executionSource,
    executionVersion: input.run.executionVersion,
    startedAt: input.run.startedAt,
    finishedAt: input.run.finishedAt,
    statusCounts: input.run.statusCounts,
    coverage: input.coverage,
    comparisonPolicyId: input.comparisonPolicyId,
    resourceFingerprints: input.resourceFingerprints,
    planFingerprint: input.planFingerprint,
    entries: input.entries,
    steps: input.run.steps.map((step) => ({
      id: step.id,
      rowId: step.rowId,
      operationId: step.operationId,
      prerequisites: [...step.prerequisites],
      status: step.status,
      ...(step.commerceRef ? { commerceRef: step.commerceRef } : {}),
      ...(step.assertionPolicyId
        ? { assertionPolicyId: step.assertionPolicyId }
        : {}),
      ...(step.variantId ? { variantId: step.variantId } : {}),
      ...(step.evaluation
        ? { evaluation: structuredClone(step.evaluation) }
        : {}),
      ...(step.blockedReason
        ? { blockedReason: redactText(step.blockedReason) }
        : {}),
      ...(step.operationalEffect
        ? { operationalEffect: step.operationalEffect }
        : {}),
      ...(step.result
        ? {
            result: {
              status: step.result.status,
              ...(step.result.httpStatus !== undefined
                ? { httpStatus: step.result.httpStatus }
                : {}),
      ...(step.comparisonEvidence
                ? { comparisonEvidence: structuredClone(step.comparisonEvidence) }
                : {}),
              durationMs: step.result.durationMs,
              assertions: step.result.assertions.map((assertion) => ({
                name: redactText(assertion.name),
                passed: assertion.passed,
                ...(assertion.message
                  ? { message: redactText(assertion.message) }
                  : {}),
              })),
              ...(step.result.error
                ? { error: redactText(step.result.error) }
                : {}),
            },
          }
        : {}),
    })),
  };
}
