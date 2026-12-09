import { z } from "zod";
import {
  assertSafeValue,
  KeySchema,
  PathSchema,
  PredicateSchema,
} from "../metadata/Rules";

export const ReviewStatusSchema = z.enum(["DRAFT", "NEEDS_REVIEW", "VERIFIED"]);
export const ProvenanceSchema = z.object({
  documentVersion: z.string(),
  sheet: z.string(),
  row: z.number().int().positive().optional(),
});
export const ConstraintsSchema = z.object({
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().nonnegative().optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  format: z.enum(["email", "uuid", "positiveAmount"]).optional(),
  pattern: z
    .string()
    .regex(/^\^(\[[A-Za-z0-9\\-]+\]|\\[dsw])(\{\d{1,3}(,\d{1,3})?\}|\+|\?)?\$$/)
    .optional(),
  minItems: z.number().int().nonnegative().optional(),
  maxItems: z.number().int().nonnegative().optional(),
});

export const JsonOptionSourceSchema = z.object({
  file: z.enum([
    "entidades_sinteticas.json",
    "client_id_sintetico.json",
  ]),
  valueField: z.enum(["nit", "fiid", "id"]),
  labelFields: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_.]*$/)).min(1),
  dependsOn: z
    .object({
      field: KeySchema,
      relation: z.literal("entityFiid"),
    })
    .optional(),
});

export const FieldDefinitionSchema = z.object({
  field: KeySchema,
  label: z.string().min(1),
  apiField: PathSchema,
  location: z.enum(["header", "body", "query", "path", "none"]),
  dataType: z.enum([
    "string",
    "number",
    "integer",
    "decimal",
    "boolean",
    "date",
    "datetime",
    "object",
    "array",
  ]),
  editor: z.enum(["text", "number", "checkbox", "select", "date"]),
  required: z.boolean(),
  editable: z.boolean(),
  catalog: z.string().optional(),
  optionSource: JsonOptionSourceSchema.optional(),
  allowCustomValue: z.boolean().optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional(),
  source: z.enum(["manual", "default", "generated", "dependent", "protected"]),
  description: z.string(),
  aliases: z.array(KeySchema).optional(),
  group: z.string().optional(),
  order: z.number().int().optional(),
  visible: z.boolean().optional(),
  nullable: z.boolean().optional(),
  parent: KeySchema.optional(),
  sensitivity: z.enum(["public", "internal", "sensitive", "secret"]).optional(),
  /** Mutaciones negativas permitidas en variantes de regresión sintéticas (ver NegativeVariantPolicy). */
  negativeMutations: z.array(z.enum(["OMIT_FIELD"])).max(2).optional(),
  provenance: ProvenanceSchema.optional(),
  reviewStatus: ReviewStatusSchema.optional(),
  requiredWhen: PredicateSchema.optional(),
  applicableWhen: PredicateSchema.optional(),
  allowedValues: z
    .array(z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
  constraints: ConstraintsSchema.optional(),
  constraintsWhen: z
    .array(z.object({ when: PredicateSchema, constraints: ConstraintsSchema }))
    .max(20)
    .optional(),
  conditional: z
    .object({
      field: z.string(),
      equals: z.union([z.string(), z.number(), z.boolean()]),
      required: z.boolean().optional(),
      allowedValues: z.array(z.string()).optional(),
    })
    .optional(),
});

export const ServiceDefinitionSchema = z.object({
  id: KeySchema,
  label: z.string().min(1),
  operation: z.string().min(1),
  dependencies: z.array(z.string()),
  fields: z.array(FieldDefinitionSchema),
  schemaVersion: z.literal(2).optional(),
  demoOnly: z.literal(true).optional(),
  method: z.enum(["GET", "POST", "PUT"]).optional(),
  path: z
    .string()
    .regex(/^\/[A-Za-z0-9/-]+$/)
    .optional(),
  responses: z
    .array(
      z.object({
        field: KeySchema,
        path: PathSchema,
        dataType: z.enum(["string", "number", "boolean", "array", "object"]),
        reviewStatus: ReviewStatusSchema,
        provenance: ProvenanceSchema,
      }),
    )
    .optional(),
});

export const CatalogEntrySchema = z.object({
  value: z.string(),
  label: z.string(),
  operations: z.array(z.string()).optional(),
});

export const ExecutionProfileSchema = z.object({
  id: z.string(),
  label: z.string(),
  mode: z.literal("DEMO"),
  operations: z.array(z.string()),
});

export const ExecutionRowSchema = z
  .object({ id: z.string().min(1) })
  .catchall(z.json())
  .superRefine((row, ctx) => {
    try {
      assertSafeValue(row);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Fila con claves o estructura no permitidas.",
      });
    }
  });

export type FieldDefinition = z.infer<typeof FieldDefinitionSchema>;
export type JsonOptionSource = z.infer<typeof JsonOptionSourceSchema>;
export type ServiceDefinition = z.infer<typeof ServiceDefinitionSchema>;
export type CatalogEntry = z.infer<typeof CatalogEntrySchema>;
export type ExecutionProfile = z.infer<typeof ExecutionProfileSchema>;
export type ExecutionRow = z.infer<typeof ExecutionRowSchema>;
export type ResultStatus =
  | "PASSED"
  | "FAILED"
  | "ERROR"
  | "BLOCKED"
  | "SKIPPED"
  | "UNVERIFIED"
  | "UNKNOWN";

export interface AssertionResult {
  name: string;
  passed: boolean;
  message?: string;
}

export interface ExecutionEvidence {
  schemaVersion: number;
  runId?: string;
  stepId?: string;
  invocationId: string;
  rowId: string;
  operationId: string;
  mode: "DEMO" | "INTEGRATION_TEST" | "CORPORATE_QA";
  httpStatus?: number;
  statusText?: string;
  elapsedMs?: number;
  responseHeaders: Array<{ name: string; value: string }>;
  request?: {
    headers: Array<{ name: string; value: string }>;
    body?: string;
  };
  responseBody: {
    kind: "json" | "text" | "xml" | "binary" | "empty" | "unavailable";
    contentType?: string;
    byteLength?: number;
    representation?: string;
    redacted: boolean;
    complete: boolean;
    unavailableReason?: string;
  };
}

export interface OperationResult {
  rowId: string;
  operationId: string;
  status: ResultStatus;
  httpStatus?: number;
  durationMs: number;
  assertions: AssertionResult[];
  error?: string;
  evidence?: ExecutionEvidence;
  /** Salidas validadas por ResponseMapper. Solo las consume el orquestador; nunca se publican. */
  outputs?: Record<string, unknown>;
}

export type OperationalEffect =
  | "NOT_EXECUTED"
  | "SUCCESS"
  | "PARTIAL"
  | "REJECTED"
  | "ERROR"
  | "UNKNOWN";

export interface OutputSelector {
  keyType: KeyType;
  keyValue?: string;
  keyValueFrom?: { producerStepId: string; outputName: string };
}

export interface InputBinding {
  fieldId: string;
  source: "output";
  producerStepId: string;
  outputName: string;
  select?: OutputSelector;
}

export interface OutputExpectation {
  outputName: string;
  equalsField: string;
}

export interface RelationshipCheck {
  relationId: string;
  outcome: "PASSED" | "FAILED" | "NOT_RUN";
}

export interface ExecutionStep {
  id: string;
  rowId: string;
  operationId: string;
  prerequisites: string[];
  status: ResultStatus | "PENDING" | "RUNNING" | "CANCELLED";
  commerceRef?: string;
  effect?: "READ" | "WRITE";
  bindings?: InputBinding[];
  requiredOutputs?: string[];
  expectations?: OutputExpectation[];
  blockedReason?: string;
  operationalEffect?: OperationalEffect;
  result?: OperationResult;
  /** Regresión: política de aserciones y variante del paso (trazabilidad, sin valores). */
  assertionPolicyId?: string;
  variantId?: string;
  mutation?: { fieldId: string; kind: "OMIT_FIELD" };
  evaluation?: import("../regression/AssertionResultCollector").RegressionEvaluation;
  relationshipChecks?: RelationshipCheck[];
  comparisonEvidence?: import("../regression/baseline/ResponseNormalizer").NormalizedComparisonField[];
}

export interface ExecutionPlan {
  runId: string;
  selectedRowIds: string[];
  steps: ExecutionStep[];
  valid: boolean;
  issues: ValidationIssue[];
  flowId?: string;
  flowVersion?: string;
  environmentId?: "DEMO";
  warnings?: string[];
  regressionProfileId?: string;
  variantId?: string;
}

export const KeyTypeSchema = z.enum([
  "USERIDENTIFICATION",
  "MSISDN",
  "EMAIL",
  "ALIAS",
  "MERCHANTID",
]);
export type KeyType = z.infer<typeof KeyTypeSchema>;

export const InputBindingSchema = z.object({
  fieldId: KeySchema,
  source: z.literal("output"),
  producerStepId: z.string().min(1).max(200),
  outputName: KeySchema,
  select: z
    .object({
      keyType: KeyTypeSchema,
      keyValue: z.string().min(1).max(200).optional(),
      keyValueFrom: z
        .object({
          producerStepId: z.string().min(1).max(200),
          outputName: KeySchema,
        })
        .optional(),
    })
    .refine(
      (select) =>
        (select.keyValue === undefined) !== (select.keyValueFrom === undefined),
      "El selector de llave requiere un valor literal o un productor, no ambos.",
    )
    .optional(),
});

export interface ValidationIssue {
  rowId: string;
  field?: string;
  message: string;
}

export interface GeneratedDatum {
  commerceRef?: string;
  stepId: string;
  kind: "MERCHANT_ID" | "BRANCH_MERCHANT_ID" | "KEY_ID" | "SECURITY_CODE";
  value: string;
}

export interface RunResult {
  runId: string;
  mode: "DEMO";
  runStatus?: "COMPLETED" | "CANCELLED" | "INTERRUPTED";
  /** Solo datos sintéticos de DEMO. Se muestran en la interfaz y no entran en journal ni informes. */
  generatedData?: GeneratedDatum[];
  executionSource?: "MOCK" | "LOOPBACK";
  /** Versión declarada por la fixture/servicio; no se usa como incompatibilidad por sí sola. */
  executionVersion?: string;
  startedAt: string;
  finishedAt: string;
  steps: ExecutionStep[];
  statusCounts: Record<ResultStatus, number>;
}

export type ExecutionEvent =
  | {
      type: "progress";
      runId: string;
      completed: number;
      total: number;
      step: ExecutionStep;
    }
  | { type: "finished"; result: RunResult }
  | { type: "cancelled"; runId: string };

export interface MappedRequest {
  headers: Record<string, string>;
  body: Record<string, unknown>;
  query: Record<string, string>;
  path: Record<string, string>;
}

export interface ExecutionEngine {
  execute(
    rowId: string,
    operationId: string,
    input: Record<string, unknown>,
  ): Promise<OperationResult>;
}
