import {
  AllCommunityModule,
  createGrid,
  ModuleRegistry,
  themeQuartz,
  type GridApi,
} from "ag-grid-community";
import Papa from "papaparse";
import type {
  ExecutionRow,
  ExecutionStep,
  ExecutionEvidence,
  FieldDefinition,
  RunResult,
} from "./core/domain/models";
import {
  getCatalogValuesForServicePlan,
  getDynamicFields,
} from "./core/metadata/DynamicFields";
import type { BootstrapData } from "./shared/contracts";
import { CatalogManager } from "./core/catalog/CatalogManager";
import type { JsonOptionDto } from "./core/catalog/JsonOptionProvider";
import { MetadataManager } from "./core/metadata/MetadataManager";
import { DataValidator } from "./core/validation/DataValidator";
import { buildColumns } from "./renderer/components/DynamicGridBuilder";
import { mountFlowView } from "./renderer/flow/FlowView";
import { mountRegressionView } from "./renderer/regression/RegressionView";
import { ExecutionRowSchema } from "./core/domain/models";
import "./index.css";

ModuleRegistry.registerModules([AllCommunityModule]);

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`No se encontró el elemento ${id}.`);
  return element as T;
};

const gridElement = byId<HTMLDivElement>("grid");
gridElement.classList.add("ag-theme-quartz");
const serviceSelect = byId<HTMLSelectElement>("service-select");
const notification = byId<HTMLParagraphElement>("notification");
const issueList = byId<HTMLUListElement>("validation-issues");
const progressElement = byId<HTMLProgressElement>("progress");
const progressLabel = byId<HTMLParagraphElement>("progress-label");
const resultsBody = byId<HTMLTableSectionElement>("results-body");
const resultsSummary = byId<HTMLDivElement>("result-summary");
const tsvDialog = byId<HTMLDialogElement>("tsv-dialog");
const tsvInput = byId<HTMLTextAreaElement>("tsv-input");

let bootstrap: BootstrapData;
let rows: ExecutionRow[] = [];
let gridApi: GridApi<ExecutionRow> | undefined;
let activeFields: FieldDefinition[] = [];
let currentRunId: string | undefined;
let resultUnsubscribe: (() => void) | undefined;
let validator: DataValidator;
let editingServiceId = "registerCommerce";
const rowsByService = new Map<string, ExecutionRow[]>();

function showNotice(message: string): void {
  notification.textContent = message;
  notification.hidden = false;
  window.setTimeout(() => {
    notification.hidden = true;
  }, 4500);
}

function renderResolvedData(row: ExecutionRow | undefined): void {
  const target = byId<HTMLPreElement>("resolved-data");
  if (!row || !bootstrap.jsonOptions) {
    target.textContent = "Selecciona una fila para consultar su origen.";
    return;
  }
  const entity =
    typeof row.nit === "string"
      ? bootstrap.jsonOptions.entities.find(
          (option) => option.value === row.nit,
        )
      : undefined;
  const client =
    typeof row.clientRecordId === "string"
      ? bootstrap.jsonOptions.clients.find(
          (option) => option.value === row.clientRecordId,
        )
      : undefined;
  target.textContent = JSON.stringify(
    {
      entity: entity
        ? {
            nit: entity.value,
            ...entity.metadata,
            source: {
              file: entity.sourceFile,
              key: entity.sourceKey,
              version: entity.snapshotVersion,
            },
          }
        : undefined,
      client: client
        ? {
            id: client.value,
            label: client.label,
            source: {
              file: client.sourceFile,
              key: client.sourceKey,
              version: client.snapshotVersion,
            },
          }
        : undefined,
    },
    null,
    2,
  );
}

function fieldCatalogValues(field: FieldDefinition): string[] {
  if (!field.catalog) return [];
  const catalog = bootstrap.catalogs[field.catalog];
  if (!catalog) throw new Error(`No existe el catálogo ${field.catalog}.`);
  return getCatalogValuesForServicePlan(
    field,
    serviceSelect.value,
    bootstrap.services,
    catalog,
  ).filter(
    (value) => !field.allowedValues || field.allowedValues.includes(value),
  );
}

function fieldJsonOptions(
  field: FieldDefinition,
  row?: ExecutionRow,
): JsonOptionDto[] {
  const source = field.optionSource;
  if (!source || !bootstrap.jsonOptions) return [];
  if (
    source.file === "entidades_sinteticas.json" &&
    source.valueField === "nit"
  ) {
    return [...bootstrap.jsonOptions.entities];
  }
  if (
    source.file === "entidades_sinteticas.json" &&
    source.valueField === "fiid"
  ) {
    return [...bootstrap.jsonOptions.companyIds].filter(
      (option) =>
        !field.catalog ||
        fieldCatalogValues(field).some((value) => value === option.value),
    );
  }
  if (
    source.file === "client_id_sintetico.json" &&
    source.valueField === "id"
  ) {
    const nit = row?.nit;
    if (typeof nit !== "string" || nit.trim() === "") return [];
    const entity = bootstrap.jsonOptions.entities.find(
      (option) => option.value === nit.trim(),
    );
    if (!entity?.relationValue) return [];
    return [...bootstrap.jsonOptions.clients].filter(
      (option) => option.value === entity.relationValue,
    );
  }
  return [];
}

function jsonOptionValues(field: FieldDefinition, row?: ExecutionRow): string[] {
  return fieldJsonOptions(field, row).map((option) => option.value);
}

function validateJsonSelections(
  row: ExecutionRow,
  fieldName: string | undefined,
): string | undefined {
  const service = bootstrap.services.find((item) => item.id === editingServiceId);
  if (!service) return undefined;
  const field = activeFields.find((item) => item.field === fieldName);
  if (!field?.optionSource) return undefined;
  const issue = validator.validateRow(row, service).find(
    (item) => item.field === field.field && item.message.includes("snapshot JSON"),
  );
  if (issue) return issue.message;
  if (!fieldJsonOptions(field, row).some((option) => option.value === row[field.field]))
    return `${field.label}: seleccione una opción del archivo JSON.`;
  return undefined;
}

function rowIssues(
  row: ExecutionRow,
  service: ReturnType<MetadataManager["getService"]>,
): { rowId: string; field?: string; message: string }[] {
  const issues = validator.validateRow(row, service);
  for (const field of activeFields.filter((item) => item.optionSource)) {
    const value = row[field.field];
    if (
      value !== undefined &&
      value !== "" &&
      !fieldJsonOptions(field, row).some((option) => option.value === value)
    ) {
      issues.push({
        rowId: row.id,
        field: field.field,
        message: `${field.label}: la selección ya no existe o no es compatible con el snapshot JSON.`,
      });
    }
  }
  return issues;
}

function columnsFor(serviceId: string): FieldDefinition[] {
  return getDynamicFields(serviceId, bootstrap.services);
}

function updateSelectedCount(): void {
  const selected = gridApi?.getSelectedRows() ?? [];
  renderResolvedData(selected[0]);
  byId<HTMLSpanElement>("selected-count").textContent = String(selected.length);
  const service = bootstrap.services.find(
    (item) => item.id === editingServiceId,
  );
  const issues = service
    ? rows.flatMap((row) => rowIssues(row, service))
    : [];
  byId<HTMLSpanElement>("validation-count").textContent =
    `${issues.length} errores · ${service ? selected.filter((row) => validator.validateRow(row, service).length === 0).length : 0} seleccionadas válidas`;
  showValidationIssues(issues);
}

function renderGrid(): void {
  const serviceId = serviceSelect.value;
  const entry = bootstrap.inventory.services.find(
    (item) => item.id === serviceId,
  );
  const service = bootstrap.services.find((item) => item.id === serviceId);
  byId<HTMLParagraphElement>("service-status").textContent =
    `${entry?.availability} · ${entry?.reviewStatus} · ${entry?.reason}`;
  for (const id of [
    "run-demo",
    "preview-run",
    "add-row",
    "duplicate-row",
    "delete-row",
    "import-data",
    "paste-tsv",
    "save-data",
    "export-json",
    "move-up",
    "move-down",
  ]) {
    byId<HTMLButtonElement>(id).disabled = !service;
  }
  activeFields = service ? columnsFor(serviceId) : [];
  gridApi?.destroy();
  gridElement.replaceChildren();

  const columnDefs = buildColumns(
    activeFields,
    fieldCatalogValues,
    (row) => (service ? rowIssues(row, service) : []),
    (field, row) =>
      field.optionSource
        ? jsonOptionValues(field, row)
        : fieldCatalogValues(field),
  );

  gridApi = createGrid(gridElement, {
    theme: themeQuartz,
    columnDefs,
    rowData: rows,
    getRowId: ({ data }) => data.id,
    rowSelection: "multiple",
    selectionColumnDef: { pinned: "left", width: 48 },
    singleClickEdit: true,
    stopEditingWhenCellsLoseFocus: true,
    animateRows: false,
    suppressColumnVirtualisation: true,
    defaultColDef: { resizable: true, sortable: true, wrapHeaderText: true },
    onSelectionChanged: updateSelectedCount,
    onCellValueChanged: (event) => {
      if (event.data) {
        const issue = validateJsonSelections(event.data, event.colDef.field);
        if (issue && event.colDef.field) {
          event.node.setDataValue(event.colDef.field, event.oldValue);
          showNotice(issue);
          return;
        }
        if (
          event.colDef.field === "nit" &&
          typeof event.data.clientRecordId === "string" &&
          event.data.clientRecordId !== "" &&
          (() => {
            const clientField = activeFields.find(
              (field) => field.field === "clientRecordId",
            );
            return (
              clientField &&
              !fieldJsonOptions(clientField, event.data).some(
                (option) => option.value === event.data.clientRecordId,
              )
            );
          })()
        ) {
          event.node.setDataValue("clientRecordId", "");
          showNotice("El cliente anterior no es compatible con el NIT seleccionado.");
        }
      }
      rows = gridApi?.getGridOption("rowData") ?? rows;
      renderResolvedData(gridApi?.getSelectedRows()[0]);
      byId<HTMLSpanElement>("row-count").textContent = `${rows.length} filas`;
      updateSelectedCount();
      gridApi?.refreshCells({ force: true });
    },
  });
  byId<HTMLSpanElement>("row-count").textContent = `${rows.length} filas`;
  byId<HTMLSpanElement>("run-service").textContent = entry?.name ?? serviceId;
  updateSelectedCount();
}

function setRows(nextRows: ExecutionRow[]): void {
  rows = nextRows;
  rowsByService.set(editingServiceId, rows);
  gridApi?.setGridOption("rowData", rows);
  byId<HTMLSpanElement>("row-count").textContent = `${rows.length} filas`;
  updateSelectedCount();
}

function renderResults(result: RunResult): void {
  resultsBody.replaceChildren();
  for (const step of result.steps) {
    const row = document.createElement("tr");
    const values = [
      step.rowId,
      step.operationId,
      step.status,
      step.result?.httpStatus ?? "—",
      step.result?.durationMs ?? "—",
      step.result?.assertions.length ?? 0,
    ];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = String(value);
      row.append(cell);
    }
    const responseCell = document.createElement("td");
    responseCell.className = "response-cell";
    if (!step.result) {
      responseCell.textContent =
        step.status === "BLOCKED"
          ? "No ejecutado: paso bloqueado."
          : "Sin resultado.";
    } else {
      responseCell.append(createEvidenceDetails(step.result.evidence));
    }
    row.append(responseCell);
    resultsBody.append(row);
  }
  const counts = Object.entries(result.statusCounts)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${status}: ${count}`)
    .join(" · ");
  resultsSummary.textContent = `DEMO ${result.executionSource === "LOOPBACK" ? "Newman loopback" : "Mock sin red"} · ${counts || "Sin pasos"}`;
  byId<HTMLButtonElement>("export-report").disabled = false;
}

function createEvidenceDetails(
  evidence: ExecutionEvidence | undefined,
): HTMLDetailsElement {
  const details = document.createElement("details");
  details.className = "response-details";
  const summary = document.createElement("summary");
  summary.textContent = evidence ? "▶ Ver respuesta" : "▶ Ver detalle";
  details.append(summary);
  details.addEventListener("toggle", () => {
    summary.textContent = details.open
      ? "▼ Ocultar respuesta"
      : evidence
        ? "▶ Ver respuesta"
        : "▶ Ver detalle";
  });
  if (!evidence) {
    const message = document.createElement("p");
    message.textContent = "Evidencia no capturada en esta versión.";
    details.append(message);
    return details;
  }
  const metadata = document.createElement("p");
  metadata.className = "response-metadata";
  metadata.textContent = [
    `HTTP ${evidence.httpStatus ?? "—"}`,
    `${evidence.elapsedMs ?? "—"} ms`,
    evidence.responseBody.contentType ?? "tipo no informado",
    `${evidence.responseBody.byteLength ?? 0} bytes`,
    evidence.mode,
    evidence.responseBody.complete ? "completo permitido" : "incompleto",
  ].join(" · ");
  details.append(metadata);
  const bodyTitle = document.createElement("strong");
  bodyTitle.textContent = "Response Body";
  details.append(bodyTitle);
  const body = document.createElement("pre");
  body.textContent =
    evidence.responseBody.representation ??
    evidence.responseBody.unavailableReason ??
    "Body vacío.";
  details.append(body);
  if (evidence.responseHeaders.length > 0) {
    const headersTitle = document.createElement("strong");
    headersTitle.textContent = "Response Headers";
    details.append(headersTitle);
    const headers = document.createElement("pre");
    headers.textContent = evidence.responseHeaders
      .map((header) => `${header.name}: ${header.value}`)
      .join("\n");
    details.append(headers);
  }
  if (evidence.request) {
    const requestTitle = document.createElement("strong");
    requestTitle.textContent = "Request depurado";
    details.append(requestTitle);
    const request = document.createElement("pre");
    request.textContent = JSON.stringify(evidence.request, null, 2);
    details.append(request);
  }
  return details;
}

function handleRunEvent(event: {
  type: "progress" | "finished" | "cancelled" | "error";
  runId?: string;
  completed?: number;
  total?: number;
  step?: ExecutionStep;
  result?: RunResult;
  message?: string;
}): void {
  const eventRunId =
    event.type === "finished" ? event.result?.runId : event.runId;
  if (eventRunId !== currentRunId) return;
  if (event.type !== "progress") serviceSelect.disabled = false;
  if (event.type === "progress") {
    progressElement.max = event.total ?? 1;
    progressElement.value = event.completed ?? 0;
    progressLabel.textContent = `Simulando fila ${event.step?.rowId ?? ""}: ${event.completed}/${event.total}`;
  } else if (event.type === "finished" && event.result) {
    currentRunId = undefined;
    byId<HTMLButtonElement>("run-demo").disabled = false;
    byId<HTMLButtonElement>("cancel-run").disabled = true;
    progressLabel.textContent = "Simulación DEMO finalizada.";
    renderResults(event.result);
    showNotice(
      event.result.executionSource === "LOOPBACK"
        ? "Fixture Newman finalizada. Solo loopback, sin APIs reales."
        : "Simulación Mock finalizada sin red.",
    );
  } else if (event.type === "cancelled") {
    currentRunId = undefined;
    byId<HTMLButtonElement>("run-demo").disabled = false;
    byId<HTMLButtonElement>("cancel-run").disabled = true;
    progressLabel.textContent = "Ejecución cancelada.";
  } else if (event.type === "error") {
    currentRunId = undefined;
    byId<HTMLButtonElement>("run-demo").disabled = false;
    byId<HTMLButtonElement>("cancel-run").disabled = true;
    progressLabel.textContent = event.message ?? "Falló la ejecución.";
    showNotice(progressLabel.textContent);
  }
}

function showValidationIssues(
  issues: { rowId: string; field?: string; message: string }[],
): void {
  issueList.replaceChildren();
  for (const issue of issues) {
    const item = document.createElement("li");
    item.textContent = `${issue.rowId}${issue.field ? ` · ${issue.field}` : ""}: ${issue.message}`;
    issueList.append(item);
  }
}

async function prepareAndRun(execute = true): Promise<void> {
  try {
    gridApi?.stopEditing();
    const selected = gridApi?.getSelectedRows() ?? [];
    if (selected.length === 0) {
      showNotice("Selecciona al menos una fila en el editor.");
      return;
    }
    await window.desktopApi.saveRows(rows, editingServiceId);
    const { plan, previews } = await window.desktopApi.prepareRun(
      selected.map((row) => row.id),
      serviceSelect.value,
    );
    showValidationIssues(plan.issues);
    byId<HTMLPreElement>("request-preview").textContent = JSON.stringify(
      previews,
      null,
      2,
    );
    if (!plan.valid) {
      showNotice(
        "El lote tiene errores de validación; corrígelos antes de ejecutar.",
      );
      return;
    }
    if (!execute) {
      showNotice(
        "Previsualización depurada preparada. No se enviaron peticiones.",
      );
      return;
    }
    currentRunId = plan.runId;
    progressElement.max = plan.steps.length;
    progressElement.value = 0;
    progressLabel.textContent = "Iniciando proceso de simulación…";
    byId<HTMLButtonElement>("run-demo").disabled = true;
    byId<HTMLButtonElement>("cancel-run").disabled = false;
    serviceSelect.disabled = true;
    const engine =
      byId<HTMLSelectElement>("execution-engine").value === "LOOPBACK"
        ? "LOOPBACK"
        : "MOCK";
    await window.desktopApi.executeDemo(plan.runId, engine);
  } catch (error) {
    byId<HTMLButtonElement>("run-demo").disabled = false;
    byId<HTMLButtonElement>("cancel-run").disabled = true;
    serviceSelect.disabled = false;
    showNotice(
      error instanceof Error
        ? error.message
        : "No se pudo preparar la simulación.",
    );
  }
}

function addRowsFromTsv(): void {
  const parsed = Papa.parse<Record<string, string>>(tsvInput.value, {
    delimiter: "\t",
    header: true,
    skipEmptyLines: true,
  });
  if (parsed.errors.length > 0) {
    showNotice("El texto TSV no se pudo interpretar.");
    return;
  }
  try {
    const headers = parsed.meta.fields ?? [];
    if (
      !headers.length ||
      headers.some(
        (key) =>
          key !== "id" &&
          !activeFields.some(
            (field) => field.field === key || field.aliases?.includes(key),
          ),
      )
    )
      throw new Error("TSV: encabezados desconocidos; use claves de campo.");
    const imported = parsed.data.map((values) => {
      const row: ExecutionRow = { id: crypto.randomUUID() };
      for (const [key, value] of Object.entries(values)) {
        if (key === "id") {
          row.id = value;
          continue;
        }
        const field = activeFields.find(
          (item) => item.field === key || item.aliases?.includes(key),
        );
        if (
          !field ||
          ["generated", "dependent", "protected"].includes(field.source)
        )
          throw new Error("TSV: campo no editable.");
        if (Object.hasOwn(row, field.field))
          throw new Error("TSV: columna duplicada.");
        row[field.field] =
          field.dataType === "boolean" && ["true", "false"].includes(value)
            ? value === "true"
            : value;
      }
      for (const field of activeFields.filter((item) => item.optionSource)) {
        const value = row[field.field];
        if (
          value !== undefined &&
          value !== "" &&
          !fieldJsonOptions(field, row).some((option) => option.value === value)
        ) {
          throw new Error(
            `${field.label}: el valor importado no existe en el snapshot JSON.`,
          );
        }
      }
      return ExecutionRowSchema.parse(row);
    });
    if (
      new Set([...rows, ...imported].map((row) => row.id)).size !==
      rows.length + imported.length
    )
      throw new Error("IDs de fila duplicados.");
    setRows([...rows, ...imported]);
  } catch (error) {
    showNotice(error instanceof Error ? error.message : "TSV inválido.");
    return;
  }
  tsvInput.value = "";
  tsvDialog.close();
}

function activateView(name: string): void {
  document.querySelectorAll<HTMLElement>(".view").forEach((view) => {
    const active = view.id === `view-${name}`;
    view.classList.toggle("active", active);
    view.hidden = !active;
  });
  document.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.view === name);
  });
  if (name === "regressions") updateSelectedCount();
}

async function initialize(): Promise<void> {
  bootstrap = await window.desktopApi.getBootstrap();
  byId<HTMLParagraphElement>("resource-errors").textContent =
    bootstrap.resourceErrors.join("\n");
  rows = bootstrap.rows;
  rowsByService.set(editingServiceId, rows);
  validator = new DataValidator(
    new CatalogManager(bootstrap.catalogs),
    new MetadataManager(bootstrap.services, bootstrap.profile),
  );
  byId<HTMLSpanElement>("profile-label").textContent = bootstrap.profile.label;
  byId<HTMLParagraphElement>("data-directory").textContent =
    bootstrap.dataDirectory;
  byId<HTMLSpanElement>("json-directory").textContent =
    bootstrap.jsonDirectory ?? "No disponible";
  byId<HTMLPreElement>("json-diagnostics").textContent =
    bootstrap.jsonDiagnostics
      ?.map(
        (file) =>
          `${file.name}: ${file.status}${file.recordCount !== undefined ? ` · ${file.recordCount} registros` : ""}${file.message ? ` · ${file.message}` : ""}`,
      )
      .join("\n") ?? "Sin diagnóstico.";
  if (bootstrap.jsonExecutionBlocked) {
    showNotice(`Fuentes JSON bloqueadas: ${bootstrap.jsonExecutionBlocked}`);
  }
  byId<HTMLSpanElement>("safe-storage-state").textContent =
    bootstrap.safeStorageAvailable
      ? "disponible; no se guardan secretos"
      : "no disponible; no se guardan secretos";
  serviceSelect.replaceChildren(
    ...bootstrap.inventory.services.map((service) => {
      const option = document.createElement("option");
      option.value = service.id;
      option.textContent = `${service.name}${service.demoEnabled && !bootstrap.resourceErrors.length ? " · DEMO parcial" : " · BLOQUEADO"}`;
      return option;
    }),
  );
  serviceSelect.value = "registerCommerce";
  serviceSelect.addEventListener(
    "change",
    () =>
      void (async () => {
        gridApi?.stopEditing();
        rowsByService.set(editingServiceId, rows);
        const next = serviceSelect.value;
        serviceSelect.disabled = true;
        try {
          const enabled = bootstrap.services.some((item) => item.id === next);
          const loaded =
            rowsByService.get(next) ??
            (enabled ? await window.desktopApi.loadRows(next) : []);
          editingServiceId = next;
          rows = loaded;
          byId<HTMLPreElement>("request-preview").textContent = "";
          renderGrid();
        } catch (error) {
          serviceSelect.value = editingServiceId;
          showNotice(
            error instanceof Error
              ? error.message
              : "No se pudo cargar el servicio.",
          );
        } finally {
          serviceSelect.disabled = false;
        }
      })(),
  );
  renderGrid();
  const flowView = mountFlowView({
    api: window.desktopApi,
    flows: bootstrap.flows,
    example: bootstrap.flowWorkspaceExample,
    engineSelect: byId<HTMLSelectElement>("execution-engine"),
    notify: showNotice,
    showResults: renderResults,
  });
  const regressionView = mountRegressionView({
    api: window.desktopApi,
    profiles: [],
    example: bootstrap.flowWorkspaceExample,
    notify: showNotice,
  });
  resultUnsubscribe = window.desktopApi.onRunEvent((event) => {
    flowView.handleEvent(event);
    regressionView.handleEvent(event);
    handleRunEvent(event);
  });

  document
    .querySelectorAll<HTMLButtonElement>(".tab")
    .forEach((tab) =>
      tab.addEventListener("click", () =>
        activateView(tab.dataset.view ?? "editor"),
      ),
    );
  byId<HTMLButtonElement>("add-row").addEventListener("click", () => {
    const row: ExecutionRow = { id: crypto.randomUUID() };
    activeFields.forEach((field) => {
      if (field.source === "generated" || field.source === "dependent") {
        row[field.field] = "";
      } else if (field.defaultValue !== undefined) {
        row[field.field] = field.defaultValue;
      }
    });
    setRows([...rows, row]);
  });
  byId<HTMLButtonElement>("duplicate-row").addEventListener("click", () => {
    const selected = gridApi?.getSelectedRows() ?? [];
    if (selected.length === 0)
      return showNotice("Selecciona al menos una fila.");
    setRows([
      ...rows,
      ...selected.map((row) => ({ ...row, id: crypto.randomUUID() })),
    ]);
  });
  byId<HTMLButtonElement>("delete-row").addEventListener("click", () => {
    const selectedIds = new Set(
      (gridApi?.getSelectedRows() ?? []).map((row) => row.id),
    );
    if (selectedIds.size === 0)
      return showNotice("Selecciona las filas que deseas eliminar.");
    setRows(rows.filter((row) => !selectedIds.has(row.id)));
  });
  byId<HTMLButtonElement>("import-data").addEventListener("click", async () => {
    try {
      const imported = await window.desktopApi.importRows(editingServiceId);
      if (imported) setRows(imported);
    } catch (error) {
      showNotice(
        error instanceof Error
          ? error.message
          : "No se pudo importar el archivo.",
      );
    }
  });
  byId<HTMLButtonElement>("paste-tsv").addEventListener("click", () =>
    tsvDialog.showModal(),
  );
  byId<HTMLButtonElement>("confirm-tsv").addEventListener("click", (event) => {
    event.preventDefault();
    addRowsFromTsv();
  });
  byId<HTMLButtonElement>("save-data").addEventListener("click", async () => {
    try {
      gridApi?.stopEditing();
      await window.desktopApi.saveRows(rows, editingServiceId);
      showNotice("Datos guardados en el perfil local.");
    } catch (error) {
      showNotice(
        error instanceof Error
          ? error.message
          : "No se pudieron guardar los datos.",
      );
    }
  });
  byId<HTMLButtonElement>("export-json").addEventListener("click", () => {
    void window.desktopApi
      .saveRows(rows, editingServiceId)
      .then(() => window.desktopApi.exportJson(editingServiceId))
      .catch((error: unknown) =>
        showNotice(
          error instanceof Error ? error.message : "No se pudo exportar JSON.",
        ),
      );
  });
  byId<HTMLButtonElement>("run-demo").addEventListener(
    "click",
    () => void prepareAndRun(),
  );
  byId<HTMLButtonElement>("reload-json").addEventListener("click", async () => {
    try {
      const state = await window.desktopApi.reloadJson();
      bootstrap.jsonDiagnostics = state.jsonDiagnostics;
      bootstrap.jsonOptions = state.jsonOptions;
      bootstrap.jsonExecutionBlocked = state.jsonExecutionBlocked;
      byId<HTMLSpanElement>("json-directory").textContent = state.jsonDirectory;
      byId<HTMLPreElement>("json-diagnostics").textContent =
        state.jsonDiagnostics
          ?.map(
            (file) =>
              `${file.name}: ${file.status}${file.recordCount !== undefined ? ` · ${file.recordCount} registros` : ""}${file.message ? ` · ${file.message}` : ""}`,
          )
          .join("\n") ?? "Sin diagnóstico.";
      renderGrid();
      showNotice(
        state.jsonExecutionBlocked
          ? `Recarga bloqueada: ${state.jsonExecutionBlocked}`
          : "Fuentes JSON recargadas.",
      );
    } catch (error) {
      showNotice(
        error instanceof Error ? error.message : "No se pudo recargar JSON.",
      );
    }
  });
  byId<HTMLButtonElement>("preview-run").addEventListener(
    "click",
    () => void prepareAndRun(false),
  );
  for (const [id, delta] of [
    ["move-up", -1],
    ["move-down", 1],
  ] as const) {
    byId<HTMLButtonElement>(id).addEventListener("click", () => {
      gridApi?.stopEditing();
      const selected = new Set(
        (gridApi?.getSelectedRows() ?? []).map((row) => row.id),
      );
      const next = [...rows];
      const indices =
        delta < 0 ? next.map((_, i) => i) : next.map((_, i) => i).reverse();
      for (const i of indices) {
        const j = i + delta;
        if (
          selected.has(next[i].id) &&
          j >= 0 &&
          j < next.length &&
          !selected.has(next[j].id)
        ) {
          [next[i], next[j]] = [next[j], next[i]];
        }
      }
      setRows(next);
      gridApi?.forEachNode((node) =>
        node.setSelected(Boolean(node.data && selected.has(node.data.id))),
      );
    });
  }
  byId<HTMLButtonElement>("cancel-run").addEventListener("click", () => {
    if (currentRunId) void window.desktopApi.cancelRun(currentRunId);
  });
  byId<HTMLButtonElement>("export-report").addEventListener("click", () => {
    void window.desktopApi
      .exportReport()
      .catch((error: unknown) =>
        showNotice(
          error instanceof Error
            ? error.message
            : "No se pudo exportar el reporte.",
        ),
      );
  });
  byId<HTMLButtonElement>("export-excel").addEventListener("click", () => {
    void window.desktopApi
      .exportExcel(editingServiceId)
      .catch((error: unknown) =>
        showNotice(
          error instanceof Error ? error.message : "No se pudo exportar Excel.",
        ),
      );
  });

  window.addEventListener("beforeunload", () => {
    resultUnsubscribe?.();
  });
  try {
    const historical = await window.desktopApi.loadLatestReport();
    if (historical) renderResults(historical);
  } catch (error) {
    showNotice(
      error instanceof Error
        ? error.message
        : "No se pudo cargar el histórico local.",
    );
  }
}

void initialize().catch((error: unknown) => {
  showNotice(
    error instanceof Error ? error.message : "No se pudo cargar la aplicación.",
  );
});
