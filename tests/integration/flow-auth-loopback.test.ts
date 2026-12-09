import { afterEach, describe, expect, test } from "vitest";
import syntheticAuth from "../../resources/auth/synthetic-auth.json";
import { AuthSessionManager, SyntheticAuthConfigSchema } from "../../src/core/execution/AuthSession";
import { startFlowLoopbackFixture } from "../../src/core/execution/FlowLoopbackFixture";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import { baseWorkspace, build, setup } from "../support/workflowFixtures";

const config = SyntheticAuthConfigSchema.parse(syntheticAuth);
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe("ORQ-17 con Newman contra fixture loopback", () => {
  test(
    "credencial sintética válida: el flujo completo pasa y la credencial no aparece en el resultado",
    async () => {
      const { services, validator } = setup();
      const fixture = await startFlowLoopbackFixture({ services, expectedToken: config.syntheticToken });
      closers.push(fixture.close);
      const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
      const result = await new RegressionOrchestrator(
        new RequestMapper(),
        validator,
        undefined,
        new AuthSessionManager(config, "DEMO"),
      ).execute(plan, rows, services, fixture.engine);

      expect(result.steps.every((step) => step.status === "PASSED")).toBe(true);
      expect(fixture.backend.invocations).toHaveLength(plan.steps.length);
      expect(JSON.stringify(result)).not.toContain(config.syntheticToken);
    },
    120_000,
  );

  test(
    "credencial que el fixture no reconoce: 401 sin cambios de estado y dependientes bloqueados",
    async () => {
      const { services, validator } = setup();
      const fixture = await startFlowLoopbackFixture({ services, expectedToken: "SYNTH-OTHER-ENVIRONMENT-VALUE" });
      closers.push(fixture.close);
      const { plan, rows } = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
      const result = await new RegressionOrchestrator(
        new RequestMapper(),
        validator,
        undefined,
        new AuthSessionManager(config, "DEMO"),
      ).execute(plan, rows, services, fixture.engine);

      const first = result.steps[0];
      expect(first.status).toBe("FAILED");
      expect(first.result?.httpStatus).toBe(401);
      expect(first.operationalEffect).toBe("REJECTED");
      expect(fixture.backend.invocations).toHaveLength(0);
      expect(result.steps.some((step) => step.status === "PASSED")).toBe(false);
      expect(result.steps.every((step) => step.status === "FAILED" || step.status === "BLOCKED")).toBe(true);
      expect(result.steps.find((step) => step.id === "BR-A1:registerBranch")?.status).toBe("BLOCKED");
      expect(JSON.stringify(result)).not.toContain(config.syntheticToken);
    },
    120_000,
  );
});
