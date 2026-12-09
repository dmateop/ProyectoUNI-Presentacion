import { z } from "zod";
import type { ExecutionPlan, ResultStatus } from "../domain/models";

export const JournalRunStatusSchema = z.enum([
  "RUNNING",
  "COMPLETED",
  "CANCELLED",
  "INTERRUPTED",
]);
export type JournalRunStatus = z.infer<typeof JournalRunStatusSchema>;

export const JournalStepSchema = z.object({
  stepId: z.string().min(1).max(200),
  operationId: z.string().min(1).max(80),
  commerceRef: z.string().max(40).optional(),
  effect: z.enum(["READ", "WRITE"]),
  state: z.enum([
    "PENDING",
    "DISPATCHED",
    "CONCLUDED",
    "NOT_DISPATCHED",
    "UNCERTAIN",
  ]),
  resultStatus: z
    .enum([
      "PASSED",
      "FAILED",
      "ERROR",
      "BLOCKED",
      "SKIPPED",
      "UNVERIFIED",
      "UNKNOWN",
    ])
    .optional(),
  httpStatus: z.number().int().optional(),
  updatedAt: z.string(),
});

/** Journal sin cuerpos, salidas, tokens ni identificadores generados. */
export const JournalDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  runId: z.string().uuid(),
  flowId: z.string().min(1).max(60),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  engine: z.enum(["MOCK", "LOOPBACK"]),
  status: JournalRunStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  steps: z.array(JournalStepSchema).max(1000),
});

export type JournalDocument = z.infer<typeof JournalDocumentSchema>;
export type JournalStep = z.infer<typeof JournalStepSchema>;

/** Puerto de persistencia. La implementación de ficheros vive en infraestructura. */
export interface RunJournalStore {
  read(runId: string): Promise<JournalDocument | undefined>;
  write(document: JournalDocument): Promise<void>;
  list(): Promise<JournalDocument[]>;
}

export interface JournalSummary {
  runId: string;
  flowId: string;
  status: JournalRunStatus;
  updatedAt: string;
  uncertainSteps: number;
  notDispatchedSteps: number;
  concluded: number;
}

export function summarize(document: JournalDocument): JournalSummary {
  return {
    runId: document.runId,
    flowId: document.flowId,
    status: document.status,
    updatedAt: document.updatedAt,
    uncertainSteps: document.steps.filter((step) => step.state === "UNCERTAIN").length,
    notDispatchedSteps: document.steps.filter(
      (step) => step.state === "NOT_DISPATCHED",
    ).length,
    concluded: document.steps.filter((step) => step.state === "CONCLUDED").length,
  };
}

export interface RunJournalMeta {
  runId: string;
  flowId: string;
  digest: string;
  engine: "MOCK" | "LOOPBACK";
}

/**
 * Registro durable por run. Orden de uso: start → dispatch (antes de cada mutación)
 * → settle (tras cada paso) → finish. Si cualquier escritura falla, el llamante
 * no debe enviar nuevas peticiones.
 */
export class RunJournal {
  private document?: JournalDocument;

  constructor(
    private readonly store: RunJournalStore,
    private readonly meta: RunJournalMeta,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async start(plan: ExecutionPlan): Promise<void> {
    if (await this.store.read(this.meta.runId)) {
      throw new Error("Ya existe un journal para este run.");
    }
    const stamp = this.now();
    this.document = {
      schemaVersion: 1,
      runId: this.meta.runId,
      flowId: this.meta.flowId,
      digest: this.meta.digest,
      engine: this.meta.engine,
      status: "RUNNING",
      createdAt: stamp,
      updatedAt: stamp,
      steps: plan.steps.map((step) => ({
        stepId: step.id,
        operationId: step.operationId,
        ...(step.commerceRef ? { commerceRef: step.commerceRef } : {}),
        effect: step.effect ?? "READ",
        state: "PENDING",
        updatedAt: stamp,
      })),
    };
    await this.persist();
  }

  /** Debe completarse antes de enviar cualquier mutación. */
  async dispatch(stepId: string): Promise<void> {
    const step = this.stepOf(stepId);
    if (step.effect !== "WRITE") {
      throw new Error("Solo las mutaciones se registran antes del envío.");
    }
    step.state = "DISPATCHED";
    step.updatedAt = this.now();
    await this.persist();
  }

  /** Registra el resultado final de un paso. `executed` indica si el motor llegó a invocarse. */
  async settle(
    stepId: string,
    status: ResultStatus,
    options: { executed: boolean; httpStatus?: number },
  ): Promise<void> {
    const step = this.stepOf(stepId);
    step.state = options.executed ? "CONCLUDED" : "NOT_DISPATCHED";
    step.resultStatus = status;
    if (options.httpStatus !== undefined) step.httpStatus = options.httpStatus;
    step.updatedAt = this.now();
    await this.persist();
  }

  async finish(status: Exclude<JournalRunStatus, "RUNNING">): Promise<void> {
    if (!this.document) throw new Error("El journal no se ha iniciado.");
    for (const step of this.document.steps) {
      if (step.state === "PENDING") step.state = "NOT_DISPATCHED";
    }
    this.document.status = status;
    this.document.updatedAt = this.now();
    await this.persist();
  }

  private stepOf(stepId: string): JournalStep {
    const step = this.document?.steps.find((item) => item.stepId === stepId);
    if (!step) throw new Error("Paso ausente en el journal.");
    return step;
  }

  private async persist(): Promise<void> {
    if (!this.document) throw new Error("El journal no se ha iniciado.");
    await this.store.write(JournalDocumentSchema.parse(this.document));
  }
}

/**
 * Recuperación al reabrir: los runs no terminales pasan a INTERRUPTED; los pasos
 * despachados sin resultado quedan UNCERTAIN y no se reenvían. No ejecuta nada.
 */
export async function recoverInterruptedJournals(
  store: RunJournalStore,
  now: () => string = () => new Date().toISOString(),
): Promise<JournalSummary[]> {
  const recovered: JournalSummary[] = [];
  for (const document of await store.list()) {
    if (document.status !== "RUNNING") continue;
    const stamp = now();
    const next: JournalDocument = {
      ...document,
      status: "INTERRUPTED",
      updatedAt: stamp,
      steps: document.steps.map((step) => {
        if (step.state === "DISPATCHED") {
          return { ...step, state: "UNCERTAIN" as const, updatedAt: stamp };
        }
        if (step.state === "PENDING") {
          return { ...step, state: "NOT_DISPATCHED" as const, updatedAt: stamp };
        }
        return step;
      }),
    };
    await store.write(JournalDocumentSchema.parse(next));
    recovered.push(summarize(next));
  }
  return recovered;
}
