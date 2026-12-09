import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { assertSafeValue } from "../metadata/Rules";
import type { JsonOptionData } from "../catalog/JsonOptionProvider";

const EntitySchema = z
  .object({
    fiid: z.string().min(1),
    nit: z.string().min(1),
    nombre: z.string().min(1),
    nodo: z.string().min(1),
    sponsor: z.string().min(1),
    nitSponsor: z.string().min(1),
  })
  .strict();

const ClientSchema = z
  .object({
    id: z.string().min(1),
    nombre_entidad: z.string().min(1),
    entidad: z.string().min(1),
    client_id: z.string().min(1),
    host: z.string().min(1),
    _comentario: z.string().optional(),
  })
  .strict();

const B2pHostSchema = z
  .object({
    acct_validate: z.string().url(),
    transaction: z.string().url(),
    apigw_api_id: z.string().min(1),
    nit: z.string().min(1),
    entorno: z.string().min(1),
    descripcion: z.string().min(1),
  })
  .strict();

const CollectionHostSchema = z
  .object({
    Auth: z.string().url(),
    key_validate: z.string().url().optional(),
    transaction: z.string().url().optional(),
    ws: z.string().url().optional(),
    client_id: z.string().min(1),
    client_secret: z.string().min(1),
    apigw_api_id: z.string().min(1).optional(),
    nit: z.string().min(1),
  })
  .strict();

const PersonSchema = z
  .object({
    "FirstName.Origin": z.string().min(1),
    "LastName.Origin": z.string().min(1),
    "PersonType.Origin": z.string().min(1),
    MainDirectoryValLlave: z.string().min(1),
    "Body.Amt": z.number().finite(),
  })
  .strict();

const unique = (values: readonly string[], label: string): void => {
  if (new Set(values).size !== values.length)
    throw new Error(`Datos sintéticos: claves duplicadas en ${label}.`);
};

export type EntityRecord = z.infer<typeof EntitySchema>;
export type ClientRecord = z.infer<typeof ClientSchema>;
export type B2pHostRecord = z.infer<typeof B2pHostSchema>;
export type CollectionHostRecord = z.infer<typeof CollectionHostSchema>;
export type PersonRecord = z.infer<typeof PersonSchema>;
export type HostFamily = "B2P" | "RECAUDOS" | "RECAUDOS_QR";

export interface LocalJsonSnapshot {
  entities: readonly EntityRecord[];
  clients: readonly ClientRecord[];
  hosts: Readonly<{
    b2p: Readonly<Record<string, B2pHostRecord>>;
    recaudos: Readonly<Record<string, CollectionHostRecord>>;
    recaudosQr: Readonly<Record<string, CollectionHostRecord>>;
  }>;
  person: PersonRecord;
  hashes: Readonly<Record<string, string>>;
  directory: string;
  version: string;
  loadedAt: string;
  recordCounts: Readonly<Record<string, number>>;
}

export interface JsonFileDiagnostic {
  name: string;
  path: string;
  sha256?: string;
  status: "loaded" | "missing" | "invalid" | "unknown";
  recordCount?: number;
  loadedAt?: string;
  message?: string;
}

export interface JsonDiagnostics {
  directory: string;
  files: ReadonlyArray<JsonFileDiagnostic>;
}

const fileNames = {
  entities: "entidades_sinteticas.json",
  clients: "client_id_sintetico.json",
  b2p: "hosts_b2p_sintetico.json",
  recaudos: "hosts_recaudos_sintetico.json",
  recaudosQr: "hosts_recaudos_qr_sintetico.json",
  person: "person_sintetico.json",
} as const;

export class LocalJsonRepository {
  constructor(private readonly directory: string) {}

  async load(): Promise<LocalJsonSnapshot> {
    const contents = await this.readAll();
    const entities = this.parseArray(contents.entities, EntitySchema, fileNames.entities);
    const clients = this.parseArray(contents.clients, ClientSchema, fileNames.clients);
    const b2p = this.parseRecord(contents.b2p, B2pHostSchema, fileNames.b2p);
    const recaudos = this.parseRecord(
      contents.recaudos,
      CollectionHostSchema,
      fileNames.recaudos,
    );
    const recaudosQr = this.parseRecord(
      contents.recaudosQr,
      CollectionHostSchema,
      fileNames.recaudosQr,
    );
    const person = this.parsePerson(contents.person);

    unique(entities.map((entry) => entry.nit), "NIT de entidades");
    unique(entities.map((entry) => entry.fiid), "FIID de entidades");
    unique(clients.map((entry) => entry.id), "id de clientes");
    this.validateRelationships(entities, clients, b2p, recaudos, recaudosQr);

    const version = createHash("sha256")
      .update(
        Object.entries(contents.hashes)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, hash]) => `${name}:${hash}`)
          .join("|"),
      )
      .digest("hex");
    const loadedAt = new Date().toISOString();
    const recordCounts = {
      [fileNames.entities]: entities.length,
      [fileNames.clients]: clients.length,
      [fileNames.b2p]: Object.keys(b2p).length,
      [fileNames.recaudos]: Object.keys(recaudos).length,
      [fileNames.recaudosQr]: Object.keys(recaudosQr).length,
      [fileNames.person]: 1,
    };
    return Object.freeze({
      entities: Object.freeze(entities.map((entry) => Object.freeze(entry))),
      clients: Object.freeze(clients.map((entry) => Object.freeze(entry))),
      hosts: Object.freeze({
        b2p: Object.freeze(
          Object.fromEntries(
            Object.entries(b2p).map(([key, value]) => [
              key,
              Object.freeze(value),
            ]),
          ),
        ),
        recaudos: Object.freeze(
          Object.fromEntries(
            Object.entries(recaudos).map(([key, value]) => [
              key,
              Object.freeze(value),
            ]),
          ),
        ),
        recaudosQr: Object.freeze(
          Object.fromEntries(
            Object.entries(recaudosQr).map(([key, value]) => [
              key,
              Object.freeze(value),
            ]),
          ),
        ),
      }),
      person: Object.freeze(person),
      hashes: Object.freeze(contents.hashes),
      directory: this.directory,
      version,
      loadedAt,
      recordCounts: Object.freeze(recordCounts),
    });
  }

  async diagnostics(): Promise<JsonDiagnostics> {
    let snapshot: LocalJsonSnapshot | undefined;
    let loadError: string | undefined;
    try {
      snapshot = await this.load();
    } catch (error) {
      loadError = error instanceof Error ? error.message : "Contenido inválido.";
    }
    const loadedAt = snapshot?.loadedAt;
    const files: JsonFileDiagnostic[] = await Promise.all(
      Object.values(fileNames).map(async (name) => {
        const filePath = this.filePath(name);
        try {
          await this.assertSafeFile(filePath);
          const contents = await readFile(filePath);
          return {
            name,
            path: filePath,
            sha256: createHash("sha256").update(contents).digest("hex"),
            status: "loaded" as const,
            recordCount:
              snapshot?.recordCounts[
                name as keyof typeof snapshot.recordCounts
              ],
            loadedAt,
          };
        } catch (error) {
          const missing =
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            error.code === "ENOENT";
          return {
            name,
            path: filePath,
            status: missing ? ("missing" as const) : ("invalid" as const),
            message:
              error instanceof Error
                ? error.message
                : "No se pudo leer el archivo.",
          };
        }
      }),
    );
    const knownNames = new Set<string>(Object.values(fileNames));
    let additional: JsonFileDiagnostic[] = [];
    try {
      additional = (await readdir(this.directory, { withFileTypes: true }))
        .filter(
          (entry) =>
            entry.isFile() &&
            entry.name.toLowerCase().endsWith(".json") &&
            !knownNames.has(entry.name),
        )
        .map((entry) => ({
          name: entry.name,
          path: this.filePath(entry.name),
          status: "unknown" as const,
          message: "Fuente no configurada; no se importa automáticamente.",
        }));
    } catch {
      additional = [];
    }
    return {
      directory: this.directory,
      files: files.map((file): JsonFileDiagnostic =>
        loadError && file.status === "loaded"
          ? { ...file, status: "invalid" as const, message: loadError }
          : file,
      ).concat(additional),
    };
  }

  private async readAll(): Promise<{
    entities: unknown;
    clients: unknown;
    b2p: unknown;
    recaudos: unknown;
    recaudosQr: unknown;
    person: unknown;
    hashes: Record<string, string>;
  }> {
    const entries = await Promise.all(
      Object.entries(fileNames).map(async ([key, name]) => {
        await this.assertSafeFile(this.filePath(name));
        const contents = await readFile(this.filePath(name), "utf8");
        return [
          key,
          JSON.parse(contents) as unknown,
          createHash("sha256").update(contents).digest("hex"),
        ] as const;
      }),
    );
    const values = Object.fromEntries(
      entries.map(([key, value]) => [key, value]),
    ) as Record<string, unknown>;
    const hashes = Object.fromEntries(
      entries.map(([key, , hash]) => [fileNames[key as keyof typeof fileNames], hash]),
    );
    return {
      entities: values.entities,
      clients: values.clients,
      b2p: values.b2p,
      recaudos: values.recaudos,
      recaudosQr: values.recaudosQr,
      person: values.person,
      hashes,
    };
  }

  private parseArray<T>(
    value: unknown,
    schema: z.ZodType<T>,
    fileName: string,
  ): T[] {
    const parsed = z.array(schema).safeParse(value);
    if (!parsed.success)
      throw new Error(`Datos sintéticos inválidos en ${fileName}: ${parsed.error.message}`);
    assertSafeValue(parsed.data);
    return parsed.data;
  }

  private parseRecord<T>(
    value: unknown,
    schema: z.ZodType<T>,
    fileName: string,
  ): Record<string, T> {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw new Error(`Datos sintéticos inválidos en ${fileName}: se esperaba un objeto.`);
    const result: Record<string, T> = {};
    for (const [key, item] of Object.entries(value)) {
      if (!/^[A-Za-z0-9_-]+$/.test(key))
        throw new Error(`Clave de host no permitida en ${fileName}.`);
      const parsed = schema.safeParse(item);
      if (!parsed.success)
        throw new Error(`Datos sintéticos inválidos en ${fileName}/${key}: ${parsed.error.message}`);
      result[key] = parsed.data;
    }
    return result;
  }

  private parsePerson(value: unknown): PersonRecord {
    const parsed = z.array(PersonSchema).safeParse(value);
    if (!parsed.success)
      throw new Error(`Datos sintéticos inválidos en ${fileNames.person}: ${parsed.error.message}`);
    if (parsed.data.length !== 1)
      throw new Error(`${fileNames.person} debe contener exactamente una persona.`);
    return parsed.data[0];
  }

  private validateRelationships(
    entities: readonly EntityRecord[],
    clients: readonly ClientRecord[],
    b2p: Readonly<Record<string, B2pHostRecord>>,
    recaudos: Readonly<Record<string, CollectionHostRecord>>,
    recaudosQr: Readonly<Record<string, CollectionHostRecord>>,
  ): void {
    const entityByFiid = new Map(entities.map((entry) => [entry.fiid, entry]));
    for (const entity of entities) {
      const sponsor = entityByFiid.get(entity.sponsor);
      if (!sponsor || sponsor.nit !== entity.nitSponsor) {
        throw new Error(
          `Entidad ${entity.fiid}: sponsor y nitSponsor no son consistentes.`,
        );
      }
    }
    for (const client of clients) {
      const entity = entityByFiid.get(client.id);
      if (!entity) throw new Error(`Cliente ${client.id} no tiene entidad correspondiente.`);
    }
    for (const [fiid, host] of Object.entries({ ...b2p, ...recaudos, ...recaudosQr })) {
      const entity = entityByFiid.get(fiid);
      if (!entity || entity.nit !== host.nit)
        throw new Error(`Host ${fiid}: NIT no coincide con entidades_sinteticas.json.`);
    }
  }

  private filePath(fileName: string): string {
    return path.join(this.directory, fileName);
  }

  private async assertSafeFile(filePath: string): Promise<void> {
    const directoryStat = await lstat(this.directory);
    if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory())
      throw new Error("La carpeta Json debe ser un directorio real autorizado.");
    const fileStat = await lstat(filePath);
    if (fileStat.isSymbolicLink() || !fileStat.isFile())
      throw new Error(`La fixture ${path.basename(filePath)} no es un archivo regular.`);
    if (fileStat.size > 5_000_000)
      throw new Error(`La fixture ${path.basename(filePath)} supera 5 MB.`);
  }
}

export function toJsonOptionData(snapshot: LocalJsonSnapshot): JsonOptionData {
  return {
    entities: snapshot.entities,
    clients: snapshot.clients,
    version: snapshot.version,
  };
}

export class EntityResolver {
  private readonly byNit: ReadonlyMap<string, EntityRecord>;
  private readonly byFiid: ReadonlyMap<string, EntityRecord>;

  constructor(private readonly snapshot: LocalJsonSnapshot) {
    this.byNit = new Map(snapshot.entities.map((entry) => [entry.nit, entry]));
    this.byFiid = new Map(snapshot.entities.map((entry) => [entry.fiid, entry]));
  }

  byNIT(nit: string): EntityRecord {
    const normalized = nit.trim();
    const entity = this.byNit.get(normalized);
    if (!entity) throw new Error(`No existe una entidad para el NIT ${normalized}.`);
    return entity;
  }

  resolveByNit(nit: string): EntityRecord {
    return this.byNIT(nit);
  }

  byFIID(fiid: string): EntityRecord {
    const entity = this.byFiid.get(fiid.trim());
    if (!entity) throw new Error(`No existe una entidad para el FIID ${fiid}.`);
    return entity;
  }

  resolveByFiid(fiid: string): EntityRecord {
    return this.byFIID(fiid);
  }
}

export class ClientConfigurationResolver {
  private readonly byId: ReadonlyMap<string, ClientRecord>;

  constructor(private readonly snapshot: LocalJsonSnapshot) {
    this.byId = new Map(snapshot.clients.map((entry) => [entry.id, entry]));
  }

  resolve(id: string, entity: EntityRecord): ClientRecord {
    const client = this.byId.get(id.trim());
    if (!client) throw new Error(`No existe configuración de cliente para el id ${id}.`);
    if (client.id !== entity.fiid)
      throw new Error(`El cliente ${client.id} no corresponde al FIID ${entity.fiid}.`);
    return client;
  }

  resolveById(id: string, entity: EntityRecord): ClientRecord {
    return this.resolve(id, entity);
  }
}

export class HostConfigurationResolver {
  constructor(private readonly snapshot: LocalJsonSnapshot) {}

  resolve(
    family: HostFamily,
    fiid: string,
    expectedNit: string,
    environment = "QA",
  ): B2pHostRecord | CollectionHostRecord {
    const hosts =
      family === "B2P"
        ? this.snapshot.hosts.b2p
        : family === "RECAUDOS"
          ? this.snapshot.hosts.recaudos
          : this.snapshot.hosts.recaudosQr;
    const host = hosts[fiid];
    if (!host) throw new Error(`No existe host ${family} para la entidad ${fiid}.`);
    if (host.nit !== expectedNit)
      throw new Error(`Host ${family}/${fiid}: NIT incompatible.`);
    if ("entorno" in host && host.entorno !== environment)
      throw new Error(`Host ${family}/${fiid}: ambiente ${environment} no disponible.`);
    return host;
  }
}

export class FixedPersonProvider {
  constructor(private readonly snapshot: LocalJsonSnapshot) {}

  get(): PersonRecord {
    return this.snapshot.person;
  }
}

export interface ResolvedRequestData {
  entity: EntityRecord;
  client: ClientRecord;
  person: PersonRecord;
  sourceByField: Readonly<Record<string, string>>;
}

export class RequestDataResolver {
  private readonly entities: EntityResolver;
  private readonly clients: ClientConfigurationResolver;
  private readonly person: FixedPersonProvider;

  constructor(private readonly snapshot: LocalJsonSnapshot) {
    this.entities = new EntityResolver(snapshot);
    this.clients = new ClientConfigurationResolver(snapshot);
    this.person = new FixedPersonProvider(snapshot);
  }

  resolve(input: { nit: string; clientRecordId?: string }): ResolvedRequestData {
    const entity = this.entities.byNIT(input.nit);
    const client = this.clients.resolve(input.clientRecordId ?? entity.fiid, entity);
    return {
      entity,
      client,
      person: this.person.get(),
      sourceByField: {
        "entity.fiid": fileNames.entities,
        "entity.nit": fileNames.entities,
        "entity.sponsor": fileNames.entities,
        "client.client_id": fileNames.clients,
        "client.host": fileNames.clients,
        person: fileNames.person,
      },
    };
  }
}

export { fileNames as LOCAL_JSON_FILE_NAMES };
 