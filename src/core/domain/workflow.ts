import { z } from "zod";
import { KeySchema } from "../metadata/Rules";
import { KeyTypeSchema } from "./models";

export const WorkflowRefSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/, "Referencia local no válida.");

export const WorkflowFieldValueSchema = z.union([
  z.string().max(500),
  z.number().finite(),
  z.boolean(),
]);

const FieldsSchema = z.record(KeySchema, WorkflowFieldValueSchema);

export const WorkflowCommerceSchema = z.object({
  ref: WorkflowRefSchema,
  selected: z.boolean(),
  origin: z.enum(["NEW", "EXISTING"]),
  merchantId: z
    .string()
    .regex(/^\d{1,20}$/, "Merchant ID existente: solo dígitos, como texto.")
    .optional(),
  fields: FieldsSchema,
});

export const WorkflowBranchSchema = z.object({
  ref: WorkflowRefSchema,
  commerceRef: WorkflowRefSchema,
  selected: z.boolean(),
  fields: FieldsSchema,
});

export const WorkflowKeySchema = z.object({
  ref: WorkflowRefSchema,
  commerceRef: WorkflowRefSchema,
  selected: z.boolean(),
  mode: z.enum(["VERIFY_EXISTING", "REGISTER_NEW"]),
  keyType: KeyTypeSchema,
  keyValue: z
    .string()
    .max(200)
    .describe(
      "Valor de búsqueda. Vacío solo para MERCHANTID: se deriva del Merchant ID del comercio.",
    ),
});

export const WorkflowQrSchema = z.object({
  ref: WorkflowRefSchema,
  commerceRef: WorkflowRefSchema,
  keyRef: WorkflowRefSchema,
  selected: z.boolean(),
  queryAfterCreation: z.boolean(),
  fields: FieldsSchema,
});

export const WorkflowTerminalSchema = z.object({
  ref: WorkflowRefSchema,
  commerceRef: WorkflowRefSchema,
  selected: z.boolean(),
  fields: FieldsSchema,
});

function assertUnique(
  items: readonly { ref: string }[],
  label: string,
): string | undefined {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.ref)) return `${label}: referencia duplicada ${item.ref}.`;
    seen.add(item.ref);
  }
  return undefined;
}

export const WorkflowWorkspaceSchema = z
  .object({
    schemaVersion: z.literal(1),
    environmentId: z.literal("DEMO"),
    commerces: z.array(WorkflowCommerceSchema).max(100),
    branches: z.array(WorkflowBranchSchema).max(300),
    keys: z.array(WorkflowKeySchema).max(300),
    qrs: z.array(WorkflowQrSchema).max(300),
    terminals: z.array(WorkflowTerminalSchema).max(100),
  })
  .superRefine((workspace, ctx) => {
    for (const [label, items] of [
      ["Comercios", workspace.commerces],
      ["Sucursales", workspace.branches],
      ["Llaves", workspace.keys],
      ["QR", workspace.qrs],
      ["Terminales", workspace.terminals],
    ] as const) {
      const message = assertUnique(items, label);
      if (message) ctx.addIssue({ code: "custom", message });
    }
  });

export const WORKSPACE_FILE_MAX_BYTES = 1_000_000;

/** Lee un workspace desde texto (archivo importado) con límite de tamaño y validación completa. */
export function parseWorkspaceText(text: string): WorkflowWorkspace {
  if (Buffer.byteLength(text, "utf8") > WORKSPACE_FILE_MAX_BYTES) {
    throw new Error("El archivo de workspace supera el tamaño permitido.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("El archivo de workspace no contiene JSON válido.");
  }
  return WorkflowWorkspaceSchema.parse(parsed);
}

export const FlowComponentSchema = z.enum([
  "commerce",
  "branches",
  "keys",
  "qrs",
]);

export const FlowTemplateSchema = z.object({
  id: z.string().regex(/^FLOW-[A-Z0-9-]+$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  label: z.string().min(1),
  commerceOrigins: z.array(z.enum(["NEW", "EXISTING"])).min(1),
  components: z.array(FlowComponentSchema).min(1),
});

export const FlowCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  reviewStatus: z.literal("NEEDS_REVIEW"),
  pending: z.object({
    terminals: z.string().min(1),
    keyRegistration: z.string().min(1),
  }),
  flows: z.array(FlowTemplateSchema).min(1),
});

export type WorkflowCommerce = z.infer<typeof WorkflowCommerceSchema>;
export type WorkflowBranch = z.infer<typeof WorkflowBranchSchema>;
export type WorkflowKey = z.infer<typeof WorkflowKeySchema>;
export type WorkflowQr = z.infer<typeof WorkflowQrSchema>;
export type WorkflowTerminal = z.infer<typeof WorkflowTerminalSchema>;
export type WorkflowWorkspace = z.infer<typeof WorkflowWorkspaceSchema>;
export type FlowTemplate = z.infer<typeof FlowTemplateSchema>;
export type FlowCatalog = z.infer<typeof FlowCatalogSchema>;

export const ELIGIBLE_KEY_STATUSES: readonly string[] = ["ACTIVE"];

export const CAMERA_COMPONENTS: Readonly<Record<string, readonly string[]>> = {
  ENT: ["ENT"],
  GOU: ["GOU"],
  GOUENT: ["ENT", "GOU"],
};
