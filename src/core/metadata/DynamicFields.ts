import type {
  CatalogEntry,
  FieldDefinition,
  ServiceDefinition,
} from "../domain/models";

export function getServicesForPlan(
  serviceId: string,
  services: readonly ServiceDefinition[],
): ServiceDefinition[] {
  const byId = new Map(services.map((service) => [service.id, service]));
  const ordered: ServiceDefinition[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error(`Ciclo de dependencias en ${id}.`);
    const service = byId.get(id);
    if (!service) throw new Error(`Servicio desconocido: ${id}`);
    visiting.add(id);
    service.dependencies.forEach(visit);
    visiting.delete(id);
    visited.add(id);
    ordered.push(service);
  };
  visit(serviceId);
  return ordered;
}

export function getDynamicFields(
  serviceId: string,
  services: readonly ServiceDefinition[],
): FieldDefinition[] {
  const fields = new Map<string, FieldDefinition>();
  for (const service of getServicesForPlan(serviceId, services)) {
    for (const field of service.fields) {
      if (!fields.has(field.field)) fields.set(field.field, field);
    }
  }
  return [...fields.values()];
}

export function getCatalogValuesForServicePlan(
  field: FieldDefinition,
  serviceId: string,
  services: readonly ServiceDefinition[],
  entries: readonly CatalogEntry[],
): string[] {
  const operations = getServicesForPlan(serviceId, services)
    .filter((service) =>
      service.fields.some(
        (candidate) =>
          candidate.field === field.field &&
          candidate.catalog === field.catalog,
      ),
    )
    .map((service) => service.operation);

  return entries
    .filter(
      (entry) =>
        !entry.operations ||
        operations.every((operation) => entry.operations?.includes(operation)),
    )
    .map((entry) => entry.value);
}
