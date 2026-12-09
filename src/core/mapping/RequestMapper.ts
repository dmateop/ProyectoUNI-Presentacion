import { randomUUID } from "node:crypto";
import type { FieldDefinition, MappedRequest } from "../domain/models";
import { FieldDefinitionSchema } from "../domain/models";
import { assertSafeValue, matches } from "../metadata/Rules";
import { redactValue } from "../reporting/Redaction";

export class RequestMapper {
  map(
    fields: readonly FieldDefinition[],
    row: Record<string, unknown>,
    context: Readonly<Record<string, unknown>> = {},
    now = new Date(),
  ): MappedRequest {
    const request: MappedRequest = {
      headers: {},
      body: {},
      query: {},
      path: {},
    };
    assertSafeValue(row);
    Object.values(context).forEach((value) => assertSafeValue(value));
    const headers = new Set<string>();

    const ordered = [...fields].sort(
      (a, b) => a.apiField.split(".").length - b.apiField.split(".").length,
    );
    for (const rawField of ordered) {
      const field = FieldDefinitionSchema.parse(rawField);
      if (field.applicableWhen && !matches(field.applicableWhen, row)) continue;
      if (
        field.parent &&
        (row[field.parent] === undefined || row[field.parent] === null)
      )
        continue;
      let value = ["generated", "dependent", "protected"].includes(field.source)
        ? context[field.field]
        : Object.hasOwn(row, field.field)
          ? row[field.field]
          : field.defaultValue;
      if (field.source === "generated" && field.field === "requestId") {
        value = randomUUID();
      } else if (field.source === "generated" && field.dataType === "date") {
        value = now.toISOString();
      } else if (
        field.source === "generated" &&
        field.field === "requestDate"
      ) {
        value = now.toISOString();
      }
      if (
        value === undefined ||
        (value === null && !field.nullable) ||
        value === ""
      )
        continue;

      switch (field.location) {
        case "header":
          if (
            /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|host)$/i.test(
              field.apiField,
            ) ||
            headers.has(field.apiField.toLowerCase()) ||
            /[\r\n]/.test(String(value))
          ) {
            throw new Error(`${field.field}: header no permitido o duplicado.`);
          }
          headers.add(field.apiField.toLowerCase());
          request.headers[field.apiField] = String(value);
          break;
        case "query":
          request.query[field.apiField] = String(value);
          break;
        case "path":
          request.path[field.apiField] = String(value);
          break;
        case "none":
          break;
        case "body":
          this.setNested(request.body, field.apiField, structuredClone(value));
          break;
      }
    }

    return request;
  }

  private setNested(
    target: Record<string, unknown>,
    path: string,
    value: unknown,
  ): void {
    const segments = path.split(".");
    let current: Record<string, unknown> | unknown[] = target;
    for (const [index, segment] of segments.slice(0, -1).entries()) {
      if (Array.isArray(current)) {
        if (!/^\d+$/.test(segment))
          throw new Error("Índice de array inválido.");
        const key = Number(segment);
        current[key] ??= /^\d+$/.test(segments[index + 1]) ? [] : {};
        current = current[key] as Record<string, unknown>;
        continue;
      }
      const child = current[segment];
      if (child === undefined) {
        current[segment] = /^\d+$/.test(segments[index + 1]) ? [] : {};
      } else if (typeof child !== "object" || child === null) {
        throw new Error("Colisión de rutas del body.");
      }
      current = current[segment] as Record<string, unknown>;
    }
    const last = segments[segments.length - 1];
    if (Object.hasOwn(current, last))
      throw new Error("Colisión de rutas del body.");
    if (Array.isArray(current)) current[Number(last)] = value;
    else current[last] = value;
  }

  preview(
    fields: readonly FieldDefinition[],
    row: Record<string, unknown>,
  ): MappedRequest {
    const redacted = { ...row };
    for (const field of fields) {
      if (
        field.sensitivity === "secret" ||
        field.sensitivity === "sensitive" ||
        field.source === "protected"
      ) {
        delete redacted[field.field];
      }
    }
    return redactValue(this.map(fields, redacted));
  }
}

export const generateRequestId = (): string => randomUUID();
