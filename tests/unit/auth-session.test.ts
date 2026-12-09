import { describe, expect, test } from "vitest";
import syntheticAuth from "../../resources/auth/synthetic-auth.json";
import { AuthSessionManager, SyntheticAuthConfigSchema } from "../../src/core/execution/AuthSession";
import { buildApprovedCollection } from "../../src/core/execution/ApprovedCollection";
import { SyntheticFlowExecutor } from "../../src/core/execution/SyntheticFlowBackend";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { baseWorkspace, build, setup } from "../support/workflowFixtures";

const config = SyntheticAuthConfigSchema.parse(syntheticAuth);

describe("credencial sintética", () => {
  test("la configuración por defecto es sintética, marcada para sustitución y no tiene formato real", () => {
    expect(config.syntheticToken).toContain("REPLACE-WITH-APPROVED");
    expect(config.syntheticToken.startsWith("SYNTH-")).toBe(true);
    expect(() => SyntheticAuthConfigSchema.parse({ ...syntheticAuth, syntheticToken: "sk_live_abcdef1234567890" })).toThrow();
    expect(() => SyntheticAuthConfigSchema.parse({ ...syntheticAuth, environmentId: "PRODUCTION" })).toThrow();
  });

  test("la sesión solo sirve al ambiente de su configuración y caduca con reloj inyectable", () => {
    let clock = 0;
    const session = new AuthSessionManager(config, "DEMO", () => clock);
    expect(session.current()).toBe(config.syntheticToken);
    expect(session.current()).toBe(config.syntheticToken);
    expect(session.issuedCount).toBe(1);
    clock += config.ttlSeconds * 1000 + 1;
    expect(session.current()).toBe(config.syntheticToken);
    expect(session.issuedCount).toBe(2);

    const otherEnvironment = new AuthSessionManager(config, "PRODUCTION", () => clock);
    expect(() => otherEnvironment.current()).toThrow("incompatible con el ambiente");
  });

  test("la colección aprobada solo acepta Authorization con formato sintético y forma canónica", () => {
    const origin = "http://127.0.0.1:45678";
    const base = { query: {}, path: {}, body: {} };
    expect(() =>
      buildApprovedCollection("registerCommerce", { ...base, headers: { Authorization: "Bearer sk_live_real_looking_value" } }, origin),
    ).toThrow("Credencial no sintética rechazada");
    expect(() =>
      buildApprovedCollection("registerCommerce", { ...base, headers: { authorization: `Bearer ${config.syntheticToken}` } }, origin),
    ).toThrow("no canónico");
    expect(() =>
      buildApprovedCollection("registerCommerce", { ...base, headers: { "Proxy-Authorization": `Bearer ${config.syntheticToken}` } }, origin),
    ).toThrow("protegido");
  });
});

describe("ORQ-17: autenticación transversal en DEMO", () => {
  test("una sesión de otro ambiente bloquea todo el grupo sin enviar ni registrar mutaciones", async () => {
    const { services, validator, backend } = setup();
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const executor = new SyntheticFlowExecutor(backend, services, undefined, config.syntheticToken);
    const wrongEnvironment = new AuthSessionManager(config, "PRODUCTION");
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, wrongEnvironment).execute(
      plan,
      rows,
      services,
      executor,
    );
    expect(result.steps.every((step) => step.status === "BLOCKED")).toBe(true);
    expect(result.steps[0].blockedReason).toMatch(/Autenticación no disponible.*no se envió/);
    expect(backend.invocations).toHaveLength(0);
  });

  test("con credencial válida todo el flujo pasa y el resultado no contiene la credencial", async () => {
    const { services, validator, backend } = setup();
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const executor = new SyntheticFlowExecutor(backend, services, undefined, config.syntheticToken);
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, new AuthSessionManager(config, "DEMO")).execute(
      plan,
      rows,
      services,
      executor,
    );
    expect(result.steps.every((step) => step.status === "PASSED")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(config.syntheticToken);
  });

  test("una credencial que el servicio no reconoce se rechaza sin cambios de estado", async () => {
    const { services, validator, backend } = setup();
    const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
    const executor = new SyntheticFlowExecutor(backend, services, undefined, "SYNTH-OTHER-ENVIRONMENT-VALUE");
    const result = await new RegressionOrchestrator(new RequestMapper(), validator, undefined, new AuthSessionManager(config, "DEMO")).execute(
      plan,
      rows,
      services,
      executor,
    );
    const first = result.steps[0];
    expect(first.status).toBe("FAILED");
    expect(first.result?.httpStatus).toBe(401);
    expect(first.operationalEffect).toBe("REJECTED");
    expect(backend.invocations).toHaveLength(0);
    expect(result.steps.some((step) => step.status === "PASSED")).toBe(false);
      expect(result.steps.every((step) => step.status === "FAILED" || step.status === "BLOCKED")).toBe(true);
      expect(result.steps.find((step) => step.id === "BR-A1:registerBranch")?.status).toBe("BLOCKED");
  });
});
