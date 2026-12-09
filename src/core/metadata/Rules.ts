import { z } from "zod";

export const safeKey = (value: string): boolean =>
  /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value) &&
  !["__proto__", "constructor", "prototype"].includes(value);

export const safePath = (value: string): boolean =>
  value
    .split(".")
    .every((part) => safeKey(part) || /^(0|[1-9]\d{0,2})$/.test(part));

export const KeySchema = z.string().refine(safeKey, "Clave no permitida");
export const PathSchema = z.string().refine(safePath, "Ruta no permitida");
const ScalarSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const AtomSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("equals"), field: KeySchema, value: ScalarSchema }),
  z.object({
    op: z.literal("in"),
    field: KeySchema,
    values: z.array(ScalarSchema).max(100),
  }),
  z.object({ op: z.literal("present"), field: KeySchema }),
]);
export const PredicateSchema = z.union([
  AtomSchema,
  z.object({
    op: z.enum(["all", "any"]),
    rules: z.array(AtomSchema).min(1).max(20),
  }),
]);
export type Predicate = z.infer<typeof PredicateSchema>;

export function matches(
  rule: Predicate,
  row: Readonly<Record<string, unknown>>,
): boolean {
  switch (rule.op) {
    case "equals":
      return row[rule.field] === rule.value;
    case "in":
      return rule.values.includes(
        row[rule.field] as z.infer<typeof ScalarSchema>,
      );
    case "present":
      return (
        row[rule.field] !== undefined &&
        row[rule.field] !== null &&
        row[rule.field] !== ""
      );
    case "all":
      return rule.rules.every((item) => matches(item, row));
    case "any":
      return rule.rules.some((item) => matches(item, row));
  }
}

export function assertSafeValue(value: unknown, depth = 0): void {
  if (depth > 12) throw new Error("Estructura demasiado profunda.");
  if (Array.isArray(value)) {
    if (value.length > 500) throw new Error("Array demasiado grande.");
    value.forEach((item) => assertSafeValue(item, depth + 1));
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (!safeKey(key)) throw new Error("Clave de objeto no permitida.");
      assertSafeValue(child, depth + 1);
    }
  }
}
