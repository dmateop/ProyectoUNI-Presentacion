import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { ExecutionEngine, OperationResult } from "../../src/core/domain/models";
import { RequestMapper } from "../../src/core/mapping/RequestMapper";
import { RegressionOrchestrator } from "../../src/core/orchestration/RegressionOrchestrator";
import {
  JournalDocumentSchema,
  RunJournal,
  recoverInterruptedJournals,
  type JournalDocument,
  type RunJournalStore,
} from "../../src/core/orchestration/RunJournal";
import { FileRunJournalStore } from "../../src/infrastructure/storage/RunJournalStore";
import { baseWorkspace, build, RUN_ID, setup } from "../support/workflowFixtures";

class MemoryStore implements RunJournalStore {
  readonly documents = new Map<string, JournalDocument>();
  failWhen: (document: JournalDocument) => boolean = () => false;

  async read(runId: string) {
    const found = this.documents.get(runId);
    return found ? structuredClone(found) : undefined;
  }

  async write(document: JournalDocument) {
    if (this.failWhen(document)) throw new Error("Disco no disponible (sintético).");
    this.documents.set(document.runId, structuredClone(document));
  }

  async list() {
    return [...this.documents.values()].map((item) => structuredClone(item));
  }

  current(): JournalDocument {
    const found = this.documents.get(RUN_ID);
    if (!found) throw new Error("Sin journal en memoria.");
    return found;
  }
}

const tempDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(
    tempDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

function plan() {
  const { services, validator, executor, backend } = setup();
  const built = build(baseWorkspace(), "FLOW-COMMERCE-COMPONENTS", services, validator);
  return { services, validator, executor, backend, ...built };
}

function journalFor(store: MemoryStore) {
  return new RunJournal(store, {
    runId: RUN_ID,
    flowId: "FLOW-COMMERCE-COMPONENTS",
    digest: "a".repeat(64),
    engine: "MOCK",
  });
}

describe("journal persistente antes del envío", () => {
  test("ORQ-19: si no se puede iniciar el journal no se envía ninguna petición", async () => {
    const { services, validator, executor, backend, plan: built, rows } = plan();
    const store = new MemoryStore();
    store.failWhen = () => true;
    await expect(
      new RegressionOrchestrator(new RequestMapper(), validator, journalFor(store)).execute(
        built,
        rows,
        services,
        executor,
      ),
    ).rejects.toThrow("Disco no disponible");
    expect(backend.invocations).toHaveLength(0);
  });

  test("ORQ-19: si el journal no registra una mutación antes de enviarla, no se envía y el lote queda interrumpido", async () => {
    const { services, validator, executor, backend, plan: built, rows } = plan();
    const store = new MemoryStore();
    store.failWhen = (document) =>
      document.steps.some((step) => step.state === "DISPATCHED");
    const result = await new RegressionOrchestrator(
      new RequestMapper(),
      validator,
      journalFor(store),
    ).execute(built, rows, services, executor);

    expect(result.runStatus).toBe("INTERRUPTED");
    expect(result.steps[0].status).toBe("BLOCKED");
    expect(result.steps[0].blockedReason).toMatch(/no se envió/);
    expect(result.steps.slice(1).every((step) => step.status === "SKIPPED")).toBe(true);
    expect(backend.invocations).toHaveLength(0);
    expect(store.current().status).toBe("INTERRUPTED");
  });

  test("ORQ-19: si falla la persistencia tras recibir un resultado, el lote se interrumpe y no envía más pasos", async () => {
    const { services, validator, executor, backend, plan: built, rows } = plan();
    const store = new MemoryStore();
    store.failWhen = (document) =>
      document.steps.some(
        (step) => step.stepId === "COM-A:registerCommerce" && step.state === "CONCLUDED",
      );
    const result = await new RegressionOrchestrator(
      new RequestMapper(),
      validator,
      journalFor(store),
    ).execute(built, rows, services, executor);

    expect(result.runStatus).toBe("INTERRUPTED");
    expect(result.steps[0].status).toBe("PASSED");
    expect(result.steps.slice(1).every((step) => step.status === "SKIPPED")).toBe(true);
    expect(backend.invocations.map((item) => item.operationId)).toEqual(["registerCommerce"]);
  });

  test("la mutación queda DISPATCHED en el journal antes de llegar al motor", async () => {
    const { services, validator, plan: built, rows, executor } = plan();
    const store = new MemoryStore();
    const observed: string[] = [];
    const engine: ExecutionEngine = {
      execute(rowId, operationId, input): Promise<OperationResult> {
        const step = store.current().steps.find((item) => item.stepId === rowId);
        observed.push(`${rowId}:${step?.state ?? "missing"}`);
        return executor.execute(rowId, operationId, input);
      },
    };
    await new RegressionOrchestrator(new RequestMapper(), validator, journalFor(store)).execute(
      built,
      rows,
      services,
      engine,
    );
    expect(observed.find((item) => item.startsWith("COM-A:registerCommerce"))).toBe(
      "COM-A:registerCommerce:DISPATCHED",
    );
    expect(observed.find((item) => item.startsWith("COM-A:verificationCommerce"))).toBe(
      "COM-A:verificationCommerce:PENDING",
    );
  });

  test("un lote completo termina COMPLETED, sin salidas ni identificadores generados en el journal", async () => {
    const { services, validator, executor, plan: built, rows } = plan();
    const store = new MemoryStore();
    const result = await new RegressionOrchestrator(
      new RequestMapper(),
      validator,
      journalFor(store),
    ).execute(built, rows, services, executor);
    expect(result.runStatus).toBe("COMPLETED");
    const document = store.current();
    expect(document.status).toBe("COMPLETED");
    expect(document.steps.every((step) => step.state === "CONCLUDED")).toBe(true);
    expect(document.steps.find((step) => step.stepId === "COM-A:registerCommerce")?.resultStatus).toBe(
      "PASSED",
    );
    const serialized = JSON.stringify(document);
    expect(serialized).not.toMatch(/SEC-|ENR-|QR-\d|"outputs"/);
    expect(JournalDocumentSchema.safeParse(document).success).toBe(true);
  }, 60_000);

  test("cancelar deja el journal como CANCELLED con los pasos no enviados como NOT_DISPATCHED", async () => {
    const { services, validator, executor, plan: built, rows } = plan();
    const store = new MemoryStore();
    const controller = new AbortController();
    await new RegressionOrchestrator(new RequestMapper(), validator, journalFor(store)).execute(
      built,
      rows,
      services,
      executor,
      (event) => {
        if (event.type === "progress" && event.completed === 1) controller.abort();
      },
      controller.signal,
    );
    expect(store.current().status).toBe("CANCELLED");
    expect(store.current().steps.slice(1).every((step) => step.state === "NOT_DISPATCHED")).toBe(true);
  });

  test("ORQ-18: no se puede abrir dos journals para el mismo run", async () => {
    const store = new MemoryStore();
    const { plan: built } = plan();
    await journalFor(store).start(built);
    await expect(journalFor(store).start(built)).rejects.toThrow("Ya existe un journal");
  });
});

describe("recuperación al reabrir", () => {
  test("ORQ-19: un run en vuelo queda INTERRUPTED con el paso UNCERTAIN y no se reenvía nada", async () => {
    const store = new MemoryStore();
    const { plan: built } = plan();
    const journal = journalFor(store);
    await journal.start(built);
    await journal.dispatch("COM-A:registerCommerce");

    const recovered = await recoverInterruptedJournals(store);

    expect(recovered).toEqual([
      expect.objectContaining({ runId: RUN_ID, status: "INTERRUPTED", uncertainSteps: 1 }),
    ]);
    const document = store.current();
    expect(document.status).toBe("INTERRUPTED");
    expect(document.steps.find((step) => step.stepId === "COM-A:registerCommerce")?.state).toBe(
      "UNCERTAIN",
    );
    expect(document.steps.find((step) => step.stepId === "COM-B:registerCommerce")?.state).toBe(
      "NOT_DISPATCHED",
    );
    expect(await recoverInterruptedJournals(store)).toEqual([]);
  });

  test("los journals terminados no se modifican al recuperar", async () => {
    const store = new MemoryStore();
    const { plan: built } = plan();
    const journal = journalFor(store);
    await journal.start(built);
    await journal.finish("COMPLETED");
    const before = JSON.stringify(store.current());
    expect(await recoverInterruptedJournals(store)).toEqual([]);
    expect(JSON.stringify(store.current())).toBe(before);
  });
});

describe("almacén de ficheros del journal", () => {
  async function directory(): Promise<string> {
    const created = await mkdtemp(path.join(os.tmpdir(), "journal-test-"));
    tempDirectories.push(created);
    return created;
  }

  test("escribe y lee documentos de forma atómica sin dejar temporales", async () => {
    const dir = await directory();
    const store = new FileRunJournalStore(dir);
    const memory = new MemoryStore();
    const { plan: built } = plan();
    await new RunJournal(memory, { runId: RUN_ID, flowId: "FLOW-COMMERCE-COMPONENTS", digest: "b".repeat(64), engine: "MOCK" }).start(built);
    const document = memory.current();
    await store.write(document);
    expect(await store.read(RUN_ID)).toEqual(document);
    expect(await store.list()).toHaveLength(1);
    expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("rechaza identificadores de run que no sean UUID (sin traversal)", async () => {
    const store = new FileRunJournalStore(await directory());
    await expect(store.read("../../evil")).rejects.toThrow("no válido");
  });

  test("un documento corrupto se rechaza en lugar de tratarse como válido", async () => {
    const dir = await directory();
    const store = new FileRunJournalStore(dir);
    await writeFile(path.join(dir, `${RUN_ID}.json`), "{\"schemaVersion\":2}", "utf8");
    await expect(store.read(RUN_ID)).rejects.toThrow();
  });
});
