const path = require("node:path");
const { app, BrowserWindow } = require("electron");

const root = path.resolve(__dirname, "..");
const profile = path.join(root, "out", "phase2-smoke-profile");
const resources = path.join(
  root,
  "out",
  "commerce-regression-qa-tool-win32-x64",
  "resources",
);
process.env.LOCALAPPDATA = profile;
app.setPath("userData", profile);
app.setAppPath(path.join(resources, "app.asar"));
// Exercise the packaged paths with the development Electron test harness.
Object.defineProperty(app, "isPackaged", { value: true });
Object.defineProperty(process, "resourcesPath", { value: resources });
const deadline = setTimeout(() => {
  console.error("Smoke Electron: timeout de arranque/worker.");
  app.exit(1);
}, 60_000);

app.on("browser-window-created", (_event, window) => {
  window.webContents.once("did-finish-load", async () => {
    try {
      const result = await window.webContents.executeJavaScript(`(async () => {
        const api = window.desktopApi;
        const bootstrap = await api.getBootstrap();
        if (bootstrap.resourceErrors.length) throw new Error("Recursos inválidos en smoke.");
        for (let attempt = 0; attempt < 100 && document.querySelectorAll("#service-select option").length !== 15; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (document.querySelectorAll("#service-select option").length !== 15) throw new Error("Inventario no visible.");
        if (!document.querySelector('#grid .ag-row [col-id="companyId"]') ||
            !document.querySelector('#grid .ag-row [col-id="commerceName"]')) throw new Error("Editor tabular no renderizado.");
        const select = document.querySelector("#service-select");
        select.value = "registerBranch";
        select.dispatchEvent(new Event("change"));
        for (let attempt = 0; attempt < 100 && !document.querySelector('#grid .ag-row [col-id="branchName"]'); attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (!document.querySelector('#grid .ag-row [col-id="branchName"]')) throw new Error("Cambio de editor no aplicado.");
        select.value = "registerCommerce";
        select.dispatchEvent(new Event("change"));
        for (let attempt = 0; attempt < 100 && !document.querySelector('#grid .ag-row [col-id="commerceName"]'); attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (!document.querySelector('#grid .ag-row [col-id="commerceName"]')) throw new Error("Filas de comercio no conservadas.");
        const rows = await api.loadRows("registerCommerce");
        if (rows.length !== 2) throw new Error("Plantilla no cargada.");
        await api.saveRows(rows, "registerCommerce");
        const prepared = await api.prepareRun(rows.map(row => row.id), "registerCommerce");
        if (!prepared.plan.valid || prepared.previews.length !== 2) throw new Error("Plan/preview inválido.");
        const result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { unsubscribe(); reject(new Error("Timeout Newman worker")); }, 30000);
          const unsubscribe = api.onRunEvent(event => {
            if (event.type === "finished" && event.result.runId === prepared.plan.runId) {
              clearTimeout(timer); unsubscribe(); resolve(event.result);
            } else if (event.type === "error") {
              clearTimeout(timer); unsubscribe(); reject(new Error(event.message));
            }
          });
          api.executeDemo(prepared.plan.runId, "LOOPBACK").catch(error => { clearTimeout(timer); unsubscribe(); reject(error); });
        });
        if (result.executionSource !== "LOOPBACK" || result.steps.length !== 2 ||
            result.steps.some(step => step.status !== "PASSED")) throw new Error("Resultado Newman no verificado.");
        const branch = await api.loadRows("registerBranch");
        if (branch[0].id === rows[0].id) throw new Error("Datos mezclados entre servicios.");
        const flowPrepared = await api.prepareFlow("FLOW-COMMERCE-COMPONENTS", bootstrap.flowWorkspaceExample);
        if (!flowPrepared.valid) throw new Error("Plan de flujo de ejemplo inválido.");
        const flowResult = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { unsubscribe(); reject(new Error("Timeout flujo integrado")); }, 60000);
          const unsubscribe = api.onRunEvent(event => {
            if (event.type === "finished" && event.result.runId === flowPrepared.runId) {
              clearTimeout(timer); unsubscribe(); resolve(event.result);
            } else if (event.type === "error" && event.runId === flowPrepared.runId) {
              clearTimeout(timer); unsubscribe(); reject(new Error(event.message));
            }
          });
          api.runFlow(flowPrepared.runId, flowPrepared.digest, "LOOPBACK").catch(error => { clearTimeout(timer); unsubscribe(); reject(error); });
        });
        if (flowResult.runStatus !== "COMPLETED" || flowResult.steps.some(step => step.status !== "PASSED")) throw new Error("Flujo integrado no verificado.");
        const journal = await api.listFlowJournal();
        if (!journal.some(entry => entry.runId === flowPrepared.runId && entry.status === "COMPLETED")) throw new Error("Journal sin run completado.");
        const regressionProfiles = await api.listRegressionProfiles();
        const commerceProfile = regressionProfiles.find(profile => profile.profileId === "REG-COMMERCE");
        if (!commerceProfile || commerceProfile.status !== "EXECUTABLE") throw new Error("Perfil de regresión no disponible.");
        const regressionTab = document.querySelector('[data-view="regression-auto"]');
        if (!regressionTab || !document.querySelector("#view-regression-auto")) throw new Error("Pestaña de regresión no renderizada.");
        regressionTab.click();
        for (let attempt = 0; attempt < 100 && document.querySelectorAll("#reg-profile option").length !== regressionProfiles.length; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (document.querySelectorAll("#reg-profile option").length !== regressionProfiles.length) throw new Error("Perfiles de regresión no visibles.");
        const regressionWorkspace = {
          ...bootstrap.flowWorkspaceExample,
          branches: [],
          keys: [],
          qrs: [],
          terminals: [],
        };
        const regressionPrepared = await api.runRegression("REG-COMMERCE", regressionWorkspace, "MOCK");
        if (!regressionPrepared.valid || !regressionPrepared.runId) throw new Error("Plan de regresión inválido.");
        let doubleStartRejected = false;
        try {
          await api.runRegression("REG-COMMERCE", regressionWorkspace, "MOCK");
        } catch {
          doubleStartRejected = true;
        }
        if (!doubleStartRejected) throw new Error("El doble inicio de regresión no fue rechazado.");
        const regressionResult = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { unsubscribe(); reject(new Error("Timeout regresión worker")); }, 60000);
          const unsubscribe = api.onRunEvent(event => {
            if (event.type === "finished" && event.result.runId === regressionPrepared.runId) {
              clearTimeout(timer); unsubscribe(); resolve(event.result);
            } else if (event.type === "error" && event.runId === regressionPrepared.runId) {
              clearTimeout(timer); unsubscribe(); reject(new Error(event.message));
            }
          });
        });
        if (regressionResult.runStatus !== "COMPLETED" ||
            regressionResult.steps.some(step => step.status !== "PASSED" || !step.evaluation)) {
          throw new Error("Regresión no verificada.");
        }
        const history = await api.listRegressionHistory();
        if (!history.some(entry => entry.runId === regressionPrepared.runId &&
            entry.coverage.approvedOfPlanned.denominator === regressionResult.steps.length)) {
          throw new Error("Histórico de regresión no persistido.");
        }
        document.querySelector("#reg-refresh-history").click();
        for (let attempt = 0; attempt < 100 && document.querySelectorAll("#reg-history-select option").length === 0; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (document.querySelectorAll("#reg-history-select option").length === 0) throw new Error("Histórico no visible.");
        const baseline = await api.approveRegressionBaseline(
          regressionPrepared.runId,
          "smoke-" + Date.now(),
          "Validación sintética del smoke de escritorio",
        );
        const baselineList = await api.listRegressionBaselines();
        if (!baselineList.some(item => item.baselineId === baseline.baselineId && item.status === "VALID")) {
          throw new Error("Línea base no persistida.");
        }
        const comparison = await api.compareRegressionRun(regressionPrepared.runId, baseline.baselineId);
        if (comparison.status !== "UNCHANGED" || comparison.findings.length !== 0) {
          throw new Error("Comparación de regresión no verificada.");
        }
        return {
          operations: bootstrap.inventory.services.length,
          steps: result.steps.length,
          engine: result.executionSource,
          flow: { steps: flowResult.steps.length, runStatus: flowResult.runStatus, engine: flowResult.executionSource },
          regression: { steps: regressionResult.steps.length, status: comparison.status },
        };
      })()`);
      console.log(
        "Smoke Electron GUI/IPC/utilityProcess:",
        JSON.stringify(result),
      );
      clearTimeout(deadline);
      BrowserWindow.getAllWindows().forEach((current) => current.close());
      app.exit(0);
    } catch (error) {
      console.error("Smoke Electron falló:", error.message);
      clearTimeout(deadline);
      app.exit(1);
    }
  });
});

require(path.join(app.getAppPath(), ".webpack", "main", "index.js"));
