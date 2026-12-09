import type { ColDef, ColGroupDef } from "ag-grid-community";
import type {
  ExecutionRow,
  FieldDefinition,
  ValidationIssue,
} from "../../core/domain/models";

export function buildColumns(
  fields: readonly FieldDefinition[],
  catalogValues: (field: FieldDefinition) => string[],
  issues: (row: ExecutionRow) => ValidationIssue[],
  optionValues: (field: FieldDefinition, row?: ExecutionRow) => string[] = (
    field,
  ) => (field.catalog ? catalogValues(field) : []),
): (ColDef<ExecutionRow> | ColGroupDef<ExecutionRow>)[] {
  const groups = new Map<string, ColDef<ExecutionRow>[]>();
  for (const field of [...fields].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0),
  )) {
    const group = field.group ?? "Datos";
    const columns = groups.get(group) ?? [];
    columns.push({
      field: field.field,
      headerName: field.label,
      headerTooltip: `${field.location}: ${field.apiField} · ${field.required ? "Obligatorio" : "Opcional/condicional"} · ${field.description}`,
      hide:
        field.visible === false ||
        field.sensitivity === "secret" ||
        field.sensitivity === "sensitive",
      editable:
        field.editable &&
        !["generated", "dependent", "protected"].includes(field.source),
      cellEditor: field.catalog || field.optionSource
        ? "agSelectCellEditor"
        : field.dataType === "boolean"
          ? "agCheckboxCellEditor"
          : ["number", "integer"].includes(field.dataType)
            ? "agNumberCellEditor"
            : "agTextCellEditor",
      ...(field.catalog || field.optionSource
        ? {
            cellEditorParams: ({ data }: { data?: ExecutionRow }) => ({
              values: optionValues(field, data),
            }),
          }
        : {}),
      cellDataType:
        field.dataType === "boolean"
          ? "boolean"
          : ["number", "integer"].includes(field.dataType)
            ? "number"
            : false,
      valueFormatter: ({ value }) =>
        typeof value === "object" && value !== null
          ? JSON.stringify(value)
          : value === undefined
            ? ""
            : String(value),
      valueParser: ({ newValue }) => {
        if (
          ["object", "array"].includes(field.dataType) &&
          typeof newValue === "string"
        ) {
          try {
            return JSON.parse(newValue);
          } catch {
            return newValue;
          }
        }
        return newValue;
      },
      tooltipValueGetter: ({ data }) =>
        data
          ? issues(data)
              .filter((issue) => issue.field === field.field)
              .map((issue) => issue.message)
              .join(" · ") || field.description
          : field.description,
      cellClassRules: {
        "invalid-cell": ({ data }) =>
          Boolean(
            data && issues(data).some((issue) => issue.field === field.field),
          ),
      },
      minWidth: 180,
      filter: true,
    });
    groups.set(group, columns);
  }
  return [
    {
      field: "id",
      headerName: "ID local",
      pinned: "left",
      editable: false,
      minWidth: 160,
    },
    {
      headerName: "Estado",
      pinned: "left",
      width: 110,
      valueGetter: ({ data }) =>
        data && issues(data).length ? "ERROR" : "VÁLIDA",
    },
    ...[...groups].map(([headerName, children]) => ({ headerName, children })),
  ];
}
