import { z } from "zod";
import type { CollectionDefinition } from "postman-collection";
import template from "../../../resources/collections/phase2-demo.postman_collection.json";
import type { MappedRequest } from "../domain/models";
import { assertSafeValue } from "../metadata/Rules";

export const demoAssertions = [
  "pm.test('HTTP 200 fixture', function () { pm.response.to.have.status(200); });",
  "pm.test('JSON sintetico aislado', function () { pm.expect(pm.response.json()).to.eql(JSON.parse(pm.collectionVariables.get('runtime_expectedJson'))); });",
];
export const healthAssertions = [
  "pm.test('HTTP 200 loopback', function () { pm.response.to.have.status(200); });",
  "pm.test('payload sintético', function () { pm.expect(pm.response.json().mode).to.eql('synthetic'); });",
];
/**
 * Script de regresión aprobado y estático. Lee la política desde la variable reservada
 * `qaAssertionPolicy` (inyectada por el adaptador) y crea solo las pruebas que la política
 * declara. Las comprobaciones son fijas; ninguna proviene de datos de fila ni del renderer.
 */
export const REGRESSION_SCRIPT = `var expected = JSON.parse(pm.variables.get('qaAssertionPolicy'));
var payload = null;
var jsonValid = false;
try { payload = pm.response.json(); jsonValid = payload !== null && typeof payload === 'object'; } catch (e) { jsonValid = false; }
var requestedMerchant = null;
var merchantMatch = /[?&]merchantId=([^&]+)/.exec(pm.request.url.toString());
if (merchantMatch) { requestedMerchant = decodeURIComponent(merchantMatch[1]); }
var checks = {
  'COM.REG.HTTP': function () { pm.expect(expected.expectedHttp).to.include(pm.response.code); },
  'COM.REG.JSON': function () { pm.expect(jsonValid).to.eql(true); },
  'COM.REG.CODE': function () { pm.expect(expected.expectedBusinessCodes).to.include(payload.Status); },
  'COM.REG.MERCHANT_ID': function () { pm.expect(payload.MerchantID).to.be.a('string'); pm.expect(payload.MerchantID.trim().length).to.be.above(0); },
  'BRA.REG.HTTP': function () { pm.expect(expected.expectedHttp).to.include(pm.response.code); },
  'BRA.REG.JSON': function () { pm.expect(jsonValid).to.eql(true); },
  'BRA.REG.CODE': function () { pm.expect(expected.expectedBusinessCodes).to.include(payload.Status); },
  'BRA.REG.MERCHANT_ID': function () { pm.expect(payload.MerchantID).to.be.a('string'); pm.expect(payload.MerchantID.trim().length).to.be.above(0); },
  'VER.REG.HTTP': function () { pm.expect(expected.expectedHttp).to.include(pm.response.code); },
  'VER.REG.JSON': function () { pm.expect(jsonValid).to.eql(true); },
  'VER.REG.MERCHANT_ID': function () { pm.expect(requestedMerchant).to.be.a('string'); pm.expect(payload.MerchantId).to.eql(requestedMerchant); },
  'VER.REG.KEYS': function () { pm.expect(Array.isArray(payload.KeyInfo)).to.eql(true); },
  'QRS.REG.HTTP': function () { pm.expect(expected.expectedHttp).to.include(pm.response.code); },
  'QRS.REG.JSON': function () { pm.expect(jsonValid).to.eql(true); },
  'QRS.REG.CODE': function () { pm.expect(expected.expectedBusinessCodes).to.include(payload.QRStatus); },
  'QRS.REG.SECURITY_CODE': function () { pm.expect(payload.securityCode).to.be.a('string'); pm.expect(payload.securityCode).to.not.eql(payload.QRCodeId); },
  'QRQ.REG.HTTP': function () { pm.expect(expected.expectedHttp).to.include(pm.response.code); },
  'QRQ.REG.JSON': function () { pm.expect(jsonValid).to.eql(true); },
  'QRQ.REG.QR_CODE_ID': function () { pm.expect(payload.QRCodeId).to.be.a('string'); },
  'NEG.REG.HTTP': function () { pm.expect(expected.expectedHttp).to.include(pm.response.code); },
  'NEG.REG.NO_RECORD': function () { pm.expect(payload && payload.MerchantID).to.eql(undefined); }
};
var ids = expected.requiredAssertions.concat(expected.optionalAssertions);
for (var i = 0; i < ids.length; i++) {
  (function (id) {
    pm.test(id, function () {
      if (typeof checks[id] !== 'function') { throw new Error('Sin verificación aprobada para ' + id); }
      checks[id]();
    });
  })(ids[i]);
}`;

/** Único formato de autorización admitido en la colección: credencial sintética DEMO. */
export const SYNTHETIC_BEARER = /^Bearer SYNTH-[A-Za-z0-9_-]{8,120}$/;

export const flowAssertions = [
  "pm.test('HTTP 2xx sintético', function () { pm.expect(pm.response.code).to.be.within(200, 299); });",
  "pm.test('modo sintético con estado', function () { pm.expect(pm.response.json().mode).to.eql('synthetic-stateful'); });",
];
const RequestSchema = z
  .object({
    headers: z.record(z.string(), z.string()),
    query: z.record(z.string(), z.string()),
    path: z.record(z.string(), z.string()),
    body: z.record(z.string(), z.json()),
  })
  .strict();

export function expectedEcho(input: MappedRequest) {
  return {
    mode: "synthetic",
    headers: Object.fromEntries(
      Object.entries(input.headers).map(([key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    ),
    query: input.query,
    body: input.body,
  };
}

export function buildApprovedCollection(
  operationId: string,
  input: Record<string, unknown>,
  origin: string,
  assertions: readonly string[] = demoAssertions,
  variables?: readonly { key: string; value: string }[],
): CollectionDefinition {
  const parsedOrigin = new URL(origin);
  if (
    parsedOrigin.protocol !== "http:" ||
    parsedOrigin.hostname !== "127.0.0.1" ||
    !parsedOrigin.port ||
    parsedOrigin.origin !== origin
  ) {
    throw new Error("Origen de fixture no aprobado.");
  }
  const mapped = RequestSchema.parse(input);
  assertSafeValue(mapped);
  if (
    JSON.stringify(mapped).includes("{{") ||
    Object.keys(mapped.path).length
  ) {
    throw new Error("Binding sin resolver o path no aprobado.");
  }
  const item = template.item.find(
    (candidate) => candidate.id === `demo-${operationId}`,
  );
  if (!item || item.name !== operationId)
    throw new Error("Item Postman no aprobado.");
  if (item.request.method === "GET" && Object.keys(mapped.body).length) {
    throw new Error("La plantilla GET no define body.");
  }
  if (
    Object.keys(mapped.headers).some((key) =>
      /^(proxy-authorization|cookie|host|x-api-key|content-length)$/i.test(key),
    )
  ) {
    throw new Error("Header de entrada protegido.");
  }
  if (Object.keys(mapped.headers).some((key) => /^authorization$/i.test(key) && key !== "Authorization")) {
    throw new Error("Header de autorización no canónico.");
  }
  const authorization = mapped.headers.Authorization;
  if (authorization !== undefined && !SYNTHETIC_BEARER.test(authorization)) {
    throw new Error("Credencial no sintética rechazada.");
  }
  const raw = item.request.url.replace("{{env_baseUrl}}", origin);
  const url = new URL(raw);
  for (const [key, value] of Object.entries(mapped.query))
    url.searchParams.set(key, value);
  const header = Object.entries(mapped.headers).map(([key, value]) => ({
    key,
    value,
  }));
  const bodyJson = JSON.stringify(mapped.body);
  return {
    info: { ...template.info },
    variable: variables
      ? variables.map((item) => ({ key: item.key, value: item.value, type: "string" as const }))
      : [
          {
            key: "runtime_expectedJson",
            value: JSON.stringify(expectedEcho(mapped)),
            type: "string" as const,
          },
        ],
    item: [
      {
        id: item.id,
        name: item.name,
        request: {
          method: item.request.method,
          url: url.toString(),
          header: [
            ...header,
            { key: "Content-Type", value: "application/json" },
          ],
          ...(item.request.body
            ? {
                body: {
                  mode: "raw",
                  raw: item.request.body.raw.replace(
                    "{{input_bodyJson}}",
                    () => bodyJson,
                  ),
                },
              }
            : {}),
        },
        event: [
          {
            listen: "test",
            script: { type: "text/javascript", exec: [...assertions] },
          },
        ],
      },
    ],
  };
}

export function approvedRoute(operationId: string): {
  method: string;
  path: string;
} {
  const item = template.item.find(
    (candidate) => candidate.id === `demo-${operationId}`,
  );
  if (!item) throw new Error("Operación de fixture no aprobada.");
  return {
    method: item.request.method,
    path: item.request.url.replace("{{env_baseUrl}}", ""),
  };
}
