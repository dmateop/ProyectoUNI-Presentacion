import type {
  ExecutionEngine,
  OperationResult,
  ServiceDefinition,
} from "../domain/models";
import { ResponseMapper } from "../mapping/ResponseMapper";
import { ResultClassifier } from "../results/ResultClassifier";
import { observeAssertions } from "../regression/assertionChecks";
import type { AssertionPolicy } from "../regression/schemas";

export const FLOW_OPERATIONS = [
  "registerCommerce",
  "registerBranch",
  "verificationCommerce",
  "registerQR",
  "queryQR",
] as const;

export interface SyntheticScenario {
  /** Operaciones que responden 206 sin salidas (respuesta parcial). */
  partial?: readonly string[];
  /** Operaciones que aplican el estado y después pierden la respuesta. */
  dropResponse?: readonly string[];
  /** Comercios preexistentes (Merchant ID sintéticos) para el flujo de comercio existente. */
  existingMerchants?: readonly string[];
  /** Versión de la fixture. v2 cambia identificadores irrelevantes (no comparables como desviación). */
  fixture?: SyntheticFixtureVersion;
  /** Desviaciones inducidas de forma determinista para pruebas de regresión. */
  deviations?: readonly SyntheticDeviation[];
}

export type SyntheticFixtureVersion = "fixture-v1" | "fixture-v2";

/**
 * Desviaciones inducidas en la fixture:
 * - CODE_PENDING: cambio de código de negocio en el alta de comercio.
 * - BRANCH_WITHOUT_MERCHANT_ID: falta un campo obligatorio en la respuesta de sucursal.
 * - SECURITY_CODE_EQUALS_QR: el código de consulta coincide con el identificador de QR.
 * - VERIFY_OTHER_MERCHANT: la verificación devuelve otro comercio (asociación errónea).
 */
export type SyntheticDeviation =
  | "CODE_PENDING"
  | "BRANCH_WITHOUT_MERCHANT_ID"
  | "SECURITY_CODE_EQUALS_QR"
  | "VERIFY_OTHER_MERCHANT";

export interface SyntheticRequest {
  headers: Record<string, string>;
  query: Record<string, string>;
  body: Record<string, unknown>;
}

export interface SyntheticResponse {
  status: number;
  body: Record<string, unknown>;
  drop: boolean;
}

export interface SyntheticInvocation {
  sequence: number;
  operationId: string;
  status: number;
  /** Merchant ID o código al que apunta la petición (registro interno de pruebas). */
  subject?: string;
  /** Identificador creado por la petición, si la respuesta lo incluye. */
  created?: string;
  /** Llave referenciada por registerQR, si aplica. */
  keyRef?: string;
}

interface SyntheticKey {
  KeyType: string;
  KeyId: string;
  KeyStatus: string;
}

interface SyntheticMerchant {
  kind: "COMMERCE" | "BRANCH";
  keys: SyntheticKey[];
}

interface SyntheticQr {
  qrCodeId: string;
  merchantId: string;
  keyId: string;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const reply = (
  status: number,
  body: Record<string, unknown>,
  drop = false,
): SyntheticResponse => ({
  status,
  body: { mode: "synthetic-stateful", ...body },
  drop,
});

/**
 * Backend sintético con estado en memoria. Lo usan el ejecutor DEMO sin red y
 * el fixture HTTP loopback; no representa un contrato corporativo.
 * Rechaza asociaciones cruzadas, llaves no elegibles y referencias inexistentes.
 */
export class SyntheticFlowBackend {
  readonly invocations: SyntheticInvocation[] = [];
  private readonly merchants = new Map<string, SyntheticMerchant>();
  private readonly qrs = new Map<string, SyntheticQr>();
  private sequence = 0;

  constructor(private readonly scenario: SyntheticScenario = {}) {
    for (const merchantId of scenario.existingMerchants ?? []) {
      this.merchants.set(merchantId, {
        kind: "COMMERCE",
        keys: this.keysFor(merchantId, `ALIAS-${merchantId}`),
      });
    }
  }

  handle(operationId: string, request: SyntheticRequest): SyntheticResponse {
    const response = this.dispatch(operationId, request);
    const subject =
      request.headers["X-KeyAcctId"] ??
      request.headers["x-keyacctid"] ??
      request.query.merchantId ??
      (typeof request.body.QRCodeId === "string"
        ? request.body.QRCodeId
        : undefined);
    const created = response.body.MerchantID ?? response.body.securityCode;
    const keyRef = asRecord(request.body.Demo).KeyId;
    this.invocations.push({
      sequence: this.invocations.length + 1,
      operationId,
      status: response.status,
      ...(subject !== undefined ? { subject } : {}),
      ...(typeof created === "string" ? { created } : {}),
      ...(typeof keyRef === "string" ? { keyRef } : {}),
    });
    return response;
  }

  private dispatch(
    operationId: string,
    request: SyntheticRequest,
  ): SyntheticResponse {
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    );
    const drop = this.scenario.dropResponse?.includes(operationId) ?? false;
    const partial = this.scenario.partial?.includes(operationId) ?? false;
    switch (operationId) {
      case "registerCommerce":
        return this.registerCommerce(request, headers, drop, partial);
      case "registerBranch":
        return this.registerBranch(request, headers, drop, partial);
      case "verificationCommerce":
        return this.verificationCommerce(request, drop);
      case "registerQR":
        return this.registerQr(request, headers, drop, partial);
      case "queryQR":
        return this.queryQr(request, drop);
      default:
        return reply(404, { error: "not-found" });
    }
  }

  private registerCommerce(
    request: SyntheticRequest,
    headers: Record<string, string>,
    drop: boolean,
    partial: boolean,
  ): SyntheticResponse {
    const commerce = asRecord(request.body.Commerce);
    const companyId = headers["x-companyid"] ?? "";
    if (
      !/^\d{4}$/.test(companyId) ||
      typeof commerce.Name !== "string" ||
      commerce.Name.length === 0 ||
      !["ENT", "GOU", "GOUENT"].includes(String(commerce.Camera))
    ) {
      return reply(400, { error: "validation" });
    }
    const n = this.nextId();
    const merchantId = String(n).padStart(8, "0");
    this.merchants.set(merchantId, {
      kind: "COMMERCE",
      keys: this.keysFor(merchantId, `ALIAS-${n}`),
    });
    if (partial) return reply(206, { Status: "PARTIAL" }, drop);
    const status = this.has("CODE_PENDING") ? "PENDING" : "OK";
    return reply(
      201,
      { MerchantID: merchantId, EnrollmentId: this.enrollmentFor(n), Status: status },
      drop,
    );
  }

  private registerBranch(
    request: SyntheticRequest,
    headers: Record<string, string>,
    drop: boolean,
    partial: boolean,
  ): SyntheticResponse {
    const parent = this.merchants.get(headers["x-keyacctid"] ?? "");
    const branch = asRecord(request.body.Branch);
    if (!parent || parent.kind !== "COMMERCE") {
      return reply(422, { error: "parent-not-found" }, drop);
    }
    if (
      typeof branch.Name !== "string" ||
      branch.Name.length === 0 ||
      !["ENT", "GOU"].includes(String(branch.Camera))
    ) {
      return reply(400, { error: "validation" }, drop);
    }
    const n = this.nextId();
    const merchantId = String(n).padStart(8, "0");
    this.merchants.set(merchantId, { kind: "BRANCH", keys: [] });
    if (partial) return reply(206, { Status: "PARTIAL" }, drop);
    if (this.has("BRANCH_WITHOUT_MERCHANT_ID")) {
      return reply(201, { EnrollmentId: this.enrollmentFor(n), Status: "OK" }, drop);
    }
    return reply(
      201,
      { MerchantID: merchantId, EnrollmentId: this.enrollmentFor(n), Status: "OK" },
      drop,
    );
  }

  private verificationCommerce(
    request: SyntheticRequest,
    drop: boolean,
  ): SyntheticResponse {
    const merchant = this.merchants.get(request.query.merchantId ?? "");
    if (!merchant || merchant.kind !== "COMMERCE") {
      return reply(404, { error: "not-found" }, drop);
    }
    const requested = request.query.merchantId;
    const merchantId = this.has("VERIFY_OTHER_MERCHANT") ? "00009999" : requested;
    return reply(
      200,
      { MerchantId: merchantId, KeyInfo: merchant.keys.map((key) => ({ ...key })) },
      drop,
    );
  }

  private registerQr(
    request: SyntheticRequest,
    headers: Record<string, string>,
    drop: boolean,
    partial: boolean,
  ): SyntheticResponse {
    const merchantId = headers["x-keyacctid"] ?? "";
    const merchant = this.merchants.get(merchantId);
    if (!merchant || merchant.kind !== "COMMERCE") {
      return reply(422, { error: "merchant-not-found" }, drop);
    }
    const keyId = asRecord(request.body.Demo).KeyId;
    const key = merchant.keys.find((item) => item.KeyId === keyId);
    if (!key || key.KeyStatus !== "ACTIVE") {
      return reply(422, { error: "key-not-eligible" }, drop);
    }
    const info = asRecord(request.body.QRCodeInfo);
    if (!["STATIC", "DYNAMIC"].includes(String(info.Type))) {
      return reply(400, { error: "validation" }, drop);
    }
    const n = this.nextId();
    const qrCodeId = `QR-${n}`;
    const securityCode = this.has("SECURITY_CODE_EQUALS_QR") ? qrCodeId : `SEC-${n}`;
    this.qrs.set(securityCode, {
      qrCodeId,
      merchantId,
      keyId: String(keyId),
    });
    if (partial) return reply(206, { QRStatus: "PARTIAL" }, drop);
    return reply(201, { QRCodeId: qrCodeId, securityCode, QRStatus: "ACTIVE" }, drop);
  }

  private queryQr(request: SyntheticRequest, drop: boolean): SyntheticResponse {
    const qr = this.qrs.get(String(request.body.QRCodeId ?? ""));
    if (!qr) return reply(404, { error: "not-found" }, drop);
    return reply(200, { QRCodeId: qr.qrCodeId, QRStatus: "ACTIVE" }, drop);
  }

  private has(deviation: SyntheticDeviation): boolean {
    return this.scenario.deviations?.includes(deviation) ?? false;
  }

  /** fixture-v2 cambia el formato del identificador de inscripción: no es un cambio comparable. */
  private enrollmentFor(n: number): string {
    return this.scenario.fixture === "fixture-v2" ? `ENR-V2-${n.toString(16)}` : `ENR-${n}`;
  }

  private nextId(): number {
    this.sequence += 1;
    return this.sequence;
  }

  private keysFor(merchantId: string, alias: string): SyntheticKey[] {
    return [
      { KeyType: "MERCHANTID", KeyId: merchantId, KeyStatus: "ACTIVE" },
      { KeyType: "ALIAS", KeyId: alias, KeyStatus: "ACTIVE" },
      {
        KeyType: "EMAIL",
        KeyId: `${alias.toLowerCase()}@synthetic.test`,
        KeyStatus: "BLOCKED",
      },
    ];
  }
}

/**
 * Ejecutor DEMO sin red: aplica el mismo backend sintético, clasifica con el
 * ResultClassifier existente y extrae salidas con ResponseMapper.
 */
export class SyntheticFlowExecutor implements ExecutionEngine {
  constructor(
    private readonly backend: SyntheticFlowBackend,
    private readonly services: readonly ServiceDefinition[],
    private readonly classifier = new ResultClassifier(),
    private readonly expectedToken?: string,
    private readonly regressionPolicies?: ReadonlyMap<string, AssertionPolicy>,
  ) {}

  async execute(
    rowId: string,
    operationId: string,
    input: Record<string, unknown>,
  ): Promise<OperationResult> {
    if (!(FLOW_OPERATIONS as readonly string[]).includes(operationId)) {
      throw new Error("Operación fuera del soporte sintético de flujo.");
    }
    const started = Date.now();
    const sentAuthorization = asStringRecord(input.headers).Authorization;
    if (
      this.expectedToken !== undefined &&
      sentAuthorization !== `Bearer ${this.expectedToken}`
    ) {
      return {
        rowId,
        operationId,
        status: this.classifier.classify(401, [
          { name: "HTTP 2xx sintético", passed: false },
        ]),
        httpStatus: 401,
        durationMs: Date.now() - started,
        assertions: [{ name: "HTTP 2xx sintético", passed: false }],
        error: "Credencial no válida para el ambiente; el servicio rechazó la petición sin cambios de estado.",
      };
    }
    const response = this.backend.handle(operationId, {
      headers: asStringRecord(input.headers),
      query: asStringRecord(input.query),
      body: asRecord(input.body),
    });
    if (response.drop) {
      return {
        rowId,
        operationId,
        status: "UNKNOWN",
        durationMs: Date.now() - started,
        assertions: [],
        error:
          "Respuesta perdida tras aplicar el estado sintético; resultado incierto.",
      };
    }
    const twoXx = response.status >= 200 && response.status < 300;
    const policy = this.regressionPolicies?.get(operationId);
    const assertions = policy
      ? observeAssertions(policy, {
          httpCode: response.status,
          body: response.body,
          requestedMerchantId: asStringRecord(input.query).merchantId,
        })
      : [
          { name: "HTTP 2xx sintético", passed: twoXx },
          {
            name: "modo sintético con estado",
            passed: response.body.mode === "synthetic-stateful",
          },
        ];
    const bindings = this.services.find((item) => item.id === operationId)
      ?.responses;
    const outputs =
      twoXx && response.status !== 206 && bindings
        ? new ResponseMapper().map(response.body, bindings)
        : undefined;
    return {
      rowId,
      operationId,
      status: this.classifier.classify(response.status, assertions),
      httpStatus: response.status,
      durationMs: Date.now() - started,
      assertions,
      ...(outputs ? { outputs } : {}),
    };
  }
}

function asStringRecord(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(asRecord(value)).map(([key, item]) => [key, String(item)]),
  );
}
