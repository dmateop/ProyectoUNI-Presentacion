import type { CatalogManager } from "../catalog/CatalogManager";
import type { JsonOptionProvider } from "../catalog/JsonOptionProvider";
import type { MetadataManager } from "../metadata/MetadataManager";
import type {
  ExecutionRow,
  ServiceDefinition,
  ValidationIssue,
} from "../domain/models";
import { matches } from "../metadata/Rules";

export class DataValidator {
  constructor(
    private readonly catalogs: CatalogManager,
    private readonly metadata: MetadataManager,
    private readonly jsonOptions?: JsonOptionProvider,
  ) {}

  validateRow(
    row: ExecutionRow,
    service: ServiceDefinition,
    options?: { allowOmitted?: readonly string[] },
  ): ValidationIssue[] {
    const issues: ValidationIssue[] = [];

    for (const field of service.fields) {
      const value = row[field.field];
      if (
        field.source === "generated" ||
        field.source === "dependent" ||
        field.source === "protected"
      ) {
        if (
          service.schemaVersion === 2 &&
          value !== undefined &&
          value !== ""
        ) {
          issues.push({
            rowId: row.id,
            field: field.field,
            message: `${field.label}: campo controlado por runtime.`,
          });
        }
        continue;
      }
      if (field.applicableWhen && !matches(field.applicableWhen, row)) {
        if (value !== undefined && value !== null && value !== "") {
          issues.push({
            rowId: row.id,
            field: field.field,
            message: `${field.label}: no aplica a esta fila.`,
          });
        }
        continue;
      }
      if (
        field.parent &&
        (row[field.parent] === undefined || row[field.parent] === null)
      )
        continue;
      const conditionalActive =
        field.conditional !== undefined &&
        row[field.conditional.field] === field.conditional.equals;
      const required = field.conditional?.required ?? field.required;
      const requiredNow =
        (required && (!field.conditional || conditionalActive)) ||
        Boolean(field.requiredWhen && matches(field.requiredWhen, row));
      const empty = value === undefined || value === null || value === "";

      if (requiredNow && empty) {
        // Excepción declarativa: solo la omisión autorizada por metadatos en la variante negativa.
        const authorizedOmission =
          options?.allowOmitted?.includes(field.field) === true &&
          field.negativeMutations?.includes("OMIT_FIELD") === true;
        if (!authorizedOmission) {
          issues.push({
            rowId: row.id,
            field: field.field,
            message: `${field.label} es obligatorio.`,
          });
        }
        continue;
      }
      if (value === null && field.nullable) continue;
      if (value === null) {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label}: null no está permitido.`,
        });
        continue;
      }
      if (empty) continue;

      if (
        field.optionSource &&
        this.jsonOptions &&
        !this.jsonOptions.hasValue(field, value, row)
      ) {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label}: la selección no pertenece al snapshot JSON activo.`,
        });
      }

      const typeValid =
        (field.dataType === "integer" &&
          typeof value === "number" &&
          Number.isSafeInteger(value)) ||
        (field.dataType === "decimal" &&
          typeof value === "string" &&
          /^-?\d+(\.\d+)?$/.test(value)) ||
        (field.dataType === "object" &&
          typeof value === "object" &&
          value !== null &&
          !Array.isArray(value)) ||
        (field.dataType === "array" && Array.isArray(value)) ||
        (field.dataType === "datetime" &&
          typeof value === "string" &&
          /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(value) &&
          !Number.isNaN(Date.parse(value)));
      if (
        ["integer", "decimal", "object", "array", "datetime"].includes(
          field.dataType,
        ) &&
        !typeValid
      ) {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label}: tipo ${field.dataType} inválido.`,
        });
      }
      const constraints = [
        field.constraints,
        ...(field.constraintsWhen ?? [])
          .filter((rule) => matches(rule.when, row))
          .map((rule) => rule.constraints),
      ];
      for (const c of constraints) {
        if (
          (field.allowedValues &&
            !field.allowedValues.some((allowed) => allowed === value)) ||
          (typeof value === "string" &&
            c &&
            ((c.minLength !== undefined && value.length < c.minLength) ||
              (c.maxLength !== undefined && value.length > c.maxLength) ||
              (c.pattern !== undefined && !new RegExp(c.pattern).test(value)) ||
              (c.format === "email" &&
                !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) ||
              (c.format === "uuid" &&
                !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) ||
              (c.format === "positiveAmount" &&
                (!/^\d+(\.\d+)?$/.test(value) || !/[1-9]/.test(value))))) ||
          (typeof value === "number" &&
            c &&
            ((c.minimum !== undefined && value < c.minimum) ||
              (c.maximum !== undefined && value > c.maximum))) ||
          (Array.isArray(value) &&
            c &&
            ((c.minItems !== undefined && value.length < c.minItems) ||
              (c.maxItems !== undefined && value.length > c.maxItems)))
        ) {
          issues.push({
            rowId: row.id,
            field: field.field,
            message: `${field.label}: restricción declarada no satisfecha.`,
          });
        }
      }

      if (field.dataType === "string" && typeof value !== "string") {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label} debe ser texto.`,
        });
      } else if (
        field.dataType === "number" &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label} debe ser un número válido.`,
        });
      } else if (field.dataType === "boolean" && typeof value !== "boolean") {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label} debe ser verdadero o falso.`,
        });
      } else if (
        field.dataType === "date" &&
        (typeof value !== "string" || Number.isNaN(Date.parse(value)))
      ) {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label} debe ser una fecha válida.`,
        });
      }

      if (service.schemaVersion === 2) {
        for (const key of Object.keys(row)) {
          if (
            key !== "id" &&
            !service.fields.some((field) => field.field === key)
          ) {
            issues.push({
              rowId: row.id,
              field: key,
              message: "Columna no declarada para esta operación.",
            });
          }
        }
      }

      if (
        field.catalog &&
        !this.catalogs.hasValue(field.catalog, value, service.operation)
      ) {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label} no pertenece al catálogo permitido.`,
        });
      }
      if (
        field.conditional?.allowedValues &&
        conditionalActive &&
        typeof value === "string" &&
        !field.conditional.allowedValues.includes(value)
      ) {
        issues.push({
          rowId: row.id,
          field: field.field,
          message: `${field.label} no es compatible con la condición.`,
        });
      }
    }

    return issues;
  }

  validatePlan(
    rows: readonly ExecutionRow[],
    services: readonly ServiceDefinition[],
  ): ValidationIssue[] {
    return rows.flatMap((row) =>
      services.flatMap((service) => {
        if (!this.metadata.services.some((item) => item.id === service.id)) {
          throw new Error(`Metadata de servicio desconocida: ${service.id}`);
        }
        return this.validateRow(row, service);
      }),
    );
  }
}
