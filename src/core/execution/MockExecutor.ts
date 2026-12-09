import type { ExecutionEngine, OperationResult } from "../domain/models";
import { captureMockEvidence } from "./EvidenceCollector";

export class MockExecutor implements ExecutionEngine {
  constructor(private readonly delayMs = 40) {}

  async execute(
    rowId: string,
    operationId: string,
    input: Record<string, unknown> = {},
  ): Promise<OperationResult> {
    await new Promise<void>((resolve) => setTimeout(resolve, this.delayMs));
    return {
      rowId,
      operationId,
      status: "PASSED",
      httpStatus: 200,
      durationMs: this.delayMs,
      assertions: [{ name: "Resultado DEMO simulado", passed: true }],
      evidence: captureMockEvidence(rowId, operationId, input, this.delayMs),
    };
  }
}
