import type { AssertionPolicy } from "./schemas";

export interface ObservedAssertion {
  name: string;
  passed: boolean;
  /** Error de script o de callback, distinto de una expectativa incumplida. */
  error?: boolean;
}

export interface ObservationInput {
  httpCode: number;
  body: unknown;
  requestedMerchantId?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * Comprobaciones DEMO equivalentes a REGRESSION_SCRIPT (ApprovedCollection.ts).
 * Un test de integración compara ambas implementaciones para la misma fixture.
 */
export function observeAssertions(policy: AssertionPolicy, input: ObservationInput): ObservedAssertion[] {
  const body = isObject(input.body) ? input.body : undefined;
  const httpOk = policy.expectedHttp.includes(input.httpCode);
  const jsonOk = body !== undefined;
  const checks: Record<string, () => boolean> = {
    "COM.REG.HTTP": () => httpOk,
    "COM.REG.JSON": () => jsonOk,
    "COM.REG.CODE": () => body !== undefined && policy.expectedBusinessCodes.includes(String(body.Status)),
    "COM.REG.MERCHANT_ID": () => typeof body?.MerchantID === "string" && body.MerchantID.trim().length > 0,
    "BRA.REG.HTTP": () => httpOk,
    "BRA.REG.JSON": () => jsonOk,
    "BRA.REG.CODE": () => body !== undefined && policy.expectedBusinessCodes.includes(String(body.Status)),
    "BRA.REG.MERCHANT_ID": () => typeof body?.MerchantID === "string" && body.MerchantID.trim().length > 0,
    "VER.REG.HTTP": () => httpOk,
    "VER.REG.JSON": () => jsonOk,
    "VER.REG.MERCHANT_ID": () =>
      typeof input.requestedMerchantId === "string" && body?.MerchantId === input.requestedMerchantId,
    "VER.REG.KEYS": () => Array.isArray(body?.KeyInfo),
    "QRS.REG.HTTP": () => httpOk,
    "QRS.REG.JSON": () => jsonOk,
    "QRS.REG.CODE": () => body !== undefined && policy.expectedBusinessCodes.includes(String(body.QRStatus)),
    "QRS.REG.SECURITY_CODE": () =>
      typeof body?.securityCode === "string" && body.securityCode !== body.QRCodeId,
    "QRQ.REG.HTTP": () => httpOk,
    "QRQ.REG.JSON": () => jsonOk,
    "QRQ.REG.QR_CODE_ID": () => typeof body?.QRCodeId === "string",
    "NEG.REG.HTTP": () => httpOk,
    "NEG.REG.NO_RECORD": () => body !== undefined && body.MerchantID === undefined,
  };
  return [...policy.requiredAssertions, ...policy.optionalAssertions].map((name) => ({
    name,
    passed: checks[name]?.() ?? false,
  }));
}
