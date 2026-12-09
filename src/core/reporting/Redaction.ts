export function redactText(value: string): string {
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(
      /(authorization|proxy-authorization|x-api-key|set-cookie|cookie|access[_-]?token|refresh[_-]?token|password|secret|client[_-]?secret)(\s*[:=]\s*)[^\s,;]+/gi,
      "$1$2[REDACTED]",
    );
}

export function redactValue<T>(value: T): T {
  if (typeof value === "string") return redactText(value) as T;
  if (Array.isArray(value)) return value.map(redactValue) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        /authorization|password|secret|token|cookie|api.?key/i.test(key)
          ? "[REDACTED]"
          : redactValue(child),
      ]),
    ) as T;
  }
  return value;
}
