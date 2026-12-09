import type {
  ExecutionPlan,
  ExecutionRow,
  ServiceDefinition,
  ValidationIssue,
} from "../domain/models";
import { RequestMapper } from "../mapping/RequestMapper";
import type { DataValidator } from "../validation/DataValidator";
import type { RegressionCatalog } from "./RegressionCatalog";
import type { RegressionVariant } from "./schemas";

export interface PreparedRegression {
  plan: ExecutionPlan;
  rows: ExecutionRow[];
}

/** Serialización canónica (claves ordenadas) para comparar peticiones sin depender del orden. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function removeBodyPath(body: Record<string, unknown>, path: string): Record<string, unknown> {
  const copy = structuredClone(body);
  const segments = path.split(".");
  let current: Record<string, unknown> | undefined = copy;
  for (const segment of segments.slice(0, -1)) {
    const next: unknown = current?.[segment];
    current = typeof next === "object" && next !== null ? (next as Record<string, unknown>) : undefined;
  }
  if (current) delete current[segments[segments.length - 1]];
  return copy;
}

/**
 * Asigna políticas de aserciones por operación y aplica, si existe, una mutación negativa
 * autorizada. La mutación se aplica a una copia de la fila; se verifica que la petición
 * resultante difiera de la base exactamente en el campo declarado. Cualquier desviación
 * deja el plan inválido, sin invocaciones.
 */
export function applyRegressionVariant(input: {
  prepared: PreparedRegression;
  profileId: string;
  variant: RegressionVariant;
  catalog: RegressionCatalog;
  services: readonly ServiceDefinition[];
  validator: DataValidator;
  requestMapper?: RequestMapper;
}): PreparedRegression {
  const { variant, catalog, services, validator } = input;
  const mapper = input.requestMapper ?? new RequestMapper();
  const plan: ExecutionPlan = structuredClone(input.prepared.plan);
  const rows = structuredClone(input.prepared.rows);
  const issues: ValidationIssue[] = [...plan.issues];
  const policyById = new Map(catalog.manifest.policies.map((policy) => [policy.policyId, policy]));
  const serviceById = new Map(services.map((service) => [service.id, service]));

  for (const step of plan.steps) {
    const ref = variant.policies.find((item) => item.operationId === step.operationId);
    if (!ref) {
      issues.push({ rowId: step.rowId, message: `Sin política de aserciones para ${step.operationId}; no se ejecuta.` });
      continue;
    }
    const policy = policyById.get(ref.assertionPolicyId);
    if (!policy || policy.variantKind !== variant.kind) {
      issues.push({ rowId: step.rowId, message: `Política incompatible con la variante: ${ref.assertionPolicyId}.` });
      continue;
    }
    step.assertionPolicyId = ref.assertionPolicyId;
    step.variantId = variant.variantId;
  }

  if (variant.mutation && plan.environmentId !== "DEMO") {
    issues.push({ rowId: variant.variantId, message: "Las variantes negativas solo se permiten en DEMO y fixture." });
  }

  if (variant.mutation && plan.environmentId === "DEMO") {
    const mutation = variant.mutation;
    const targetOperation = variant.policies[0]?.operationId;
    const targets = plan.steps.filter((step) => step.operationId === targetOperation);
    const service = serviceById.get(targetOperation ?? "");
    const field = service?.fields.find((item) => item.field === mutation.fieldId);
    if (variant.policies.length !== 1 || targets.length !== 1 || !service || !field) {
      issues.push({ rowId: variant.variantId, message: "La mutación negativa requiere exactamente un paso objetivo y un campo declarado." });
    } else if (field.location !== "body" || field.negativeMutations?.includes(mutation.kind) !== true) {
      issues.push({ rowId: field.field, message: `Mutación ${mutation.kind} no autorizada para ${field.field}.` });
    } else {
      const step = targets[0];
      const index = rows.findIndex((row) => row.id === step.rowId);
      const baseRow = rows[index];
      const mutatedRow: ExecutionRow = structuredClone(baseRow);
      delete mutatedRow[mutation.fieldId];
      const base = mapper.map(service.fields, baseRow, {});
      const mutated = mapper.map(service.fields, mutatedRow, {});
      const expectedBody = removeBodyPath(base.body, field.apiField);
      // X-Request-ID se genera en cada mapeo (volátil por diseño); no cuenta como alteración.
      const stableHeaders = (headers: Record<string, string>) =>
        Object.fromEntries(Object.entries(headers).filter(([key]) => key !== "X-Request-ID"));
      const exact =
        stableJson(expectedBody) === stableJson(mutated.body) &&
        stableJson({ headers: stableHeaders(base.headers), query: base.query, path: base.path }) ===
          stableJson({ headers: stableHeaders(mutated.headers), query: mutated.query, path: mutated.path });
      const local = validator.validateRow(mutatedRow, service, { allowOmitted: [mutation.fieldId] });
      if (!exact) {
        issues.push({ rowId: step.rowId, message: "La mutación no produce exactamente la alteración declarada; bloqueado." });
      }
      for (const issue of local) issues.push({ ...issue, rowId: step.rowId });
      rows[index] = mutatedRow;
      step.mutation = { fieldId: mutation.fieldId, kind: mutation.kind };
    }
  }

  plan.issues = issues;
  plan.valid = issues.length === 0;
  plan.regressionProfileId = input.profileId;
  plan.variantId = variant.variantId;
  return { plan, rows };
}
