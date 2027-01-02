import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  decodeTextBytes,
  detectCsvDelimiter,
  documentKindForPath,
  extractDocument,
  extractRtfText,
  DocumentExtractionError,
} from "../documents";
import { createSandboxReadTool, paginateReadText } from "../readTool";
import { ensureWorkspace } from "../../workspace/paths";

/**
 * Il lettore dei documenti caricati dall'utente: PDF, Excel, Word, CSV/TSV, OpenDocument,
 * PowerPoint, ZIP, RTF. Niente shell: il Pianificatore di Viaggi (che non ha `bash`) deve
 * poter leggere un itinerario in CSV/XLSX/PDF e usarlo.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix = "pos-docs-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** ZIP minimo con voci **stored** (metodo 0): basta per xlsx/docx/ods/pptx/zip nei test. */
function makeZip(files: Record<string, string | Buffer>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const names = Object.keys(files);
  for (const name of names) {
    const content = files[name]!;
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + data.length;
  }
  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDir, eocd]);
}

function makePdf(lines: string[]): Buffer {
  const content = `BT /F1 18 Tf 40 750 Td 20 TL ${lines
    .map((line, index) => (index === 0 ? `(${line}) Tj` : `T* (${line}) Tj`))
    .join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(out));
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

function writeTemp(name: string, bytes: Buffer | string): string {
  const dir = tempDir();
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
}

describe("documenti — testo, CSV, encoding", () => {
  test("un CSV con BOM e delimitatore «;» viene letto senza BOM e col delimitatore giusto", async () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from("Giorno;Nome\nGiovedì;Duomo\nVenerdì;Caffè\n", "utf8"),
    ]);
    const file = writeTemp("itinerario.csv", bytes);
    expect(documentKindForPath(file)?.family).toBe("csv");
    const extracted = await extractDocument(file);
    expect(extracted.text.startsWith("Giorno;Nome")).toBe(true);
    expect(extracted.text).not.toContain("\uFEFF");
    expect(extracted.text).toContain("Giovedì;Duomo");
    expect(extracted.details).toContain("«;»");
  });

  test("UTF-16LE e Windows-1252 non diventano spazzatura", () => {
    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from("Città\n", "utf16le"),
    ]);
    expect(decodeTextBytes(utf16)).toBe("Città\n");
    const cp1252 = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
    expect(decodeTextBytes(cp1252)).toBe("café");
  });

  test("il delimitatore si riconosce fuori dalle virgolette", () => {
    expect(detectCsvDelimiter('"a;b";c;d\n1;2;3')).toBe(";");
    expect(detectCsvDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(detectCsvDelimiter('"a"\t"b"\t"c"\n')).toBe("\t");
  });
});

describe("documenti — PDF", () => {
  test("estrae il testo e dice quante pagine", async () => {
    const file = writeTemp("doc.pdf", makePdf(["Ciao PDF", "Seconda riga"]));
    const extracted = await extractDocument(file);
    expect(extracted.family).toBe("pdf");
    expect(extracted.details).toBe("1 pagina");
    expect(extracted.text).toContain("Ciao PDF");
    expect(extracted.text).toContain("Seconda riga");
  });

  test("un PDF finto/danneggiato è un errore leggibile, non spazzatura binaria", async () => {
    const file = writeTemp("rotto.pdf", Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]));
    await expect(extractDocument(file)).rejects.toThrow(DocumentExtractionError);
  });
});

describe("documenti — Excel, Word, OpenDocument, PowerPoint", () => {
  test("XLSX: più fogli, shared strings, date, inlineStr e foglio nascosto", async () => {
    const bytes = makeZip({
      "xl/workbook.xml": `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Itinerario" sheetId="1" r:id="rId1"/><sheet name="Note" sheetId="2" r:id="rId2" state="hidden"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<sst><si><t>Giorno</t></si><si><t>Orario</t></si><si><r><t>Arrivo</t></r><r><t xml:space="preserve"> aeroporto</t></r></si></sst>`,
      "xl/styles.xml": `<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>Giovedì 14/01/2027</t></is></c><c r="B2" s="1"><v>46041</v></c><c r="C2" s="2"><v>46042</v></c></row>
<row r="3"><c r="B3" t="s"><v>2</v></c><c r="C3"><v>12.5</v></c></row>
</sheetData></worksheet>`,
      "xl/worksheets/sheet2.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Nota nascosta</t></is></c></row></sheetData></worksheet>`,
    });
    const file = writeTemp("itinerario.xlsx", bytes);
    const extracted = await extractDocument(file);
    expect(extracted.family).toBe("xlsx");
    expect(extracted.details).toBe("2 fogli");
    expect(extracted.text).toContain("### Foglio: Itinerario");
    expect(extracted.text).toContain("Giorno\tOrario");
    expect(extracted.text).toContain("Giovedì 14/01/2027\t2026-01-19\t2026-01-20");
    expect(extracted.text).toContain("Arrivo aeroporto\t12.5");
    expect(extracted.text).toContain("### Foglio: Note (nascosto)");
    expect(extracted.text).toContain("Nota nascosta");
  });

  test("DOCX: paragrafi, entità e celle di tabella", async () => {
    const bytes = makeZip({
      "word/document.xml": `<w:document><w:body><w:p><w:r><w:t>Prima riga</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Ciao </w:t></w:r><w:r><w:t>&amp; mondo</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cella A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cella B</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`,
    });
    const file = writeTemp("doc.docx", bytes);
    const extracted = await extractDocument(file);
    expect(extracted.text).toBe("Prima riga\nCiao & mondo\nCella A\tCella B");
  });

  test("ODS: celle ripetute e valori numerici", async () => {
    const bytes = makeZip({
      "content.xml": `<office:document-content><office:body><office:spreadsheet><table:table table:name="Foglio1"><table:table-row><table:table-cell><text:p>Nome</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2"><text:p>Val</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell office:value-type="string"><text:p>Caffè</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="3.5"/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`,
    });
    const file = writeTemp("foglio.ods", bytes);
    const extracted = await extractDocument(file);
    expect(extracted.text).toContain("Nome\tVal\tVal");
    expect(extracted.text).toContain("Caffè\t3.5");
  });

  test("PPTX: diapositive in ordine numerico (slide2 prima di slide10)", async () => {
    const bytes = makeZip({
      "ppt/slides/slide10.xml": `<p:sld><a:p><a:r><a:t>Decima</a:t></a:r></a:p></p:sld>`,
      "ppt/slides/slide2.xml": `<p:sld><a:p><a:r><a:t>Seconda</a:t></a:r></a:p></p:sld>`,
    });
    const file = writeTemp("deck.pptx", bytes);
    const extracted = await extractDocument(file);
    expect(extracted.text.indexOf("Seconda")).toBeLessThan(extracted.text.indexOf("Decima"));
    expect(extracted.details).toBe("2 diapositive");
  });

  test("ZIP: elenca il contenuto invece di decodificarlo come testo", async () => {
    const bytes = makeZip({ "note.txt": "ciao", "cartella/foto.png": Buffer.from([1, 2, 3]) });
    const file = writeTemp("archivio.zip", bytes);
    const extracted = await extractDocument(file);
    expect(extracted.family).toBe("zip");
    expect(extracted.text).toContain("note.txt");
    expect(extracted.text).toContain("cartella/foto.png");
  });

  test("RTF: testo semplice, paragrafi e caratteri accentati", async () => {
    const file = writeTemp(
      "nota.rtf",
      String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}}{\*\generator Foo;}\f0\fs24 Ciao\par Seconda\'e0 riga\tab fine}`,
    );
    const extracted = await extractDocument(file);
    expect(extracted.text).toBe("Ciao\nSecondaà riga\tfine");
    expect(extractRtfText("{ignorami")).toContain("");
  });

  test("i formati legacy .xls e .doc dicono cosa fare invece di fallire in silenzio", async () => {
    await expect(extractDocument(writeTemp("vecchio.xls", "x"))).rejects.toThrow(/\.xlsx|\.csv/);
    await expect(extractDocument(writeTemp("vecchio.doc", "x"))).rejects.toThrow(/\.docx|PDF/);
  });
});

describe("lettore `read` con i documenti", () => {
  function setupWorkspace() {
    const dataDir = tempDir("pos-docs-ws-");
    const workspaceDir = ensureWorkspace("inst-viaggio", dataDir);
    fs.mkdirSync(path.join(workspaceDir, "inbox"), { recursive: true });
    const [tool] = createSandboxReadTool({
      sandboxDir: path.join(dataDir, "sandbox"),
      userId: "user-1",
      workspaceDir,
      canBash: false,
    });
    return { workspaceDir, tool: tool! };
  }

  async function read(
    tool: ReturnType<typeof createSandboxReadTool>[number],
    input: { path: string; offset?: number; limit?: number },
  ): Promise<string> {
    const execute = tool.execute as unknown as (
      id: string,
      args: { path: string; offset?: number; limit?: number },
      signal?: unknown,
      onUpdate?: unknown,
      ctx?: unknown,
    ) => Promise<{ content: Array<{ type?: string; text?: string }> }>;
    const result = await execute("tc-read", input, undefined, undefined, {} as never);
    return result.content.find((block) => typeof block.text === "string")?.text ?? "";
  }

  test("un CSV in inbox si legge con intestazione, delimitatore e righe; offset/limit paginano", async () => {
    const { workspaceDir, tool } = setupWorkspace();
    fs.writeFileSync(
      path.join(workspaceDir, "inbox", "itinerario.csv"),
      Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from("Giorno;Nome\nGiovedì;Duomo\nVenerdì;Belvedere\n", "utf8"),
      ]),
    );

    const tutto = await read(tool, { path: "inbox/itinerario.csv" });
    expect(tutto).toContain("CSV");
    expect(tutto).toContain("delimitatore «;»");
    expect(tutto).toContain("Giovedì;Duomo");
    expect(tutto).toContain("Venerdì;Belvedere");
    expect(tutto).not.toContain("\uFEFF");

    const seconda = await read(tool, { path: "inbox/itinerario.csv", offset: 2, limit: 1 });
    expect(seconda).toContain("Giovedì;Duomo");
    expect(seconda).not.toContain("Giorno;Nome");
    expect(seconda).not.toContain("Venerdì;Belvedere");

    // Lo stesso file col namespace che il prompt dà all'agente (/work/<istanza>/…):
    // è il percorso che arriva negli allegati della chat.
    const daContainer = await read(tool, {
      path: "/work/inst-viaggio/inbox/itinerario.csv",
      limit: 2,
    });
    expect(daContainer).toContain("Giorno;Nome");
    expect(daContainer).toContain("Giovedì;Duomo");
  });

  test("un .xlsx in inbox viene estratto in testo (senza shell)", async () => {
    const { workspaceDir, tool } = setupWorkspace();
    fs.writeFileSync(
      path.join(workspaceDir, "inbox", "foglio.xlsx"),
      makeZip({
        "xl/workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="Tappe" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Duomo</t></is></c></row></sheetData></worksheet>`,
      }),
    );
    const res = await read(tool, { path: "inbox/foglio.xlsx" });
    expect(res).toContain("foglio Excel");
    expect(res).toContain("### Foglio: Tappe");
    expect(res).toContain("Duomo");
  });

  test("senza shell un PDF rotto non promette bash: chiede di convertirlo all'utente", async () => {
    const { workspaceDir, tool } = setupWorkspace();
    fs.writeFileSync(path.join(workspaceDir, "inbox", "rotto.pdf"), Buffer.from("%PDF-1.4\0"));
    const res = await read(tool, { path: "inbox/rotto.pdf" });
    expect(res).toContain("non riesco a leggerne il contenuto");
    expect(res).toContain("Non posso convertirlo con comandi");
    expect(res).not.toContain("posso convertirlo con bash");
  });

  test("paginateReadText: tetto di righe, offset e messaggio per continuare", () => {
    const text = Array.from({ length: 10 }, (_, index) => `riga ${index + 1}`).join("\n");
    expect(paginateReadText(text, { limit: 3 })).toContain("riga 1\nriga 2\nriga 3");
    expect(paginateReadText(text, { limit: 3 })).toContain("[7 more lines in file. Use offset=4 to continue.]");
    const seconda = paginateReadText(text, { offset: 4, limit: 3 });
    expect(seconda).toContain("riga 4");
    expect(seconda).not.toContain("riga 3");
    expect(paginateReadText(text, { offset: 99 })).toContain("oltre la fine");
  });
});
