import Papa from "papaparse";

export type ManifestResult = {
  awbs: string[];
  duplicates: number;
  invalid: number;
};

export function cleanCode(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

export function isValidAwb(value: unknown): boolean {
  const code = cleanCode(value);
  return /^[A-Z0-9]+$/.test(code);
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const AWB_HEADERS = new Set([
  "awb",
  "awb number",
  "awb no",
  "awb no.",
  "awb code",
  "tracking",
  "tracking number",
  "tracking no",
  "tracking id",
  "tracking ids",
  "shipment tracking id",
  "waybill",
  "waybill number",
  "waybill no",
  "shipment id",
  "shipment number",
  "consignment number",
  "consignment no",
]);

export function extractManifest(rows: string[][], allowEmpty = false): ManifestResult {
  const nonEmpty = rows
    .map((row) => row.map((cell) => String(cell ?? "").trim()))
    .filter((row) => row.some(Boolean));

  if (!nonEmpty.length) {
    throw new Error("File mein koi AWB data nahi mila.");
  }

  const hasAwbHeader = nonEmpty.some((row) =>
    row.some((cell) => AWB_HEADERS.has(normalizeHeader(cell))),
  );
  const hasOrderIdHeader = nonEmpty.some((row) =>
    row.some((cell) => normalizeHeader(cell) === "order id"),
  );
  if (!hasAwbHeader && hasOrderIdHeader) {
    if (!allowEmpty) throw new Error("Order ID column AWB/tracking ID nahi hai.");
    return { awbs: [], duplicates: 0, invalid: 0 };
  }

  const headerIndex = nonEmpty.findIndex((row) =>
    row.some((cell) => AWB_HEADERS.has(normalizeHeader(cell))),
  );

  let columnIndex = 0;
  let dataRows = nonEmpty;

  if (headerIndex >= 0) {
    const header = nonEmpty[headerIndex];
    columnIndex = header.findIndex((cell) =>
      AWB_HEADERS.has(normalizeHeader(cell)),
    );
    dataRows = nonEmpty.slice(headerIndex + 1);
  }

  const unique = new Set<string>();
  let duplicates = 0;
  let invalid = 0;

  for (const row of dataRows) {
    const rawValue = row[columnIndex] ?? "";
    const awb = cleanCode(rawValue);

    if (!awb) continue;

    if (!isValidAwb(awb)) {
      invalid++;
      continue;
    }

    if (unique.has(awb)) {
      duplicates++;
      continue;
    }

    unique.add(awb);
  }

  if (!unique.size && !allowEmpty) {
    throw new Error(
      "Valid AWB nahi mila. AWB column mein sirf letters (A-Z) aur numbers (0-9) hone chahiye.",
    );
  }

  return {
    awbs: [...unique],
    duplicates,
    invalid,
  };
}

function extractCellText(value: unknown, depth = 0): string {
  if (depth > 4 || value == null) return "";

  if (typeof value !== "object") {
    return String(value);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  const item = value as {
    error?: unknown;
    text?: unknown;
    richText?: unknown;
    result?: unknown;
  };

  if (typeof item.error === "string") {
    return item.error;
  }

  if (Array.isArray(item.richText)) {
    return item.richText
      .map((part) =>
        part &&
        typeof part === "object" &&
        "text" in part &&
        typeof (part as { text?: unknown }).text === "string"
          ? (part as { text: string }).text
          : "",
      )
      .join("");
  }

  if ("text" in item) {
    return item.text !== undefined
      ? extractCellText(item.text, depth + 1)
      : "";
  }

  if ("result" in item) {
    return item.result !== undefined
      ? extractCellText(item.result, depth + 1)
      : "";
  }

  return "";
}

function cellText(value: unknown): string {
  return extractCellText(value);
}

export async function readManifest(file: File): Promise<ManifestResult> {
  const extension = file.name.split(".").pop()?.toLowerCase();

  if (extension === "csv" || extension === "txt") {
    const text = await file.text();

    const parsed = Papa.parse<string[]>(text, {
      header: false,
      skipEmptyLines: true,
    });

    if (
      parsed.errors.some((error) => error.type === "Quotes") ||
      (parsed.errors.length && !parsed.data.length)
    ) {
      throw new Error("CSV file read nahi ho paayi.");
    }

    return extractManifest(parsed.data);
  }

  if (extension === "xlsm") {
    throw new Error(
      "XLSM macro-enabled files allowed nahi hain. Sirf CSV, TXT aur XLSX supported hain.",
    );
  }

  if (extension === "xlsx") {
    const { default: ExcelJS } = await import("exceljs");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());

    if (!workbook.worksheets.length) {
      throw new Error("Excel file mein worksheet nahi mili.");
    }

    const combined = new Set<string>();
    let duplicates = 0;
    let invalid = 0;

    for (const sheet of workbook.worksheets) {
      const rows: string[][] = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const values = row.values as unknown[];
        rows.push(Array.from(values.slice(1), (cell) => cellText(cell)));
      });
      if (!rows.length) continue;

      const extracted = extractManifest(rows, true);
      duplicates += extracted.duplicates;
      invalid += extracted.invalid;
      for (const awb of extracted.awbs) {
        if (combined.has(awb)) duplicates++;
        else combined.add(awb);
      }
    }

    if (!combined.size) {
      throw new Error("Valid AWB nahi mila. Kisi bhi worksheet mein valid tracking ID nahi mila.");
    }

    return { awbs: [...combined], duplicates, invalid };
  }

  throw new Error("Sirf CSV, TXT aur XLSX files supported hain.");
}
