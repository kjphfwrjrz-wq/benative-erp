import { inflateRawSync } from "zlib";
import { describe, expect, it } from "vitest";
import { buildWorkbook } from "./xlsx";

/** Reads a ZIP written by the local writer: name → inflated contents. */
function unzip(buffer: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString("utf8");
    const dataStart = offset + 30 + nameLength + extraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    files.set(name, (method === 8 ? inflateRawSync(raw) : raw).toString("utf8"));
    offset = dataStart + compressedSize;
  }
  return files;
}

describe("buildWorkbook", () => {
  const workbook = buildWorkbook([
    { name: "orders", header: ["id", "customer", "amount"], rows: [["BN-1", "Nour & Sons <test>", 430], ["BN-2", "سارة", 980.5]] },
    { name: "expenses", header: ["id", "amount"], rows: [["EXP-1", 120]] },
  ]);

  it("writes a valid zip with the parts Excel expects", () => {
    expect(workbook.subarray(0, 4).toString("hex")).toBe("504b0304");
    const files = unzip(workbook);
    for (const part of [
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]) {
      expect(files.has(part)).toBe(true);
    }
    expect(files.get("xl/workbook.xml")).toContain('name="orders"');
    expect(files.get("xl/workbook.xml")).toContain('name="expenses"');
  });

  it("keeps text, numbers and non-Latin names intact", () => {
    const sheet = unzip(workbook).get("xl/worksheets/sheet1.xml") ?? "";
    expect(sheet).toContain("Nour &amp; Sons &lt;test&gt;");
    expect(sheet).toContain("<v>430</v>");
    expect(sheet).toContain("<v>980.5</v>");
    expect(sheet).toContain("سارة");
    // Header row is bold, data rows are not.
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr">');
    expect(sheet).toContain('<c r="A2" t="inlineStr">');
  });

  it("never repeats a sheet name and keeps names under the 31 character limit", () => {
    const long = buildWorkbook([
      { name: "a".repeat(40), header: ["x"], rows: [] },
      { name: "a".repeat(40), header: ["y"], rows: [] },
    ]);
    const workbookXml = unzip(long).get("xl/workbook.xml") ?? "";
    const names = [...workbookXml.matchAll(/name="([^"]+)"/g)].map((match) => match[1]);
    expect(names).toHaveLength(2);
    expect(names[0]).not.toBe(names[1]);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(31);
  });
});
