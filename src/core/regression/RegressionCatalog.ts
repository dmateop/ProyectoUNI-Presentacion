import {
  AssertionManifestSchema,
  ComparisonManifestSchema,
  RegressionProfilesFileSchema,
  type AssertionManifest,
  type AssertionPolicy,
  type ComparisonManifest,
  type RegressionProfile,
} from "./schemas";

export interface RegressionCatalog {
  manifest: AssertionManifest;
  comparison: ComparisonManifest;
  profiles: RegressionProfile[];
}

/**
 * Valida perfiles, políticas y catálogo de aserciones de forma cruzada.
 * Falla cerrado: cualquier referencia inexistente o inconsistencia impide cargar el catálogo.
 */
export function validateRegressionCatalog(input: {
  manifest: unknown;
  profiles: unknown;
  comparison?: unknown;
  operationIds: readonly string[];
  flowIds: readonly string[];
}): RegressionCatalog {
  const manifest = AssertionManifestSchema.parse(input.manifest);
  const profiles = RegressionProfilesFileSchema.parse(input.profiles).profiles;
  const comparison = ComparisonManifestSchema.parse(
    input.comparison ?? {
      schemaVersion: 1,
      reviewStatus: "DEMO_ONLY",
      policies: [{
        comparisonPolicyId: "DEMO-COMPARISON-V1",
        version: 1,
        reviewStatus: "DEMO_ONLY",
        arrayRules: { assertions: "SET", generatedKinds: "SET" },
        duplicateLogicalKeys: "REJECT",
        operations: [],
      }],
    },
  );
  const issues: string[] = [];
  const operations = new Set(input.operationIds);
  const flows = new Set(input.flowIds);

  const catalogIds = manifest.catalog.map((entry) => entry.assertionId);
  if (new Set(catalogIds).size !== catalogIds.length) {
    issues.push("Catálogo de aserciones: IDs repetidos.");
  }
  const known = new Set(catalogIds);

  const policyIds = manifest.policies.map((policy) => policy.policyId);
  if (new Set(policyIds).size !== policyIds.length) {
    issues.push("Políticas: IDs repetidos.");
  }
  for (const policy of manifest.policies) {
    if (!operations.has(policy.operationId)) {
      issues.push(`${policy.policyId}: operación desconocida ${policy.operationId}.`);
    }
    for (const id of [...policy.requiredAssertions, ...policy.optionalAssertions]) {
      if (!known.has(id)) issues.push(`${policy.policyId}: aserción sin catálogo ${id}.`);
    }
    if (policy.requiredAssertions.length === 0) {
      issues.push(`${policy.policyId}: sin aserciones obligatorias.`);
    }
  }

  const profileIds = profiles.map((profile) => profile.profileId);
  if (new Set(profileIds).size !== profileIds.length) {
    issues.push("Perfiles: IDs repetidos.");
  }
  const policyById = new Map(manifest.policies.map((policy) => [policy.policyId, policy]));
  const comparisonIds = new Set(comparison.policies.map((policy) => policy.comparisonPolicyId));
  for (const comparisonPolicy of comparison.policies) {
    for (const operation of comparisonPolicy.operations) {
      if (!operations.has(operation.operationId)) {
        issues.push(
          `${comparisonPolicy.comparisonPolicyId}: operación de comparación desconocida ${operation.operationId}.`,
        );
      }
    }
  }
  for (const profile of profiles) {
    if (!flows.has(profile.workflowTemplateId)) {
      issues.push(`${profile.profileId}: plantilla de flujo desconocida ${profile.workflowTemplateId}.`);
    }
    if (!comparisonIds.has(profile.comparisonPolicyId)) {
      issues.push(`${profile.profileId}: política de comparación inexistente ${profile.comparisonPolicyId}.`);
    }
    for (const variant of profile.variants) {
      for (const ref of variant.policies) {
        const label = `${profile.profileId}/${variant.variantId}/${ref.operationId}`;
        const policy = policyById.get(ref.assertionPolicyId);
        if (!policy) {
          issues.push(`${label}: política inexistente ${ref.assertionPolicyId}.`);
          continue;
        }
        if (policy.operationId !== ref.operationId) {
          issues.push(`${label}: la política ${policy.policyId} corresponde a ${policy.operationId}.`);
        }
        if (policy.variantKind !== variant.kind) {
          issues.push(`${label}: tipo ${variant.kind} incompatible con la política ${policy.policyId}.`);
        }
      }
    }
  }

  if (issues.length > 0) {
    throw new Error(`Catálogo de regresión inválido: ${issues.join(" ")}`);
  }
  return { manifest, comparison, profiles };
}

export function policyFor(catalog: RegressionCatalog, policyId: string): AssertionPolicy {
  const policy = catalog.manifest.policies.find((item) => item.policyId === policyId);
  if (!policy) throw new Error(`Política no encontrada: ${policyId}`);
  return policy;
}
