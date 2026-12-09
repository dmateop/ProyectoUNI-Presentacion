import newman from "newman";
import type { CollectionDefinition } from "postman-collection";
import type {
  AssertionResult,
  ExecutionEngine,
  OperationResult,
  ServiceDefinition,
} from "../domain/models";
import { ResponseMapper } from "../mapping/ResponseMapper";
import { ResultClassifier } from "../results/ResultClassifier";
import {
  REGRESSION_SCRIPT,
  SYNTHETIC_BEARER,
  demoAssertions,
  healthAssertions,
} from "./ApprovedCollection";
import { AssertionPolicySchema } from "../regression/schemas";
import { captureNewmanEvidence } from "./EvidenceCollector";
import { z } from "zod";

const ApprovedShape = z
  .object({
    info: z
      .object({
        name: z.string(),
        description: z.string().optional(),
        schema: z.literal(
          "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        ),
      })
      .strict(),
    variable: z
      .array(
        z
          .object({
            key: z.enum(["runtime_expectedJson", "qaAssertionPolicy"]),
            value: z.string().max(4000),
            type: z.literal("string"),
          })
          .strict(),
      )
      .max(2)
      .optional(),
    item: z
      .array(
        z
          .object({
            id: z.string().optional(),
            name: z.string(),
            request: z
              .object({
                method: z.enum(["GET", "POST", "PUT"]),
                header: z.array(
                  z.object({ key: z.string(), value: z.string() }).strict(),
                ),
                url: z.union([
                  z.string(),
                  z
                    .object({
                      raw: z.string(),
                      protocol: z.string().optional(),
                      host: z.array(z.string()).optional(),
                      port: z.string().optional(),
                      path: z.array(z.string()).optional(),
                    })
                    .strict(),
                ]),
                body: z
                  .object({ mode: z.literal("raw"), raw: z.string() })
                  .strict()
                  .optional(),
              })
              .strict(),
            event: z
              .array(
                z
                  .object({
                    listen: z.literal("test"),
                    script: z
                      .object({
                        type: z.literal("text/javascript"),
                        exec: z.array(z.string()),
                      })
                      .strict(),
                  })
                  .strict(),
              )
              .max(1)
              .optional(),
          })
          .strict(),
      )
      .length(1),
  })
  .strict();

export type NewmanCollectionProvider = (
  operationId: string,
  input: Record<string, unknown>,
) => CollectionDefinition;

export class NewmanExecutor implements ExecutionEngine {
  constructor(
    private readonly collections: NewmanCollectionProvider,
    private readonly classifier = new ResultClassifier(),
    private readonly requestTimeoutMs = 5_000,
    private readonly scriptTimeoutMs = 1_000,
    private readonly approvedTarget?: {
      origin: string;
      path: string;
      method: string;
      assertions?: readonly string[];
      auth?: boolean;
    },
    private readonly responseBindings?: (
      operationId: string,
    ) => ServiceDefinition["responses"],
  ) {
    if (
      !Number.isFinite(requestTimeoutMs) ||
      !Number.isFinite(scriptTimeoutMs) ||
      requestTimeoutMs <= 0 ||
      scriptTimeoutMs <= 0
    ) {
      throw new Error(
        "Los tiempos límite de Newman deben ser finitos y positivos.",
      );
    }
  }

  async execute(
    rowId: string,
    operationId: string,
    input: Record<string, unknown>,
  ): Promise<OperationResult> {
    const collection = structuredClone(this.collections(operationId, input));
    this.assertLoopbackOnly(collection);
    const started = Date.now();
    const assertions: AssertionResult[] = [];
    let httpStatus: number | undefined;
    let evidence: ReturnType<typeof captureNewmanEvidence> | undefined;
    let outputs: Record<string, unknown> | undefined;
    let doneFailureCount = 0;

    return new Promise<OperationResult>((resolve) => {
      const runner = newman.run(
        {
          collection,
          timeout: this.requestTimeoutMs + this.scriptTimeoutMs + 2_000,
          timeoutRequest: this.requestTimeoutMs,
          timeoutScript: this.scriptTimeoutMs,
          insecure: false,
          ignoreRedirects: true,
          suppressExitCode: true,
          reporters: [],
        },
        (error, summary) => {
          const failures = summary?.run.failures ?? [];
          for (const failure of failures) {
            const name = failure.error?.test || failure.at;
            if (
              !assertions.some(
                (assertion) => assertion.name === name && !assertion.passed,
              )
            ) {
              assertions.push({
                name,
                passed: false,
                message:
                  "La aserción sintética falló; contenido de respuesta excluido.",
              });
            }
          }
          if (doneFailureCount > 0 && assertions.length === 0) {
            assertions.push({
              name: "Newman reportó aserciones fallidas.",
              passed: false,
            });
          }
          const ambiguous = Boolean(error);
          const errorMessage = error
            ? "Newman terminó con error; el resultado del envío puede ser desconocido."
            : undefined;
          const expectedStatus =
            typeof input.expectedHttpStatus === "number"
              ? input.expectedHttpStatus
              : undefined;
          resolve({
            rowId,
            operationId,
            status: this.classifier.classify(
              httpStatus,
              assertions,
              errorMessage,
              expectedStatus,
              ambiguous,
            ),
            httpStatus,
            durationMs: Date.now() - started,
            assertions,
            ...(evidence ? { evidence } : {}),
            ...(errorMessage ? { error: errorMessage } : {}),
            ...(outputs && !ambiguous ? { outputs } : {}),
          });
        },
      );

      runner.on(
        "request",
        (
          _error: Error | null,
          args: {
            response?: Parameters<typeof captureNewmanEvidence>[2];
            request?: Parameters<typeof captureNewmanEvidence>[3];
          },
        ) => {
          httpStatus = args.response?.code ?? httpStatus;
          evidence = captureNewmanEvidence(
            rowId,
            operationId,
            args.response,
            args.request,
          );
          outputs = this.extractOutputs(operationId, args.response);
        },
      );
      runner.on(
        "assertion",
        (
          _error: Error | null,
          args: { assertion?: string; error?: { message?: string } },
        ) => {
          if (!args.assertion) return;
          assertions.push({
            name: args.assertion,
            passed: !args.error,
            ...(args.error
              ? {
                  message:
                    "La aserción sintética falló; contenido de respuesta excluido.",
                }
              : {}),
          });
        },
      );
      runner.on(
        "done",
        (
          _error: Error | null,
          summary?: { run?: { failures?: unknown[] } },
        ) => {
          doneFailureCount = summary?.run?.failures?.length ?? 0;
        },
      );
    });
  }

  /**
   * Salidas solo de respuestas 2xx completas. Un 206 se trata como parcial y
   * no alimenta dependientes; cualquier JSON inválido deja las salidas ausentes.
   */
  private extractOutputs(
    operationId: string,
    response: Parameters<typeof captureNewmanEvidence>[2],
  ): Record<string, unknown> | undefined {
    if (!this.responseBindings || !response?.code) return undefined;
    if (response.code < 200 || response.code >= 300 || response.code === 206) {
      return undefined;
    }
    const bindings = this.responseBindings(operationId) ?? [];
    if (bindings.length === 0) return {};
    const raw =
      response.text?.() ??
      (response.stream
        ? Buffer.from(response.stream).toString("utf8")
        : undefined);
    if (!raw) return undefined;
    try {
      return new ResponseMapper().map(JSON.parse(raw), bindings);
    } catch {
      return undefined;
    }
  }

  private assertLoopbackOnly(collection: CollectionDefinition): void {
    const urls: string[] = [];
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (typeof value !== "object" || value === null) return;
      const item = value as Record<string, unknown>;
      if (
        "request" in item &&
        item.request &&
        typeof item.request === "object"
      ) {
        const request = item.request as Record<string, unknown>;
        const rawUrl =
          typeof request.url === "string"
            ? request.url
            : typeof request.url === "object" &&
                request.url !== null &&
                "raw" in request.url &&
                typeof request.url.raw === "string"
              ? request.url.raw
              : undefined;
        if (rawUrl) urls.push(rawUrl);
      }
      Object.values(item).forEach(visit);
    };

    visit(collection);
    if (urls.length === 0) {
      throw new Error("La colección no contiene solicitudes verificables.");
    }
    for (const rawUrl of urls) {
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        throw new Error("La colección contiene una URL no válida.");
      }
      if (
        parsed.hostname !== "127.0.0.1" ||
        !["http:", "https:"].includes(parsed.protocol) ||
        !parsed.port
      ) {
        throw new Error(
          "Newman solo puede ejecutarse contra 127.0.0.1 con puerto explícito.",
        );
      }
      if (
        parsed.username ||
        parsed.password ||
        parsed.hash ||
        (this.approvedTarget &&
          (parsed.origin !== this.approvedTarget.origin ||
            parsed.pathname !== this.approvedTarget.path))
      ) {
        throw new Error("Destino o ruta no aprobados.");
      }
    }
    if (urls.length !== 1 || collection.item?.length !== 1)
      throw new Error("Solo se permite un item por invocación.");
    const root = collection as Record<string, unknown>;
    const selected = collection.item[0] as Record<string, unknown>;
    if (
      root.event ||
      root.auth ||
      root.protocolProfileBehavior ||
      selected.item ||
      selected.auth ||
      selected.protocolProfileBehavior
    ) {
      throw new Error("Configuración o scripts heredados no aprobados.");
    }
    const request = selected.request as Record<string, unknown>;
    if (request.auth || request.proxy || request.certificate)
      throw new Error("Configuración de petición no aprobada.");
    const target = new URL(urls[0]);
    if (
      this.approvedTarget
        ? request.method !== this.approvedTarget.method
        : target.pathname !== "/health" || request.method !== "GET"
    ) {
      throw new Error("Método o ruta no aprobados.");
    }
    const events = selected.event as
      | {
          listen?: string;
          script?: { type?: string; exec?: unknown; packages?: unknown };
        }[]
      | undefined;
    const approved = this.approvedTarget
      ? (this.approvedTarget.assertions ?? demoAssertions)
      : healthAssertions;
    if (
      events &&
      (events.length !== 1 ||
        events[0].listen !== "test" ||
        events[0].script?.type !== "text/javascript" ||
        events[0].script.packages ||
        JSON.stringify(events[0].script.exec) !== JSON.stringify(approved))
    ) {
      throw new Error("Scripts no aprobados.");
    }
    const variables = collection.variable ?? [];
    const policyScript = this.approvedTarget?.assertions?.[0] === REGRESSION_SCRIPT;
    if (
      variables.some(
        (variable) =>
          variable.key !== "runtime_expectedJson" &&
          !(variable.key === "qaAssertionPolicy" && policyScript),
      ) ||
      (!this.approvedTarget && variables.length)
    ) {
      throw new Error("Variables no aprobadas.");
    }
    const policyVariable = variables.find((variable) => variable.key === "qaAssertionPolicy");
    if (policyVariable) {
      const parsed = AssertionPolicySchema.safeParse(
        JSON.parse(String(policyVariable.value)),
      );
      if (!parsed.success) throw new Error("Política de aserciones no válida.");
    }
    if (JSON.stringify(request).includes("{{"))
      throw new Error("Marcadores de petición sin resolver.");
    if (!ApprovedShape.safeParse(collection).success)
      throw new Error("Estructura de colección no aprobada.");
    const header = request.header as { key: string; value: string }[];
    const names = header.map((item) => item.key.toLowerCase());
    if (
      new Set(names).size !== names.length ||
      header.some(
        (item) =>
          (/^(authorization|proxy-authorization|cookie|set-cookie|host|x-api-key|content-length)$/i.test(
            item.key,
          ) &&
            !(
              this.approvedTarget?.auth === true &&
              item.key === "Authorization" &&
              SYNTHETIC_BEARER.test(item.value)
            )) ||
          /[\r\n]/.test(item.key + item.value),
      )
    )
      throw new Error("Headers no aprobados.");
    if (request.method === "GET" && request.body)
      throw new Error("Body GET no aprobado.");
    // Newman must use exactly the URL that was checked, not alternate URL object components.
    request.url = urls[0];
  }
}
