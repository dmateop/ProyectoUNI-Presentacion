import type {
  ExecutionEngine,
  ExecutionEvent,
  ExecutionPlan,
  ExecutionRow,
  ExecutionStep,
  GeneratedDatum,
  InputBinding,
  OperationResult,
  OutputSelector,
  ResultStatus,
  RunResult,
  ServiceDefinition,
} from "../domain/models";
import { ELIGIBLE_KEY_STATUSES } from "../domain/workflow";
import { RequestMapper } from "../mapping/RequestMapper";
import type { DataValidator } from "../validation/DataValidator";
import { operationalEffectOf } from "../results/ResultClassifier";
import { ExecutionContext } from "./ExecutionContext";
import type { RunJournal } from "./RunJournal";
import type { AuthSessionManager } from "../execution/AuthSession";
import type {
  AssertionCatalogEntry,
  AssertionPolicy,
  ComparisonPolicy,
} from "../regression/schemas";
import { evaluateAssertions } from "../regression/AssertionResultCollector";
import { normalizeResponse } from "../regression/baseline/ResponseNormalizer";

const resultStatuses: ResultStatus[] = [
  "PASSED",
  "FAILED",
  "ERROR",
  "BLOCKED",
  "SKIPPED",
  "UNVERIFIED",
  "UNKNOWN",
];

type Outcome = { ok: true; value: unknown } | { ok: false; reason: string };

/** Identificadores que el tester necesita reutilizar; solo se extraen de pasos PASSED validados. */
function generatedFrom(
  step: ExecutionStep,
  row: ExecutionRow,
  values: Record<string, unknown>,
): GeneratedDatum[] {
  const base = { stepId: step.id, ...(step.commerceRef ? { commerceRef: step.commerceRef } : {}) };
  const data: GeneratedDatum[] = [];
  const push = (kind: GeneratedDatum["kind"], value: unknown) => {
    if (typeof value === "string" && value.length > 0) {
      data.push({ ...base, kind, value });
    }
  };
  if (step.operationId === "registerCommerce") push("MERCHANT_ID", values.merchantId);
  if (step.operationId === "registerBranch") push("BRANCH_MERCHANT_ID", values.branchMerchantId);
  if (step.operationId === "registerQR") {
    push("KEY_ID", row.keyId);
    push("SECURITY_CODE", values.securityCode);
  }
  return data;
}

interface ResolutionScope {
  contextKey: string;
  contextKeyById: ReadonlyMap<string, string>;
  states: ReadonlyMap<string, ResultStatus>;
  outputsByStep: ReadonlyMap<string, Record<string, unknown>>;
}

export class RegressionOrchestrator {
  constructor(
    private readonly requestMapper = new RequestMapper(),
    private readonly validator?: DataValidator,
    private readonly journal?: RunJournal,
    private readonly auth?: AuthSessionManager,
    private readonly regression?: {
      policyById: ReadonlyMap<string, AssertionPolicy>;
      catalog: readonly AssertionCatalogEntry[];
      comparisonPolicy?: ComparisonPolicy;
      variantKind?: "POSITIVE" | "NEGATIVE";
    },
  ) {}

  async execute(
    plan: ExecutionPlan,
    rows: readonly ExecutionRow[],
    services: readonly ServiceDefinition[],
    engine: ExecutionEngine,
    onEvent: (event: ExecutionEvent) => void = () => undefined,
    signal?: AbortSignal,
    executionVersion?: string,
  ): Promise<RunResult> {
    if (!plan.valid) {
      throw new Error(
        "No se puede ejecutar un plan con errores de validación.",
      );
    }

    const rowById = new Map(rows.map((row) => [row.id, row]));
    const serviceById = new Map(
      services.map((service) => [service.id, service]),
    );
    const contextKeyById = new Map(
      plan.steps.map((step) => [step.id, step.commerceRef ?? step.rowId]),
    );
    const contexts = new Map<string, ExecutionContext>();
    const states = new Map<string, ResultStatus>();
    const outputsByStep = new Map<string, Record<string, unknown>>();
    const generated: GeneratedDatum[] = [];
    const steps: ExecutionStep[] = [];
    const startedAt = new Date();
    await this.journal?.start(plan);

    let wasCancelled = false;
    let halted = false;
    for (const [index, original] of plan.steps.entries()) {
      if (signal?.aborted || halted) {
        wasCancelled = wasCancelled || Boolean(signal?.aborted);
        for (const skipped of plan.steps.slice(index)) {
          const step: ExecutionStep = { ...skipped, status: "SKIPPED" };
          states.set(step.id, "SKIPPED");
          steps.push(step);
          onEvent({
            type: "progress",
            runId: plan.runId,
            completed: steps.length,
            total: plan.steps.length,
            step,
          });
        }
        if (wasCancelled) onEvent({ type: "cancelled", runId: plan.runId });
        break;
      }
      const step: ExecutionStep = { ...original, status: "RUNNING" };
      const contextKey = original.commerceRef ?? original.rowId;
      let executed = false;
      let status: ResultStatus;
      const unmet = original.prerequisites.find(
        (dependency) => states.get(dependency) !== "PASSED",
      );
      if (unmet !== undefined) {
        status = "BLOCKED";
        step.status = status;
        step.blockedReason = `Prerrequisito no completado: ${unmet} (${states.get(unmet) ?? "sin estado"}).`;
      } else {
        const row = rowById.get(step.rowId);
        const service = serviceById.get(step.operationId);
        if (!row || !service) {
          status = "ERROR";
          step.status = status;
          step.result = {
            rowId: step.rowId,
            operationId: step.operationId,
            status: "ERROR",
            durationMs: 0,
            assertions: [],
            error: "El plan referencia datos o metadatos inexistentes.",
          };
        } else {
          const context =
            contexts.get(contextKey) ?? new ExecutionContext(contextKey, plan.runId);
          contexts.set(contextKey, context);
          const scope: ResolutionScope = {
            contextKey,
            contextKeyById,
            states,
            outputsByStep,
          };
          const values: Record<string, unknown> = {};
          let blockedReason: string | undefined;
          for (const binding of original.bindings ?? []) {
            const outcome = this.resolveBinding(binding, scope);
            if (!outcome.ok) {
              blockedReason = outcome.reason;
              break;
            }
            values[binding.fieldId] = outcome.value;
          }
          if (blockedReason !== undefined) {
            status = "BLOCKED";
            step.status = status;
            step.blockedReason = blockedReason;
          } else {
            const effectiveRow = { ...row, ...values } as ExecutionRow;
            const issues = this.validator
              ? this.validator.validateRow(
                  effectiveRow,
                  service,
                  original.mutation
                    ? { allowOmitted: [original.mutation.fieldId] }
                    : undefined,
                )
              : [];
            const acquired = this.auth ? this.acquire(this.auth) : undefined;
            if (issues.length > 0) {
              status = "BLOCKED";
              step.status = status;
              step.blockedReason = `Petición efectiva no válida: ${issues[0].message}`;
            } else if (acquired && !acquired.ok) {
              status = "BLOCKED";
              step.status = status;
              step.blockedReason = `${acquired.reason} Grupo bloqueado; la petición no se envió.`;
            } else if (!(await this.recordDispatch(original))) {
              status = "BLOCKED";
              step.status = status;
              step.blockedReason =
                "Journal no persistido: la petición no se envió y el lote queda interrumpido.";
              halted = true;
            } else {
              try {
                const mapped = this.requestMapper.map(
                  service.fields,
                  effectiveRow,
                  context.snapshot(),
                );
                const input: Record<string, unknown> = {
                  headers:
                    acquired?.ok
                      ? {
                          ...mapped.headers,
                          Authorization: `Bearer ${acquired.bearer}`,
                        }
                      : mapped.headers,
                  body: mapped.body,
                  query: mapped.query,
                  path: mapped.path,
                };
                executed = true;
                const raw = await engine.execute(
                  step.rowId,
                  step.operationId,
                  input,
                );
                const { outputs: produced, ...publicResult } = raw;
                step.result = this.withRunEvidence(
                  publicResult,
                  plan.runId,
                  step.id,
                );
                if (this.regression?.comparisonPolicy) {
                  step.comparisonEvidence = normalizeResponse(
                    this.regression.comparisonPolicy,
                    original.operationId,
                    this.regression.variantKind ?? "POSITIVE",
                    {
                      ...(produced ?? {}),
                      status: publicResult.status,
                      httpStatus: publicResult.httpStatus,
                    },
                  );
                }
                status = publicResult.status;
                if (
                  original.assertionPolicyId &&
                  this.regression &&
                  status !== "UNKNOWN" &&
                  status !== "ERROR"
                ) {
                  const policy = this.regression.policyById.get(original.assertionPolicyId);
                  if (!policy) {
                    throw new Error(`Política de aserciones ausente: ${original.assertionPolicyId}`);
                  }
                  const evaluation = evaluateAssertions({
                    policy,
                    catalog: this.regression.catalog,
                    observed: publicResult.assertions.map((item) => ({
                      name: item.name,
                      passed: item.passed,
                    })),
                    stepId: original.id,
                    variantId: original.variantId ?? "",
                  });
                  step.evaluation = evaluation;
                  status = evaluation.aggregate;
                  step.result = { ...step.result, status };
                }
                if (status === "PASSED") {
                  const checked = this.checkOutputs(original, effectiveRow, produced);
                  if (original.expectations?.length) {
                    step.relationshipChecks = original.expectations.map(
                      (expectation) => ({
                        relationId: `${step.id}:${expectation.outputName}->${expectation.equalsField}`,
                        outcome: checked.ok ? "PASSED" : "FAILED",
                      }),
                    );
                  }
                  if (checked.ok) {
                    outputsByStep.set(step.id, checked.values);
                    generated.push(
                      ...generatedFrom(original, effectiveRow, produced ?? {}),
                    );
                  } else {
                    status = "FAILED";
                    step.result = { ...step.result, status, error: checked.reason };
                  }
                }
                if (
                  original.effect === "WRITE" &&
                  signal?.aborted &&
                  status !== "PASSED" &&
                  status !== "FAILED"
                ) {
                  status = "UNKNOWN";
                  step.result = {
                    ...step.result,
                    status,
                    error: "Cancelado con petición en vuelo; efecto incierto.",
                  };
                }
                step.status = status;
                if (status === "PASSED") {
                  context.set(`${step.operationId}:complete`, true);
                }
              } catch (error) {
                const write = original.effect === "WRITE";
                status = write ? "UNKNOWN" : "ERROR";
                step.status = status;
                step.result = {
                  rowId: step.rowId,
                  operationId: step.operationId,
                  status,
                  durationMs: 0,
                  assertions: [],
                  error: write
                    ? "Resultado incierto tras error de ejecución; no se reintenta."
                    : error instanceof Error
                      ? error.message
                      : "Error de ejecución.",
                };
              }
            }
          }
        }
      }

      step.operationalEffect = operationalEffectOf(
        status,
        step.result?.httpStatus,
      );
      if (this.journal) {
        try {
          await this.journal.settle(step.id, status, {
            executed,
            ...(step.result?.httpStatus !== undefined
              ? { httpStatus: step.result.httpStatus }
              : {}),
          });
        } catch {
          halted = true;
        }
      }
      states.set(step.id, status);
      steps.push(step);
      onEvent({
        type: "progress",
        runId: plan.runId,
        completed: index + 1,
        total: plan.steps.length,
        step,
      });
    }

    const finishedAt = new Date();
    const statusCounts = Object.fromEntries(
      resultStatuses.map((status) => [
        status,
        steps.filter((step) => step.status === status).length,
      ]),
    ) as Record<ResultStatus, number>;
    const runStatus = wasCancelled
      ? "CANCELLED"
      : halted
        ? "INTERRUPTED"
        : "COMPLETED";
    if (this.journal) {
      try {
        await this.journal.finish(runStatus);
      } catch {
        // El documento queda RUNNING y la recuperación lo marcará como interrumpido.
      }
    }
    const result: RunResult = {
      runId: plan.runId,
      mode: "DEMO",
      runStatus,
      generatedData: generated,
      ...(executionVersion ? { executionVersion } : {}),
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      steps,
      statusCounts,
    };
    if (!wasCancelled) onEvent({ type: "finished", result });
    return result;
  }

  private acquire(
    auth: AuthSessionManager,
  ): { ok: true; bearer: string } | { ok: false; reason: string } {
    try {
      return { ok: true, bearer: auth.current() };
    } catch (error) {
      return {
        ok: false,
        reason:
          error instanceof Error
            ? `Autenticación no disponible: ${error.message}`
            : "Autenticación no disponible.",
      };
    }
  }

  /** Persiste la intención de mutar antes del envío. Falso impide el envío. */
  private async recordDispatch(step: ExecutionStep): Promise<boolean> {
    if (step.effect !== "WRITE" || !this.journal) return true;
    try {
      await this.journal.dispatch(step.id);
      return true;
    } catch {
      return false;
    }
  }

  private withRunEvidence(
    result: OperationResult,
    runId: string,
    stepId: string,
  ): OperationResult {
    if (!result.evidence) return result;
    return {
      ...result,
      evidence: { ...result.evidence, runId, stepId },
    };
  }

  private resolveBinding(binding: InputBinding, scope: ResolutionScope): Outcome {
    const source = this.readProducedOutput(
      binding.producerStepId,
      binding.outputName,
      scope,
    );
    if (!source.ok || !binding.select) return source;
    return this.selectKey(source.value, this.resolveSelector(binding.select, scope));
  }

  private resolveSelector(
    select: OutputSelector,
    scope: ResolutionScope,
  ): { keyType: OutputSelector["keyType"]; keyValue: string } | Outcome {
    if (select.keyValue !== undefined) {
      return { keyType: select.keyType, keyValue: select.keyValue };
    }
    const from = select.keyValueFrom;
    if (!from) return { ok: false, reason: "Selector de llave incompleto." };
    const value = this.readProducedOutput(
      from.producerStepId,
      from.outputName,
      scope,
    );
    if (!value.ok) return value;
    return { keyType: select.keyType, keyValue: String(value.value) };
  }

  /** Lee una salida solo si el productor es del mismo comercio, PASSED y validado. */
  private readProducedOutput(
    producer: string,
    outputName: string,
    scope: ResolutionScope,
  ): Outcome {
    const producerKey = scope.contextKeyById.get(producer);
    if (producerKey === undefined) {
      return { ok: false, reason: `Productor inexistente: ${producer}.` };
    }
    if (producerKey !== scope.contextKey) {
      return {
        ok: false,
        reason: `Referencia cruzada entre comercios bloqueada (${outputName}).`,
      };
    }
    if (scope.states.get(producer) !== "PASSED") {
      return {
        ok: false,
        reason: `Productor no completado: ${producer} (${scope.states.get(producer) ?? "sin estado"}).`,
      };
    }
    const produced = scope.outputsByStep.get(producer);
    if (!produced) {
      return { ok: false, reason: `Salida no disponible de ${producer}.` };
    }
    const value = produced[outputName];
    if (value === undefined || value === null || value === "") {
      return { ok: false, reason: `Salida ausente: ${outputName} de ${producer}.` };
    }
    return { ok: true, value };
  }

  private selectKey(
    value: unknown,
    select: { keyType: OutputSelector["keyType"]; keyValue: string } | Outcome,
  ): Outcome {
    if ("ok" in select) return select;
    if (!Array.isArray(value)) {
      return { ok: false, reason: "Salida de llaves no válida." };
    }
    const matches = value.filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === "object" &&
        entry !== null &&
        (entry as Record<string, unknown>).KeyType === select.keyType &&
        (entry as Record<string, unknown>).KeyId === select.keyValue,
    );
    const eligible = matches.filter((entry) =>
      ELIGIBLE_KEY_STATUSES.includes(String(entry.KeyStatus)),
    );
    if (eligible.length !== 1) {
      return {
        ok: false,
        reason: `Llave no elegible (${select.keyType}): ${eligible.length} coincidencias válidas.`,
      };
    }
    return { ok: true, value: String(eligible[0].KeyId) };
  }

  private checkOutputs(
    step: ExecutionStep,
    row: ExecutionRow,
    produced: Record<string, unknown> | undefined,
  ): { ok: true; values: Record<string, unknown> } | { ok: false; reason: string } {
    const values: Record<string, unknown> = {};
    for (const name of step.requiredOutputs ?? []) {
      const value = produced?.[name];
      if (value === undefined || value === null || value === "") {
        return {
          ok: false,
          reason: `Salida requerida ausente o inválida: ${name}.`,
        };
      }
      values[name] = value;
    }
    for (const expectation of step.expectations ?? []) {
      if (
        String(values[expectation.outputName]) !==
        String(row[expectation.equalsField])
      ) {
        return {
          ok: false,
          reason: "La salida no coincide con el identificador solicitado.",
        };
      }
    }
    return { ok: true, values };
  }
}
