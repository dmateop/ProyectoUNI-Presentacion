import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CollectionDefinition } from "postman-collection";
import { afterEach, describe, expect, test } from "vitest";
import { NewmanExecutor } from "../../src/core/execution/NewmanExecutor";

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  const activeServers = servers.splice(0);
  await Promise.all(
    activeServers.map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
  activeServers.forEach((server) => expect(server.listening).toBe(false));
});

describe("adaptador Newman restringido a loopback", () => {
  test("ejecuta aserciones de colección sintética contra 127.0.0.1 y cierra el servidor", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ mode: "synthetic" }));
    });
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("No se asignó un puerto local dinámico.");
    }

    const fixturePath = path.resolve(
      __dirname,
      "../../resources/collections/synthetic-loopback.postman_collection.json",
    );
    const fixture = await readFile(fixturePath, "utf8");
    const collection = JSON.parse(
      fixture.replaceAll("{{port}}", String(address.port)),
    ) as CollectionDefinition;
    const executor = new NewmanExecutor(() => collection);
    const result = await executor.execute(
      "integration-row",
      "synthetic-loopback",
      {},
    );

    expect(result.status).toBe("PASSED");
    expect(result.httpStatus).toBe(200);
    expect(result.assertions).toHaveLength(2);
    expect(server.listening).toBe(true);
  });

  test("rechaza colecciones con destinos externos sin iniciar solicitudes", async () => {
    const collection = {
      item: [
        {
          request: {
            url: { raw: "https://example.com:443/not-allowed" },
          },
        },
      ],
    } as CollectionDefinition;
    const executor = new NewmanExecutor(() => collection);
    await expect(executor.execute("row", "external", {})).rejects.toThrow(
      "Newman solo puede ejecutarse contra 127.0.0.1 con puerto explícito.",
    );
  });
});
