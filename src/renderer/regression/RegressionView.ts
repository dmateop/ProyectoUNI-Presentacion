import type {
  DesktopApi,
  RegressionBaselineListing,
  RegressionComparisonView,
  RegressionHistoryRecord,
  RegressionProfileSummary,
  RunEventPayload,
} from "../../shared/contracts";

type FinishedEvent = Extract<RunEventPayload, { type: "finished" }>;
type RegressionStep = FinishedEvent["result"]["steps"][number];

export interface RegressionViewOptions {
  api: DesktopApi;
  profiles: RegressionProfileSummary[];
  example: unknown;
  notify(message: string): void;
}

export interface RegressionView {
  handleEvent(event: RunEventPayload): void;
}

const componentsByFlow: Record<string, readonly string[]> = {
  "FLOW-COMMERCE-ONLY": ["commerce"],
  "FLOW-COMMERCE-BRANCHES": ["commerce", "branches"],
  "FLOW-COMMERCE-QR": ["commerce", "keys", "qrs"],
};

export function prepareRegressionExample(
  example: unknown,
  workflowTemplateId: string,
): unknown {
  if (
    example === null ||
    typeof example !== "object" ||
    Array.isArray(example)
  ) {
    return example;
  }
  const prepared = structuredClone(example) as Record<string, unknown>;
  const allowed = new Set(componentsByFlow[workflowTemplateId] ?? [
    "commerce",
    "branches",
    "keys",
    "qrs",
  ]);
  for (const component of ["branches", "keys", "qrs"] as const) {
    const items = prepared[component];
    if (!Array.isArray(items) || allowed.has(component)) continue;
    prepared[component] = items.map((item) =>
      item !== null && typeof item === "object"
        ? { ...(item as Record<string, unknown>), selected: false }
        : item,
    );
  }
  return prepared;
}

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemento de interfaz ausente: ${id}`);
  return element as T;
};

const messageOf = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

const profileDescription = (profile: RegressionProfileSummary): string => {
  const variants = profile.variants.map((variant) => {
    const policies = variant.policies
      .map((policy) => `${policy.operationId} → ${policy.assertionPolicyId}`)
      .join(", ");
    const mutation = variant.mutation
      ? ` · mutación ${variant.mutation.kind}(${variant.mutation.fieldId})`
      : "";
    return `${variant.variantId} [${variant.kind}] · ${policies}${mutation}`;
  });
  return [
    `${profile.status === "PENDING" ? "Pendiente" : "Ejecutable"} · plantilla ${profile.workflowTemplateId}`,
    profile.pendingReason,
    ...variants,
  ]
    .filter((item): item is string => Boolean(item))
    .join("\n");
};

const evaluationSummary = (step: RegressionStep): string => {
  const evaluation = step.evaluation;
  if (!evaluation) return "—";
  const required = evaluation.results.filter((item) => item.required);
  const passed = required.filter((item) => item.outcome === "PASSED").length;
  return `${evaluation.aggregate} · obligatorias ${passed}/${required.length}`;
};

export function mountRegressionView(
  options: RegressionViewOptions,
): RegressionView {
  const profileSelect = byId<HTMLSelectElement>("reg-profile");
  const variantSelect = byId<HTMLSelectElement>("reg-variant");
  const profileInfo = byId<HTMLParagraphElement>("reg-profile-info");
  const engineSelect = byId<HTMLSelectElement>("reg-engine");
  const workspaceInput = byId<HTMLTextAreaElement>("reg-workspace");
  const loadExampleButton = byId<HTMLButtonElement>("reg-load-example");
  const runButton = byId<HTMLButtonElement>("reg-run");
  const cancelButton = byId<HTMLButtonElement>("reg-cancel");
  const summary = byId<HTMLParagraphElement>("reg-summary");
  const issueList = byId<HTMLUListElement>("reg-issues");
  const progress = byId<HTMLProgressElement>("reg-progress");
  const progressLabel = byId<HTMLParagraphElement>("reg-progress-label");
  const stepsBody = byId<HTMLTableSectionElement>("reg-steps-body");
  const checksBody = byId<HTMLTableSectionElement>("reg-checks-body");
  const evaluationSummaryElement =
    byId<HTMLParagraphElement>("reg-eval-summary");
  const baselineLabel = byId<HTMLInputElement>("reg-baseline-label");
  const baselineReason = byId<HTMLInputElement>("reg-baseline-reason");
  const approveButton = byId<HTMLButtonElement>("reg-approve");
  const refreshBaselinesButton = byId<HTMLButtonElement>(
    "reg-refresh-baselines",
  );
  const baselineSelect = byId<HTMLSelectElement>("reg-baseline-select");
  const compareButton = byId<HTMLButtonElement>("reg-compare");
  const compareSummary = byId<HTMLParagraphElement>("reg-compare-summary");
  const compareReasons = byId<HTMLUListElement>("reg-compare-reasons");
  const findingsBody = byId<HTMLTableSectionElement>("reg-findings-body");
  const filterOperation = byId<HTMLSelectElement>("reg-filter-operation");
  const filterStatus = byId<HTMLSelectElement>("reg-filter-status");
  const filterComparison = byId<HTMLSelectElement>("reg-filter-comparison");
  const coverageSummary = byId<HTMLParagraphElement>("reg-coverage-summary");
  const coverageBody = byId<HTMLTableSectionElement>("reg-coverage-body");
  const historySelect = byId<HTMLSelectElement>("reg-history-select");
  const refreshHistoryButton = byId<HTMLButtonElement>("reg-refresh-history");
  const exportHistoryButton = byId<HTMLButtonElement>("reg-export-history");
  const historyBody = byId<HTMLTableSectionElement>("reg-history-body");

  let profiles = options.profiles;
  let activeRunId: string | undefined;
  let completedRunId: string | undefined;
  let starting = false;
  let baselines: RegressionBaselineListing[] = [];
  let history: RegressionHistoryRecord[] = [];
  let selectedHistoryRunId: string | undefined;
  let usingExample = false;
  let currentSteps: RegressionStep[] = [];

  const selectedProfile = (): RegressionProfileSummary | undefined =>
    profiles.find((profile) => profile.profileId === profileSelect.value);

  const selectedVariantId = (): string | undefined =>
    variantSelect.value || selectedProfile()?.variants[0]?.variantId;

  const selectedBaseline = (): RegressionBaselineListing | undefined =>
    baselines.find(
      (baseline) =>
        baseline.baselineId !== undefined &&
        baseline.baselineId === baselineSelect.value,
    );

  const renderProfileInfo = (): void => {
    const profile = selectedProfile();
    profileInfo.textContent = profile
      ? profileDescription(profile)
      : "Cargando perfiles…";
    runButton.disabled =
      starting ||
      activeRunId !== undefined ||
      profile === undefined ||
      profile.status !== "EXECUTABLE";
    profileSelect.disabled = starting || activeRunId !== undefined;
    engineSelect.disabled = starting || activeRunId !== undefined;
    workspaceInput.disabled = starting || activeRunId !== undefined;
    loadExampleButton.disabled = starting || activeRunId !== undefined;
    cancelButton.disabled = activeRunId === undefined;
    variantSelect.disabled = starting || activeRunId !== undefined;
  };

  const clearComparison = (): void => {
    compareSummary.textContent = "";
    compareReasons.replaceChildren();
    findingsBody.replaceChildren();
  };

  const clearCompletedRun = (): void => {
    completedRunId = undefined;
    approveButton.disabled = true;
    baselineLabel.disabled = true;
    baselineReason.disabled = true;
    compareButton.disabled = true;
    evaluationSummaryElement.textContent = "";
    clearComparison();
  };

  const renderProfiles = (): void => {
    profileSelect.replaceChildren(
      ...profiles.map((profile) => {
        const option = document.createElement("option");
        option.value = profile.profileId;
        option.textContent = `${profile.profileId} · ${profile.label}`;
        option.disabled = profile.status !== "EXECUTABLE";
        return option;
      }),
    );
    if (profileSelect.options.length > 0) {
      const firstExecutable = profiles.find(
        (profile) => profile.status === "EXECUTABLE",
      );
      profileSelect.value = firstExecutable?.profileId ?? profiles[0].profileId;
    }
    const profile = selectedProfile();
    variantSelect.replaceChildren(
      ...(profile?.variants ?? []).map((variant) => {
        const option = document.createElement("option");
        option.value = variant.variantId;
        option.textContent = `${variant.variantId} · ${variant.kind}`;
        return option;
      }),
    );
    if (profile?.variants[0]) variantSelect.value = profile.variants[0].variantId;
    renderProfileInfo();
  };

  const loadExampleForSelectedProfile = (): void => {
    const profile = selectedProfile();
    if (options.example === undefined || !profile) return;
    workspaceInput.value = JSON.stringify(
      prepareRegressionExample(options.example, profile.workflowTemplateId),
      null,
      2,
    );
    usingExample = true;
    clearCompletedRun();
  };

  const renderIssues = (
    issues: { rowId: string; field?: string; message: string }[],
  ): void => {
    issueList.replaceChildren(
      ...issues.map((issue) => {
        const item = document.createElement("li");
        item.textContent = `${issue.rowId}${issue.field ? ` · ${issue.field}` : ""}: ${issue.message}`;
        return item;
      }),
    );
  };

  const renderStepRows = (steps: RegressionStep[]): void => {
    stepsBody.replaceChildren(
      ...steps.map((step) => {
        const row = document.createElement("tr");
        const required = step.evaluation?.results.filter(
          (item) => item.required,
        );
        const passed = required?.filter(
          (item) => item.outcome === "PASSED",
        ).length;
        const cells = [
          step.id,
          step.operationId,
          step.assertionPolicyId ?? "—",
          step.status,
          required
            ? `${passed}/${required.length} · ${step.evaluation?.aggregate ?? "—"}`
            : "—",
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

  const refreshStepFilters = (): void => {
    const operations = [...new Set(currentSteps.map((step) => step.operationId))];
    const statuses = [...new Set(currentSteps.map((step) => step.status))];
    const comparisons = [
      ...new Set(
        currentSteps.map((step) => step.evaluation?.aggregate ?? "NOT_EVALUATED"),
      ),
    ];
    const preserve = (select: HTMLSelectElement): string => select.value;
    const operationValue = preserve(filterOperation);
    const statusValue = preserve(filterStatus);
    const comparisonValue = preserve(filterComparison);
    const fill = (select: HTMLSelectElement, values: string[], label: string) => {
      select.replaceChildren(new Option(label, ""));
      for (const value of values) select.append(new Option(value, value));
    };
    fill(filterOperation, operations, "Todas");
    fill(filterStatus, statuses, "Todos");
    fill(filterComparison, comparisons, "Todas");
    filterOperation.value = operationValue;
    filterStatus.value = statusValue;
    filterComparison.value = comparisonValue;
    renderStepRows(
      currentSteps.filter(
        (step) =>
          (!filterOperation.value || step.operationId === filterOperation.value) &&
          (!filterStatus.value || step.status === filterStatus.value) &&
          (!filterComparison.value ||
            (step.evaluation?.aggregate ?? "NOT_EVALUATED") ===
              filterComparison.value),
      ),
    );
  };

  const renderSteps = (steps: RegressionStep[]): void => {
    currentSteps = steps;
    refreshStepFilters();
    checksBody.replaceChildren(
      ...steps.flatMap((step) =>
        (step.evaluation?.results ?? []).map((check) => {
          const row = document.createElement("tr");
          for (const value of [
            step.id,
            check.assertionId,
            check.required ? "Sí" : "No",
            check.outcome,
            check.reasonCode ?? "—",
          ]) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.append(cell);
          }
          return row;
        }),
      ),
    );
  };

  const renderComparison = (result: RegressionComparisonView): void => {
    compareSummary.textContent = [
      `Estado: ${result.status}`,
      `Sin cambios: ${result.counts.unchanged}`,
      `Desviaciones: ${result.counts.deviation}`,
      `Evidencia insuficiente: ${result.counts.insufficient}`,
    ].join(" · ");
    compareReasons.replaceChildren(
      ...result.compatibilityReasons.map((reason) => {
        const item = document.createElement("li");
        item.textContent = reason;
        return item;
      }),
    );
    findingsBody.replaceChildren(
      ...result.findings.map((finding) => {
        const row = document.createElement("tr");
        const cells = [
          finding.stepId,
          finding.field,
          finding.changeType,
          finding.expected ?? "—",
          finding.observed ?? "—",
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

  const renderCoverage = (
    record: RegressionHistoryRecord | undefined,
  ): void => {
    if (!record) {
      coverageSummary.textContent = "Sin ejecución histórica seleccionada.";
      coverageBody.replaceChildren();
      return;
    }
    const coverage = record.coverage;
    coverageSummary.textContent = [
      `${record.profileId} · ${record.variantId}`,
      `Ámbito: ${coverage.scope}`,
      coverage.note,
    ].join("\n");
    const metrics: [string, string][] = [
      ["Pasos planificados", String(coverage.planned)],
      ["Invocaciones observadas", String(coverage.invoked)],
      ["Aprobación evaluada", coverage.evaluatedPassRate.display],
      ["Aprobados / planificados", coverage.approvedOfPlanned.display],
      ["Aserciones obligatorias", coverage.requiredAssertions.display],
      ["Obligatorias no ejecutadas", String(coverage.requiredNotRun)],
      [
        "Variantes concluidas",
        `${coverage.variants.concluded}/${coverage.variants.selected}`,
      ],
      ["Servicios con evidencia", coverage.services.coverage.display],
    ];
    coverageBody.replaceChildren(
      ...metrics.map(([label, value]) => {
        const row = document.createElement("tr");
        for (const cellValue of [label, value]) {
          const cell = document.createElement("td");
          cell.textContent = cellValue;
          row.append(cell);
        }
        return row;
      }),
    );
  };

  const renderHistorySteps = (
    record: RegressionHistoryRecord | undefined,
  ): void => {
    if (!record) return;
    stepsBody.replaceChildren(
      ...record.steps.map((step) => {
        const row = document.createElement("tr");
        const required = step.evaluation?.results.filter(
          (item) => item.required,
        );
        const passed = required?.filter(
          (item) => item.outcome === "PASSED",
        ).length;
        const cells = [
          step.id,
          step.operationId,
          step.assertionPolicyId ?? "—",
          step.status,
          required
            ? `${passed}/${required.length} · ${step.evaluation?.aggregate ?? "—"}`
            : "—",
        ];
        for (const value of cells) {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        }
        return row;
      }),
    );
    evaluationSummaryElement.textContent = record.steps
      .filter((step) => step.evaluation)
      .map((step) => `${step.id}: ${step.evaluation?.aggregate ?? "—"}`)
      .join("\n");
    renderSteps(record.steps as RegressionStep[]);
  };

  const renderHistory = (): void => {
    historySelect.replaceChildren(
      ...history.map((record) => {
        const option = document.createElement("option");
        option.value = record.runId;
        option.textContent = `${record.profileId} · ${record.runId.slice(0, 8)} · ${record.runStatus ?? "UNKNOWN"}`;
        return option;
      }),
    );
    if (history.length > 0) {
      const current =
        history.find((record) => record.runId === selectedHistoryRunId) ??
        history[0];
      selectedHistoryRunId = current.runId;
      historySelect.value = current.runId;
      renderCoverage(current);
      renderHistorySteps(current);
    } else {
      selectedHistoryRunId = undefined;
      renderCoverage(undefined);
    }
    historyBody.replaceChildren(
      ...history.map((record) => {
        const row = document.createElement("tr");
        const cells = [
          record.runId.slice(0, 8),
          `${record.profileId} · ${record.variantId}`,
          record.executionSource ?? "—",
          record.runStatus ?? "UNKNOWN",
          record.coverage.approvedOfPlanned.display,
          record.finishedAt,
        ];
        for (const value of cells) {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        }
        return row;
      }),
    );
    exportHistoryButton.disabled = selectedHistoryRunId === undefined;
    compareButton.disabled =
      selectedHistoryRunId === undefined && completedRunId === undefined
        ? true
        : selectedBaseline() === undefined;
  };

  const refreshHistory = async (): Promise<void> => {
    try {
      history = await options.api.listRegressionHistory();
      renderHistory();
    } catch (error) {
      options.notify(
        messageOf(error, "No se pudo leer el histórico de regresiones."),
      );
    }
  };

  const refreshBaselines = async (): Promise<void> => {
    try {
      baselines = await options.api.listRegressionBaselines();
      baselineSelect.replaceChildren(
        ...baselines.map((baseline) => {
          const option = document.createElement("option");
          option.value = baseline.baselineId ?? "";
          option.textContent = `${baseline.label ?? baseline.file} · ${baseline.status}`;
          option.disabled =
            baseline.status !== "VALID" || baseline.baselineId === undefined;
          return option;
        }),
      );
      compareButton.disabled =
        completedRunId === undefined || selectedBaseline() === undefined;
    } catch (error) {
      options.notify(messageOf(error, "No se pudieron leer las líneas base."));
    }
  };

  const run = async (): Promise<void> => {
    if (starting || activeRunId !== undefined) return;
    const profile = selectedProfile();
    if (!profile || profile.status !== "EXECUTABLE") {
      options.notify("Selecciona un perfil ejecutable.");
      return;
    }
    let workspace: unknown;
    try {
      workspace = JSON.parse(workspaceInput.value);
    } catch {
      options.notify("El workspace no es JSON válido.");
      return;
    }
    starting = true;
    clearCompletedRun();
    issueList.replaceChildren();
    stepsBody.replaceChildren();
    clearComparison();
    progress.value = 0;
    progress.max = 1;
    progressLabel.textContent = "Preparando regresión…";
    renderProfileInfo();
    try {
      const prepared = await options.api.prepareRegression(
        profile.profileId,
        workspace,
        selectedVariantId(),
      );
      renderIssues(prepared.issues);
      if (!prepared.valid) {
        summary.textContent =
          "El plan contiene errores y no se inició ninguna ejecución.";
        progressLabel.textContent = "Corrige los errores antes de ejecutar.";
        return;
      }
      stepsBody.replaceChildren(
        ...prepared.steps.map((step) => {
          const row = document.createElement("tr");
          for (const value of [
            step.id,
            step.operationId,
            step.assertionPolicyId ?? "—",
            "PENDING",
            "—",
          ]) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.append(cell);
          }
          return row;
        }),
      );
      progress.max = Math.max(prepared.steps.length, 1);
      summary.textContent = `Plan válido · ${prepared.steps.length} pasos · sin peticiones enviadas.`;
      const response = await options.api.runRegression(
        profile.profileId,
        workspace,
        engineSelect.value === "LOOPBACK" ? "LOOPBACK" : "MOCK",
        selectedVariantId(),
      );
      renderIssues(response.issues);
      if (!response.valid || !response.runId) {
        summary.textContent =
          "El plan contiene errores y no se inició ninguna ejecución.";
        progressLabel.textContent = "Corrige los errores antes de ejecutar.";
        return;
      }
      activeRunId = response.runId;
      summary.textContent = `${profile.profileId} · ejecución ${response.runId}`;
      progressLabel.textContent = "Ejecución en curso…";
    } catch (error) {
      progressLabel.textContent = "No se pudo iniciar la regresión.";
      options.notify(messageOf(error, "No se pudo iniciar la regresión."));
    } finally {
      starting = false;
      renderProfileInfo();
    }
  };

  const finish = (): void => {
    activeRunId = undefined;
    renderProfileInfo();
  };

  const handleEvent = (event: RunEventPayload): void => {
    if (activeRunId === undefined) return;
    if (event.type === "progress" && event.runId === activeRunId) {
      progress.max = Math.max(event.total, 1);
      progress.value = event.completed;
      progressLabel.textContent = `Paso ${event.completed}/${event.total}: ${event.step.id}`;
      const current = Array.from(stepsBody.rows).map((row) => ({
        id: row.cells[0]?.textContent ?? "",
      }));
      if (!current.some((step) => step.id === event.step.id)) {
        const row = document.createElement("tr");
        const required = event.step.evaluation?.results.filter(
          (item) => item.required,
        );
        const passed = required?.filter(
          (item) => item.outcome === "PASSED",
        ).length;
        const cells = [
          event.step.id,
          event.step.operationId,
          event.step.assertionPolicyId ?? "—",
          event.step.status,
          required
            ? `${passed}/${required.length} · ${evaluationSummary(event.step)}`
            : "—",
        ];
        for (const value of cells) {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        }
        stepsBody.append(row);
      }
      return;
    }
    if (event.type === "finished" && event.result.runId === activeRunId) {
      renderSteps(event.result.steps);
      const counts = Object.entries(event.result.statusCounts)
        .map(([status, count]) => `${status}: ${count}`)
        .join(" · ");
      summary.textContent = `Ejecución ${event.result.runStatus ?? "COMPLETED"} · ${counts}`;
      evaluationSummaryElement.textContent = event.result.steps
        .filter((step) => step.evaluation)
        .map((step) => `${step.id}: ${evaluationSummary(step)}`)
        .join("\n");
      completedRunId = event.result.runId;
      const completed = (event.result.runStatus ?? "COMPLETED") === "COMPLETED";
      approveButton.disabled = !completed;
      baselineLabel.disabled = !completed;
      baselineReason.disabled = !completed;
      compareButton.disabled = !completed || selectedBaseline() === undefined;
      progressLabel.textContent = `Regresión ${event.result.runStatus ?? "COMPLETED"}.`;
      options.notify(
        event.result.executionSource === "LOOPBACK"
          ? "Regresión finalizada con fixture loopback sintética."
          : "Regresión DEMO finalizada sin red.",
      );
      finish();
      void refreshHistory();
      return;
    }
    if (event.type === "cancelled" && event.runId === activeRunId) {
      progressLabel.textContent =
        "Cancelación solicitada: no se inician pasos nuevos.";
      finish();
      return;
    }
    if (event.type === "error" && event.runId === activeRunId) {
      progressLabel.textContent = event.message;
      options.notify(event.message);
      finish();
    }
  };

  profileSelect.addEventListener("change", () => {
    renderProfiles();
    if (usingExample) {
      loadExampleForSelectedProfile();
      return;
    }
    clearCompletedRun();
    renderProfileInfo();
  });
  variantSelect.addEventListener("change", () => {
    clearCompletedRun();
    if (usingExample) loadExampleForSelectedProfile();
  });
  for (const filter of [filterOperation, filterStatus, filterComparison]) {
    filter.addEventListener("change", refreshStepFilters);
  }
  workspaceInput.addEventListener("input", () => {
    usingExample = false;
    clearCompletedRun();
  });
  loadExampleButton.addEventListener("click", () => {
    if (options.example === undefined || !selectedProfile()) {
      options.notify("No hay ejemplo sintético disponible.");
      return;
    }
    loadExampleForSelectedProfile();
  });
  runButton.addEventListener("click", () => void run());
  cancelButton.addEventListener("click", () => {
    if (activeRunId) void options.api.cancelRun(activeRunId);
  });
  approveButton.addEventListener("click", () => {
    void (async () => {
      if (!completedRunId) return;
      const label = baselineLabel.value.trim();
      const reason = baselineReason.value.trim();
      if (!label || reason.length < 5) {
        options.notify(
          "La etiqueta y un motivo de al menos 5 caracteres son obligatorios.",
        );
        return;
      }
      try {
        await options.api.approveRegressionBaseline(
          completedRunId,
          label,
          reason,
        );
        options.notify("Línea base aprobada e inmutable.");
        baselineLabel.value = "";
        baselineReason.value = "";
        await refreshBaselines();
      } catch (error) {
        options.notify(messageOf(error, "No se pudo aprobar la línea base."));
      }
    })();
  });
  refreshBaselinesButton.addEventListener(
    "click",
    () => void refreshBaselines(),
  );
  baselineSelect.addEventListener("change", () => {
    compareButton.disabled =
      (selectedHistoryRunId ?? completedRunId) === undefined ||
      selectedBaseline() === undefined;
    clearComparison();
  });
  compareButton.addEventListener("click", () => {
    void (async () => {
      const runId = selectedHistoryRunId ?? completedRunId;
      const baseline = selectedBaseline();
      if (!runId || !baseline?.baselineId) return;
      try {
        renderComparison(
          await options.api.compareRegressionRun(runId, baseline.baselineId),
        );
      } catch (error) {
        options.notify(messageOf(error, "No se pudo comparar la ejecución."));
      }
    })();
  });
  refreshHistoryButton.addEventListener("click", () => void refreshHistory());
  historySelect.addEventListener("change", () => {
    selectedHistoryRunId = historySelect.value || undefined;
    renderHistory();
  });
  exportHistoryButton.addEventListener("click", () => {
    if (!selectedHistoryRunId) return;
    void options.api
      .exportRegressionHistory(selectedHistoryRunId)
      .catch((error) =>
        options.notify(
          messageOf(error, "No se pudo exportar la ejecución histórica."),
        ),
      );
  });

  renderProfiles();
  renderProfileInfo();
  void (async () => {
    try {
      profiles = await options.api.listRegressionProfiles();
      renderProfiles();
      if (workspaceInput.value.trim() === "") {
        loadExampleForSelectedProfile();
      }
    } catch (error) {
      options.notify(messageOf(error, "No se pudieron cargar los perfiles."));
    }
  })();
  void refreshBaselines();
  void refreshHistory();

  return { handleEvent };
}
