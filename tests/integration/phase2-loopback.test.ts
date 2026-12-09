import { describe, expect, test } from "vitest";
import inventory from "../../resources/services/inventory.json";
import definitions from "../../resources/services/phase2.json";
import catalogs from "../../resources/catalogs/phase2.json";
import templates from "../../resources/templates/phase2.json";
import { loadPhase2Resources } from "../../src/core/metadata/Phase2Resources";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { startLoopbackFixture } from "../../src/core/execution/LoopbackFixture";
import { buildApprovedCollection } from "../../src/core/execution/ApprovedCollection";
import { NewmanExecutor } from "../../src/core/execution/NewmanExecutor";

const { metadataManager } = loadPhase2Resources(
  inventory,
  catalogs,
  definitions,
);
const mapper = new RequestMapper();

describe("Newman parametrizado por fila", () => {
  test.each(metadataManager.services.map((service) => [service.id]))(
    "ejecuta solo %s contra fixture efímera",
    async (id) => {
      const fixture = await startLoopbackFixture(id);
      try {
        const service = metadataManager.getService(id);
        const initial = templates[id as keyof typeof templates][0];
        for (const [index, companyId] of ["0001", "0097"].entries()) {
          const row = { ...initial, id: `row-${index}`, companyId };
          if ("commerceName" in row)
            row.commerceName = `Synthetic "${index}" \\ row\nvalue`;
          if ("branchName" in row) row.branchName = `Synthetic branch ${index}`;
          if ("merchantId" in row) row.merchantId = `000000${index}`;
          if ("securityCode" in row)
            row.securityCode = `synthetic-security-${index}`;
          if ("amount" in row) row.amount = index ? "0.01" : "0";
          const mapped = mapper.map(service.fields, row);
          const result = await fixture.engine.execute(row.id, id, {
            ...mapped,
          });
          expect(result.status).toBe("PASSED");
          expect(result.assertions).toHaveLength(2);
          expect(mapped.headers["X-CompanyId"]).toBe(companyId);
        }
      } finally {
        await fixture.close();
      }
      await expect(fetch(fixture.origin)).rejects.toThrow();
    },
    20_000,
  );

  test("rechaza ruta, destino, script, variables y múltiples items no aprobados", async () => {
    const input = {
      ...mapper.map(
        metadataManager.getFields("registerCommerce"),
        templates.registerCommerce[0],
      ),
    };
    const origin = "http://127.0.0.1:49151";
    const make = () =>
      buildApprovedCollection("registerCommerce", input, origin);
    const check = (collection: ReturnType<typeof make>) =>
      new NewmanExecutor(() => collection, undefined, 100, 100, {
        origin,
        path: "/registerCommerce",
        method: "POST",
      }).execute("row", "registerCommerce", {});
    for (const url of [
      "https://example.com:443/x",
      "http://127.0.0.1:49152/registerCommerce",
      `${origin}/other`,
    ]) {
      const collection = make();
      const item = collection.item?.[0];
      if (!item || !("request" in item) || typeof item.request !== "object")
        throw new Error("Fixture inválida");
      item.request.url = url;
      await expect(check(collection)).rejects.toThrow();
    }
    const scripted = make();
    scripted.event = [
      {
        listen: "prerequest",
        script: { exec: ["pm.sendRequest('https://example.com');"] },
      },
    ];
    await expect(check(scripted)).rejects.toThrow("heredados");
    const extra = make();
    extra.item?.push(...(make().item ?? []));
    await expect(check(extra)).rejects.toThrow();
    expect(() =>
      buildApprovedCollection("physicalQR", input, origin),
    ).toThrow();
    expect(() =>
      buildApprovedCollection(
        "registerCommerce",
        { ...input, body: { value: "{{env_baseUrl}}" } },
        origin,
      ),
    ).toThrow("Binding");
  });
});
