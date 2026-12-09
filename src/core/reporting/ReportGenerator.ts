import type { RunResult } from "../domain/models";
import type { CoverageReport } from "../regression/CoverageCalculator";
import type { ComparisonResult } from "../regression/baseline/BaselineComparator";
import { redactText, redactValue } from "./Redaction";

export interface RegressionSection {
  coverage: CoverageReport;
  comparison?: ComparisonResult;
  baselineLabel?: string;
}

export interface LocalReport {
  generatedAt: string;
  run: RunResult;
  summary?: RunSummary;
  regression?: RegressionSection;
}

export interface GroupSummary {
  key: string;
  planned: number;
  executed: number;
  passed: number;
  failed: number;
  unverified: number;
  blocked: number;
  skipped: number;
  uncertain: number;
}

export interface RunSummary {
  byCommerce: GroupSummary[];
  byComponent: GroupSummary[];
  denominator: string;
}

const UNCERTAIN_EFFECTS = new Set(["UNKNOWN"]);

function groupOf(steps: RunResult["steps"], keyOf: (step: RunResult["steps"][number]) => string): GroupSummary[] {
  const groups = new Map<string, GroupSummary>();
  for (const step of steps) {
    const key = keyOf(step);
    const group = groups.get(key) ?? {
      key,
      planned: 0,
      executed: 0,
      passed: 0,
      failed: 0,
      unverified: 0,
      blocked: 0,
      skipped: 0,
      uncertain: 0,
    };
    group.planned += 1;
    if (step.operationalEffect && step.operationalEffect !== "NOT_EXECUTED") {
      group.executed += 1;
    }
    if (step.status === "PASSED") group.passed += 1;
    if (step.status === "FAILED" || step.status === "ERROR") group.failed += 1;
    if (step.status === "UNVERIFIED") group.unverified += 1;
    if (step.status === "BLOCKED") group.blocked += 1;
    if (step.status === "SKIPPED" || step.status === "CANCELLED") group.skipped += 1;
    if (step.status === "UNKNOWN" || UNCERTAIN_EFFECTS.has(step.operationalEffect ?? "")) {
      group.uncertain += 1;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Desglose sin doble conteo: cada paso pertenece a un comercio y a un componente. */
export function summarizeRun(run: RunResult): RunSummary {
  return {
    byCommerce: groupOf(run.steps, (step) => step.commerceRef ?? "(sin comercio)"),
    byComponent: groupOf(run.steps, (step) => step.operationId),
    denominator:
      "Denominador: pasos planificados. Ejecutados = efecto operativo distinto de NOT_EXECUTED; bloqueados y omitidos no cuentan como aprobados.",
  };
}

export class ReportGenerator {
  build(run: RunResult, regression?: RegressionSection): LocalReport {
    const steps = run.steps.map((step) => ({
      ...step,
      ...(step.blockedReason
        ? { blockedReason: redactText(step.blockedReason) }
        : {}),
      result: step.result
        ? {
            ...step.result,
            ...(step.result.error
              ? { error: redactText(step.result.error) }
              : {}),
            assertions: step.result.assertions.map((assertion) => ({
              ...assertion,
              name: redactText(assertion.name),
              ...(assertion.message
                ? { message: redactText(assertion.message) }
                : {}),
            })),
            ...(step.result.evidence
              ? {
                  evidence: redactValue(step.result.evidence),
                }
              : {}),
          }
        : undefined,
    }));
    // Los identificadores generados no entran en informes ni exportaciones.
    const publicRun: RunResult = { ...run };
    delete publicRun.generatedData;
    return {
      generatedAt: new Date().toISOString(),
      run: { ...publicRun, steps },
      summary: summarizeRun(run),
      ...(regression ? { regression } : {}),
    };
  }

  toJSON(report: LocalReport): string {
    return JSON.stringify(report, null, 2);
  }

  toHTML(report: LocalReport): string {
    const counts = Object.entries(report.run.statusCounts)
      .map(
        ([status, count]) =>
          `<li><strong>${this.escape(status)}</strong>: ${count}</li>`,
      )
      .join("");
    const rows = report.run.steps
      .map((step) => {
        const evidence = step.result?.evidence;
        const detail = evidence
          ? `<details><summary>Ver respuesta</summary><p>${this.escape(
              `${evidence.mode} · ${evidence.responseBody.contentType ?? "tipo no informado"} · ${evidence.responseBody.complete ? "completo permitido" : "incompleto"}`,
            )}</p><pre>${this.escape(
              evidence.responseBody.representation ??
                evidence.responseBody.unavailableReason ??
                "Body vacío.",
            )}</pre></details>`
          : "Evidencia no capturada en esta versión.";
        return `<tr><td>${this.escape(step.rowId)}</td><td>${this.escape(step.operationId)}</td><td>${this.escape(step.commerceRef ?? "—")}</td><td>${this.escape(step.status)}</td><td>${this.escape(step.operationalEffect ?? "—")}</td><td>${this.escape(step.result?.httpStatus ?? "")}</td><td>${this.escape(step.blockedReason ?? step.result?.error ?? "")}</td><td>${detail}</td></tr>`;
      })
      .join("");

    const summary = report.summary ?? summarizeRun(report.run);
    const groupRows = (groups: GroupSummary[]) =>
      groups
        .map(
          (group) =>
            `<tr><td>${this.escape(group.key)}</td><td>${group.planned}</td><td>${group.executed}</td><td>${group.passed}</td><td>${group.failed}</td><td>${group.unverified}</td><td>${group.blocked}</td><td>${group.skipped}</td><td>${group.uncertain}</td></tr>`,
        )
        .join("");
    const groupHeader =
      "<thead><tr><th>Grupo</th><th>Planificados</th><th>Ejecutados</th><th>Aprobados</th><th>Fallidos</th><th>No verificados</th><th>Bloqueados</th><th>Omitidos</th><th>Inciertos</th></tr></thead>";
    const breakdown = `<h2>Por comercio</h2><table>${groupHeader}<tbody>${groupRows(summary.byCommerce)}</tbody></table><h2>Por componente</h2><table>${groupHeader}<tbody>${groupRows(summary.byComponent)}</tbody></table><p>${this.escape(summary.denominator)}</p>`;
    return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Reporte DEMO ${this.escape(report.run.runId)}</title><style>body{font:15px system-ui;margin:2rem;color:#1b2635}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd3dc;padding:.5rem;text-align:left;vertical-align:top}th{background:#edf2f7}pre{max-width:620px;max-height:300px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>Reporte de regresión DEMO</h1><p>${report.run.executionSource === "LOOPBACK" ? "Newman con fixture loopback sintética." : "Simulación Mock sin red."} APIs reales deshabilitadas.</p><p>Run: ${this.escape(report.run.runId)} · ${this.escape(report.generatedAt)} · Estado del lote: ${this.escape(report.run.runStatus ?? "COMPLETED")}</p><ul>${counts}</ul>${breakdown}${this.regressionHtml(report.regression)}<h2>Pasos</h2><table><thead><tr><th>Paso / fila</th><th>Operación</th><th>Comercio</th><th>Evaluación</th><th>Efecto operativo</th><th>HTTP</th><th>Motivo o error depurado</th><th>Respuesta</th></tr></thead><tbody>${rows}</tbody></table></html>`;
  }

  private regressionHtml(section: RegressionSection | undefined): string {
    if (!section) return "";
    const coverage = section.coverage;
    const rows = [
      ["Pasos planificados", String(coverage.planned)],
      ["Invocaciones observadas", String(coverage.invoked)],
      ["Tasa de aprobación evaluada", coverage.evaluatedPassRate.display],
      ["Aprobados / planificados", coverage.approvedOfPlanned.display],
      ["Aserciones obligatorias ejecutadas", coverage.requiredAssertions.display],
      ["Obligatorias no ejecutadas", String(coverage.requiredNotRun)],
      ["Variantes concluidas", `${coverage.variants.concluded} de ${coverage.variants.selected}`],
      ["Servicios con evidencia", coverage.services.coverage.display],
    ]
      .map(([label, value]) => `<tr><td>${this.escape(label)}</td><td>${this.escape(value)}</td></tr>`)
      .join("");
    const comparison = section.comparison;
    const comparisonBlock = comparison
      ? `<p>Comparación con línea base${section.baselineLabel ? ` «${this.escape(section.baselineLabel)}»` : ""}: <strong>${this.escape(comparison.status)}</strong> · sin cambios ${comparison.counts.unchanged} · desviaciones ${comparison.counts.deviation} · evidencia insuficiente ${comparison.counts.insufficient}</p>${
          comparison.compatibility.reasons.length
            ? `<ul>${comparison.compatibility.reasons.map((reason) => `<li>${this.escape(reason)}</li>`).join("")}</ul>`
            : ""
        }<table><thead><tr><th>Clave lógica</th><th>Tipo</th><th>Campo</th><th>Esperado</th><th>Observado</th></tr></thead><tbody>${comparison.findings
          .map(
            (finding) =>
              `<tr><td>${this.escape(finding.logicalKey)}</td><td>${this.escape(finding.changeType)}</td><td>${this.escape(finding.field)}</td><td>${this.escape(finding.expected ?? "")}</td><td>${this.escape(finding.observed ?? "")}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : "";
    return `<h2>Regresión (fixture sintética)</h2><table><tbody>${rows}</tbody></table><p>${this.escape(coverage.note)}</p>${comparisonBlock}`;
  }

  private escape(value: unknown): string {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }
}
