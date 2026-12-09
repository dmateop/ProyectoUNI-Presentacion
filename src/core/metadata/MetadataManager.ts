import {
  ExecutionProfileSchema,
  ServiceDefinitionSchema,
  type ExecutionProfile,
  type FieldDefinition,
  type ServiceDefinition,
} from "../domain/models";
import { getDynamicFields, getServicesForPlan } from "./DynamicFields";
import type { CatalogManager } from "../catalog/CatalogManager";

export class MetadataManager {
  readonly services: readonly ServiceDefinition[];
  readonly profile: ExecutionProfile;

  constructor(services: unknown, profile: unknown, catalogs?: CatalogManager) {
    this.services = ServiceDefinitionSchema.array().parse(services);
    this.profile = ExecutionProfileSchema.parse(profile);

    const ids = new Set(this.services.map((service) => service.id));
    if (ids.size !== this.services.length) {
      throw new Error("Los identificadores de servicio deben ser únicos.");
    }
    for (const service of this.services) {
      getServicesForPlan(service.id, this.services);
      const fields = new Set<string>();
      const paths: string[] = [];
      const inputKeys = new Set<string>();
      for (const field of service.fields) {
        if (fields.has(field.field))
          throw new Error(`${service.id}.${field.field}: clave duplicada.`);
        fields.add(field.field);
        for (const key of [field.field, ...(field.aliases ?? [])]) {
          if (inputKeys.has(key))
            throw new Error(`${service.id}.${field.field}: alias duplicado.`);
          inputKeys.add(key);
        }
        const apiPath = `${field.location}.${field.location === "header" ? field.apiField.toLowerCase() : field.apiField}`;
        if (
          paths.some((candidate, index) => {
            const previous = service.fields[index];
            return (
              candidate === apiPath ||
              (candidate.startsWith(`${apiPath}.`) &&
                !(
                  field.dataType === "object" && previous.parent === field.field
                )) ||
              (apiPath.startsWith(`${candidate}.`) &&
                !(
                  previous.dataType === "object" &&
                  field.parent === previous.field
                ))
            );
          })
        ) {
          throw new Error(`${service.id}.${field.field}: colisión de mapeo.`);
        }
        paths.push(apiPath);
        if (
          field.location === "header" &&
          /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|host)$/i.test(
            field.apiField,
          )
        ) {
          throw new Error(`${service.id}.${field.field}: header protegido.`);
        }
        if (field.catalog && catalogs) {
          catalogs.get(field.catalog);
          if (
            field.defaultValue !== undefined &&
            !catalogs.hasValue(
              field.catalog,
              field.defaultValue,
              service.operation,
            )
          ) {
            throw new Error(
              `${service.id}.${field.field}: default fuera de catálogo.`,
            );
          }
          if (
            field.defaultValue !== undefined &&
            field.allowedValues &&
            !field.allowedValues.includes(field.defaultValue)
          ) {
            throw new Error(
              `${service.id}.${field.field}: default fuera de valores permitidos.`,
            );
          }
        }
      }
      for (const field of service.fields) {
        const refs = [field.parent];
        for (const rule of [
          field.requiredWhen,
          field.applicableWhen,
          ...(field.constraintsWhen ?? []).map((item) => item.when),
        ]) {
          if (rule)
            refs.push(
              ...("rules" in rule
                ? rule.rules.map((item) => item.field)
                : [rule.field]),
            );
        }
        if (refs.some((ref) => ref && !fields.has(ref))) {
          throw new Error(
            `${service.id}.${field.field}: referencia de campo desconocida.`,
          );
        }
      }
      for (const dependency of service.dependencies) {
        if (!ids.has(dependency)) {
          throw new Error(`Dependencia desconocida: ${dependency}`);
        }
        for (const id of this.profile.operations) {
          if (!ids.has(id))
            throw new Error(`Perfil: servicio desconocido ${id}.`);
        }
      }
    }
  }

  getService(id: string): ServiceDefinition {
    const service = this.services.find((item) => item.id === id);
    if (!service) {
      throw new Error(`Servicio desconocido: ${id}`);
    }
    return service;
  }

  getFields(id: string): readonly FieldDefinition[] {
    return this.getService(id).fields;
  }

  getDynamicFields(id: string): readonly FieldDefinition[] {
    return getDynamicFields(id, this.services);
  }
}
