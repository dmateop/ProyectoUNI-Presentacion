import { CatalogEntrySchema, type CatalogEntry } from "../domain/models";

export class CatalogManager {
  private readonly catalogs: ReadonlyMap<string, readonly CatalogEntry[]>;

  constructor(catalogs: Record<string, unknown>) {
    this.catalogs = new Map(
      Object.entries(catalogs).map(([name, entries]) => [
        name,
        this.parse(name, entries),
      ]),
    );
  }

  private parse(name: string, value: unknown): readonly CatalogEntry[] {
    const entries = CatalogEntrySchema.array().parse(value);
    if (new Set(entries.map((entry) => entry.value)).size !== entries.length) {
      throw new Error(`Catálogo ${name}: valores duplicados.`);
    }
    return entries;
  }

  get(name: string, operation?: string): readonly CatalogEntry[] {
    const entries = this.catalogs.get(name);
    if (!entries) {
      throw new Error(`Catálogo desconocido: ${name}`);
    }

    return operation
      ? entries.filter(
          (entry) => !entry.operations || entry.operations.includes(operation),
        )
      : entries;
  }

  hasValue(name: string, value: unknown, operation?: string): boolean {
    return (
      typeof value === "string" &&
      this.get(name, operation).some((entry) => entry.value === value)
    );
  }

  toJSON(): Record<string, readonly CatalogEntry[]> {
    return Object.fromEntries(this.catalogs);
  }
}
