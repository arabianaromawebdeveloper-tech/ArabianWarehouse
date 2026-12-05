import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
	cleanCode,
	extractManifest,
	isValidAwb,
	readManifest,
} from "../src/app/manifest";

function makeTestFile(
	content: string | ArrayBuffer | ArrayBufferView,
	name: string,
	type: string,
): File {
	const bytes =
		typeof content === "string"
			? new TextEncoder().encode(content)
			: content instanceof ArrayBuffer
				? new Uint8Array(content)
				: new Uint8Array(
						content.buffer,
						content.byteOffset,
						content.byteLength,
					);

	const arrayBuffer = new ArrayBuffer(bytes.byteLength);
	new Uint8Array(arrayBuffer).set(bytes);
	const file = new File([arrayBuffer], name, { type });

	Object.defineProperties(file, {
		text: {
			value: async () =>
				typeof content === "string"
					? content
					: new TextDecoder().decode(bytes),
		},
		arrayBuffer: {
			value: async () => arrayBuffer.slice(0),
		},
	});

	return file;
}

describe("manifest parser", () => {
  it("normalizes lowercase AWBs to uppercase", () => {
    expect(cleanCode("myec1118771222")).toBe("MYEC1118771222");
  });

  it("trims leading and trailing whitespace", () => {
    expect(cleanCode("  MYEC1118771222  ")).toBe("MYEC1118771222");
  });

  it("accepts alphanumeric AWBs", () => {
    expect(isValidAwb("MYEC1118771222")).toBe(true);
    expect(isValidAwb("12345678901")).toBe(true);
  });

  it("rejects punctuation and internal spaces", () => {
    expect(isValidAwb("MYEC-1118771222")).toBe(false);
    expect(isValidAwb("MYEC 1118771222")).toBe(false);
    expect(isValidAwb("MYEC@1118771222")).toBe(false);
  });

  it("removes duplicate AWBs after normalization", () => {
    const result = extractManifest([
      ["AWB Number"],
      ["myec1118771222"],
      ["MYEC1118771222"],
      ["MYEP1135777291"],
    ]);

    expect(result.awbs).toEqual([
      "MYEC1118771222",
      "MYEP1135777291",
    ]);
    expect(result.duplicates).toBe(1);
    expect(result.invalid).toBe(0);
  });

  it("counts invalid rows and retains valid AWBs", () => {
    const result = extractManifest([
      ["AWB"],
      ["MYEC1118771222"],
      ["MYEC-1118771222"],
      ["MYEP1135777291"],
      ["MYEC 1118771222"],
    ]);

    expect(result.awbs).toHaveLength(2);
    expect(result.invalid).toBe(2);
  });

  it("recognizes common AWB headers", () => {
    for (const header of [
      "AWB No.",
      "Tracking ID",
      "Waybill No.",
      "Shipment Number",
      "Consignment No.",
    ]) {
      const result = extractManifest([
        ["Customer", header],
        ["Customer A", "MYEC1118771222"],
      ]);

      expect(result.awbs).toEqual(["MYEC1118771222"]);
    }
  });

  it("uses the first column when no header exists", () => {
    const result = extractManifest([
      ["MYEC1118771222", "Customer A"],
      ["MYEP1135777291", "Customer B"],
    ]);

    expect(result.awbs).toHaveLength(2);
  });

  it("throws when no valid AWBs are found", () => {
    expect(() =>
      extractManifest([
        ["AWB"],
        ["MYEC-1118771222"],
      ]),
    ).toThrow(/Valid AWB nahi mila/);
  });
});

describe("readManifest", () => {
  it("parses CSV files with headers, duplicates, and invalid rows", async () => {
    const csv = [
      "AWB Number,Customer",
      "myec1118771222,Customer A",
      "MYEP1135777291,Customer B",
      "MYEC1118771222,Duplicate",
      "MYEC-1118771157,Invalid",
    ].join("\n");

    const result = await readManifest(
      makeTestFile(csv, "manifest.csv", "text/csv"),
    );

    expect(result).toEqual({
      awbs: ["MYEC1118771222", "MYEP1135777291"],
      duplicates: 1,
      invalid: 1,
    });
  });

  it("parses headerless single-column and tab-delimited TXT files", async () => {
    const singleCol = await readManifest(
      makeTestFile("myec1118771222\nMYEP1135777291\n", "awbs.txt", "text/plain"),
    );
    expect(singleCol.awbs).toEqual(["MYEC1118771222", "MYEP1135777291"]);

    const tabDelimited = await readManifest(
      makeTestFile(
        "MYEC1118771222\tCustomer A\nMYEP1135777291\tCustomer B\n",
        "awbs-tab.txt",
        "text/plain",
      ),
    );
    expect(tabDelimited.awbs).toEqual(["MYEC1118771222", "MYEP1135777291"]);
  });

  it("parses XLSX files including richText and formula result cells", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Manifest");
    sheet.addRow(["Customer", "Tracking Number"]);
    sheet.addRow(["Customer A", "myec1118771222"]);
    sheet.addRow([
      "Customer B",
      { richText: [{ text: "MYEP" }, { text: "1135777291" }] },
    ]);
    sheet.addRow([
      "Customer C",
      { formula: '"MYEC"&"999"', result: "MYEC999" },
    ]);

    const buffer = await workbook.xlsx.writeBuffer();
    const result = await readManifest(
      makeTestFile(
        buffer,
        "manifest.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    );

    expect(result).toEqual({
      awbs: ["MYEC1118771222", "MYEP1135777291", "MYEC999"],
      duplicates: 0,
      invalid: 0,
    });
  });

  it("parses AWBs from every worksheet and ignores header-only worksheets", async () => {
    const workbook = new ExcelJS.Workbook();
    const amazon = workbook.addWorksheet("Amazon 4");
    amazon.addRow(["Shipment Tracking ID"]);
    amazon.addRow(["375934790342"]);
    const empty = workbook.addWorksheet("Amazon Normal 4");
    empty.addRow(["Tracking IDS"]);
    const myntra = workbook.addWorksheet("Myntra 4");
    myntra.addRow(["Tracking IDS"]);
    myntra.addRow(["MYEC1130758403"]);
    const flipkart = workbook.addWorksheet("Flipkart 4");
    flipkart.addRow(["Tracking ID"]);
    flipkart.addRow(["FMPC6824146504"]);
    const ekka = workbook.addWorksheet("EKKA Bluedart 4");
    ekka.addRow(["Order ID"]);
    ekka.addRow(["AN192604"]);

    const buffer = await workbook.xlsx.writeBuffer();
    const result = await readManifest(makeTestFile(
      buffer,
      "multi-sheet.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ));

    expect(result.awbs).toEqual([
      "375934790342",
      "MYEC1130758403",
      "FMPC6824146504",
    ]);
    expect(result.duplicates).toBe(0);
    expect(result.invalid).toBe(0);
  });

  it("rejects XLSM macro-enabled workbooks cleanly", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("MacroManifest");
    sheet.addRow(["AWB"]);
    sheet.addRow(["MYEC1118771222"]);

    const buffer = await workbook.xlsx.writeBuffer();
    await expect(
      readManifest(
        makeTestFile(
          buffer,
          "manifest.xlsm",
          "application/vnd.ms-excel.sheet.macroEnabled.12",
        ),
      ),
    ).rejects.toThrow(/XLSM macro-enabled files allowed nahi hain/);
  });

  it("throws when an Excel workbook contains no worksheets", async () => {
    const workbook = new ExcelJS.Workbook();
    const buffer = await workbook.xlsx.writeBuffer();

    await expect(
      readManifest(
        makeTestFile(
          buffer,
          "empty.xlsx",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ),
      ),
    ).rejects.toThrow(/worksheet nahi mili/);
  });

  it("throws on unsupported file extensions", async () => {
    await expect(
      readManifest(
        makeTestFile('{"awbs":[]}', "manifest.json", "application/json"),
      ),
    ).rejects.toThrow(/CSV, TXT aur XLSX/);
  });

  it("throws when given an empty CSV file", async () => {
    await expect(
      readManifest(makeTestFile("", "empty.csv", "text/csv")),
    ).rejects.toThrow(/CSV file read nahi ho paayi\./);
  });

  it("throws when given a whitespace-only CSV file", async () => {
    await expect(
      readManifest(makeTestFile("   \n  \t \r\n", "whitespace.csv", "text/csv")),
    ).rejects.toThrow(/File mein koi AWB data nahi mila\./);
  });

  it("throws when given a header-only CSV file", async () => {
    await expect(
      readManifest(
        makeTestFile("AWB Number,Customer\n", "header-only.csv", "text/csv"),
      ),
    ).rejects.toThrow(/Valid AWB nahi mila/);
  });

  it("parses valid quoted CSV files with commas, escaped quotes, and multiline notes", async () => {
    const csv = [
      '"AWB Number","Notes"',
      '"MYEC1118771222","ACME, Inc.\nLine 2"',
      '"MYEP1135777291","Say ""Hi"""',
    ].join("\n");

    const result = await readManifest(
      makeTestFile(csv, "quoted.csv", "text/csv"),
    );

    expect(result).toEqual({
      awbs: ["MYEC1118771222", "MYEP1135777291"],
      duplicates: 0,
      invalid: 0,
    });
  });

  it("throws on malformed CSV with unterminated quotes", async () => {
    const malformedCsv = [
      "AWB Number,Customer",
      '"MYEC1118771222,ACME',
      '"MYEP1135777291",Customer B',
    ].join("\n");

    await expect(
      readManifest(makeTestFile(malformedCsv, "malformed.csv", "text/csv")),
    ).rejects.toThrow(/CSV file read nahi ho paayi\./);
  });

  it("handles ExcelJS formula errors, missing formula results, and Date cells safely", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Formulas");
    sheet.addRow(["AWB"]);
    sheet.addRow(["MYEC1118771222"]);
    sheet.addRow([{ formula: "1/0", result: { error: "#DIV/0!" } }]);
    sheet.addRow([{ formula: "1+1" }]);
    sheet.addRow([new Date("2026-12-02T00:00:00Z")]);
    sheet.addRow(["MYEP1135777291"]);

    const buffer = await workbook.xlsx.writeBuffer();
    const result = await readManifest(
      makeTestFile(
        buffer,
        "formulas.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    );

    expect(result).toEqual({
      awbs: ["MYEC1118771222", "MYEP1135777291"],
      duplicates: 0,
      invalid: 2,
    });
  });

  it("extracts AWBs from hyperlink, richText, and defensive rich-text hyperlink cells", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Links");
    sheet.addRow(["AWB"]);
    sheet.addRow([
      { text: "MYEC1118771222", hyperlink: "https://example.com" },
    ]);
    sheet.addRow([
      { richText: [{ text: "MYEP" }, { text: "1135777291" }] },
    ]);
    // ExcelJS TypeScript types declare CellHyperlinkValue.text as string, while
    // ExcelJS's shared-strings XML serializer supports richText hyperlink runs at runtime.
    sheet.addRow([
      {
        text: { richText: [{ text: "MYEC" }, { text: "333" }] },
        hyperlink: "https://example.com",
      } as unknown as ExcelJS.CellValue,
    ]);

    const buffer = await workbook.xlsx.writeBuffer();
    const result = await readManifest(
      makeTestFile(
        buffer,
        "hyperlinks.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    );

    expect(result).toEqual({
      awbs: ["MYEC1118771222", "MYEP1135777291", "MYEC333"],
      duplicates: 0,
      invalid: 0,
    });
  });

  it("extracts AWBs cleanly when leading and intermediate Excel columns are blank", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Sparse");
    sheet.getCell("B1").value = "AWB";
    sheet.getCell("B2").value = "MYEC555";
    sheet.getCell("D2").value = "Customer X";
    sheet.getCell("B3").value = "MYEP666";

    const buffer = await workbook.xlsx.writeBuffer();
    const result = await readManifest(
      makeTestFile(
        buffer,
        "sparse.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    );

    expect(result).toEqual({
      awbs: ["MYEC555", "MYEP666"],
      duplicates: 0,
      invalid: 0,
    });
    expect(result.awbs).not.toContain("AWB");
    expect(result.awbs).not.toContain("Customer X");
  });

  it("preserves styled multi-sheet ExcelJS XLSX formatting and Order ID sheet skipping", async () => {
    const workbook = new ExcelJS.Workbook();
    const orderSheet = workbook.addWorksheet("OrdersOnly");
    orderSheet.addRow(["Order ID", "Amount"]);
    orderSheet.addRow(["ORD-99100", 1250]);

    const trackingSheet = workbook.addWorksheet("Dispatched");
    const headerRow = trackingSheet.addRow(["Shipment Tracking ID", "Courier"]);
    headerRow.font = { bold: true };
    trackingSheet.addRow(["XLSXSTYLE001", "Amazon"]);
    trackingSheet.addRow(["XLSXSTYLE002", "Myntra"]);
    trackingSheet.addRow(["XLSXSTYLE001", "Duplicate"]);

    const buffer = await workbook.xlsx.writeBuffer();
    const parsedWorkbook = new ExcelJS.Workbook();
    await parsedWorkbook.xlsx.load(buffer);
    expect(parsedWorkbook.getWorksheet("Dispatched")?.getRow(1).font?.bold).toBe(
      true,
    );

    const result = await readManifest(
      makeTestFile(
        buffer,
        "styled-multisheet.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    );
    expect(result).toEqual({
      awbs: ["XLSXSTYLE001", "XLSXSTYLE002"],
      duplicates: 1,
      invalid: 0,
    });
  });
});
