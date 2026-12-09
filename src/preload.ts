import { contextBridge, ipcRenderer } from "electron";
import {
  ExecutionEventSchema,
  IpcChannels,
  type DesktopApi,
} from "./shared/contracts";

const api: DesktopApi = {
  getBootstrap: () => ipcRenderer.invoke(IpcChannels.bootstrap),
  loadRows: (operationId) =>
    ipcRenderer.invoke(IpcChannels.loadRows, { operationId }),
  saveRows: (rows, operationId) =>
    ipcRenderer.invoke(IpcChannels.saveRows, { rows, operationId }),
  importRows: (operationId) =>
    ipcRenderer.invoke(IpcChannels.importRows, { operationId }),
  exportJson: (operationId) =>
    ipcRenderer.invoke(IpcChannels.saveJson, { operationId }),
  exportExcel: (operationId) =>
    ipcRenderer.invoke(IpcChannels.exportExcel, { operationId }),
  loadLatestReport: () => ipcRenderer.invoke(IpcChannels.loadLatestReport),
  prepareRun: (selectedIds, operationId) =>
    ipcRenderer.invoke(IpcChannels.prepareRun, { selectedIds, operationId }),
  executeDemo: (runId, engine) =>
    ipcRenderer.invoke(IpcChannels.executeDemo, { runId, engine }),
  prepareFlow: (flowId, workspace) =>
    ipcRenderer.invoke(IpcChannels.prepareFlow, { flowId, workspace }),
  runFlow: (runId, digest, engine) =>
    ipcRenderer.invoke(IpcChannels.runFlow, { runId, digest, engine }),
  cancelRun: (runId) => ipcRenderer.invoke(IpcChannels.cancelRun, { runId }),
  listFlowJournal: () => ipcRenderer.invoke(IpcChannels.flowJournal),
  saveFlowWorkspace: (workspace) =>
    ipcRenderer.invoke(IpcChannels.saveFlowWorkspace, { workspace }),
  openFlowWorkspace: () => ipcRenderer.invoke(IpcChannels.openFlowWorkspace),
  listRegressionProfiles: () => ipcRenderer.invoke(IpcChannels.regressionProfiles),
  runRegression: (profileId, workspace, engine, variantId) =>
    ipcRenderer.invoke(IpcChannels.regressionRun, {
      profileId,
      workspace,
      engine,
      ...(variantId ? { variantId } : {}),
    }),
  prepareRegression: (profileId, workspace, variantId) =>
    ipcRenderer.invoke(IpcChannels.regressionPrepare, {
      profileId,
      workspace,
      ...(variantId ? { variantId } : {}),
    }),
  approveRegressionBaseline: (runId, label, reason) =>
    ipcRenderer.invoke(IpcChannels.regressionApprove, { runId, label, reason }),
  listRegressionBaselines: () => ipcRenderer.invoke(IpcChannels.regressionBaselines),
  compareRegressionRun: (runId, baselineId) =>
    ipcRenderer.invoke(IpcChannels.regressionCompare, { runId, baselineId }),
  listRegressionHistory: () => ipcRenderer.invoke(IpcChannels.regressionHistory),
  exportRegressionHistory: (runId) =>
    ipcRenderer.invoke(IpcChannels.regressionExport, { runId }),
  exportReport: () => ipcRenderer.invoke(IpcChannels.exportReport),
  reloadJson: () => ipcRenderer.invoke(IpcChannels.reloadJson),
  onRunEvent: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: unknown,
    ): void => {
      callback(ExecutionEventSchema.parse(payload));
    };
    ipcRenderer.on(IpcChannels.runEvent, listener);
    return () => ipcRenderer.removeListener(IpcChannels.runEvent, listener);
  },
};

contextBridge.exposeInMainWorld("desktopApi", api);
