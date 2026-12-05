import path from "node:path";
import ExcelJS from "exceljs";
import Papa from "papaparse";

export interface ParsedManifest {
  awbs: string[];
  duplicates: number;
  invalid: number;
  sanitizedFilename: string;
  extension: "csv" | "txt" | "xlsx";
}

export class ManifestValidationError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
    readonly reason = "INVALID_MANIFEST",
  ) {
    super(message);
    this.name = "ManifestValidationError";
  }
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

const ALLOWED_TEXT_MIMES = new Set([
  "",
  "text/csv",
  "text/plain",
  "application/csv",
  "application/vnd.ms-excel",
  "application/octet-stream",
]);

const ALLOWED_XLSX_MIMES = new Set([
  "",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/zip",
  "application/octet-stream",
]);

export function cleanAwbCode(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase();
}

export function isValidAwb(value: unknown): boolean {
  const code = cleanAwbCode(value);
  return /^[A-Z0-9]+$/.test(code);
}

export function sanitizeOriginalFilename(rawName: string): string {
  const base = path.basename(rawName || "manifest");
  let out = "";
  for (const ch of base) {
    const code = ch.charCodeAt(0);
    if (
      code <= 0x1f ||
      code === 0x7f ||
      '\\/:*?"<>|'.includes(ch)
    ) {
      out += "_";
    } else {
      out += ch;
    }
  }
  const cleaned = out.trim().slice(0, 160);
  return cleaned || "manifest";
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function extractCellText(value: unknown, depth = 0): string {
  if (depth > 4 || value == null) return "";
  if (typeof value !== "object") return String(value);
  if (value instanceof Date) return value.toISOString();

  const item = value as {
    error?: unknown;
    text?: unknown;
    richText?: unknown;
    result?: unknown;
  };

  if (typeof item.error === "string") return item.error;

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

function inspectZipArchiveLimits(
  buffer: Buffer,
  maxUncompressedBytes: number,
): void {
  // Verify PK local file header signature
  if (
    buffer.byteLength < 30 ||
    buffer.readUInt32LE(0) !== 0x04034b50
  ) {
    throw new ManifestValidationError(
      "Uploaded XLSX file is invalid or spoofed.",
      400,
      "MIME_SPOOF_OR_CORRUPT",
    );
  }

  // Locate End of Central Directory (EOCD) near end of archive
  const searchStart = Math.max(0, buffer.byteLength - 65_557);
  let eocdOffset = -1;
  for (let i = buffer.byteLength - 22; i >= searchStart; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new ManifestValidationError(
      "Uploaded XLSX archive directory is malformed.",
      400,
      "MALFORMED_XLSX",
    );
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > 500) {
    throw new ManifestValidationError(
      "XLSX archive contains too many entries.",
      400,
      "XLSX_ENTRY_LIMIT_EXCEEDED",
    );
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new ManifestValidationError(
      "Uploaded XLSX archive structure is corrupt.",
      400,
      "MALFORMED_XLSX",
    );
  }

  let cursor = centralDirOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > buffer.byteLength || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new ManifestValidationError(
        "Malformed XLSX zip entry.",
        400,
        "MALFORMED_XLSX",
      );
    }

    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);

    const entryName = buffer
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf8")
      .toLowerCase();

    if (entryName.includes("vbaproject") || entryName.endsWith(".bin")) {
      throw new ManifestValidationError(
        "Macro-enabled workbooks (VBA/XLSM payloads) are rejected.",
        400,
        "MACRO_REJECTED",
      );
    }
    if (entryName.includes("externallinks/")) {
      throw new ManifestValidationError(
        "Workbooks with external links are rejected.",
        400,
        "EXTERNAL_LINKS_REJECTED",
      );
    }

    if (
      compressedSize > 0 &&
      uncompressedSize / compressedSize > 120 &&
      uncompressedSize > 1024 * 1024
    ) {
      throw new ManifestValidationError(
        "XLSX archive exceeded safe compression ratio.",
        400,
        "ZIP_BOMB_REJECTED",
      );
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxUncompressedBytes) {
      throw new ManifestValidationError(
        "XLSX uncompressed content exceeds maximum allowed limit.",
        400,
        "XLSX_SIZE_EXCEEDED",
      );
    }

    cursor += 46 + nameLen + extraLen + commentLen;
  }
}

export function extractValidatedAwbs(
  rows: string[][],
  maxRows: number,
  allowEmpty = false,
): { awbs: string[]; duplicates: number; invalid: number } {
  const nonEmpty = rows
    .map((row) => row.map((cell) => String(cell ?? "").trim()))
    .filter((row) => row.some(Boolean));

  if (!nonEmpty.length) {
    throw new ManifestValidationError("Manifest contains no AWB data.");
  }

  if (nonEmpty.length > maxRows + 1) {
    throw new ManifestValidationError(
      `Manifest exceeds maximum allowed limit of ${maxRows.toLocaleString()} rows.`,
      400,
      "ROW_LIMIT_EXCEEDED",
    );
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
    const awb = cleanAwbCode(row[columnIndex] ?? "");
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
    throw new ManifestValidationError(
      "No valid alphanumeric (A-Z, 0-9) AWBs found in manifest.",
    );
  }

  return { awbs: [...unique], duplicates, invalid };
}

export async function parseUploadedManifest(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  maxUploadBytes: number;
  maxRows: number;
  maxXlsxUncompressedBytes: number;
}): Promise<ParsedManifest> {
  const sanitizedFilename = sanitizeOriginalFilename(params.filename);
  const ext = sanitizedFilename.split(".").pop()?.toLowerCase() ?? "";

  if (ext === "xlsm") {
    throw new ManifestValidationError(
      "XLSM macro-enabled spreadsheets are not permitted. Upload CSV, TXT, or XLSX.",
      400,
      "XLSM_REJECTED",
    );
  }

  if (ext !== "csv" && ext !== "txt" && ext !== "xlsx") {
    throw new ManifestValidationError(
      "Only CSV, TXT, and XLSX manifest files are supported.",
      400,
      "UNSUPPORTED_FORMAT",
    );
  }

  if (params.buffer.byteLength <= 0) {
    throw new ManifestValidationError("Uploaded manifest file is empty.");
  }

  if (params.buffer.byteLength > params.maxUploadBytes) {
    throw new ManifestValidationError(
      `File exceeds maximum allowed size (${Math.round(params.maxUploadBytes / (1024 * 1024))} MB).`,
      413,
      "FILE_TOO_LARGE",
    );
  }

  const normalizedMime = params.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";

  if (ext === "csv" || ext === "txt") {
    if (!ALLOWED_TEXT_MIMES.has(normalizedMime)) {
      throw new ManifestValidationError(
        "Uploaded MIME type does not match CSV/TXT.",
        400,
        "MIME_MISMATCH",
      );
    }

    // Reject binary or ZIP buffers renamed to .csv/.txt
    if (
      params.buffer.includes(0x00) ||
      (params.buffer.byteLength >= 4 && params.buffer.readUInt32LE(0) === 0x04034b50)
    ) {
      throw new ManifestValidationError(
        "Uploaded CSV/TXT file contains binary or archive bytes.",
        400,
        "MIME_SPOOF_OR_CORRUPT",
      );
    }

    const text = params.buffer.toString("utf8").replace(/^\uFEFF/, "");
    const parsed = Papa.parse<string[]>(text, {
      header: false,
      skipEmptyLines: true,
    });

    if (
      parsed.errors.some((error) => error.type === "Quotes") ||
      (parsed.errors.length && !parsed.data.length)
    ) {
      throw new ManifestValidationError(
        "CSV file could not be read due to invalid syntax.",
        400,
        "MALFORMED_CSV",
      );
    }

    const extracted = extractValidatedAwbs(parsed.data, params.maxRows);
    return { ...extracted, sanitizedFilename, extension: ext };
  }

  if (!ALLOWED_XLSX_MIMES.has(normalizedMime)) {
    throw new ManifestValidationError(
      "Uploaded MIME type does not match XLSX.",
      400,
      "MIME_MISMATCH",
    );
  }

  inspectZipArchiveLimits(params.buffer, params.maxXlsxUncompressedBytes);

  const workbook = new ExcelJS.Workbook();
  // Ensure clean buffer slice without shared pooled offsets
  const arrayBuffer = Uint8Array.from(params.buffer).buffer;
  await workbook.xlsx.load(arrayBuffer);

  if (!workbook.worksheets.length) {
    throw new ManifestValidationError("No worksheet found inside XLSX file.");
  }

  const combined = new Set<string>();
  let duplicates = 0;
  let invalid = 0;
  let totalRows = 0;

  for (const sheet of workbook.worksheets) {
    if (sheet.rowCount > params.maxRows + 5) {
      throw new ManifestValidationError(
        `XLSX worksheet "${sheet.name}" exceeds maximum allowed limit of ${params.maxRows.toLocaleString()} rows.`,
        400,
        "ROW_LIMIT_EXCEEDED",
      );
    }

    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = row.values as unknown[];
      rows.push(Array.from(values.slice(1), (cell) => extractCellText(cell)));
    });
    if (!rows.length) continue;
    const hasOrderIdOnlyHeader = rows.some((row) => row.some((cell) => normalizeHeader(cell) === "order id")) && !rows.some((row) => row.some((cell) => AWB_HEADERS.has(normalizeHeader(cell))));
    if (hasOrderIdOnlyHeader) {
      totalRows += rows.length;
      continue;
    }
    totalRows += rows.length;
    if (totalRows > params.maxRows + workbook.worksheets.length) {
      throw new ManifestValidationError(
        `XLSX workbook exceeds maximum allowed limit of ${params.maxRows.toLocaleString()} data rows.`,
        400,
        "ROW_LIMIT_EXCEEDED",
      );
    }

    const extracted = extractValidatedAwbs(rows, params.maxRows, true);
    invalid += extracted.invalid;
    duplicates += extracted.duplicates;
    for (const awb of extracted.awbs) {
      if (combined.has(awb)) duplicates++;
      else combined.add(awb);
    }
  }

  if (!combined.size) {
    throw new ManifestValidationError(
      "No valid alphanumeric (A-Z, 0-9) AWBs found in any worksheet.",
    );
  }

  return { awbs: [...combined], duplicates, invalid, sanitizedFilename, extension: "xlsx" };
}
