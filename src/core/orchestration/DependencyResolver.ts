import type { ServiceDefinition } from "../domain/models";

export interface OrderableNode {
  id: string;
  prerequisites: readonly string[];
}

export class DependencyResolver {
  resolve(
    requestedIds: readonly string[],
    services: readonly ServiceDefinition[],
  ): ServiceDefinition[] {
    const byId = new Map(services.map((service) => [service.id, service]));
    const ordered: ServiceDefinition[] = [];
    const visiting = new Set<string>();
    const visited = new Set<string>();

    const visit = (id: string): void => {
      if (visited.has(id)) return;
      if (visiting.has(id)) {
        throw new Error(`Ciclo de dependencias en ${id}.`);
      }
      const service = byId.get(id);
      if (!service) throw new Error(`Servicio desconocido: ${id}`);

      visiting.add(id);
      for (const dependency of service.dependencies) visit(dependency);
      visiting.delete(id);
      visited.add(id);
      ordered.push(service);
    };

    for (const id of requestedIds) visit(id);
    return ordered;
  }

  /**
   * Orden topológico determinista (Kahn). En empate conserva el orden de entrada.
   * Rechaza identificadores duplicados, prerrequisitos inexistentes y ciclos.
   */
  topologicalOrder(nodes: readonly OrderableNode[]): string[] {
    const byId = new Map<string, OrderableNode>();
    for (const node of nodes) {
      if (byId.has(node.id)) {
        throw new Error(`Identificador de paso duplicado: ${node.id}.`);
      }
      byId.set(node.id, node);
    }
    for (const node of nodes) {
      for (const dependency of node.prerequisites) {
        if (!byId.has(dependency)) {
          throw new Error(
            `Prerrequisito inexistente en ${node.id}: ${dependency}.`,
          );
        }
      }
    }

    const remaining = new Map(
      nodes.map((node) => [node.id, new Set(node.prerequisites)]),
    );
    const order: string[] = [];
    while (remaining.size > 0) {
      const ready = nodes
        .map((node) => node.id)
        .filter((id) => remaining.has(id) && remaining.get(id)?.size === 0);
      if (ready.length === 0) {
        throw new Error("Ciclo de dependencias entre pasos del plan.");
      }
      for (const id of ready) {
        order.push(id);
        remaining.delete(id);
      }
      for (const dependencies of remaining.values()) {
        for (const id of ready) dependencies.delete(id);
      }
    }
    return order;
  }
}
