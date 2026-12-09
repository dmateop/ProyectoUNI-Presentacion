import { describe, expect, test } from "vitest";
import { prepareRegressionExample } from "../../src/renderer/regression/RegressionView";

const example = {
  commerces: [{ ref: "COM-A", selected: true }],
  branches: [{ ref: "BR-A", selected: true }],
  keys: [{ ref: "KEY-A", selected: true }],
  qrs: [{ ref: "QR-A", selected: true }],
};

describe("ejemplo sintético de regresión", () => {
  test("adapta las selecciones al flujo del perfil sin mutar el ejemplo original", () => {
    const prepared = prepareRegressionExample(
      example,
      "FLOW-COMMERCE-ONLY",
    ) as typeof example;
    expect(prepared.commerces[0].selected).toBe(true);
    expect(prepared.branches[0].selected).toBe(false);
    expect(prepared.keys[0].selected).toBe(false);
    expect(prepared.qrs[0].selected).toBe(false);
    expect(example.branches[0].selected).toBe(true);
  });
});
