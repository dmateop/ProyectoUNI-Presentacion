import { z } from "zod";
import { KeySchema } from "../metadata/Rules";

export const AssertionIdSchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9]*(\.[A-Z][A-Z0-9_]*)+$/, "ID de aserción no válido (ej. COM.REG.HTTP).");

export const PolicyIdSchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9-]{2,60}-V\d+$/, "ID de política no válido (ej. DEMO-REGISTER-COMMERCE-POS-V1).");

export const ProfileIdSchema = z.string().regex(/^REG-[A-Z0-9-]{2,40}$/, "ID de perfil no válido.");
export const ComparisonPolicyIdSchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9-]{2,60}-V\d+$/, "ID de política de comparación no válido.");

/** Estados de revisión independientes de la autorización real (que siempre es false en esta fase). */
export const PolicyReviewStatusSchema = z.enum(["DEMO_ONLY", "NEEDS_REVIEW", "REVIEWED"]);

export const AssertionCatalogEntrySchema = z.object({
  assertionId: AssertionIdSchema,
  label: z.string().min(1).max(160),
  level: z.enum(["TECHNICAL", "CONTRACT", "BUSINESS", "INTEGRATION"]),
  protects: z.enum(["DEPENDENCY", "DETECTION"]),
});

export const AssertionPolicySchema = z
  .object({
    policyId: PolicyIdSchema,
    version: z.number().int().positive(),
    operationId: KeySchema,
    variantKind: z.enum(["POSITIVE", "NEGATIVE"]),
    reviewStatus: PolicyReviewStatusSchema,
    source: z.string().min(1).max(200),
    expectedHttp: z.array(z.number().int().min(100).max(599)).min(1).max(5),
    expectedBusinessCodes: z.array(z.string().min(1).max(20)).max(10),
    requiredAssertions: z.array(AssertionIdSchema).min(1).max(30),
    optionalAssertions: z.array(AssertionIdSchema).max(30),
  })
  .superRefine((policy, ctx) => {
    const all = [...policy.requiredAssertions, ...policy.optionalAssertions];
    if (new Set(all).size !== all.length) {
      ctx.addIssue({
        code: "custom",
        message: "Las aserciones obligatorias y opcionales no pueden repetirse.",
      });
    }
    if (new Set(policy.expectedHttp).size !== policy.expectedHttp.length) {
      ctx.addIssue({ code: "custom", message: "expectedHttp contiene códigos repetidos." });
    }
  });

export const AssertionManifestSchema = z.object({
  schemaVersion: z.literal(1),
  reviewStatus: z.literal("DEMO_ONLY"),
  catalog: z.array(AssertionCatalogEntrySchema).min(1),
  policies: z.array(AssertionPolicySchema).min(1),
});

export const ComparisonPolicySchema = z.object({
  comparisonPolicyId: ComparisonPolicyIdSchema,
  version: z.number().int().positive(),
  reviewStatus: PolicyReviewStatusSchema,
  arrayRules: z.object({
    assertions: z.enum(["SET", "SEQUENCE"]),
    generatedKinds: z.enum(["SET", "SEQUENCE"]),
  }),
  duplicateLogicalKeys: z.literal("REJECT"),
  operations: z.array(
    z.object({
      operationId: KeySchema,
      variantKind: z.enum(["POSITIVE", "NEGATIVE"]),
      rules: z.array(
        z.object({
          path: z.string().regex(/^\/[A-Za-z0-9_/-]{1,160}$/),
          mode: z.enum([
            "EXACT",
            "SYMBOLIC_REFERENCE",
            "VOLATILE_FORMAT",
            "SET",
            "SEQUENCE",
          ]),
          required: z.boolean(),
          outputName: z.string().max(80).optional(),
          format: z.string().max(80).optional(),
        }),
      ).max(50),
    }),
  ).max(50),
});

export const ComparisonManifestSchema = z.object({
  schemaVersion: z.literal(1),
  reviewStatus: z.literal("DEMO_ONLY"),
  policies: z.array(ComparisonPolicySchema).min(1),
});

export const NegativeMutationSchema = z.object({
  fieldId: KeySchema,
  kind: z.enum(["OMIT_FIELD"]),
});

export const VariantPolicyRefSchema = z.object({
  operationId: KeySchema,
  assertionPolicyId: PolicyIdSchema,
});

export const RegressionVariantSchema = z
  .object({
    variantId: z.string().regex(/^[a-z][a-z0-9-]{2,40}$/, "ID de variante no válido."),
    kind: z.enum(["POSITIVE", "NEGATIVE"]),
    /** Una política por operación del flujo; cada operación tiene su propia expectativa. */
    policies: z.array(VariantPolicyRefSchema).min(1).max(10),
    mutation: NegativeMutationSchema.optional(),
  })
  .superRefine((variant, ctx) => {
    const operations = variant.policies.map((item) => item.operationId);
    if (new Set(operations).size !== operations.length) {
      ctx.addIssue({ code: "custom", message: "Una variante no puede repetir una operación." });
    }
    if (variant.kind === "NEGATIVE" && !variant.mutation) {
      ctx.addIssue({ code: "custom", message: "Una variante negativa requiere una mutación declarada." });
    }
    if (variant.kind === "POSITIVE" && variant.mutation) {
      ctx.addIssue({ code: "custom", message: "Una variante positiva no admite mutaciones." });
    }
  });

export const RegressionProfileSchema = z
  .object({
    schemaVersion: z.literal(1),
    profileId: ProfileIdSchema,
    version: z.number().int().positive(),
    label: z.string().min(1).max(120),
    workflowTemplateId: z.string().regex(/^FLOW-[A-Z0-9-]+$/),
    comparisonPolicyId: ComparisonPolicyIdSchema.default("DEMO-COMPARISON-V1"),
    mode: z.literal("REGRESSION"),
    syntheticOnly: z.literal(true),
    reviewStatus: z.literal("DEMO_ONLY"),
    status: z.enum(["EXECUTABLE", "PENDING"]),
    pendingReason: z.string().min(1).max(300).optional(),
    variants: z.array(RegressionVariantSchema).min(1).max(20),
    errorPolicy: z.enum(["CONTINUE_INDEPENDENT", "STOP_BATCH"]),
  })
  .superRefine((profile, ctx) => {
    const ids = profile.variants.map((variant) => variant.variantId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "IDs de variante repetidos." });
    }
    if (profile.status === "PENDING" && !profile.pendingReason) {
      ctx.addIssue({ code: "custom", message: "Un perfil pendiente debe indicar el motivo." });
    }
  });

export const RegressionProfilesFileSchema = z.object({
  schemaVersion: z.literal(1),
  profiles: z.array(RegressionProfileSchema).min(1),
});

export type AssertionCatalogEntry = z.infer<typeof AssertionCatalogEntrySchema>;
export type AssertionPolicy = z.infer<typeof AssertionPolicySchema>;
export type AssertionManifest = z.infer<typeof AssertionManifestSchema>;
export type ComparisonManifest = z.infer<typeof ComparisonManifestSchema>;
export type ComparisonPolicy = z.infer<typeof ComparisonPolicySchema>;
export type RegressionVariant = z.infer<typeof RegressionVariantSchema>;
export type RegressionProfile = z.infer<typeof RegressionProfileSchema>;
