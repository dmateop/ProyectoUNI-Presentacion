import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ExecutionEngine, ServiceDefinition } from "../domain/models";
import {
  REGRESSION_SCRIPT,
  approvedRoute,
  buildApprovedCollection,
  flowAssertions,
} from "./ApprovedCollection";
import type { AssertionPolicy } from "../regression/schemas";
import { NewmanExecutor } from "./NewmanExecutor";
import {
  FLOW_OPERATIONS,
  SyntheticFlowBackend,
  type SyntheticScenario,
} from "./SyntheticFlowBackend";

/**
 * Fixture HTTP efímera ligada a 127.0.0.1 con estado sintético. Cada operación
 * se ejecuta mediante NewmanExecutor sobre su item aprobado de la colección.
 * Debe cerrarse con `close()` en `finally`.
 */
export async function startFlowLoopbackFixture(options: {
  services: readonly ServiceDefinition[];
  scenario?: SyntheticScenario;
  /** Si se indica, toda petición debe llevar exactamente `Authorization: Bearer <valor>`. */
  expectedToken?: string;
  /** Políticas de aserciones por operación. Si existe, la operación usa el script de regresión aprobado. */
  regressionPolicies?: ReadonlyMap<string, AssertionPolicy>;
}) {
  const backend = new SyntheticFlowBackend(options.scenario);
  const routes = new Map(
    FLOW_OPERATIONS.map((operationId) => [
      operationId,
      approvedRoute(operationId),
    ]),
  );
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const operationId = FLOW_OPERATIONS.find((candidate) => {
      const route = routes.get(candidate);
      return route?.path === url.pathname && route.method === request.method;
    });
    if (!operationId) {
      response.writeHead(403).end();
      return;
    }
    let data = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      data += chunk;
      if (data.length > 1_000_000) request.destroy();
    });
    request.on("end", () => {
      let body: unknown;
      try {
        body = data ? JSON.parse(data) : {};
      } catch {
        response.writeHead(400).end();
        return;
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        response.writeHead(400).end();
        return;
      }
      const headers = Object.fromEntries(
        Object.entries(request.headers).map(([key, value]) => [
          key.toLowerCase(),
          String(value ?? ""),
        ]),
      );
      if (
        options.expectedToken !== undefined &&
        headers.authorization !== `Bearer ${options.expectedToken}`
      ) {
        response.writeHead(401, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ mode: "synthetic-stateful", error: "unauthorized" }));
        return;
      }
      const result = backend.handle(operationId, {
        headers,
        query: Object.fromEntries(url.searchParams),
        body: body as Record<string, unknown>,
      });
      if (result.drop) {
        request.socket.destroy();
        return;
      }
      response.writeHead(result.status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(result.body));
    });
  });
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bindingsOf = (operationId: string) =>
    options.services.find((service) => service.id === operationId)?.responses;

  const executors = new Map<string, NewmanExecutor>();
  for (const operationId of FLOW_OPERATIONS) {
    const route = routes.get(operationId);
    if (!route) throw new Error("Operación de fixture no aprobada.");
    const policy = options.regressionPolicies?.get(operationId);
    executors.set(
      operationId,
      new NewmanExecutor(
        (id, input) =>
          policy
            ? buildApprovedCollection(id, input, origin, [REGRESSION_SCRIPT], [
                { key: "qaAssertionPolicy", value: JSON.stringify(policy) },
              ])
            : buildApprovedCollection(id, input, origin, flowAssertions),
        undefined,
        5_000,
        1_000,
        {
          origin,
          path: route.path,
          method: route.method,
          assertions: policy ? [REGRESSION_SCRIPT] : flowAssertions,
          auth: true,
        },
        bindingsOf,
      ),
    );
  }
  const engine: ExecutionEngine = {
    execute(rowId, operationId, input) {
      const executor = executors.get(operationId);
      if (!executor) {
        return Promise.reject(new Error("Operación fuera de la fixture."));
      }
      return executor.execute(rowId, operationId, input);
    },
  };
  return {
    engine,
    origin,
    backend,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
