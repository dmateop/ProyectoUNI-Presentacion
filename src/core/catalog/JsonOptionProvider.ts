import type {
  ClientRecord,
  EntityRecord,
  LocalJsonSnapshot,
} from "../data/LocalJsonRepository";
import type {
  FieldDefinition,
  JsonOptionSource,
} from "../domain/models";

export interface JsonOption {
  value: string;
  label: string;
  sourceFile: string;
  sourceKey: string;
  snapshotVersion: string;
}

export interface JsonOptionData {
  entities: readonly EntityRecord[];
  clients: readonly ClientRecord[];
  version: string;
}

export interface JsonOptionDto {
  value: string;
  label: string;
  sourceFile: string;
  sourceKey: string;
  snapshotVersion: string;
  relationValue?: string;
  metadata?: Readonly<Record<string, string>>;
}

const sourceFiles = {
  entities: "entidades_sinteticas.json",
  clients: "client_id_sintetico.json",
} as const;

const safeEntityFields = new Set([
  "fiid",
  "nit",
  "nombre",
  "nodo",
  "sponsor",
  "nitSponsor",
]);
const safeClientFields = new Set(["id", "nombre_entidad", "entidad"]);
type SafeRecord = Record<string, string | undefined>;

export class JsonOptionProvider {
  private readonly data: JsonOptionData;
  private readonly entityByNit: ReadonlyMap<string, EntityRecord>;

  constructor(data: JsonOptionData | LocalJsonSnapshot) {
    this.data = {
      entities: data.entities,
      clients: data.clients,
      version: data.version,
    };
    this.entityByNit = new Map(
      this.data.entities.map((entity) => [entity.nit, entity]),
    );
  }

  getFieldOptions(
    field: FieldDefinition,
    row: Readonly<Record<string, unknown>> = {},
  ): readonly JsonOption[] {
    if (!field.optionSource) return [];
    return this.getOptions(field.optionSource, row);
  }

  getOptions(
    source: JsonOptionSource,
    row: Readonly<Record<string, unknown>> = {},
  ): readonly JsonOption[] {
    const records: readonly SafeRecord[] =
      source.file === sourceFiles.entities
        ? this.data.entities.map((entity) => ({
            fiid: entity.fiid,
            nit: entity.nit,
            nombre: entity.nombre,
            nodo: entity.nodo,
            sponsor: entity.sponsor,
            nitSponsor: entity.nitSponsor,
          }))
        : source.file === sourceFiles.clients
          ? this.data.clients.map((client) => ({
              id: client.id,
              nombre_entidad: client.nombre_entidad,
              entidad: client.entidad,
            }))
          : [];
    const valueField = source.valueField;
    const safeFields =
      source.file === sourceFiles.entities
        ? safeEntityFields
        : safeClientFields;
    if (!safeFields.has(valueField)) {
      throw new Error(`Campo de valor no permitido en ${source.file}.`);
    }
    for (const labelField of source.labelFields) {
      if (!safeFields.has(labelField)) {
        throw new Error(`Campo de etiqueta no permitido en ${source.file}.`);
      }
    }
    const filtered = source.dependsOn
      ? this.filterDependent(records, source.dependsOn, row)
      : records;
    const seen = new Set<string>();
    return filtered
      .map((record) => {
        const value = record[valueField];
        if (typeof value !== "string" || value.length === 0) {
          throw new Error(`Valor vacío en ${source.file}.${valueField}.`);
        }
        if (seen.has(value)) {
          throw new Error(
            `Clave primaria ambigua ${value} en ${source.file}.${valueField}.`,
          );
        }
        seen.add(value);
        return {
          value,
          label: source.labelFields
            .map((field) => record[field] ?? "")
            .join(" · "),
          sourceFile: source.file,
          sourceKey: value,
          snapshotVersion: this.data.version,
        };
      })
      .sort((left, right) =>
        left.label.localeCompare(right.label, "es", {
          numeric: true,
          sensitivity: "base",
        }),
      );
  }

  hasValue(
    field: FieldDefinition,
    value: unknown,
    row: Readonly<Record<string, unknown>> = {},
  ): boolean {
    return (
      typeof value === "string" &&
      this.getFieldOptions(field, row).some((option) => option.value === value)
    );
  }

  toDTO(): {
    entities: readonly JsonOptionDto[];
    companyIds: readonly JsonOptionDto[];
    clients: readonly JsonOptionDto[];
    version: string;
  } {
    const entitySource: JsonOptionSource = {
      file: sourceFiles.entities,
      valueField: "nit",
      labelFields: ["nit", "nombre", "fiid"],
    };
    const clientSource: JsonOptionSource = {
      file: sourceFiles.clients,
      valueField: "id",
      labelFields: ["id", "nombre_entidad"],
    };
    const companySource: JsonOptionSource = {
      file: sourceFiles.entities,
      valueField: "fiid",
      labelFields: ["fiid", "nombre", "nit"],
    };
    const entities = this.getOptions(entitySource).map((option) => ({
      ...option,
      relationValue: this.entityByNit.get(option.value)?.fiid,
      metadata: (() => {
        const entity = this.entityByNit.get(option.value);
        return entity
          ? {
              fiid: entity.fiid,
              nombre: entity.nombre,
              nodo: entity.nodo,
              sponsor: entity.sponsor,
              nitSponsor: entity.nitSponsor,
            }
          : undefined;
      })(),
    }));
    return {
      entities,
      companyIds: this.getOptions(companySource),
      clients: this.getOptions(clientSource),
      version: this.data.version,
    };
  }

  resolveEntityByNit(nit: string): EntityRecord | undefined {
    return this.entityByNit.get(nit.trim());
  }

  private filterDependent(
    records: readonly SafeRecord[],
    dependsOn: NonNullable<JsonOptionSource["dependsOn"]>,
    row: Readonly<Record<string, unknown>>,
  ): readonly SafeRecord[] {
    const dependency = row[dependsOn.field];
    if (typeof dependency !== "string" || dependency.trim() === "") return [];
    const entity = this.resolveEntityByNit(dependency);
    if (!entity) return [];
    return records.filter((record) => record.id === entity.fiid);
  }
}
