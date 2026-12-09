import { describe, expect, test } from "vitest";
import definitions from "../../resources/services/phase2.json";
import flowCatalog from "../../resources/profiles/flows.json";
import assertionManifest from "../../resources/assertions/manifest.json";
import regressionProfiles from "../../resources/profiles/regression.json";
import type { ExecutionEngine, OperationResult } from "../../src/core/domain/models";
import { FlowCatalogSchema } from "../../src/core/domain/workflow";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { SyntheticFlowExecutor } from "../../src/core/execution/SyntheticFlowBackend";
import { validateRegressionCatalog, type RegressionCatalog } from "../../src/core/regression/RegressionCatalog";
import { applyRegressionVariant } from "../../src/core/regression/RegressionPlan";
import { evaluateAssertions } from "../../src/core/regression/AssertionResultCollector";
import { observeAssertions } from "../../src/core/regression/assertionChecks";
import type { AssertionPolicy } from "../../src/core/regression/schemas";
import { baseWorkspace, build, setup } from "../support/workflowFixtures";

const flowIds = FlowCatalogSchema.parse(flowCatalog).flows.map((flow) => flow.id);
const operationIds = definitions.services.map((service) => service.id);

function catalog(): RegressionCatalog {
  return validateRegressionCatalog({
    manifest: structuredClone(assertionManifest),
    profiles: structuredClone(regressionProfiles),
    operationIds,
    flowIds,
  });
}

function profile(profileId: string) {
  const found = catalog().profiles.find((item) => item.profileId === profileId);
  if (!found) throw new Error(`Perfil ausente: ${profileId}`);
  return found;
}

function policyMap(cat: RegressionCatalog, profileId: string): Map<string, AssertionPolicy> {
  const variant = profile(profileId).variants[0];
  return new Map(
    variant.policies.map((ref) => {
      const policy = cat.manifest.policies.find((item) => item.policyId === ref.assertionPolicyId);
      if (!policy) throw new Error("Política ausente en el test.");
      return [ref.operationId, policy];
    }),
  );
}

function qrWorkspace() {
  const workspace = commerceOnlyWorkspace();
  workspace.keys[0].selected = true;
  workspace.qrs[0].selected = true;
  return workspace;
}

function prepareRegression(profileId: string, workspace = qrWorkspace()) {
  const cat = catalog();
  const { services, validator, backend } = setup();
  const built = build(workspace, profile(profileId).workflowTemplateId, services, validator);
  const variant = profile(profileId).variants[0];
  const prepared = applyRegressionVariant({
    prepared: built,
    profileId,
    variant,
    catalog: cat,
    services,
    validator,
  });
  const policies = policyMap(cat, profileId);
  const regressionExecutor = new SyntheticFlowExecutor(backend, services, undefined, undefined, policies);
  return { cat, services, validator, backend, executor: regressionExecutor, prepared, policies };
}

function commerceOnlyWorkspace() {
  const workspace = baseWorkspace();
  workspace.branches.forEach((item) => (item.selected = false));
  workspace.keys.forEach((item) => (item.selected = false));
  workspace.qrs.forEach((item) => (item.selected = false));
  workspace.commerces[1].selected = false;
  return workspace;
}

describe("evaluación de aserciones por política", () => {
  const policy: AssertionPolicy = {
    policyId: "TEST-POLICY-V1",
    version: 1,
    operationId: "registerCommerce",
    variantKind: "POSITIVE",
    reviewStatus: "DEMO_ONLY",
    source: "test",
    expectedHttp: [201],
    expectedBusinessCodes: ["OK"],
    requiredAssertions: ["COM.REG.HTTP", "COM.REG.MERCHANT_ID"],
    optionalAssertions: ["COM.REG.JSON"],
  };
  const catalogEntries = catalog().manifest.catalog;
  const run = (observed: { name: string; passed: boolean; error?: boolean }[]) =>
    evaluateAssertions({ policy, catalog: catalogEntries, observed, stepId: "s", variantId: "v" });

  test("una obligatoria ausente es NOT_RUN y la evaluación es UNVERIFIED, nunca PASSED", () => {
    const result = run([{ name: "COM.REG.HTTP", passed: true }]);
    expect(result.results.find((item) => item.assertionId === "COM.REG.MERCHANT_ID")?.outcome).toBe("NOT_RUN");
    expect(result.aggregate).toBe("UNVERIFIED");
  });

  test("un duplicado idéntico (evento y summary) cuenta una sola vez", () => {
    const result = run([
      { name: "COM.REG.HTTP", passed: true },
      { name: "COM.REG.HTTP", passed: true },
      { name: "COM.REG.MERCHANT_ID", passed: true },
    ]);
    expect(result.results.filter((item) => item.assertionId === "COM.REG.HTTP")).toHaveLength(1);
    expect(result.aggregate).toBe("PASSED");
  });

  test("un duplicado contradictorio o un error de script produce ERROR", () => {
    expect(
      run([
        { name: "COM.REG.HTTP", passed: true },
        { name: "COM.REG.HTTP", passed: false },
        { name: "COM.REG.MERCHANT_ID", passed: true },
      ]).aggregate,
    ).toBe("ERROR");
    expect(
      run([
        { name: "COM.REG.HTTP", passed: false, error: true },
        { name: "COM.REG.MERCHANT_ID", passed: true },
      ]).aggregate,
    ).toBe("ERROR");
  });

  test("una aserción no declarada es hallazgo y ERROR", () => {
    const result = run([
      { name: "COM.REG.HTTP", passed: true },
      { name: "COM.REG.MERCHANT_ID", passed: true },
      { name: "Newman reportó aserciones fallidas.", passed: false },
    ]);
    expect(result.aggregate).toBe("ERROR");
    expect(result.findings[0]).toMatch(/no declarada/);
  });

  test("una opcional no observada se muestra como SKIPPED sin cambiar la evaluación", () => {
    const result = run([
      { name: "COM.REG.HTTP", passed: true },
      { name: "COM.REG.MERCHANT_ID", passed: true },
    ]);
    expect(result.results.find((item) => item.assertionId === "COM.REG.JSON")?.outcome).toBe("SKIPPED");
    expect(result.aggregate).toBe("PASSED");
  });

  test("un fallo prevalece sobre una obligatoria ausente y conserva ambas causas", () => {
    const result = run([{ name: "COM.REG.HTTP", passed: false }]);
    expect(result.aggregate).toBe("FAILED");
    expect(result.results.map((item) => item.outcome)).toEqual(expect.arrayContaining(["FAILED", "NOT_RUN"]));
  });
});

describe("paridad de comprobaciones DEMO con el script aprobado", () => {
  const cat = catalog();
  const commercePolicy = cat.manifest.policies.find((item) => item.policyId === "DEMO-REGISTER-COMMERCE-POS-V1");
  if (!commercePolicy) throw new Error("Política de alta ausente.");

  test("una respuesta de alta correcta cumple todas las obligatorias", () => {
    const observed = observeAssertions(commercePolicy, {
      httpCode: 201,
      body: { mode: "synthetic-stateful", MerchantID: "00000001", Status: "OK" },
    });
    expect(observed.every((item) => item.passed)).toBe(true);
  });

  test("un 206 parcial o un cuerpo sin identificador no cumplen las obligatorias", () => {
    const partial = observeAssertions(commercePolicy, { httpCode: 206, body: { Status: "PARTIAL" } });
    expect(partial.find((item) => item.name === "COM.REG.HTTP")?.passed).toBe(false);
    const noId = observeAssertions(commercePolicy, { httpCode: 201, body: { Status: "OK" } });
    expect(noId.find((item) => item.name === "COM.REG.MERCHANT_ID")?.passed).toBe(false);
  });
});

describe("ejecución DEMO de perfiles de regresión", () => {
  test("REG-COMMERCE: la alta cumple su política y cada paso tiene evaluación trazable", async () => {
    const { cat, prepared, validator, services, executor } = prepareRegression("REG-COMMERCE", commerceOnlyWorkspace());
    expect(prepared.plan.valid).toBe(true);
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
      policyById: new Map(cat.manifest.policies.map((policy) => [policy.policyId, policy])),
      catalog: cat.manifest.catalog,
    }).execute(prepared.plan, prepared.rows, services, executor);
    expect(result.steps.map((step) => step.status)).toEqual(["PASSED"]);
    expect(result.steps[0].evaluation?.aggregate).toBe("PASSED");
    expect(result.steps[0].assertionPolicyId).toBe("DEMO-REGISTER-COMMERCE-POS-V1");
    expect(result.steps[0].variantId).toBe("positive-commerce");
  });

  test("REG-QR-STATIC: cada operación se evalúa con su propia política y el resultado no contiene valores de aserción", async () => {
    const { cat, prepared, validator, services, executor } = prepareRegression("REG-QR-STATIC");
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
      policyById: new Map(cat.manifest.policies.map((policy) => [policy.policyId, policy])),
      catalog: cat.manifest.catalog,
    }).execute(prepared.plan, prepared.rows, services, executor);
    expect(result.steps.every((step) => step.status === "PASSED")).toBe(true);
    const policiesUsed = new Set(result.steps.map((step) => step.assertionPolicyId));
    expect(policiesUsed).toEqual(
      new Set(["DEMO-REGISTER-COMMERCE-POS-V1", "DEMO-VERIFY-COMMERCE-POS-V1", "DEMO-REGISTER-QR-POS-V1", "DEMO-QUERY-QR-POS-V1"]),
    );
    expect(JSON.stringify(result)).not.toContain('"outputs"');
    expect(result.generatedData?.every((item) => item.kind !== undefined)).toBe(true);
  }, 60_000);

  test("REG-NEGATIVE: la omisión autorizada de nombre se rechaza con 400, aprueba la negativa y no produce identificador", async () => {
    const cat = catalog();
    const { services, validator, backend } = setup();
    const built = build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
    const prepared = applyRegressionVariant({
      prepared: built,
      profileId: "REG-NEGATIVE",
      variant: profile("REG-NEGATIVE").variants[0],
      catalog: cat,
      services,
      validator,
    });
    expect(prepared.plan.valid).toBe(true);
    expect(prepared.rows[0]).not.toHaveProperty("commerceName");
    const policies = policyMap(cat, "REG-NEGATIVE");
    const executor = new SyntheticFlowExecutor(backend, services, undefined, undefined, policies);
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
      policyById: new Map(cat.manifest.policies.map((policy) => [policy.policyId, policy])),
      catalog: cat.manifest.catalog,
    }).execute(prepared.plan, prepared.rows, services, executor);
    const step = result.steps[0];
    expect(step.status).toBe("PASSED");
    expect(step.operationalEffect).toBe("REJECTED");
    expect(step.result?.httpStatus).toBe(400);
    expect(step.mutation).toEqual({ fieldId: "commerceName", kind: "OMIT_FIELD" });
    expect(backend.invocations[0].created).toBeUndefined();
  });

  test("REG-14: una negativa aceptada inesperadamente es FAILED con efecto SUCCESS separado", async () => {
    const cat = catalog();
    const { services, validator } = setup();
    const built = build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
    const prepared = applyRegressionVariant({
      prepared: built,
      profileId: "REG-NEGATIVE",
      variant: profile("REG-NEGATIVE").variants[0],
      catalog: cat,
      services,
      validator,
    });
    const negative = cat.manifest.policies.find((item) => item.policyId === "DEMO-REGISTER-COMMERCE-NEG-V1");
    if (!negative) throw new Error("Política negativa ausente.");
    const accepting: ExecutionEngine = {
      async execute(rowId, operationId): Promise<OperationResult> {
        const body = { mode: "synthetic-stateful", MerchantID: "00000042", Status: "OK" };
        return {
          rowId,
          operationId,
          status: "PASSED",
          httpStatus: 201,
          durationMs: 0,
          assertions: observeAssertions(negative, { httpCode: 201, body }),
          outputs: { merchantId: "00000042" },
        };
      },
    };
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
      policyById: new Map(cat.manifest.policies.map((policy) => [policy.policyId, policy])),
      catalog: cat.manifest.catalog,
    }).execute(prepared.plan, prepared.rows, services, accepting);
    expect(result.steps[0].status).toBe("FAILED");
    expect(result.steps[0].operationalEffect).toBe("SUCCESS");
  });

  test("REG-09: una respuesta sin las obligatorias de la política no bloquea la regresión como aprobada", async () => {
    const { cat, prepared, validator, services, executor } = prepareRegression("REG-QR-STATIC");
    const partial: ExecutionEngine = {
      async execute(rowId, operationId, input) {
        const real = await executor.execute(rowId, operationId, input);
        if (operationId !== "registerCommerce") return real;
        return { ...real, assertions: real.assertions.filter((item) => item.name !== "COM.REG.MERCHANT_ID") };
      },
    };
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, undefined, {
      policyById: new Map(cat.manifest.policies.map((policy) => [policy.policyId, policy])),
      catalog: cat.manifest.catalog,
    }).execute(prepared.plan, prepared.rows, services, partial);
    expect(result.steps[0].status).toBe("UNVERIFIED");
    expect(result.steps.find((step) => step.operationId === "verificationCommerce")?.status).toBe("BLOCKED");
  });
});

describe("variantes: rechazos antes del envío", () => {
  test("una mutación sobre campo no autorizado o sobre cabecera deja el plan inválido sin invocaciones", () => {
    const cat = catalog();
    const { services, validator, backend } = setup();
    const built = build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
    const bad = structuredClone(profile("REG-NEGATIVE").variants[0]);
    bad.mutation = { fieldId: "camera", kind: "OMIT_FIELD" };
    const forbidden = applyRegressionVariant({ prepared: built, profileId: "REG-NEGATIVE", variant: bad, catalog: cat, services, validator });
    expect(forbidden.plan.valid).toBe(false);
    expect(forbidden.plan.issues.map((issue) => issue.message).join(" ")).toMatch(/no autorizada/);
    expect(backend.invocations).toHaveLength(0);
  });

  test("una variante sin política para una operación del flujo no se ejecuta", () => {
    const cat = catalog();
    const { services, validator } = setup();
    const built = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const partialVariant = structuredClone(profile("REG-QR-STATIC").variants[0]);
    partialVariant.policies = partialVariant.policies.filter((item) => item.operationId !== "queryQR");
    const result = applyRegressionVariant({ prepared: built, profileId: "REG-QR-STATIC", variant: partialVariant, catalog: cat, services, validator });
    expect(result.plan.valid).toBe(false);
    expect(result.plan.issues.map((issue) => issue.message).join(" ")).toMatch(/Sin política de aserciones para queryQR/);
  });

  test("una mutación negativa sobre un campo de otro servicio o no declarado en metadatos se rechaza", () => {
    const cat = catalog();
    const { services, validator } = setup();
    const built = build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
    const unknown = structuredClone(profile("REG-NEGATIVE").variants[0]);
    unknown.mutation = { fieldId: "noExiste", kind: "OMIT_FIELD" };
    const result = applyRegressionVariant({ prepared: built, profileId: "REG-NEGATIVE", variant: unknown, catalog: cat, services, validator });
    expect(result.plan.valid).toBe(false);
  });
});

describe("variantes negativas: límites de seguridad y de integridad", () => {
  test("REG-15: la mutación no puede alterar banco, cabeceras ni campos sin mutación declarada", () => {
    const cat = catalog();
    const { services, validator } = setup();
    for (const fieldId of ["commerceBankId", "companyId"]) {
      const built = build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
      const variant = structuredClone(profile("REG-NEGATIVE").variants[0]);
      variant.mutation = { fieldId, kind: "OMIT_FIELD" };
      const result = applyRegressionVariant({ prepared: built, profileId: "REG-NEGATIVE", variant, catalog: cat, services, validator });
      expect(result.plan.valid).toBe(false);
      expect(result.plan.issues.map((issue) => issue.message).join(" ")).toMatch(/no autorizada|obligatorio|exactamente/);
    }
  });

  test("las variantes negativas solo se permiten en DEMO", () => {
    const cat = catalog();
    const { services, validator } = setup();
    const built = build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
    built.plan.environmentId = "PRODUCTION" as never;
    const result = applyRegressionVariant({ prepared: built, profileId: "REG-NEGATIVE", variant: profile("REG-NEGATIVE").variants[0], catalog: cat, services, validator });
    expect(result.plan.valid).toBe(false);
    expect(result.plan.issues.map((issue) => issue.message).join(" ")).toMatch(/solo se permiten en DEMO/);
  });

  test("la negativa solo altera el campo declarado: el resto de la petición es idéntico", () => {
    const cat = catalog();
    const { services, validator } = setup();
    const built = build(commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", services, validator);
    const service = services.find((item) => item.id === "registerCommerce");
    if (!service) throw new Error("Servicio ausente.");
    const mapper = new RequestMapper();
    const base = mapper.map(service.fields, built.rows[0], {});
    const result = applyRegressionVariant({ prepared: built, profileId: "REG-NEGATIVE", variant: profile("REG-NEGATIVE").variants[0], catalog: cat, services, validator });
    const mutated = mapper.map(service.fields, result.rows[0], {});
    const { Commerce: baseCommerce, ...restBase } = base.body as { Commerce: Record<string, unknown> };
    const commerceWithoutName: Record<string, unknown> = { ...baseCommerce };
    delete commerceWithoutName.Name;
    expect(mutated.body).toEqual({ ...restBase, Commerce: commerceWithoutName });
    expect(mutated.body).not.toHaveProperty("Commerce.Name");
    const withoutVolatile = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).filter(([key]) => key !== "X-Request-ID"));
    expect(withoutVolatile(mutated.headers)).toEqual(withoutVolatile(base.headers));
  });

  test("la negativa no admite dependientes: un flujo con sucursales no tiene política para ellas y no se ejecuta", () => {
    const cat = catalog();
    const { services, validator } = setup();
    const built = build(baseWorkspace(), "FLOW-COMMERCE-BRANCHES", services, validator);
    const result = applyRegressionVariant({ prepared: built, profileId: "REG-NEGATIVE", variant: profile("REG-NEGATIVE").variants[0], catalog: cat, services, validator });
    expect(result.plan.valid).toBe(false);
    expect(result.plan.issues.map((issue) => issue.message).join(" ")).toMatch(/Sin política de aserciones para registerBranch/);
  });

  test("los valores de política nunca llegan desde las filas: una columna qaAssertionPolicy se rechaza o no se copia", () => {
    const { services, validator } = setup();
    const workspace = commerceOnlyWorkspace();
    (workspace.commerces[0].fields as Record<string, string>).qaAssertionPolicy = "{\"requiredAssertions\":[]}";
    const built = build(workspace, "FLOW-COMMERCE-ONLY", services, validator);
    expect(built.rows[0]).not.toHaveProperty("qaAssertionPolicy");
  });
});
