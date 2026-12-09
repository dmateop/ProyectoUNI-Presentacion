import type { ComparisonPolicy } from "../schemas";

export interface NormalizedComparisonField {
  path: string;
  mode: "EXACT" | "SYMBOLIC_REFERENCE" | "VOLATILE_FORMAT" | "SET" | "SEQUENCE";
  required: boolean;
  state: "PRESENT" | "MISSING" | "INVALID";
  value?: string | number | boolean | null;
  symbol?: string;
  format?: string;
}

/**
 * Produces a bounded, allow-listed projection. It never evaluates expressions,
 * traverses prototypes, or returns complete response bodies.
 */
export function normalizeResponse(
  policy: ComparisonPolicy,
  operationId: string,
  variantKind: "POSITIVE" | "NEGATIVE",
  response: unknown,
): NormalizedComparisonField[] {
  const operation = policy.operations.find(
    (item) =>
      item.operationId === operationId && item.variantKind === variantKind,
  );
  if (!operation) return [];
  return operation.rules.map((rule) => {
    const value =
      readPath(response, rule.path) ??
      (rule.outputName &&
      response !== null &&
      typeof response === "object" &&
      !Array.isArray(response)
        ? (response as Record<string, unknown>)[rule.outputName]
        : undefined);
    if (value === undefined) {
      return {
        path: rule.path,
        mode: rule.mode,
        required: rule.required,
        state: "MISSING",
        ...(rule.format ? { format: rule.format } : {}),
      };
    }
    if (rule.mode === "SYMBOLIC_REFERENCE") {
      return {
        path: rule.path,
        mode: rule.mode,
        required: rule.required,
        state: "PRESENT",
        symbol: rule.outputName ?? rule.path.slice(1).replaceAll("/", "."),
      };
    }
    if (
      rule.mode === "SET" ||
      rule.mode === "SEQUENCE" ||
      rule.mode === "VOLATILE_FORMAT"
    ) {
      return {
        path: rule.path,
        mode: rule.mode,
        required: rule.required,
        state: "PRESENT",
        format: rule.format,
        value: typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean" ||
          value === null
          ? value
          : Array.isArray(value)
            ? `[${value.length} items]`
            : "[object]",
      };
    }
    if (
      typeof value !== "string" &&
      typeof value !== "number" &&
      typeof value !== "boolean" &&
      value !== null
    ) {
      return {
        path: rule.path,
        mode: rule.mode,
        required: rule.required,
        state: "INVALID",
      };
    }
    return {
      path: rule.path,
      mode: rule.mode,
      required: rule.required,
      state: "PRESENT",
      value,
    };
  });
}

function readPath(value: unknown, path: string): unknown {
  const segments = path
    .split("/")
    .slice(1)
    .filter((segment) => segment.length > 0);
  if (segments.length > 12) return undefined;
  let current: unknown = value;
  for (const segment of segments) {
    if (
      current === null ||
      typeof current !== "object" ||
      Array.isArray(current) ||
      !Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
