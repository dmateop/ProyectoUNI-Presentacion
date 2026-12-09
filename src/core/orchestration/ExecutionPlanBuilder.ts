import { randomUUID } from "node:crypto";
import type {
  ExecutionPlan,
  ExecutionRow,
  ExecutionStep,
  InputBinding,
  ServiceDefinition,
  ValidationIssue,
} from "../domain/models";
import {
  CAMERA_COMPONENTS,
  type FlowTemplate,
  type WorkflowWorkspace,
} from "../domain/workflow";
import { DataValidator } from "../validation/DataValidator";
import { DependencyResolver } from "./DependencyResolver";

export interface WorkflowPlanResult {
  plan: ExecutionPlan;
  rows: ExecutionRow[];
}

interface PlannedStep {
  step: ExecutionStep;
  row: ExecutionRow;
}

export class ExecutionPlanBuilder {
  constructor(
    private readonly validator: DataValidator,
    private readonly dependencies: DependencyResolver,
  ) {}

  build(
    rows: readonly ExecutionRow[],
    selectedRowIds: readonly string[],
    operationIds: readonly string[],
    services: readonly ServiceDefinition[],
  ): ExecutionPlan {
    const selected = rows.filter((row) => selectedRowIds.includes(row.id));
    if (selected.length !== new Set(selectedRowIds).size) {
      throw new Error("La selección incluye registros inexistentes.");
    }
    if (selected.length === 0) {
      throw new Error("Selecciona al menos un registro.");
    }
    if (operationIds.length === 0) {
      throw new Error("Selecciona al menos una operación.");
    }

    const orderedServices = this.dependencies.resolve(operationIds, services);
    const issues = this.validator.validatePlan(selected, orderedServices);
    const steps: ExecutionStep[] = [];

    for (const row of selected) {
      for (const service of orderedServices) {
        steps.push({
          id: `${row.id}:${service.id}`,
          rowId: row.id,
          operationId: service.id,
          prerequisites: service.dependencies.map(
            (dependency) => `${row.id}:${dependency}`,
          ),
          status: "PENDING",
        });
      }
    }

    return {
      runId: randomUUID(),
      selectedRowIds: selected.map((row) => row.id),
      steps,
      valid: issues.length === 0,
      issues,
    };
  }

  /**
   * Construye un DAG de invocaciones desde el espacio de trabajo relacionado y
   * una plantilla de flujo. No envía peticiones ni modifica el workspace.
   * Cada paso tiene su propia fila de entrada (rowId = stepId).
   */
  buildWorkflow(
    workspace: WorkflowWorkspace,
    flow: FlowTemplate,
    services: readonly ServiceDefinition[],
    runId: string = randomUUID(),
  ): WorkflowPlanResult {
    const issues: ValidationIssue[] = [];
    const warnings: string[] = [];
    const report = (rowId: string, message: string, field?: string) =>
      issues.push({ rowId, message, ...(field ? { field } : {}) });
    const serviceById = new Map(services.map((item) => [item.id, item]));
    const commerceByRef = new Map(
      workspace.commerces.map((item) => [item.ref, item]),
    );
    const keyByRef = new Map(workspace.keys.map((item) => [item.ref, item]));

    const selectedCommerces = workspace.commerces.filter((item) => item.selected);
    const selectedBranches = workspace.branches.filter((item) => item.selected);
    const selectedKeys = workspace.keys.filter((item) => item.selected);
    const selectedQrs = workspace.qrs.filter((item) => item.selected);

    if (
      selectedCommerces.length +
        selectedBranches.length +
        selectedKeys.length +
        selectedQrs.length ===
      0
    ) {
      report("workspace", "Selecciona al menos un componente.");
    }
    for (const terminal of workspace.terminals.filter((item) => item.selected)) {
      report(
        terminal.ref,
        "Terminales: pendientes de contrato habilitado; no se planifican.",
      );
    }
    for (const key of selectedKeys.filter((item) => item.mode === "REGISTER_NEW")) {
      report(
        key.ref,
        "Registro de nuevas llaves (Key Manager) pendiente: sin contrato habilitado.",
      );
    }

    for (const commerce of selectedCommerces) {
      if (!flow.commerceOrigins.includes(commerce.origin)) {
        report(
          commerce.ref,
          `El flujo ${flow.id} no admite comercios ${commerce.origin}.`,
        );
      }
    }
    const allows = (component: FlowTemplate["components"][number]) =>
      flow.components.includes(component);
    if (selectedBranches.length && !allows("branches")) {
      report("workspace", `El flujo ${flow.id} no incluye sucursales.`);
    }
    if (selectedKeys.length && !allows("keys")) {
      report("workspace", `El flujo ${flow.id} no incluye llaves.`);
    }
    if (selectedQrs.length && !allows("qrs")) {
      report("workspace", `El flujo ${flow.id} no incluye QR.`);
    }

    for (const branch of selectedBranches) {
      const parent = commerceByRef.get(branch.commerceRef);
      if (!parent) {
        report(branch.ref, "Comercio padre inexistente.");
      } else if (!parent.selected) {
        report(
          branch.ref,
          `Requiere seleccionar el comercio padre ${parent.ref} o referenciar un comercio existente.`,
        );
      } else {
        this.checkCamera(branch.ref, parent.fields.camera, branch.fields.camera, report);
      }
    }
    for (const key of selectedKeys) {
      const parent = commerceByRef.get(key.commerceRef);
      if (!parent) {
        report(key.ref, "Comercio padre inexistente.");
      } else if (!parent.selected) {
        report(
          key.ref,
          `Requiere seleccionar el comercio ${parent.ref} o referenciar uno existente.`,
        );
      }
      if (key.mode === "REGISTER_NEW") continue;
      if (key.keyValue === "" && key.keyType !== "MERCHANTID") {
        report(key.ref, "Valor de búsqueda requerido para este tipo de llave.");
      }
      if (parent?.origin === "NEW" && key.keyValue !== "") {
        report(
          key.ref,
          "En comercio nuevo solo se verifica MERCHANTID derivado del registro; deje el valor vacío.",
        );
      }
    }
    for (const qr of selectedQrs) {
      const parent = commerceByRef.get(qr.commerceRef);
      const key = keyByRef.get(qr.keyRef);
      if (!parent) {
        report(qr.ref, "Comercio padre inexistente.");
      } else if (!parent.selected) {
        report(
          qr.ref,
          `Requiere seleccionar el comercio ${parent.ref} o referenciar uno existente.`,
        );
      }
      if (!key) {
        report(qr.ref, `Llave inexistente: ${qr.keyRef}.`);
      } else if (key.commerceRef !== qr.commerceRef) {
        report(qr.ref, "Referencia cruzada: la llave pertenece a otro comercio.");
      } else if (!key.selected) {
        report(
          qr.ref,
          `La llave ${key.ref} debe seleccionarse para generar este QR.`,
        );
      }
      if (parent) {
        this.checkCamera(qr.ref, parent.fields.camera, qr.fields.camera, report);
      }
    }

    const planned: PlannedStep[] = [];
    const merchantStepOf = new Map<string, string>();
    const keyStepOf = new Map<string, string>();

    const addStep = (input: {
      id: string;
      operationId: string;
      ownerRef: string;
      commerceRef: string;
      effect: "READ" | "WRITE";
      prerequisites: string[];
      bindings: InputBinding[];
      fields: Record<string, string | number | boolean>;
      expectations?: { outputName: string; equalsField: string }[];
    }): void => {
      const service = serviceById.get(input.operationId);
      if (!service) {
        report(input.ownerRef, `Operación no habilitada: ${input.operationId}.`);
        return;
      }
      const declared = new Set(
        service.fields.flatMap((field) => [field.field, ...(field.aliases ?? [])]),
      );
      const row: ExecutionRow = { id: input.id };
      for (const [key, value] of Object.entries(input.fields)) {
        if (declared.has(key)) {
          row[key] = value;
        } else {
          warnings.push(
            `${input.ownerRef}: campo ${key} no aplica a ${input.operationId} y se omite.`,
          );
        }
      }
      const pending = input.bindings.map((binding) => binding.fieldId);
      for (const issue of this.validator.validateRow(row, service)) {
        const boundAndMissing =
          issue.field !== undefined &&
          pending.includes(issue.field) &&
          issue.message.endsWith("es obligatorio.");
        if (!boundAndMissing) {
          report(input.ownerRef, issue.message, issue.field);
        }
      }
      planned.push({
        row,
        step: {
          id: input.id,
          rowId: input.id,
          operationId: input.operationId,
          prerequisites: [...new Set(input.prerequisites)],
          status: "PENDING",
          commerceRef: input.commerceRef,
          effect: input.effect,
          bindings: input.bindings,
          requiredOutputs: [],
          ...(input.expectations ? { expectations: input.expectations } : {}),
        },
      });
    };

    for (const commerce of selectedCommerces) {
      if (!flow.commerceOrigins.includes(commerce.origin)) continue;
      const keysNeeded =
        selectedKeys.some(
          (key) => key.selected && key.commerceRef === commerce.ref,
        ) ||
        selectedQrs.some((qr) => qr.selected && qr.commerceRef === commerce.ref);
      const verifyId = `${commerce.ref}:verificationCommerce`;
      if (commerce.origin === "NEW") {
        const id = `${commerce.ref}:registerCommerce`;
        addStep({
          id,
          operationId: "registerCommerce",
          ownerRef: commerce.ref,
          commerceRef: commerce.ref,
          effect: "WRITE",
          prerequisites: [],
          bindings: [],
          fields: commerce.fields,
        });
        merchantStepOf.set(commerce.ref, id);
        if (keysNeeded) {
          addStep({
            id: verifyId,
            operationId: "verificationCommerce",
            ownerRef: commerce.ref,
            commerceRef: commerce.ref,
            effect: "READ",
            prerequisites: [id],
            bindings: [
              {
                fieldId: "merchantId",
                source: "output",
                producerStepId: id,
                outputName: "merchantId",
              },
            ],
            fields: { companyId: commerce.fields.companyId ?? "" },
          });
          keyStepOf.set(commerce.ref, verifyId);
        }
      } else {
        addStep({
          id: verifyId,
          operationId: "verificationCommerce",
          ownerRef: commerce.ref,
          commerceRef: commerce.ref,
          effect: "READ",
          prerequisites: [],
          bindings: [],
          fields: {
            companyId: commerce.fields.companyId ?? "",
            merchantId: commerce.merchantId ?? "",
          },
          expectations: [{ outputName: "merchantId", equalsField: "merchantId" }],
        });
        merchantStepOf.set(commerce.ref, verifyId);
        keyStepOf.set(commerce.ref, verifyId);
      }
    }

    for (const branch of selectedBranches) {
      const producer = merchantStepOf.get(branch.commerceRef);
      if (!producer || !commerceByRef.get(branch.commerceRef)?.selected) continue;
      addStep({
        id: `${branch.ref}:registerBranch`,
        operationId: "registerBranch",
        ownerRef: branch.ref,
        commerceRef: branch.commerceRef,
        effect: "WRITE",
        prerequisites: [producer],
        bindings: [
          {
            fieldId: "merchantId",
            source: "output",
            producerStepId: producer,
            outputName: "merchantId",
          },
        ],
        fields: branch.fields,
      });
    }

    for (const qr of selectedQrs) {
      const key = keyByRef.get(qr.keyRef);
      const merchant = merchantStepOf.get(qr.commerceRef);
      const verify = keyStepOf.get(qr.commerceRef);
      if (!key || !key.selected || key.commerceRef !== qr.commerceRef) continue;
      if (!merchant || !verify) continue;
      const id = `${qr.ref}:registerQR`;
      addStep({
        id,
        operationId: "registerQR",
        ownerRef: qr.ref,
        commerceRef: qr.commerceRef,
        effect: "WRITE",
        prerequisites: [merchant, verify],
        bindings: [
          {
            fieldId: "merchantId",
            source: "output",
            producerStepId: merchant,
            outputName: "merchantId",
          },
          {
            fieldId: "keyId",
            source: "output",
            producerStepId: verify,
            outputName: "keys",
            select:
              key.keyValue === ""
                ? {
                    keyType: key.keyType,
                    keyValueFrom: {
                      producerStepId: merchant,
                      outputName: "merchantId",
                    },
                  }
                : { keyType: key.keyType, keyValue: key.keyValue },
          },
        ],
        fields: qr.fields,
      });
      if (qr.queryAfterCreation) {
        addStep({
          id: `${qr.ref}:queryQR`,
          operationId: "queryQR",
          ownerRef: qr.ref,
          commerceRef: qr.commerceRef,
          effect: "READ",
          prerequisites: [id],
          bindings: [
            {
              fieldId: "securityCode",
              source: "output",
              producerStepId: id,
              outputName: "securityCode",
            },
          ],
          fields: { companyId: qr.fields.companyId ?? "" },
        });
      }
    }

    for (const { step } of planned) {
      for (const binding of step.bindings ?? []) {
        const producer = planned.find(
          (item) => item.step.id === binding.producerStepId,
        );
        if (producer) addRequiredOutput(producer.step, binding.outputName);
        const from = binding.select?.keyValueFrom;
        const derived = from
          ? planned.find((item) => item.step.id === from.producerStepId)
          : undefined;
        if (derived) addRequiredOutput(derived.step, from?.outputName ?? "");
      }
      for (const expectation of step.expectations ?? []) {
        addRequiredOutput(step, expectation.outputName);
      }
    }

    let ordered: PlannedStep[] = planned;
    try {
      const order = new DependencyResolver().topologicalOrder(
        planned.map(({ step }) => step),
      );
      const byId = new Map(planned.map((item) => [item.step.id, item]));
      ordered = order.map((id) => {
        const item = byId.get(id);
        if (!item) throw new Error(`Paso desconocido: ${id}`);
        return item;
      });
    } catch (error) {
      report(
        "workspace",
        error instanceof Error ? error.message : "Plan con dependencias inválidas.",
      );
    }

    return {
      plan: {
        runId,
        selectedRowIds: ordered.map((item) => item.row.id),
        steps: ordered.map((item) => item.step),
        valid: issues.length === 0,
        issues,
        flowId: flow.id,
        flowVersion: flow.version,
        environmentId: "DEMO",
        warnings,
      },
      rows: ordered.map((item) => item.row),
    };
  }

  private checkCamera(
    rowId: string,
    parentCamera: string | number | boolean | undefined,
    childCamera: string | number | boolean | undefined,
    report: (rowId: string, message: string, field?: string) => void,
  ): void {
    if (parentCamera === undefined || childCamera === undefined) return;
    const compatible = CAMERA_COMPONENTS[String(parentCamera)] ?? [];
    if (!compatible.includes(String(childCamera))) {
      report(
        rowId,
        `Cámara ${String(childCamera)} incompatible con el comercio (${String(parentCamera)}).`,
        "camera",
      );
    }
  }
}

function addRequiredOutput(step: ExecutionStep, outputName: string): void {
  const outputs = step.requiredOutputs ?? [];
  if (!outputs.includes(outputName)) outputs.push(outputName);
  step.requiredOutputs = outputs;
}
