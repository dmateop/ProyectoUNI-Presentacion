import type { ExecutionPlan, RunResult } from "../domain/models";
import type { RegressionCatalog } from "./RegressionCatalog";

export interface SelectedVariant {
  variantId: string;
  kind: "POSITIVE" | "NEGATIVE";
  policies: { operationId: string; assertionPolicyId: string }[];
}

export interface Ratio {
  numerator: number;
  denominator: number;
  /** "N/A" cuando el denominador es cero; nunca se presenta como 0 % ni 100 %. */
  display: string;
}

export interface CoverageReport {
  scope: "SYNTHETIC_FIXTURE";
  planned: number;
  invoked: number;
  byStatus: Record<string, number>;
  /** PASSED / (PASSED + FAILED): solo pasos con evaluación concluyente. */
  evaluatedPassRate: Ratio;
  /** PASSED / planificados. */
  approvedOfPlanned: Ratio;
  /** Aserciones obligatorias ejecutadas (PASSED o FAILED) / obligatorias aplicables. */
  requiredAssertions: Ratio;
  /** Obligatorias ausentes o bloqueadas, visibles y no excluidas del denominador. */
  requiredNotRun: number;
  variants: { selected: number; concluded: number; positive: Ratio; negative: Ratio };
  services: { inScope: number; withSufficientPolicy: number; withEvidence: number; coverage: Ratio };
  note: string;
}

const ratio = (numerator: number, denominator: number): Ratio => ({
  numerator,
  denominator,
  display: denominator === 0 ? "N/A" : `${numerator}/${denominator} (${Math.round((numerator / denominator) * 100)} %)`,
});

const NOTE =
  "Cobertura de la fixture sintética DEMO. No representa cobertura de contratos corporativos ni certifica regresiones reales.";

/**
 * Calcula cobertura con denominadores explícitos. Los pasos bloqueados y no ejecutados
 * permanecen en el denominador cuando son aplicables; no se cuentan como aprobados.
 */
export function computeCoverage(input: {
  plan: ExecutionPlan;
  run?: RunResult;
  variants: readonly SelectedVariant[];
  catalog: RegressionCatalog;
}): CoverageReport {
  const { plan, run, variants, catalog } = input;
  const steps = run?.steps ?? [];
  const byStatus: Record<string, number> = {};
  for (const step of steps) byStatus[step.status] = (byStatus[step.status] ?? 0) + 1;
  const passed = steps.filter((step) => step.status === "PASSED").length;
  const failed = steps.filter((step) => step.status === "FAILED").length;
  const invoked = steps.filter((step) => step.operationalEffect !== undefined && step.operationalEffect !== "NOT_EXECUTED").length;

  const requiredApplicable = plan.steps.reduce((sum, step) => {
    const policy = catalog.manifest.policies.find((item) => item.policyId === step.assertionPolicyId);
    return sum + (policy ? policy.requiredAssertions.length : 0);
  }, 0);
  const requiredExecuted = steps.reduce(
    (sum, step) =>
      sum +
      (step.evaluation?.results.filter((item) => item.required && (item.outcome === "PASSED" || item.outcome === "FAILED")).length ?? 0),
    0,
  );
  const requiredNotRun = steps.reduce(
    (sum, step) => sum + (step.evaluation?.results.filter((item) => item.required && item.outcome === "NOT_RUN").length ?? 0),
    0,
  ) + plan.steps.filter((step) => !steps.some((item) => item.id === step.id) && step.assertionPolicyId).length;

  const concluded = variants.filter((variant) => {
    const own = steps.filter((step) => step.variantId === variant.variantId);
    return own.length > 0 && own.every((step) => step.status === "PASSED" || step.status === "FAILED");
  });
  const positive = variants.filter((variant) => variant.kind === "POSITIVE");
  const negative = variants.filter((variant) => variant.kind === "NEGATIVE");

  const operations = new Set(variants.flatMap((variant) => variant.policies.map((ref) => ref.operationId)));
  const sufficient = [...operations].filter((operation) =>
    variants.some((variant) =>
      variant.policies.some((ref) => {
        if (ref.operationId !== operation) return false;
        const policy = catalog.manifest.policies.find((item) => item.policyId === ref.assertionPolicyId);
        return (policy?.requiredAssertions.length ?? 0) > 0;
      }),
    ),
  );
  const withEvidence = sufficient.filter((operation) =>
    steps.some(
      (step) =>
        step.operationId === operation &&
        (step.evaluation?.results.some((item) => item.required && (item.outcome === "PASSED" || item.outcome === "FAILED")) ?? false),
    ),
  );

  return {
    scope: "SYNTHETIC_FIXTURE",
    planned: plan.steps.length,
    invoked,
    byStatus,
    evaluatedPassRate: ratio(passed, passed + failed),
    approvedOfPlanned: ratio(passed, plan.steps.length),
    requiredAssertions: ratio(requiredExecuted, requiredApplicable),
    requiredNotRun,
    variants: {
      selected: variants.length,
      concluded: concluded.length,
      positive: ratio(concluded.filter((variant) => variant.kind === "POSITIVE").length, positive.length),
      negative: ratio(concluded.filter((variant) => variant.kind === "NEGATIVE").length, negative.length),
    },
    services: {
      inScope: operations.size,
      withSufficientPolicy: sufficient.length,
      withEvidence: withEvidence.length,
      coverage: ratio(withEvidence.length, sufficient.length),
    },
    note: NOTE,
  };
}
