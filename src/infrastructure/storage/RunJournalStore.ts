import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  JournalDocumentSchema,
  type JournalDocument,
  type RunJournalStore,
} from "../../core/orchestration/RunJournal";

const RUN_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;

/**
 * Journal en ficheros locales: una escritura atómica por documento (temporal + renombrado).
 * El nombre de fichero se deriva solo de un UUID validado; nunca de entrada libre.
 */
export class FileRunJournalStore implements RunJournalStore {
  constructor(private readonly directory: string) {}

  async read(runId: string): Promise<JournalDocument | undefined> {
    const target = this.fileFor(runId);
    let contents: string;
    try {
      contents = await readFile(target, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    return JournalDocumentSchema.parse(JSON.parse(contents));
  }

  async write(document: JournalDocument): Promise<void> {
    const parsed = JournalDocumentSchema.parse(document);
    await mkdir(this.directory, { recursive: true });
    const target = this.fileFor(parsed.runId);
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(parsed, null, 2), "utf8");
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async list(): Promise<JournalDocument[]> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const documents: JournalDocument[] = [];
    for (const name of names.filter((item) => RUN_FILE.test(item)).sort()) {
      const parsed = await this.read(name.slice(0, -".json".length));
      if (parsed) documents.push(parsed);
    }
    return documents;
  }

  private fileFor(runId: string): string {
    if (!/^[0-9a-f-]{36}$/.test(runId)) {
      throw new Error("Identificador de run no válido.");
    }
    return path.join(this.directory, `${runId}.json`);
  }
}
