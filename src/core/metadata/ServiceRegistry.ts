import { z } from "zod";
import { ReviewStatusSchema } from "../domain/models";
import { KeySchema } from "./Rules";

const RouteSchema = z.object({
  method: z.enum(["GET", "POST", "PUT"]),
  path: z.string().regex(/^\/[A-Za-z0-9/-]+$/),
});
export const InventoryEntrySchema = z.object({
  id: KeySchema,
  name: z.string(),
  group: z.string(),
  excelOperation: z.number().int().min(1).max(15),
  core: RouteSchema,
  gateway: RouteSchema,
  postmanKey: z.string(),
  documentVersion: z.literal("4.17"),
  availability: z.enum(["DOCUMENTED", "NOT_ENABLED", "UNKNOWN"]),
  cameras: z.array(z.enum(["ENT", "GOU", "GOUENT"])),
  reviewStatus: ReviewStatusSchema,
  realExecutionAuthorized: z.literal(false),
  demoEnabled: z.boolean(),
  reason: z.string(),
});
export const InventorySchema = z.object({
  schemaVersion: z.literal(2),
  authentication: z.object({
    id: z.literal("authentication"),
    reviewStatus: ReviewStatusSchema,
    realExecutionAuthorized: z.literal(false),
    reason: z.string(),
  }),
  services: z.array(InventoryEntrySchema).length(15),
});
export type Inventory = z.infer<typeof InventorySchema>;

export class ServiceRegistry {
  readonly inventory: Inventory;
  constructor(value: unknown) {
    this.inventory = InventorySchema.parse(value);
    const services = this.inventory.services;
    for (const key of ["id", "excelOperation", "postmanKey"] as const) {
      if (new Set(services.map((service) => service[key])).size !== 15) {
        throw new Error(`Inventario: ${key} duplicado.`);
      }
    }
    for (const service of services) {
      if (
        service.postmanKey !==
        `${service.gateway.method} ${service.gateway.path}`
      ) {
        throw new Error(`${service.id}: binding Postman no coincide.`);
      }
    }
  }

  requireDemo(id: string): void {
    const service = this.inventory.services.find((item) => item.id === id);
    if (
      !service ||
      !service.demoEnabled ||
      service.availability === "NOT_ENABLED" ||
      id === "physicalQR"
    ) {
      throw new Error(`${id}: ${service?.reason ?? "servicio desconocido"}`);
    }
  }

  requireReal(id: string): never {
    throw new Error(
      `${id}: ejecución real deshabilitada; requiere contrato y autorización aprobados.`,
    );
  }
}
