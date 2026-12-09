const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..", "resources");
const files = [
  "services/inventory.json",
  "services/phase2.json",
  "catalogs/phase2.json",
  "templates/phase2.json",
  "collections/phase2-demo.postman_collection.json",
  "collections/synthetic-loopback.postman_collection.json",
  "profiles/flows.json",
  "templates/flow-workspace.json",
  "assertions/manifest.json",
  "profiles/regression.json",
  "comparison/manifest.json",
];
const manifest = {
  schemaVersion: 2,
  files: files.map((name) => ({
    path: name,
    sha256: crypto
      .createHash("sha256")
      .update(fs.readFileSync(path.join(root, name)))
      .digest("hex"),
  })),
};
fs.writeFileSync(
  path.join(root, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
const definitions = JSON.parse(
  fs.readFileSync(path.join(root, "services", "phase2.json"), "utf8"),
);
const inventory = JSON.parse(
  fs.readFileSync(path.join(root, "services", "inventory.json"), "utf8"),
);
const escape = (value) =>
  String(value ?? "")
    .replaceAll("|", "\\|")
    .replaceAll("\n", " ");
const lines = [
  "# Diccionario de campos - Fase 2",
  "",
  "Generado con `npm run resources:manifest`. Solo subconjuntos sintéticos; ningún contrato corporativo completo o autorizado. Las rutas marcadas fixture no acreditan el gateway. Fuente funcional: matriz de contratos; originales no consultados.",
  "",
];
for (const entry of inventory.services) {
  lines.push(
    `## ${entry.id}`,
    "",
    `${entry.reviewStatus}: ${entry.reason}`,
    "",
  );
  const service = definitions.services.find(
    (service) => service.id === entry.id,
  );
  if (!service) {
    lines.push("Campos: pendientes de contrato depurado aprobado.", "");
    continue;
  }
  lines.push(
    "| Campo | Origen | Tipo | Obligatorio/condición | Catálogo | Petición | Regla | Fuente | Revisión |",
    "|---|---|---|---|---|---|---|---|---|",
  );
  for (const field of [...definitions.commonFields, ...service.fields]) {
    lines.push(
      `| ${[
        field.field,
        field.source,
        field.dataType,
        JSON.stringify({
          required: field.required,
          requiredWhen: field.requiredWhen,
          applicableWhen: field.applicableWhen,
        }),
        field.catalog,
        `${field.location}: ${field.apiField}`,
        field.description,
        JSON.stringify(
          field.provenance ?? {
            documentVersion: "synthetic-v2",
            sheet: "fixture",
          },
        ),
        field.reviewStatus ?? "NEEDS_REVIEW",
      ]
        .map(escape)
        .join(" | ")} |`,
    );
  }
  lines.push("");
  if (service.responses) {
    lines.push(
      "Bindings de respuesta separados:",
      "",
      ...service.responses.map(
        (binding) =>
          `- ${binding.field}: ${binding.path}, ${binding.dataType}, ${binding.reviewStatus}; ${JSON.stringify(binding.provenance)}.`,
      ),
      "",
    );
  }
}
fs.writeFileSync(
  path.resolve(__dirname, "..", "docs", "field-dictionary.md"),
  `${lines.join("\n")}\n`,
);
console.log(
  "Manifiesto SHA-256 y diccionario sintético generados; requieren revisión humana.",
);
