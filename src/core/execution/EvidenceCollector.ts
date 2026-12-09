import { randomUUID } from "node:crypto";
import type { ExecutionEvidence, MappedRequest } from "../domain/models";
import { redactText, redactValue } from "../reporting/Redaction";

interface NewmanHeader {
  key?: string;
  name?: string;
  value?: string;
}

interface NewmanResponse {
  code?: number;
  status?: string;
  headers?: { toJSON?: () => NewmanHeader[] } | NewmanHeader[];
  text?: () => string | undefined;
  stream?: Buffer | Uint8Array;
  responseTime?: number;
}

interface NewmanRequest {
  headers?: { toJSON?: () => NewmanHeader[] } | NewmanHeader[];
  body?: { toString?: () => string } | string;
}

const headersToArray = (
  headers: NewmanResponse["headers"] | NewmanRequest["headers"],
): Array<{ name: string; value: string }> => {
  const values =
    headers &&
    typeof headers === "object" &&
    !Array.isArray(headers) &&
    headers.toJSON
      ? headers.toJSON()
      : Array.isArray(headers)
        ? headers
        : [];
  return values
    .map((header) => ({
      name: header.key ?? header.name ?? "",
      value: String(header.value ?? ""),
    }))
    .filter((header) => header.name.length > 0)
    .map((header) => ({
      name: header.name,
      value:
        /authorization|proxy-authorization|set-cookie|cookie|api[-_]?key|token|secret/i.test(
          header.name,
        )
          ? "[REDACTED]"
          : redactText(header.value),
    }));
};

const contentTypeOf = (
  headers: Array<{ name: string; value: string }>,
): string | undefined =>
  headers.find((header) => header.name.toLowerCase() === "content-type")?.value;

const bodyRepresentation = (
  raw: string,
  contentType: string | undefined,
): {
  kind: "json" | "text" | "xml" | "binary" | "empty";
  representation?: string;
} => {
  if (!raw) return { kind: "empty", representation: "" };
  const isJson =
    Boolean(contentType?.toLowerCase().includes("json")) ||
    /^\s*(\[|\{)/.test(raw);
  if (isJson) {
    try {
      return {
        kind: "json",
        representation: JSON.stringify(redactValue(JSON.parse(raw)), null, 2),
      };
    } catch {
      return { kind: "text", representation: redactText(raw) };
    }
  }
  if (contentType?.toLowerCase().includes("xml"))
    return { kind: "xml", representation: redactText(raw) };
  return { kind: "text", representation: redactText(raw) };
};

export function captureNewmanEvidence(
  rowId: string,
  operationId: string,
  response: NewmanResponse | undefined,
  request: NewmanRequest | undefined,
): ExecutionEvidence {
  if (!response) {
    return {
      schemaVersion: 1,
      invocationId: randomUUID(),
      rowId,
      operationId,
      mode: "DEMO",
      responseHeaders: [],
      request: request
        ? {
            headers: headersToArray(request.headers),
            ...(request.body
              ? {
                  body: redactText(
                    typeof request.body === "string"
                      ? request.body
                      : (request.body.toString?.() ?? ""),
                  ),
                }
              : {}),
          }
        : undefined,
      responseBody: {
        kind: "unavailable",
        redacted: true,
        complete: false,
        unavailableReason: "Newman no recibió una respuesta HTTP.",
      },
    };
  }
  const responseHeaders = headersToArray(response.headers);
  const raw =
    response.text?.() ??
    (response.stream
      ? Buffer.from(response.stream).toString("utf8")
      : undefined);
  const contentType = contentTypeOf(responseHeaders);
  const body =
    raw === undefined ? undefined : bodyRepresentation(raw, contentType);
  return {
    schemaVersion: 1,
    invocationId: randomUUID(),
    rowId,
    operationId,
    mode: "DEMO",
    httpStatus: response.code,
    statusText: response.status,
    elapsedMs: response.responseTime,
    responseHeaders,
    request: request
      ? {
          headers: headersToArray(request.headers),
          ...(request.body
            ? {
                body: redactText(
                  typeof request.body === "string"
                    ? request.body
                    : (request.body.toString?.() ?? ""),
                ),
              }
            : {}),
        }
      : undefined,
    responseBody:
      body === undefined
        ? {
            kind: "unavailable",
            contentType,
            redacted: true,
            complete: false,
            unavailableReason: "Newman no expuso el cuerpo de respuesta.",
          }
        : {
            ...body,
            contentType,
            byteLength: Buffer.byteLength(raw ?? "", "utf8"),
            redacted: true,
            complete: true,
          },
  };
}

export function captureMockEvidence(
  rowId: string,
  operationId: string,
  input: Record<string, unknown>,
  durationMs: number,
): ExecutionEvidence {
  const mapped: MappedRequest = {
    headers:
      typeof input.headers === "object" &&
      input.headers !== null &&
      !Array.isArray(input.headers)
        ? (input.headers as Record<string, string>)
        : {},
    query:
      typeof input.query === "object" &&
      input.query !== null &&
      !Array.isArray(input.query)
        ? (input.query as Record<string, string>)
        : {},
    path:
      typeof input.path === "object" &&
      input.path !== null &&
      !Array.isArray(input.path)
        ? (input.path as Record<string, string>)
        : {},
    body:
      typeof input.body === "object" &&
      input.body !== null &&
      !Array.isArray(input.body)
        ? (input.body as Record<string, unknown>)
        : {},
  };
  const body = JSON.stringify(
    redactValue({
      mode: "synthetic",
      headers: mapped.headers,
      query: mapped.query,
      body: mapped.body,
    }),
    null,
    2,
  );
  return {
    schemaVersion: 1,
    invocationId: randomUUID(),
    rowId,
    operationId,
    mode: "DEMO",
    httpStatus: 200,
    statusText: "OK",
    elapsedMs: durationMs,
    responseHeaders: [{ name: "Content-Type", value: "application/json" }],
    responseBody: {
      kind: "json",
      contentType: "application/json",
      byteLength: Buffer.byteLength(body, "utf8"),
      representation: body,
      redacted: true,
      complete: true,
    },
  };
}
