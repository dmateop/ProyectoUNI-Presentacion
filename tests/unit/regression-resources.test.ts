import { describe, expect, test } from "vitest";
import definitions from "../../resources/services/phase2.json";
import flowCatalog from "../../resources/profiles/flows.json";
import assertionManifest from "../../resources/assertions/manifest.json";
import regressionProfiles from "../../resources/profiles/regression.json";
import comparisonManifest from "../../resources/comparison/manifest.json";
import { FlowCatalogSchema } from "../../src/core/domain/workflow";
import { validateRegressionCatalog } from "../../src/core/regression/RegressionCatalog";

const operationIds = definitions.services.map((service) => service.id);
const flowIds = FlowCatalogSchema.parse(flowCatalog).flows.map((flow) => flow.id);

function load(overrides: { manifest?: unknown; profiles?: unknown } = {}) {
  return validateRegressionCatalog({
    manifest: overrides.manifest ?? structuredClone(assertionManifest),
    profiles: overrides.profiles ?? structuredClone(regressionProfiles),
    comparison: structuredClone(comparisonManifest),
    operationIds,
    flowIds,
  });
}

function manifestWith(mutate: (manifest: typeof assertionManifest) => void) {
  const copy = structuredClone(assertionManifest);
  mutate(copy);
  return copy;
}

describe("catálogo de regresión: recursos reales", () => {
  test("los perfiles, políticas y aserciones versionados son consistentes entre sí", () => {
    const catalog = load();
    expect(catalog.profiles.map((profile) => profile.profileId)).toEqual([
      "REG-COMMERCE",
      "REG-BRANCH",
      "REG-QR-STATIC",
      "REG-QR-DYNAMIC",
      "REG-NEGATIVE",
    ]);
    expect(catalog.manifest.policies.every((policy) => policy.reviewStatus === "DEMO_ONLY")).toBe(true);
    expect(catalog.comparison.policies[0]?.comparisonPolicyId).toBe("DEMO-COMPARISON-V1");
  });

  test("los perfiles sin soporte suficiente quedan pendientes con motivo y no ejecutables", () => {
    const catalog = load();
    const pending = catalog.profiles.filter((profile) => profile.status === "PENDING");
    expect(pending.map((profile) => profile.profileId)).toEqual(["REG-QR-DYNAMIC"]);
    expect(pending.every((profile) => (profile.pendingReason ?? "").length > 0)).toBe(true);
  });

  test("cada variante positiva declara una política por operación con tipo coincidente", () => {
    const catalog = load();
    for (const profile of catalog.profiles) {
      for (const variant of profile.variants) {
        for (const ref of variant.policies) {
          const policy = catalog.manifest.policies.find((item) => item.policyId === ref.assertionPolicyId);
          expect(policy?.operationId).toBe(ref.operationId);
          expect(policy?.variantKind).toBe(variant.kind);
        }
      }
    }
  });
});

describe("catálogo de regresión: rechazos explícitos", () => {
  test("rechaza políticas sobre operaciones desconocidas", () => {
    const manifest = manifestWith((m) => {
      m.policies[0].operationId = "operacionInexistente";
    });
    expect(() => load({ manifest })).toThrow("operación desconocida");
  });

  test("rechaza aserciones sin definición en el catálogo", () => {
    const manifest = manifestWith((m) => {
      m.policies[0].requiredAssertions.push("COM.REG.NO_DEFINIDA");
    });
    expect(() => load({ manifest })).toThrow("aserción sin catálogo COM.REG.NO_DEFINIDA");
  });

  test("rechaza que una misma aserción sea obligatoria y opcional a la vez", () => {
    const manifest = manifestWith((m) => {
      m.policies[0].optionalAssertions = ["COM.REG.HTTP"];
    });
    expect(() => load({ manifest })).toThrow("no pueden repetirse");
  });

  test("rechaza códigos HTTP vacíos o fuera de rango", () => {
    const empty = manifestWith((m) => {
      m.policies[0].expectedHttp = [];
    });
    expect(() => load({ manifest: empty })).toThrow();
    const outOfRange = manifestWith((m) => {
      m.policies[0].expectedHttp = [999];
    });
    expect(() => load({ manifest: outOfRange })).toThrow();
  });

  test("rechaza IDs de política con formato libre", () => {
    const manifest = manifestWith((m) => {
      m.policies[0].policyId = "../politica";
    });
    expect(() => load({ manifest })).toThrow();
  });

  test("rechaza perfiles que apuntan a una plantilla de flujo inexistente", () => {
    const profiles = structuredClone(regressionProfiles);
    profiles.profiles[0].workflowTemplateId = "FLOW-INVENTADO";
    expect(() => load({ profiles })).toThrow("plantilla de flujo desconocida");
  });

  test("rechaza variantes que usan una política de otra operación o de otro tipo", () => {
    const profiles = structuredClone(regressionProfiles);
    profiles.profiles[0].variants[0].policies[0].operationId = "registerBranch";
    expect(() => load({ profiles })).toThrow("corresponde a registerCommerce");
    const wrongKind = structuredClone(regressionProfiles);
    wrongKind.profiles[0].variants[0].kind = "NEGATIVE";
    wrongKind.profiles[0].variants[0].mutation = { fieldId: "commerceName", kind: "OMIT_FIELD" };
    expect(() => load({ profiles: wrongKind })).toThrow("incompatible");
  });

  test("rechaza variantes negativas sin mutación y positivas con mutación", () => {
    const negativeWithoutMutation = structuredClone(regressionProfiles);
    negativeWithoutMutation.profiles[4].variants[0].mutation = undefined as never;
    expect(() => load({ profiles: negativeWithoutMutation })).toThrow();
    const positiveWithMutation = structuredClone(regressionProfiles);
    positiveWithMutation.profiles[0].variants[0].mutation = { fieldId: "commerceName", kind: "OMIT_FIELD" } as never;
    expect(() => load({ profiles: positiveWithMutation })).toThrow();
  });

  test("rechaza un perfil pendiente sin motivo", () => {
    const profiles = structuredClone(regressionProfiles);
    delete profiles.profiles[3].pendingReason;
    expect(() => load({ profiles })).toThrow("debe indicar el motivo");
  });

  test("rechaza perfiles que no son sintéticos o no son de regresión", () => {
    const notSynthetic = structuredClone(regressionProfiles) as Record<string, unknown>;
    (notSynthetic.profiles as Record<string, unknown>[])[0].syntheticOnly = false;
    expect(() => load({ profiles: notSynthetic })).toThrow();
    const wrongMode = structuredClone(regressionProfiles) as Record<string, unknown>;
    (wrongMode.profiles as Record<string, unknown>[])[0].mode = "DEMO";
    expect(() => load({ profiles: wrongMode })).toThrow();
  });
});
