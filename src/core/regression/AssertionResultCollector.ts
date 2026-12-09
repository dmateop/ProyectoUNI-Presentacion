import type { AssertionCatalogEntry, AssertionPolicy } from "./schemas";
import type { ObservedAssertion } from "./assertionChecks";

export type AssertionOutcome = "PASSED" | "FAILED" | "ERROR" | "SKIPPED" | "NOT_RUN";

export interface RegressionAssertionResult {
  assertionId: string;
  policyId: string;
  stepId: string;
  variantId: string;
  required: boolean;
  level: AssertionCatalogEntry["level"];
  outcome: AssertionOutcome;
  reasonCode?: "MISSING_REQUIRED" | "NOT_OBSERVED_OPTIONAL" | "DUPLICATE_CONFLICT" | "SCRIPT_ERROR";
}

export interface RegressionEvaluation {
  /** Evaluación agregada del paso con precedencia ERROR > FAILED > UNVERIFIED > PASSED. */
  aggregate: "PASSED" | "FAILED" | "ERROR" | "UNVERIFIED";
  results: RegressionAssertionResult[];
  findings: string[];
}

/**
 * Correlaciona las aserciones observadas con la política por ID estable.
 * - Obligatoria ausente: NOT_RUN (nunca PASSED).
 * - Duplicado idéntico (evento y summary): cuenta una sola vez.
 * - Duplicado contradictorio o error de script: ERROR.
 * - ID no declarado: hallazgo y ERROR.
 */
export function evaluateAssertions(input: {
  policy: AssertionPolicy;
  catalog: readonly AssertionCatalogEntry[];
  observed: readonly ObservedAssertion[];
  stepId: string;
  variantId: string;
}): RegressionEvaluation {
  const { policy, catalog, observed, stepId, variantId } = input;
  const levelOf = new Map(catalog.map((entry) => [entry.assertionId, entry.level]));
  const declared = new Set([...policy.requiredAssertions, ...policy.optionalAssertions]);
  const findings: string[] = [];

  for (const item of observed) {
    if (!declared.has(item.name)) findings.push(`Aserción no declarada en ${policy.policyId}: ${item.name}.`);
  }

  const results: RegressionAssertionResult[] = [];
  const base = { policyId: policy.policyId, stepId, variantId };
  const declare = (id: string, required: boolean) => {
    const matches = observed.filter((item) => item.name === id);
    const level = levelOf.get(id) ?? "CONTRACT";
    if (matches.length === 0) {
      results.push({
        ...base,
        assertionId: id,
        required,
        level,
        outcome: required ? "NOT_RUN" : "SKIPPED",
        reasonCode: required ? "MISSING_REQUIRED" : "NOT_OBSERVED_OPTIONAL",
      });
      return;
    }
    const uniform = matches.every((item) => item.passed === matches[0].passed && item.error === matches[0].error);
    if (!uniform) {
      findings.push(`Duplicado contradictorio para ${id}.`);
      results.push({ ...base, assertionId: id, required, level, outcome: "ERROR", reasonCode: "DUPLICATE_CONFLICT" });
      return;
    }
    const first = matches[0];
    if (first.error) {
      results.push({ ...base, assertionId: id, required, level, outcome: "ERROR", reasonCode: "SCRIPT_ERROR" });
      return;
    }
    results.push({ ...base, assertionId: id, required, level, outcome: first.passed ? "PASSED" : "FAILED" });
  };
  for (const id of policy.requiredAssertions) declare(id, true);
  for (const id of policy.optionalAssertions) declare(id, false);

  const outcomes = results.map((result) => result.outcome);
  const aggregate: RegressionEvaluation["aggregate"] =
    findings.length > 0 || outcomes.includes("ERROR")
      ? "ERROR"
      : outcomes.includes("FAILED")
        ? "FAILED"
        : results.some((result) => result.required && result.outcome === "NOT_RUN")
          ? "UNVERIFIED"
          : "PASSED";
  return { aggregate, results, findings };
}
