import type {
  AssertionResult,
  OperationalEffect,
  ResultStatus,
} from "../domain/models";

/**
 * Efecto operativo observado (lo que hizo el servicio), separado de la
 * evaluación (si cumple las aserciones). Un HTTP 2xx no acredita éxito funcional.
 */
export function operationalEffectOf(
  status: ResultStatus | "PENDING" | "RUNNING" | "CANCELLED",
  httpStatus: number | undefined,
): OperationalEffect {
  if (status === "BLOCKED" || status === "SKIPPED" || status === "CANCELLED") {
    return "NOT_EXECUTED";
  }
  if (status === "PENDING" || status === "RUNNING") return "NOT_EXECUTED";
  if (status === "UNKNOWN" || httpStatus === undefined) {
    return status === "ERROR" ? "ERROR" : "UNKNOWN";
  }
  if (httpStatus === 206) return "PARTIAL";
  if (httpStatus >= 200 && httpStatus < 300) return "SUCCESS";
  if (httpStatus >= 400 && httpStatus < 500) return "REJECTED";
  return "ERROR";
}

export class ResultClassifier {
  classify(
    httpStatus: number | undefined,
    assertions: readonly AssertionResult[],
    error?: string,
    expectedStatus?: number,
    ambiguous = false,
  ): ResultStatus {
    if (ambiguous) return "UNKNOWN";
    if (error) return "ERROR";
    if (httpStatus === undefined) return "UNKNOWN";
    if (assertions.some((assertion) => !assertion.passed)) return "FAILED";
    if (assertions.length === 0) return "UNVERIFIED";
    if (expectedStatus !== undefined) {
      return httpStatus === expectedStatus ? "PASSED" : "FAILED";
    }
    return httpStatus >= 200 && httpStatus < 300 ? "PASSED" : "FAILED";
  }
}
