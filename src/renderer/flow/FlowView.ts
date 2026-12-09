import type {
  BootstrapData,
  DesktopApi,
  PrepareFlowResponse,
  RunEventPayload,
} from "../../shared/contracts";
import type {
  ExecutionStep,
  GeneratedDatum,
  RunResult,
} from "../../core/domain/models";
import type { JournalSummary } from "../../core/orchestration/RunJournal";

export interface FlowViewOptions {
  api: DesktopApi;
  flows: BootstrapData["flows"];
  example: unknown;
  engineSelect: HTMLSelectElement;
  notify(message: string): void;
  showResults(result: RunResult): void;
}

export interface FlowView {
  handleEvent(event: RunEventPayload): void;
}

interface PreparedFlow {
  runId: string;
  digest: string;
}

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemento de interfaz ausente: ${id}`);
  return element as T;
};

const messageOf = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

const STATUS_TEXT: Record<RunResult["runStatus"] & string, string> = {
  COMPLETED: "completado",
  CANCELLED: "cancelado; los pasos no iniciados quedaron omitidos",
  INTERRUPTED:
    "interrumpido; revise los pasos marcados antes de preparar un plan nuevo",
};

/**
 * Vista del flujo integrado: preparación (sin envío), ejecución DEMO o loopback,
 * progreso por paso y lista del journal. No contiene lógica de negocio: el
 * proceso principal y el núcleo validan todo.
 */
export function mountFlowView(options: FlowViewOptions): FlowView {
  const flowSelect = byId<HTMLSelectElement>("flow-select");
  const workspaceInput = byId<HTMLTextAreaElement>("flow-workspace");
  const prepareButton = byId<HTMLButtonElement>("flow-prepare");
  const runButton = byId<HTMLButtonElement>("flow-run");
  const cancelButton = byId<HTMLButtonElement>("flow-cancel");
  const issueList = byId<HTMLUListElement>("flow-issues");
  const summary = byId<HTMLParagraphElement>("flow-summary");
  const stepsBody = byId<HTMLTableSectionElement>("flow-steps-body");
  const progress = byId<HTMLProgressElement>("flow-progress");
  const progressLabel = byId<HTMLParagraphElement>("flow-progress-label");
  const journalBody = byId<HTMLTableSectionElement>("flow-journal-body");
  const generatedBody = byId<HTMLTableSectionElement>("flow-generated-body");

  const renderGenerated = (data: GeneratedDatum[]): void => {
    generatedBody.replaceChildren(
      ...data.map((datum) => {
        const row = document.createElement("tr");
        const cells = [
          datum.commerceRef ?? "—",
          datum.stepId,
          datum.kind,
          datum.value,
        ];
        for (const value of cells) {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        }
        return row;
      }),
    );
  };

  let prepared: PreparedFlow | undefined;
  let activeRunId: string | undefined;

  flowSelect.replaceChildren(
    ...options.flows.map((flow) => {
      const option = document.createElement("option");
      option.value = flow.id;
      option.textContent = `${flow.id} · ${flow.label}`;
      return option;
    }),
  );

  const setButtons = (): void => {
    prepareButton.disabled = activeRunId !== undefined;
    runButton.disabled = prepared === undefined || activeRunId !== undefined;
    cancelButton.disabled = activeRunId === undefined;
    workspaceInput.disabled = activeRunId !== undefined;
    flowSelect.disabled = activeRunId !== undefined;
  };

  const invalidatePreview = (): void => {
    if (activeRunId !== undefined) return;
    prepared = undefined;
    setButtons();
  };

  const renderPlan = (response: PrepareFlowResponse): void => {
    issueList.replaceChildren(
      ...response.issues.map((issue) => {
        const item = document.createElement("li");
        item.textContent = `${issue.rowId}${issue.field ? ` · ${issue.field}` : ""}: ${issue.message}`;
        return item;
      }),
    );
    const detail = response.valid
      ? "Plan válido. Previsualización sin envío: todavía no se ha invocado ningún servicio."
      : "El plan contiene errores y no puede ejecutarse.";
    summary.textContent = [
      `${response.flowId} · ${response.steps.length} pasos`,
      detail,
      ...response.warnings,
    ].join("\n");
    stepsBody.replaceChildren(
      ...response.steps.map((step) => {
        const row = document.createElement("tr");
        row.dataset.stepId = step.id;
        const cells = [
          step.id,
          step.operationId,
          step.commerceRef ?? "—",
          step.prerequisites.length ? step.prerequisites.join(", ") : "—",
          step.effect === "WRITE" ? "Escritura" : "Lectura",
          "Pendiente",
          "—",
        ];
        for (const value of cells) {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        }
        return row;
      }),
    );
    progress.max = Math.max(response.steps.length, 1);
    progress.value = 0;
    progressLabel.textContent = response.valid
      ? "Listo para ejecutar."
      : "Corrige los errores antes de ejecutar.";
    prepared = response.valid
      ? { runId: response.runId, digest: response.digest }
      : undefined;
    setButtons();
  };

  const updateStep = (step: ExecutionStep): void => {
    const row = stepsBody.querySelector<HTMLTableRowElement>(
      `tr[data-step-id="${CSS.escape(step.id)}"]`,
    );
    if (!row) return;
    row.cells[5].textContent = step.status;
    row.cells[6].textContent = `${step.operationalEffect ?? "—"} · ${step.blockedReason ?? step.result?.error ?? "—"}`;
  };

  const refreshJournal = async (): Promise<void> => {
    try {
      const entries: JournalSummary[] = await options.api.listFlowJournal();
      journalBody.replaceChildren(
        ...entries.map((entry) => {
          const row = document.createElement("tr");
          const cells = [
            entry.runId.slice(0, 8),
            entry.flowId,
            entry.status,
            String(entry.concluded),
            String(entry.notDispatchedSteps),
            entry.uncertainSteps > 0
              ? `${entry.uncertainSteps} · revisar conciliación manual; no se reenvía`
              : "0",
            entry.updatedAt,
          ];
          for (const value of cells) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.append(cell);
          }
          return row;
        }),
      );
    } catch (error) {
      options.notify(messageOf(error, "No se pudo leer el journal de flujos."));
    }
  };

  const prepare = async (): Promise<void> => {
    let workspace: unknown;
    try {
      workspace = JSON.parse(workspaceInput.value);
    } catch {
      options.notify("El workspace no es JSON válido.");
      return;
    }
    try {
      renderPlan(await options.api.prepareFlow(flowSelect.value, workspace));
    } catch (error) {
      prepared = undefined;
      setButtons();
      options.notify(messageOf(error, "No se pudo preparar el flujo."));
    }
  };

  const run = async (): Promise<void> => {
    const current = prepared;
    if (!current || activeRunId !== undefined) return;
    activeRunId = current.runId;
    prepared = undefined;
    progress.value = 0;
    renderGenerated([]);
    progressLabel.textContent = "Ejecución en curso…";
    setButtons();
    try {
      await options.api.runFlow(
        current.runId,
        current.digest,
        options.engineSelect.value === "LOOPBACK" ? "LOOPBACK" : "MOCK",
      );
    } catch (error) {
      activeRunId = undefined;
      progressLabel.textContent = "No se pudo iniciar la ejecución.";
      options.notify(messageOf(error, "No se pudo iniciar la ejecución."));
      setButtons();
    }
  };

  const finishRun = (): void => {
    activeRunId = undefined;
    setButtons();
    void refreshJournal();
  };

  const handleEvent = (event: RunEventPayload): void => {
    if (activeRunId === undefined) return;
    if (event.type === "progress" && event.runId === activeRunId) {
      progress.value = event.completed;
      progressLabel.textContent = `Paso ${event.completed}/${event.total}: ${event.step.id}`;
      updateStep(event.step);
      return;
    }
    if (event.type === "finished" && event.result.runId === activeRunId) {
      progressLabel.textContent = `Flujo ${STATUS_TEXT[event.result.runStatus ?? "COMPLETED"]}.`;
      renderGenerated(event.result.generatedData ?? []);
      options.showResults(event.result as RunResult);
      options.notify(
        event.result.executionSource === "LOOPBACK"
          ? "Flujo finalizado en fixture loopback. Sin APIs reales."
          : "Flujo DEMO finalizado sin red.",
      );
      finishRun();
      return;
    }
    if (event.type === "cancelled" && event.runId === activeRunId) {
      progressLabel.textContent =
        "Cancelación solicitada: no se inician pasos nuevos. Una mutación en vuelo queda como resultado incierto.";
      finishRun();
      return;
    }
    if (event.type === "error" && event.runId === activeRunId) {
      progressLabel.textContent = event.message;
      options.notify(event.message);
      finishRun();
    }
  };

  prepareButton.addEventListener("click", () => void prepare());
  runButton.addEventListener("click", () => void run());
  cancelButton.addEventListener("click", () => {
    if (activeRunId) void options.api.cancelRun(activeRunId);
  });
  byId<HTMLButtonElement>("flow-refresh-journal").addEventListener("click", () =>
    void refreshJournal(),
  );
  byId<HTMLButtonElement>("flow-load-example").addEventListener("click", () => {
    if (options.example === undefined) {
      options.notify("No hay ejemplo sintético disponible.");
      return;
    }
    workspaceInput.value = JSON.stringify(options.example, null, 2);
    invalidatePreview();
  });
  byId<HTMLButtonElement>("flow-open-workspace").addEventListener("click", () => {
    void (async () => {
      try {
        const workspace = await options.api.openFlowWorkspace();
        if (workspace === null) return;
        workspaceInput.value = JSON.stringify(workspace, null, 2);
        invalidatePreview();
        options.notify("Workspace abierto. Prepáralo de nuevo antes de ejecutar.");
      } catch (error) {
        options.notify(messageOf(error, "No se pudo abrir el workspace."));
      }
    })();
  });
  byId<HTMLButtonElement>("flow-save-workspace").addEventListener("click", () => {
    void (async () => {
      let workspace: unknown;
      try {
        workspace = JSON.parse(workspaceInput.value);
      } catch {
        options.notify("El workspace no es JSON válido; no se guardó.");
        return;
      }
      try {
        const saved = await options.api.saveFlowWorkspace(workspace);
        if (saved) options.notify("Workspace guardado.");
      } catch (error) {
        options.notify(messageOf(error, "No se pudo guardar el workspace."));
      }
    })();
  });
  workspaceInput.addEventListener("input", invalidatePreview);
  flowSelect.addEventListener("change", invalidatePreview);

  if (options.example !== undefined && workspaceInput.value.trim() === "") {
    workspaceInput.value = JSON.stringify(options.example, null, 2);
  }
  setButtons();
  void refreshJournal();

  return { handleEvent };
}
