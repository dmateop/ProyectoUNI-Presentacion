import { afterEach, describe, expect, test } from "vitest";
import { computeCoverage, type SelectedVariant } from "../../src/core/regression/CoverageCalculator";
import {
  buildBaseline,
  projectRun,
} from "../../src/core/regression/baseline/Baseline";
import {
  compareToBaseline,
  type CurrentContext,
} from "../../src/core/regression/baseline/BaselineComparator";
import type { RegressionCatalog } from "../../src/core/regression/RegressionCatalog";
import {
  branchWorkspace,
  commerceOnlyWorkspace,
  qrWorkspace,
  regressionCatalog,
  runLoopback,
  scriptFingerprints,
  variantOf,
  type LoopbackRun,
} from "../support/regressionRuns";

const TIMEOUT = 180_000;
const open: LoopbackRun[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((item) => item.close()));
});

let cat: RegressionCatalog;
const catalogFor = () => (cat ??= regressionCatalog());

const approval = { confirmed: true as const, reason: "Aprobación de prueba de escenario." };

function metaOf(profileId: string) {
  const profile = catalogFor().profiles.find((item) => item.profileId === profileId);
  if (!profile) throw new Error("Perfil ausente.");
  return {
    profileId,
    profileVersion: profile.version,
    variantId: profile.variants[0].variantId,
    flowTemplateId: profile.workflowTemplateId,
  };
}

async function execute(profileId: string, workspace: ReturnType<typeof commerceOnlyWorkspace>, flowId: string, scenario?: Parameters<typeof runLoopback>[0]["scenario"]) {
  const result = await runLoopback({ cat: catalogFor(), profileId, workspace, flowId, scenario });
  open.push(result);
  return result;
}

function contextOf(profileId: string, source: LoopbackRun): CurrentContext {
  const meta = metaOf(profileId);
  return {
    mode: "DEMO",
    executionSource: "LOOPBACK",
    ...meta,
    resourceFingerprints: scriptFingerprints(),
    planFingerprint: projectRun(source.run, meta.variantId).planFingerprint,
  };
}

describe("escenarios de regresión inducida con Newman loopback", () => {
  test(
    "REG-16 y REG-18: línea base de fixture-v1 y ejecución de fixture-v2 con identificadores irrelevantes distintos quedan UNCHANGED",
    async () => {
      const reference = await execute("REG-COMMERCE", commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", { fixture: "fixture-v1" });
      expect(reference.run.steps.every((step) => step.status === "PASSED")).toBe(true);
      const baseline = buildBaseline({
        run: reference.run,
        label: "referencia v1",
        approval,
        profile: metaOf("REG-COMMERCE"),
        fingerprints: scriptFingerprints(),
      });
      const current = await execute("REG-COMMERCE", commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", { fixture: "fixture-v2" });
      const entries = projectRun(current.run, metaOf("REG-COMMERCE").variantId).entries;
      const result = compareToBaseline(baseline, entries, contextOf("REG-COMMERCE", current));
      expect(result.status).toBe("UNCHANGED");
    },
    TIMEOUT,
  );

  test(
    "REG-19: un código de negocio distinto produce fallo de aserción y DEVIATION frente a la línea base",
    async () => {
      const reference = await execute("REG-COMMERCE", commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", { fixture: "fixture-v1" });
      const baseline = buildBaseline({
        run: reference.run,
        label: "referencia",
        approval,
        profile: metaOf("REG-COMMERCE"),
        fingerprints: scriptFingerprints(),
      });
      const deviated = await execute("REG-COMMERCE", commerceOnlyWorkspace(), "FLOW-COMMERCE-ONLY", {
        fixture: "fixture-v2",
        deviations: ["CODE_PENDING"],
      });
      expect(deviated.run.steps[0].status).toBe("FAILED");
      const entries = projectRun(deviated.run, metaOf("REG-COMMERCE").variantId).entries;
      const result = compareToBaseline(baseline, entries, contextOf("REG-COMMERCE", deviated));
      expect(result.status).toBe("DEVIATION");
      expect(result.findings).toEqual(
        expect.arrayContaining([expect.objectContaining({ changeType: "ASSERTION", field: "COM.REG.CODE" })]),
      );
    },
    TIMEOUT,
  );

  test(
    "REG-08: un campo obligatorio ausente en la sucursal falla la aserción y no se publica como salida",
    async () => {
      const run = await execute("REG-BRANCH", branchWorkspace(), "FLOW-COMMERCE-BRANCHES", {
        fixture: "fixture-v2",
        deviations: ["BRANCH_WITHOUT_MERCHANT_ID"],
      });
      const branch = run.run.steps.find((step) => step.operationId === "registerBranch");
      expect(branch?.status).toBe("FAILED");
      expect(branch?.evaluation?.results.find((item) => item.assertionId === "BRA.REG.MERCHANT_ID")?.outcome).toBe("FAILED");
      expect(JSON.stringify(run.run)).not.toContain('"outputs"');
    },
    TIMEOUT,
  );

  test(
    "REG-21: una verificación que asocia otro comercio bloquea el QR y la consulta; no se invoca la alta de QR",
    async () => {
      const run = await execute("REG-QR-STATIC", qrWorkspace(), "FLOW-COMMERCE-QR", {
        fixture: "fixture-v2",
        deviations: ["VERIFY_OTHER_MERCHANT"],
      });
      const byOp = (operation: string) => run.run.steps.find((step) => step.operationId === operation);
      expect(byOp("verificationCommerce")?.status).toBe("FAILED");
      expect(byOp("verificationCommerce")?.evaluation?.results.find((item) => item.assertionId === "VER.REG.MERCHANT_ID")?.outcome).toBe("FAILED");
      expect(byOp("registerQR")?.status).toBe("BLOCKED");
      expect(byOp("queryQR")?.status).toBe("BLOCKED");
      expect(run.backend.invocations.some((item) => item.operationId === "registerQR")).toBe(false);
    },
    TIMEOUT,
  );

  test(
    "el código de consulta igual al identificador de QR falla la aserción de correspondencia y bloquea la consulta",
    async () => {
      const run = await execute("REG-QR-STATIC", qrWorkspace(), "FLOW-COMMERCE-QR", {
        fixture: "fixture-v2",
        deviations: ["SECURITY_CODE_EQUALS_QR"],
      });
      const qr = run.run.steps.find((step) => step.operationId === "registerQR");
      expect(qr?.status).toBe("FAILED");
      expect(qr?.evaluation?.results.find((item) => item.assertionId === "QRS.REG.SECURITY_CODE")?.outcome).toBe("FAILED");
      expect(run.run.steps.find((step) => step.operationId === "queryQR")?.status).toBe("BLOCKED");
    },
    TIMEOUT,
  );

  test(
    "REG-17: un run con fallos no puede aprobarse como línea base",
    async () => {
      const failed = await execute("REG-BRANCH", branchWorkspace(), "FLOW-COMMERCE-BRANCHES", {
        fixture: "fixture-v2",
        deviations: ["BRANCH_WITHOUT_MERCHANT_ID"],
      });
      expect(() =>
        buildBaseline({
          run: failed.run,
          label: "no debe aprobarse",
          approval,
          profile: metaOf("REG-BRANCH"),
          fingerprints: scriptFingerprints(),
        }),
      ).toThrow("no elegible");
    },
    TIMEOUT,
  );

  test(
    "cobertura: una ejecución completa es 100 % en su alcance y una ejecución bloqueada no inventa tasas",
    async () => {
      const complete = await execute("REG-QR-STATIC", qrWorkspace(), "FLOW-COMMERCE-QR", { fixture: "fixture-v1" });
      const variant = variantOf(catalogFor(), "REG-QR-STATIC");
      const selected: SelectedVariant[] = [{ variantId: variant.variantId, kind: variant.kind, policies: variant.policies }];
      const coverage = computeCoverage({ plan: complete.plan, run: complete.run, variants: selected, catalog: catalogFor() });
      expect(coverage.evaluatedPassRate.display).toBe("4/4 (100 %)");
      expect(coverage.services).toEqual(expect.objectContaining({ inScope: 4, withSufficientPolicy: 4, withEvidence: 4 }));
      expect(coverage.variants.concluded).toBe(1);
      expect(coverage.note).toMatch(/fixture sintética/);

      const blocked = await execute("REG-QR-STATIC", qrWorkspace(), "FLOW-COMMERCE-QR", {
        fixture: "fixture-v2",
        deviations: ["VERIFY_OTHER_MERCHANT"],
      });
      const partial = computeCoverage({ plan: blocked.plan, run: blocked.run, variants: selected, catalog: catalogFor() });
      // El alta de comercio pasa; la verificación falla y bloquea QR y consulta.
      expect(partial.approvedOfPlanned.display).toBe("1/4 (25 %)");
      expect(partial.evaluatedPassRate.display).toBe("1/2 (50 %)");
      expect(partial.variants.concluded).toBe(0);
      const none = computeCoverage({ plan: blocked.plan, variants: selected, catalog: catalogFor() });
      expect(none.evaluatedPassRate.display).toBe("N/A");
    },
    TIMEOUT,
  );
});
