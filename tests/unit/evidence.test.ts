import { describe, expect, test } from "vitest";
import { captureNewmanEvidence } from "../../src/core/execution/EvidenceCollector";

describe("evidencia de respuesta", () => {
  test("conserva campos no mapeados, arrays y valores falsy, redactando secretos", () => {
    const evidence = captureNewmanEvidence(
      "row-1",
      "synthetic",
      {
        code: 400,
        status: "Bad Request",
        responseTime: 18,
        headers: {
          toJSON: () => [
            { key: "Content-Type", value: "application/json" },
            { key: "Set-Cookie", value: "session=secret" },
          ],
        },
        text: () =>
          JSON.stringify({
            known: "value",
            additional: [{ id: "0001" }, null, false, 0],
            client_secret: "never-persist",
          }),
      },
      {
        headers: {
          toJSON: () => [{ key: "Authorization", value: "Bearer token" }],
        },
        body: JSON.stringify({ amount: 0 }),
      },
    );
    expect(evidence.httpStatus).toBe(400);
    expect(evidence.responseBody.complete).toBe(true);
    expect(evidence.responseBody.kind).toBe("json");
    expect(evidence.responseBody.representation).toContain('"additional"');
    expect(evidence.responseBody.representation).toContain("[REDACTED]");
    expect(evidence.responseHeaders[1].value).toContain("[REDACTED]");
    expect(evidence.request?.headers[0].value).toContain("[REDACTED]");
  });

  test("distingue respuesta ausente de body vacío", () => {
    expect(
      captureNewmanEvidence("row-1", "timeout", undefined, undefined)
        .responseBody.kind,
    ).toBe("unavailable");
    expect(
      captureNewmanEvidence(
        "row-1",
        "empty",
        {
          code: 204,
          headers: { toJSON: () => [] },
          text: () => "",
        },
        undefined,
      ).responseBody.kind,
    ).toBe("empty");
  });
});
