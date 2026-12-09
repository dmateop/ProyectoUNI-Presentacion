import { describe, expect, test } from "vitest";
import {
  RegressionApproveSchema,
  RegressionCompareSchema,
  RegressionRunSchema,
} from "../../src/shared/contracts";

describe("contratos IPC de regresión", () => {
  test("rechaza profileId y engine inválidos", () => {
    expect(() =>
      RegressionRunSchema.parse({
        profileId: "REG-invalid",
        engine: "REAL",
        workspace: {},
      }),
    ).toThrow();
  });

  test("rechaza workspace excesivo", () => {
    expect(() =>
      RegressionRunSchema.parse({
        profileId: "REG-COMMERCE",
        engine: "MOCK",
        workspace: "x".repeat(1_000_001),
      }),
    ).toThrow("El workspace supera el tamaño local permitido.");
  });

  test("rechaza runId no UUID y motivo vacío", () => {
    expect(() =>
      RegressionApproveSchema.parse({
        runId: "no-es-uuid",
        label: "base",
        reason: "",
      }),
    ).toThrow();
    expect(() =>
      RegressionCompareSchema.parse({
        runId: "no-es-uuid",
        baselineId: "tampoco",
      }),
    ).toThrow();
  });
});
