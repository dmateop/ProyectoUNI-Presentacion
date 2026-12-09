import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { RunResult } from "../../domain/models";
import { stableJson } from "../RegressionPlan";

export const BaselineEntrySchema = z.object({
  logicalKey: z.string().min(1).max(300),
  stepId: z.string().min(1).max(200),
  operationId: z.string().min(1).max(80),
  assertionPolicyId: z.string().max(80).optional(),
  status: z.enum(["PASSED", "FAILED", "ERROR", "BLOCKED", "SKIPPED", "UNVERIFIED", "UNKNOWN"]),
  operationalEffect: z.enum(["NOT_EXECUTED", "SUCCESS", "PARTIAL", "REJECTED", "ERROR", "UNKNOWN"]).optional(),
  httpStatus: z.number().int().optional(),
  assertions: z.array(
    z.object({
      assertionId: z.string().min(1).max(80),
      outcome: z.enum(["PASSED", "FAILED", "ERROR", "SKIPPED", "NOT_RUN"]),
    }),
  ),
  /** Tipos de identificadores generados, nunca sus valores. */
  generatedKinds: z.array(z.enum(["MERCHANT_ID", "BRANCH_MERCHANT_ID", "KEY_ID", "SECURITY_CODE"])),
  relationships: z.array(
    z.object({
      relationId: z.string().max(200),
      outcome: z.enum(["PASSED", "FAILED", "NOT_RUN"]),
    }),
  ).default([]),
  comparisonEvidence: z.array(z.object({
    path: z.string().max(160),
    mode: z.enum(["EXACT", "SYMBOLIC_REFERENCE", "VOLATILE_FORMAT", "SET", "SEQUENCE"]),
    required: z.boolean(),
    state: z.enum(["PRESENT", "MISSING", "INVALID"]),
    value: z.union([z.string().max(300), z.number(), z.boolean(), z.null()]).optional(),
    symbol: z.string().max(80).optional(),
    format: z.string().max(80).optional(),
  })).default([]),
});

export const BaselineSchema = z.object({
  schemaVersion: z.literal(1),
  baselineId: z.string().uuid(),
  label: z.string().min(1).max(80),
  createdAt: z.string(),
  approval: z.object({
    kind: z.literal("LOCAL_EXPLICIT"),
    approvedAt: z.string(),
    reason: z.string().min(5).max(200),
  }),
  sourceRunId: z.string().uuid(),
  mode: z.enum(["DEMO", "INTEGRATION_TEST"]),
  executionSource: z.enum(["MOCK", "LOOPBACK"]),
  environmentId: z.literal("DEMO"),
  syntheticOnly: z.literal(true),
  reviewStatus: z.literal("DEMO_ONLY"),
  profileId: z.string().min(1).max(60),
  profileVersion: z.number().int().positive(),
  variantId: z.string().min(1).max(60),
  flowTemplateId: z.string().min(1).max(60),
  executionVersion: z.string().max(80).optional(),
  comparisonPolicyId: z.string().max(80).optional(),
  resourceFingerprints: z.object({
    assertionManifestSha256: z.string().regex(/^[0-9a-f]{64}$/),
    assertionScriptSha256: z.string().regex(/^[0-9a-f]{64}$/),
    comparisonPolicySha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  }),
  planFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  entries: z.array(BaselineEntrySchema).min(1).max(500),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
});

export type Baseline = z.infer<typeof BaselineSchema>;
export type BaselineEntry = z.infer<typeof BaselineEntrySchema>;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Checksum de integridad (no firma): detecta alteraciones accidentales del documento. */
export function baselineChecksum(document: Omit<Baseline, "checksum">): string {
  return sha256(stableJson(document));
}

export function fingerprintResource(text: string): string {
  return sha256(text);
}

/** Elegibilidad estricta: run completado y todas las variantes incluidas PASSED. */
export function eligibilityOf(run: RunResult): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (run.runStatus !== "COMPLETED") reasons.push(`Run no completado (${run.runStatus ?? "desconocido"}).`);
  if (!run.executionSource) reasons.push("Origen de ejecución no informado.");
  if (run.steps.length === 0) reasons.push("Run sin pasos.");
  for (const step of run.steps) {
    if (step.status !== "PASSED") reasons.push(`${step.id}: ${step.status}.`);
    if (step.assertionPolicyId && !step.evaluation) reasons.push(`${step.id}: sin evaluación de aserciones.`);
  }
  return { eligible: reasons.length === 0, reasons };
}

/**
 * Proyección comparable de un run: lista positiva de campos. Compartida por la línea base
 * y por el comparador, para que ambas usen exactamente la misma representación.
 */
export function projectRun(run: RunResult, variantId: string): { entries: BaselineEntry[]; planFingerprint: string } {
  const generated = run.generatedData ?? [];
  const entries: BaselineEntry[] = run.steps.map((step) => ({
    logicalKey: `${variantId}|${step.id}`,
    stepId: step.id,
    operationId: step.operationId,
    ...(step.assertionPolicyId ? { assertionPolicyId: step.assertionPolicyId } : {}),
    status: step.status as BaselineEntry["status"],
    ...(step.operationalEffect ? { operationalEffect: step.operationalEffect } : {}),
    ...(step.result?.httpStatus !== undefined ? { httpStatus: step.result.httpStatus } : {}),
    assertions: (step.evaluation?.results ?? [])
      .map((item) => ({ assertionId: item.assertionId, outcome: item.outcome }))
      .filter((item, index, all) =>
        all.findIndex((candidate) => candidate.assertionId === item.assertionId) === index,
      ),
    generatedKinds: [...new Set(generated.filter((item) => item.stepId === step.id).map((item) => item.kind))] as BaselineEntry["generatedKinds"],
    relationships: step.relationshipChecks ?? [],
    comparisonEvidence: step.comparisonEvidence ?? [],
  }));
  const planFingerprint = sha256(
    stableJson(
      run.steps.map((step) => ({
        id: step.id,
        operationId: step.operationId,
        prerequisites: step.prerequisites,
        assertionPolicyId: step.assertionPolicyId ?? null,
        mutation: step.mutation ?? null,
      })),
    ),
  );
  return { entries, planFingerprint };
}

export interface BaselineApproval {
  /** Debe ser exactamente `true`: la aprobación es una acción explícita del tester. */
  confirmed: true;
  reason: string;
}

/**
 * Construye una línea base desde un run elegible. Solo se copian campos de la lista
 * positiva: estados, efectos, códigos, resultados de aserciones y tipos generados.
 */
export function buildBaseline(input: {
  run: RunResult;
  label: string;
  approval: BaselineApproval;
  profile: {
    profileId: string;
    profileVersion: number;
    variantId: string;
    flowTemplateId: string;
    comparisonPolicyId?: string;
  };
  fingerprints: {
    assertionManifestSha256: string;
    assertionScriptSha256: string;
    comparisonPolicySha256?: string;
  };
  now?: () => string;
  baselineId?: string;
}): Baseline {
  if (input.approval.confirmed !== true) throw new Error("La aprobación requiere confirmación explícita.");
  const eligibility = eligibilityOf(input.run);
  if (!eligibility.eligible) {
    throw new Error(`Run no elegible como línea base: ${eligibility.reasons.join(" ")}`);
  }
  const stamp = input.now ? input.now() : new Date().toISOString();
  const { entries, planFingerprint } = projectRun(input.run, input.profile.variantId);
  const body: Omit<Baseline, "checksum"> = {
    schemaVersion: 1,
    baselineId: input.baselineId ?? randomUUID(),
    label: input.label,
    createdAt: stamp,
    approval: { kind: "LOCAL_EXPLICIT", approvedAt: stamp, reason: input.approval.reason },
    sourceRunId: input.run.runId,
    mode: "DEMO",
    executionSource: input.run.executionSource as "MOCK" | "LOOPBACK",
    environmentId: "DEMO",
    syntheticOnly: true,
    reviewStatus: "DEMO_ONLY",
    profileId: input.profile.profileId,
    profileVersion: input.profile.profileVersion,
    variantId: input.profile.variantId,
    flowTemplateId: input.profile.flowTemplateId,
    ...(input.profile.comparisonPolicyId ? { comparisonPolicyId: input.profile.comparisonPolicyId } : {}),
    ...(input.run.executionVersion ? { executionVersion: input.run.executionVersion } : {}),
    resourceFingerprints: input.fingerprints,
    planFingerprint,
    entries,
  };
  return BaselineSchema.parse({ ...body, checksum: baselineChecksum(body) });
}

/** Verifica el checksum y el esquema. Devuelve el motivo si el documento no es confiable. */
export function verifyBaseline(document: unknown): { ok: true; baseline: Baseline } | { ok: false; reason: string } {
  const parsed = BaselineSchema.safeParse(document);
  if (!parsed.success) return { ok: false, reason: "Esquema de línea base no válido." };
  const { checksum, ...body } = parsed.data;
  if (baselineChecksum(body) !== checksum) return { ok: false, reason: "Checksum no coincide: documento alterado o corrupto." };
  return { ok: true, baseline: parsed.data };
}
