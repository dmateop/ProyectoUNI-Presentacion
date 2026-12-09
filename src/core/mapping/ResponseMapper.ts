import type { ServiceDefinition } from "../domain/models";
import { safePath } from "../metadata/Rules";

export class ResponseMapper {
  extract<T>(response: unknown, path: string): T | undefined {
    if (!safePath(path)) throw new Error("Ruta de respuesta no permitida.");
    return path.split(".").reduce<unknown>((current, segment) => {
      if (typeof current !== "object" || current === null) return undefined;
      return (current as Record<string, unknown>)[segment];
    }, response) as T | undefined;
  }

  map(
    response: unknown,
    bindings: NonNullable<ServiceDefinition["responses"]>,
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const binding of bindings) {
      if (binding.reviewStatus !== "VERIFIED")
        throw new Error(`${binding.field}: binding pendiente de revisión.`);
      const value = this.extract<unknown>(response, binding.path);
      if (value === undefined) continue;
      const valid =
        binding.dataType === "array"
          ? Array.isArray(value)
          : binding.dataType === "object"
            ? typeof value === "object" &&
              value !== null &&
              !Array.isArray(value)
            : typeof value === binding.dataType;
      if (!valid)
        throw new Error(`${binding.field}: tipo de respuesta inválido.`);
      result[binding.field] = value;
    }
    return result;
  }
}
