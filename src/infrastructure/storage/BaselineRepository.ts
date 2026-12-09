import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  verifyBaseline,
  type Baseline,
} from "../../core/regression/baseline/Baseline";

const UUID_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;

export interface BaselineListing {
  baselineId?: string;
  file: string;
  status: "VALID" | "INVALID";
  label?: string;
  reason?: string;
}

/**
 * Repositorio local de líneas base. Inmutable: cada documento se crea con escritura
 * exclusiva y nunca se sobrescribe. Las lecturas verifican checksum y esquema.
 */
export class FileBaselineRepository {
  constructor(private readonly directory: string) {}

  async approve(baseline: Baseline): Promise<void> {
    const verified = verifyBaseline(baseline);
    if (!verified.ok) throw new Error(verified.reason);
    await mkdir(this.directory, { recursive: true });
    try {
      await writeFile(this.fileFor(baseline.baselineId), JSON.stringify(baseline, null, 2), {
        encoding: "utf8",
        flag: "wx",
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error("La línea base ya existe; las líneas base no se sobrescriben.");
      }
      throw error;
    }
  }

  async read(baselineId: string): Promise<Baseline> {
    const contents = await readFile(this.fileFor(baselineId), "utf8");
    const verified = verifyBaseline(JSON.parse(contents));
    if (!verified.ok) throw new Error(`Línea base no utilizable: ${verified.reason}`);
    return verified.baseline;
  }

  async list(): Promise<BaselineListing[]> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch {
      return [];
    }
    const listing: BaselineListing[] = [];
    for (const name of names.filter((item) => UUID_FILE.test(item)).sort()) {
      try {
        const contents = await readFile(path.join(this.directory, name), "utf8");
        const verified = verifyBaseline(JSON.parse(contents));
        listing.push(
          verified.ok
            ? { baselineId: verified.baseline.baselineId, file: name, status: "VALID", label: verified.baseline.label }
            : { file: name, status: "INVALID", reason: verified.reason },
        );
      } catch {
        listing.push({ file: name, status: "INVALID", reason: "Archivo ilegible o no es JSON." });
      }
    }
    return listing;
  }

  private fileFor(baselineId: string): string {
    if (!/^[0-9a-f-]{36}$/.test(baselineId)) throw new Error("Identificador de línea base no válido.");
    return path.join(this.directory, `${baselineId}.json`);
  }
}
