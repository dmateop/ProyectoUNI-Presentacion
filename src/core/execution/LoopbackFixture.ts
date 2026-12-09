import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { approvedRoute, buildApprovedCollection } from "./ApprovedCollection";
import { NewmanExecutor } from "./NewmanExecutor";

export async function startLoopbackFixture(operationId: string) {
  const route = approvedRoute(operationId);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== route.path || request.method !== route.method) {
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
      try {
        const headers = Object.fromEntries(
          Object.entries(request.headers).filter(
            ([key]) => key.startsWith("x-") && !["x-api-key"].includes(key),
          ),
        );
        const body: unknown = data ? JSON.parse(data) : {};
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            mode: "synthetic",
            headers,
            query: Object.fromEntries(url.searchParams),
            body,
          }),
        );
      } catch {
        response.writeHead(400).end();
      }
    });
  });
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const engine = new NewmanExecutor(
    (id, input) => {
      if (id !== operationId) throw new Error("Operación fuera del plan.");
      return buildApprovedCollection(id, input, origin);
    },
    undefined,
    5_000,
    1_000,
    { origin, ...route },
  );
  return {
    engine,
    origin,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
