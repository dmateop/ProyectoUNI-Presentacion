import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import {
  ExecutionRowSchema,
  type ExecutionRow,
  type RunResult,
  type FieldDefinition,
} from "../../core/domain/models";
import { safeKey } from "../../core/metadata/Rules";
import {
  ReportGenerator,
  type LocalReport,
} from "../../core/reporting/ReportGenerator";

export class LocalStorageManager {
  private readonly dataDirectory: string;
  private readonly reportDirectory: string;

  constructor(
    private readonly baseDirectory: string,
    private readonly templatePath: string,
  ) {
    this.dataDirectory = path.join(baseDirectory, "data");
    this.reportDirectory = path.join(baseDirectory, "reports");
  }

  async initialize(): Promise<void> {
    await Promise.all([
      mkdir(this.dataDirectory, { recursive: true }),
      mkdir(this.reportDirectory, { recursive: true }),
      mkdir(path.join(this.baseDirectory, "logs"), { recursive: true }),
    ]);
  }

  async loadRows(
    operationId?: string,
    initial: ExecutionRow[] = [],
  ): Promise<ExecutionRow[]> {
    await this.initialize();
    const target = this.rowsPath(operationId);
    try {
      return this.parseRows(await readFile(target, "utf8"));
    } catch (error) {
      if (!this.isMissingFile(error)) throw error;
      const defaults = operationId
        ? initial
        : this.parseRows(await readFile(this.templatePath, "utf8"));
      await this.saveRows(defaults, operationId);
      return defaults;
    }
  }

  async saveRows(
    rows: readonly ExecutionRow[],
    operationId?: string,
  ): Promise<void> {
    await this.initialize();
    const target = this.rowsPath(operationId);
    await writeFile(target, JSON.stringify(rows, null, 2), "utf8");
  }

  async importRows(
    filePath: string,
    fields?: readonly FieldDefinition[],
  ): Promise<ExecutionRow[]> {
    if ((await stat(filePath)).size > 5_000_000)
      throw new Error("El archivo supera el límite local de 5 MB.");
    const extension = path.extname(filePath).toLowerCase();
    const rows =
      extension === ".csv"
        ? this.parseCsv(await readFile(filePath, "utf8"))
        : extension === ".xlsx"
          ? await this.parseWorkbook(filePath)
          : extension === ".json"
            ? this.parseRows(await readFile(filePath, "utf8"))
            : (() => {
                throw new Error(
                  "Solo se permite importar archivos CSV, XLSX o JSON.",
                );
              })();
    if (rows.length > 500) throw new Error("La importación supera 500 filas.");
    if (new Set(rows.map((row) => row.id)).size !== rows.length)
      throw new Error("IDs de fila duplicados.");
    return fields ? this.normalizeRows(rows, fields) : rows;
  }

  normalizeRows(
    rows: readonly ExecutionRow[],
    fields: readonly FieldDefinition[],
  ): ExecutionRow[] {
    return rows.map((row) => {
      const normalized: ExecutionRow = { id: row.id || randomUUID() };
      for (const [key, value] of Object.entries(row)) {
        if (key === "id") continue;
        const field = fields.find(
          (candidate) =>
            candidate.field === key || candidate.aliases?.includes(key),
        );
        if (!field || !safeKey(key))
          throw new Error("Columna de importación no declarada.");
        if (Object.hasOwn(normalized, field.field))
          throw new Error(`${field.field}: columna duplicada por alias.`);
        if (
          ["generated", "dependent", "protected"].includes(field.source) ||
          field.sensitivity === "secret"
        ) {
          if (value !== "" && value !== null)
            throw new Error(`${field.field}: no admite valores importados.`);
          continue;
        }
        if (typeof value === "number" && field.dataType === "string") {
          throw new Error(
            `${field.field}: código numérico importado; corrija el origen como texto, no se pueden reconstruir ceros.`,
          );
        }
        if (
          field.dataType === "boolean" &&
          (value === "true" || value === "false")
        )
          normalized[field.field] = value === "true";
        else if (
          ["number", "integer"].includes(field.dataType) &&
          typeof value === "string" &&
          value !== "" &&
          Number.isFinite(Number(value))
        )
          normalized[field.field] = Number(value);
        else if (
          ["object", "array"].includes(field.dataType) &&
          typeof value === "string" &&
          value !== ""
        ) {
          try {
            normalized[field.field] = JSON.parse(value);
          } catch {
            throw new Error(`${field.field}: JSON estructurado inválido.`);
          }
        } else normalized[field.field] = value;
      }
      return ExecutionRowSchema.parse(normalized);
    });
  }

  private rowsPath(operationId?: string): string {
    if (operationId && !safeKey(operationId))
      throw new Error("Identificador de almacenamiento inválido.");
    return path.join(
      this.dataDirectory,
      operationId ? `rows-${operationId}.json` : "rows.json",
    );
  }

  async saveReport(report: LocalReport): Promise<void> {
    await this.initialize();
    const safeId = report.run.runId.replace(/[^a-zA-Z0-9-]/g, "");
    await writeFile(
      path.join(this.reportDirectory, `${safeId}.json`),
      JSON.stringify(report, null, 2),
      "utf8",
    );
    await writeFile(
      path.join(this.reportDirectory, `${safeId}.html`),
      this.renderHtml(report),
      "utf8",
    );
  }

  async loadLatestReport(): Promise<RunResult | null> {
    await this.initialize();
    const files = (await readdir(this.reportDirectory, { withFileTypes: true }))
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith(".json") &&
          !entry.name.startsWith("."),
      )
      .map((entry) => path.join(this.reportDirectory, entry.name));
    if (files.length === 0) return null;
    const withTimes = await Promise.all(
      files.map(async (filePath) => ({
        filePath,
        modified: (await stat(filePath)).mtimeMs,
      })),
    );
    const latest = withTimes.sort((a, b) => b.modified - a.modified)[0];
    if (!latest) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(latest.filePath, "utf8"));
    } catch {
      throw new Error("El reporte histórico más reciente está corrupto.");
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("run" in parsed) ||
      typeof parsed.run !== "object" ||
      parsed.run === null
    ) {
      throw new Error(
        "El reporte histórico más reciente tiene una forma inválida.",
      );
    }
    return parsed.run as RunResult;
  }

  async exportReport(report: LocalReport, filePath: string): Promise<void> {
    const contents = filePath.toLowerCase().endsWith(".html")
      ? this.renderHtml(report)
      : JSON.stringify(report, null, 2);
    await writeFile(filePath, contents, "utf8");
  }

  async exportRowsExcel(
    rows: readonly ExecutionRow[],
    filePath: string,
  ): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Resultados");
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    sheet.addRow(columns);
    for (const row of rows) {
      sheet.addRow(columns.map((key) => this.safeSpreadsheetValue(row[key])));
    }
    await workbook.xlsx.writeFile(filePath);
  }

  async exportRowsCsv(
    rows: readonly ExecutionRow[],
    filePath: string,
  ): Promise<void> {
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const safeRows = rows.map((row) =>
      Object.fromEntries(
        columns.map((key) => [key, this.safeSpreadsheetValue(row[key])]),
      ),
    );
    await writeFile(filePath, Papa.unparse(safeRows, { columns }), "utf8");
  }

  private parseRows(contents: string): ExecutionRow[] {
    const rows = ExecutionRowSchema.array()
      .max(500)
      .parse(JSON.parse(contents));
    if (new Set(rows.map((row) => row.id)).size !== rows.length)
      throw new Error("IDs de fila duplicados.");
    return rows;
  }

  private parseCsv(contents: string): ExecutionRow[] {
    const result = Papa.parse<Record<string, string>>(contents, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });
    if (result.errors.length > 0) {
      throw new Error(`CSV inválido: ${result.errors[0].message}`);
    }
    return result.data.map((row) => ({ id: randomUUID(), ...row }));
  }

  private async parseWorkbook(filePath: string): Promise<ExecutionRow[]> {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.worksheets[0];
    if (!sheet || sheet.rowCount < 1) {
      throw new Error("El archivo XLSX no contiene una hoja con encabezados.");
    }
    const headerRow = sheet.getRow(1);
    const headers: string[] = [];
    for (let column = 1; column <= headerRow.cellCount; column += 1) {
      const value = headerRow.getCell(column).value;
      if (typeof value !== "string" && typeof value !== "number") {
        throw new Error("Los encabezados XLSX deben ser texto o números.");
      }
      headers.push(String(value).trim());
    }
    if (headers.some((header) => header.length === 0)) {
      throw new Error("Los encabezados de XLSX no pueden estar vacíos.");
    }
    if (new Set(headers).size !== headers.length)
      throw new Error("Encabezados XLSX duplicados.");

    const rows: ExecutionRow[] = [];
    for (let index = 2; index <= sheet.rowCount; index += 1) {
      const currentRow = sheet.getRow(index);
      if (
        Array.from(
          { length: headers.length },
          (_, column) => currentRow.getCell(column + 1).value,
        ).every(
          (value) => value === null || value === undefined || value === "",
        )
      ) {
        continue;
      }
      const row: Record<string, unknown> = { id: randomUUID() };
      for (let column = 0; column < headers.length; column += 1) {
        const header = headers[column];
        if (!header) continue;
        const value = currentRow.getCell(column + 1).value;
        if (typeof value === "object" && value !== null) {
          if (value instanceof Date) {
            row[header] = value.toISOString();
            continue;
          }
          throw new Error(
            "No se importan fórmulas ni objetos de celda desde XLSX.",
          );
        }
        row[header] = value;
      }
      rows.push(row as ExecutionRow);
    }
    return rows;
  }

  private safeSpreadsheetValue(
    value: unknown,
  ): string | number | boolean | null {
    if (value === null || value === undefined) return null;
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (value instanceof Date) return value.toISOString();
    const text = String(value);
    return /^[=+\-@]/.test(text.trimStart()) ? `'${text}` : text;
  }

  private renderHtml(report: LocalReport): string {
    return new ReportGenerator().toHTML(report);
  }

  private isMissingFile(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    );
  }
}

export type PersistedRun = RunResult;
