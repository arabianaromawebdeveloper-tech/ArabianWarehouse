import Papa from "papaparse";

const FORMULA_TRIGGER_REGEX = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  if (!str) return "";
  if (FORMULA_TRIGGER_REGEX.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function sanitizeDownloadFilename(name: string): string {
  const safe = name
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120);
  return safe || "arabian-scanner-export.csv";
}

export function buildSafeCsv(
  fields: string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): string {
  return Papa.unparse({
    fields: fields.map(sanitizeCsvCell),
    data: rows.map((row) => row.map(sanitizeCsvCell)),
  });
}
