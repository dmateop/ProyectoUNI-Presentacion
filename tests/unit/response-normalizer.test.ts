import { describe, expect, test } from "vitest";
import { normalizeResponse } from "../../src/core/regression/baseline/ResponseNormalizer";
import type { ComparisonPolicy } from "../../src/core/regression/schemas";

const policy: ComparisonPolicy = {
  comparisonPolicyId: "DEMO-COMPARISON-V1",
  version: 1,
  reviewStatus: "DEMO_ONLY",
  arrayRules: { assertions: "SET", generatedKinds: "SET" },
  duplicateLogicalKeys: "REJECT",
  operations: [{
    operationId: "registerCommerce",
    variantKind: "POSITIVE",
    rules: [
      { path: "/MerchantID", mode: "SYMBOLIC_REFERENCE", required: true, outputName: "merchantId" },
      { path: "/Status", mode: "EXACT", required: true },
      { path: "/EndDt", mode: "VOLATILE_FORMAT", required: false, format: "contract-date" },
    ],
  }],
};

describe("normalizador declarativo de respuestas", () => {
  test("solo proyecta rutas declaradas y simboliza IDs", () => {
    const result = normalizeResponse(policy, "registerCommerce", "POSITIVE", {
      MerchantID: "00000900",
      Status: "OK",
      EndDt: "2026-01-01",
      secret: "no debe salir",
    });
    expect(result).toEqual([
      expect.objectContaining({ path: "/MerchantID", symbol: "merchantId" }),
      expect.objectContaining({ path: "/Status", value: "OK" }),
      expect.objectContaining({ path: "/EndDt", mode: "VOLATILE_FORMAT" }),
    ]);
    expect(JSON.stringify(result)).not.toContain("00000900");
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  test("distingue ausencias obligatorias y opcionales", () => {
    const result = normalizeResponse(policy, "registerCommerce", "POSITIVE", {});
    expect(result[0]).toEqual(expect.objectContaining({ state: "MISSING", required: true }));
    expect(result[2]).toEqual(expect.objectContaining({ state: "MISSING", required: false }));
  });
});
