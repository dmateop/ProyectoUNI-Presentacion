import type { Baseline, BaselineEntry } from "./Baseline";
import type { ComparisonPolicy } from "../schemas";

export type ComparisonStatus =
  | "NOT_REQUESTED"
  | "NOT_COMPARABLE"
  | "UNCHANGED"
  | "DEVIATION"
  | "INSUFFICIENT_EVIDENCE";

export interface CurrentContext {
  mode: "DEMO" | "INTEGRATION_TEST";
  executionSource: "MOCK" | "LOOPBACK";
  profileId: string;
  profileVersion: number;
  variantId: string;
  flowTemplateId: string;
  comparisonPolicyId?: string;
  comparisonPolicy?: ComparisonPolicy;
  executionVersion?: string;
  resourceFingerprints: {
    assertionManifestSha256: string;
    assertionScriptSha256: string;
    comparisonPolicySha256?: string;
  };
  planFingerprint: string;
}

export interface ComparisonFinding {
  logicalKey: string;
  stepId: string;
  operationId: string;
  changeType: "VALUE" | "PRESENCE" | "ASSERTION" | "RELATION" | "SCOPE";
  field: string;
  expected?: string;
  observed?: string;
}

export interface StepComparison {
  logicalKey: string;
  stepId: string;
  status: "UNCHANGED" | "DEVIATION" | "INSUFFICIENT_EVIDENCE";
  reasonCode?: string;
}

export interface ComparisonResult {
  status: ComparisonStatus;
  compatibility: { comparable: boolean; reasons: string[] };
  steps: StepComparison[];
  findings: ComparisonFinding[];
  counts: { unchanged: number; deviation: number; insufficient: number };
}

/** Pasos que no pudieron evaluarse: no son igualdad ni desviación. */
const NOT_EVALUATED = new Set(["UNKNOWN", "BLOCKED", "SKIPPED", "ERROR"]);

/** Comparabilidad previa: modo, origen, perfil, variante, flujo, recursos de prueba y plan lógico. */
export function checkCompatibility(baseline: Baseline, current: CurrentContext): { comparable: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (baseline.mode !== current.mode) reasons.push("Modo distinto.");
  if (baseline.executionSource !== current.executionSource) reasons.push("Origen de ejecución distinto (DEMO no se compara con Newman).");
  if (baseline.profileId !== current.profileId) reasons.push("Perfil distinto.");
  if (baseline.profileVersion !== current.profileVersion) reasons.push("Versión de perfil distinta.");
  if (baseline.variantId !== current.variantId) reasons.push("Variante distinta.");
  if (baseline.comparisonPolicyId !== undefined && baseline.comparisonPolicyId !== current.comparisonPolicyId) {
    reasons.push("Política de comparación distinta.");
  }
  if (baseline.flowTemplateId !== current.flowTemplateId) reasons.push("Plantilla de flujo distinta.");
  if (
    baseline.resourceFingerprints.assertionManifestSha256 !== current.resourceFingerprints.assertionManifestSha256 ||
    baseline.resourceFingerprints.assertionScriptSha256 !== current.resourceFingerprints.assertionScriptSha256 ||
    (baseline.resourceFingerprints.comparisonPolicySha256 !== undefined &&
      baseline.resourceFingerprints.comparisonPolicySha256 !== current.resourceFingerprints.comparisonPolicySha256)
  ) {
    reasons.push("Recursos de prueba o políticas distintos: exige nueva línea base aprobada.");
  }
  if (baseline.planFingerprint !== current.planFingerprint) reasons.push("Plan lógico distinto.");
  return { comparable: reasons.length === 0, reasons };
}

/**
 * Compara una ejecución con una línea base aprobada. Correlaciona por clave lógica
 * (variante + paso del workspace), nunca por identificadores generados.
 */
export function compareToBaseline(
  baseline: Baseline,
  currentEntries: readonly BaselineEntry[],
  current: CurrentContext,
): ComparisonResult {
  const compatibility = checkCompatibility(baseline, current);
  const empty = { unchanged: 0, deviation: 0, insufficient: 0 };
  if (!compatibility.comparable) {
    return { status: "NOT_COMPARABLE", compatibility, steps: [], findings: [], counts: empty };
  }
  const keys = currentEntries.map((entry) => entry.logicalKey);
  if (new Set(keys).size !== keys.length) {
    return {
      status: "NOT_COMPARABLE",
      compatibility: { comparable: false, reasons: ["Claves lógicas duplicadas o ambiguas en la ejecución."] },
      steps: [],
      findings: [],
      counts: empty,
    };
  }
  const currentByKey = new Map(currentEntries.map((entry) => [entry.logicalKey, entry]));
  const baselineKeys = new Set(baseline.entries.map((entry) => entry.logicalKey));
  const steps: StepComparison[] = [];
  const findings: ComparisonFinding[] = [];

  for (const expected of baseline.entries) {
    const observed = currentByKey.get(expected.logicalKey);
    if (!observed) {
      findings.push({ logicalKey: expected.logicalKey, stepId: expected.stepId, operationId: expected.operationId, changeType: "SCOPE", field: "paso", expected: "presente", observed: "ausente" });
      steps.push({
        logicalKey: expected.logicalKey,
        stepId: expected.stepId,
        status:
          baseline.planFingerprint === current.planFingerprint
            ? "INSUFFICIENT_EVIDENCE"
            : "DEVIATION",
        reasonCode: "SCOPE_MISSING",
      });
      continue;
    }
    if (NOT_EVALUATED.has(observed.status)) {
      steps.push({ logicalKey: expected.logicalKey, stepId: expected.stepId, status: "INSUFFICIENT_EVIDENCE", reasonCode: observed.status });
      continue;
    }
    const before = findings.length;
    compareEntry(expected, observed, findings, current.comparisonPolicy);
    steps.push({
      logicalKey: expected.logicalKey,
      stepId: expected.stepId,
      status: findings.length > before ? "DEVIATION" : "UNCHANGED",
    });
  }
  for (const extra of currentEntries) {
    if (baselineKeys.has(extra.logicalKey)) continue;
    findings.push({ logicalKey: extra.logicalKey, stepId: extra.stepId, operationId: extra.operationId, changeType: "SCOPE", field: "paso", expected: "ausente", observed: "presente" });
    steps.push({ logicalKey: extra.logicalKey, stepId: extra.stepId, status: "DEVIATION", reasonCode: "SCOPE_EXTRA" });
  }

  const counts = {
    unchanged: steps.filter((step) => step.status === "UNCHANGED").length,
    deviation: steps.filter((step) => step.status === "DEVIATION").length,
    insufficient: steps.filter((step) => step.status === "INSUFFICIENT_EVIDENCE").length,
  };
  // Una desviación nunca se oculta por evidencia insuficiente; ambas condiciones se cuentan.
  const status: ComparisonStatus =
    counts.deviation > 0 ? "DEVIATION" : counts.insufficient > 0 ? "INSUFFICIENT_EVIDENCE" : "UNCHANGED";
  return { status, compatibility, steps, findings, counts };
}

function compareEntry(
  expected: BaselineEntry,
  observed: BaselineEntry,
  findings: ComparisonFinding[],
  policy?: ComparisonPolicy,
): void {
  const base = { logicalKey: expected.logicalKey, stepId: expected.stepId, operationId: expected.operationId };
  const value = (field: string, a: unknown, b: unknown) => {
    if (a !== b) findings.push({ ...base, changeType: "VALUE", field, expected: String(a ?? "ausente"), observed: String(b ?? "ausente") });
  };
  value("status", expected.status, observed.status);
  value("operationalEffect", expected.operationalEffect, observed.operationalEffect);
  value("assertionPolicyId", expected.assertionPolicyId, observed.assertionPolicyId);
  if ((expected.httpStatus === undefined) !== (observed.httpStatus === undefined)) {
    findings.push({ ...base, changeType: "PRESENCE", field: "httpStatus", expected: String(expected.httpStatus ?? "ausente"), observed: String(observed.httpStatus ?? "ausente") });
  } else {
    value("httpStatus", expected.httpStatus, observed.httpStatus);
  }
  if (policy?.arrayRules.assertions === "SEQUENCE" &&
      (expected.assertions.length !== observed.assertions.length ||
        expected.assertions.some((item, index) => {
          const current = observed.assertions[index];
          return !current || current.assertionId !== item.assertionId || current.outcome !== item.outcome;
        }))) {
    findings.push({ ...base, changeType: "ASSERTION", field: "aserciones", expected: "secuencia equivalente", observed: "secuencia distinta" });
  }
  const observedOutcomes = new Map(observed.assertions.map((item) => [item.assertionId, item.outcome]));
  const expectedIds = new Set(expected.assertions.map((item) => item.assertionId));
  for (const item of expected.assertions) {
    const outcome = observedOutcomes.get(item.assertionId);
    if (outcome === undefined) {
      findings.push({ ...base, changeType: "PRESENCE", field: `aserción ${item.assertionId}`, expected: item.outcome, observed: "ausente" });
    } else if (outcome !== item.outcome) {
      findings.push({ ...base, changeType: "ASSERTION", field: item.assertionId, expected: item.outcome, observed: outcome });
    }
  }
  for (const item of observed.assertions) {
    if (!expectedIds.has(item.assertionId)) {
      findings.push({ ...base, changeType: "PRESENCE", field: `aserción ${item.assertionId}`, expected: "ausente", observed: item.outcome });
    }
    const observedRelations = new Map(
      observed.relationships.map((item) => [item.relationId, item.outcome]),
    );
    for (const item of expected.relationships) {
      const outcome = observedRelations.get(item.relationId);
      if (outcome !== item.outcome) {
        findings.push({
          ...base,
          changeType: "RELATION",
          field: item.relationId,
          expected: item.outcome,
          observed: outcome ?? "ausente",
        });
      }
    }
    for (const item of observed.relationships) {
      if (!expected.relationships.some((expectedItem) => expectedItem.relationId === item.relationId)) {
        findings.push({
          ...base,
          changeType: "RELATION",
          field: item.relationId,
          expected: "ausente",
          observed: item.outcome,
        });
      }
      const observedEvidence = new Map(
        observed.comparisonEvidence.map((item) => [item.path, item]),
      );
      for (const projection of expected.comparisonEvidence) {
        const actual = observedEvidence.get(projection.path);
        if (
          !actual ||
          actual.mode !== projection.mode ||
          actual.state !== projection.state ||
          actual.symbol !== projection.symbol ||
          actual.value !== projection.value ||
          actual.format !== projection.format
        ) {
          findings.push({
            ...base,
            changeType: "VALUE",
            field: projection.path,
            expected: JSON.stringify(projection),
            observed: actual ? JSON.stringify(actual) : "ausente",
          });
        }
      }
    }
  }
  if (policy?.arrayRules.generatedKinds === "SEQUENCE" &&
      expected.generatedKinds.join("|") !== observed.generatedKinds.join("|")) {
    findings.push({ ...base, changeType: "PRESENCE", field: "tipos generados", expected: expected.generatedKinds.join(",") || "ausente", observed: observed.generatedKinds.join(",") || "ausente" });
  }
  const expectedKinds = new Set(expected.generatedKinds);
  const observedKinds = new Set(observed.generatedKinds);
  for (const kind of expected.generatedKinds) {
    if (!observedKinds.has(kind)) findings.push({ ...base, changeType: "PRESENCE", field: `generado ${kind}`, expected: "presente", observed: "ausente" });
  }
  for (const kind of observed.generatedKinds) {
    if (!expectedKinds.has(kind)) findings.push({ ...base, changeType: "PRESENCE", field: `generado ${kind}`, expected: "ausente", observed: "presente" });
  }
}
