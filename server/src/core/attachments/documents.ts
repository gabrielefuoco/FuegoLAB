import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { extractText, getDocumentProxy } from "unpdf";

/**
 * Lettura dei documenti caricati dall'utente, **senza shell**.
 *
 * Il tool `read` di Pi conosce testo, immagini e poco altro: un PDF o un foglio Excel
 * passati così come sono diventerebbero spazzatura nel contesto. Qui si estrae il testo
 * (PDF con `unpdf`, Office/OpenDocument/ZIP con un lettore ZIP minimo e i loro XML) e si
 * restituisce qualcosa che il modello può leggere e citare. È il pezzo che permette al
 * Pianificatore di Viaggi (che non ha `bash`) di leggere un CSV, un PDF o un `.xlsx`.
 */

export class DocumentExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentExtractionError";
  }
}

export interface ExtractedDocument {
  /** Famiglia del formato: `pdf`, `xlsx`, `docx`, `csv`, … */
  family: string;
  /** Etichetta umana: «PDF», «foglio Excel», … */
  label: string;
  /** Testo estratto, già leggibile (senza intestazione). */
  text: string;
  /** Dettagli brevi da mostrare nell'intestazione («108 pagine», «2 fogli»). */
  details?: string;
  /** Avviso da riportare all'agente (es. PDF senza testo, troncamento). */
  warning?: string;
}

export type DocumentFamily =
  | "pdf"
  | "xlsx"
  | "xls"
  | "ods"
  | "docx"
  | "doc"
  | "odt"
  | "pptx"
  | "ppt"
  | "zip"
  | "csv"
  | "tsv"
  | "text"
  | "rtf"
  | "epub";

export interface DocumentKind {
  family: DocumentFamily;
  label: string;
}

const KIND_BY_EXTENSION: Record<string, DocumentKind> = {
  pdf: { family: "pdf", label: "PDF" },
  xlsx: { family: "xlsx", label: "foglio Excel" },
  xlsm: { family: "xlsx", label: "foglio Excel" },
  xls: { family: "xls", label: "foglio Excel (formato legacy)" },
  ods: { family: "ods", label: "foglio OpenDocument" },
  docx: { family: "docx", label: "documento Word" },
  doc: { family: "doc", label: "documento Word (formato legacy)" },
  odt: { family: "odt", label: "documento OpenDocument" },
  pptx: { family: "pptx", label: "presentazione PowerPoint" },
  ppt: { family: "ppt", label: "presentazione PowerPoint (formato legacy)" },
  zip: { family: "zip", label: "archivio ZIP" },
  epub: { family: "epub", label: "libro EPUB" },
  csv: { family: "csv", label: "CSV" },
  tsv: { family: "tsv", label: "TSV" },
  rtf: { family: "rtf", label: "documento RTF" },
  txt: { family: "text", label: "testo" },
  text: { family: "text", label: "testo" },
  log: { family: "text", label: "testo" },
  md: { family: "text", label: "Markdown" },
  markdown: { family: "text", label: "Markdown" },
  mdx: { family: "text", label: "Markdown" },
  json: { family: "text", label: "JSON" },
  ndjson: { family: "text", label: "JSON" },
  yml: { family: "text", label: "YAML" },
  yaml: { family: "text", label: "YAML" },
  xml: { family: "text", label: "XML" },
  html: { family: "text", label: "HTML" },
  htm: { family: "text", label: "HTML" },
  svg: { family: "text", label: "SVG" },
  ics: { family: "text", label: "calendario iCalendar" },
  eml: { family: "text", label: "email" },
  vcf: { family: "text", label: "vCard" },
  toml: { family: "text", label: "TOML" },
  ini: { family: "text", label: "INI" },
  cfg: { family: "text", label: "configurazione" },
  conf: { family: "text", label: "configurazione" },
  srt: { family: "text", label: "sottotitoli" },
  vtt: { family: "text", label: "sottotitoli" },
};

/** Formato del documento dedotto dall'estensione; `null` se non è un documento noto. */
export function documentKindForPath(filePath: string): DocumentKind | null {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return KIND_BY_EXTENSION[ext] ?? null;
}

/** Estensioni per cui `extractDocument` sa produrre testo leggibile. */
export function isExtractableDocumentPath(filePath: string): boolean {
  return documentKindForPath(filePath) !== null;
}

const MAX_EXTRACTED_CHARS = 2_000_000;
const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;

function clampExtracted(text: string, warnings: string[]): string {
  if (text.length <= MAX_EXTRACTED_CHARS) return text;
  warnings.push(
    `testo molto lungo: estratti i primi ${MAX_EXTRACTED_CHARS.toLocaleString("it-IT")} caratteri`,
  );
  return text.slice(0, MAX_EXTRACTED_CHARS);
}

function finalize(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Testo: BOM, UTF-16, fallback Windows-1252
// ---------------------------------------------------------------------------

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("windows-1252").decode(bytes);
    } catch {
      return Buffer.from(bytes).toString("latin1");
    }
  }
}

/** Delimitatore più probabile dell'intestazione di un CSV/TSV (fuori dalle virgolette). */
export function detectCsvDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch] = (counts[ch] ?? 0) + 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 0 ? best[0] : ",";
}

// ---------------------------------------------------------------------------
// XML / ZIP minimi (per docx, xlsx, ods, odt, pptx, epub, zip)
// ---------------------------------------------------------------------------

export function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (whole, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
      }
      return whole;
    },
  );
}

function parseTagAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of raw.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[match[1]!] = decodeXmlEntities(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export function readZipEntries(buffer: Buffer): ZipEntry[] {
  if (buffer.length < 22) {
    throw new DocumentExtractionError("archivio ZIP non valido");
  }
  const minPos = Math.max(0, buffer.length - 65557);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= minPos; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new DocumentExtractionError("archivio ZIP non valido (directory centrale assente)");
  }
  const total = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (centralOffset === 0xffffffff || total === 0xffff) {
    throw new DocumentExtractionError("archivio ZIP64 non supportato");
  }
  const entries: ZipEntry[] = [];
  let pos = centralOffset;
  for (let i = 0; i < total && pos + 46 <= buffer.length; i += 1) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);
    const nameBytes = buffer.subarray(pos + 46, pos + 46 + nameLen);
    const name = new TextDecoder("utf-8").decode(nameBytes);
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function findZipEntry(entries: readonly ZipEntry[], name: string): ZipEntry | undefined {
  const wanted = name.replace(/^\/+/, "").toLowerCase();
  return entries.find((entry) => entry.name.replace(/^\/+/, "").toLowerCase() === wanted);
}

export function readZipEntry(buffer: Buffer, entry: ZipEntry, maxBytes = MAX_ZIP_ENTRY_BYTES): Buffer {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== 0x04034b50) {
    throw new DocumentExtractionError(`voce ZIP non valida: ${entry.name}`);
  }
  const nameLen = buffer.readUInt16LE(offset + 26);
  const extraLen = buffer.readUInt16LE(offset + 28);
  const start = offset + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (end > buffer.length) {
    throw new DocumentExtractionError(`voce ZIP troncata: ${entry.name}`);
  }
  const data = buffer.subarray(start, end);
  if (entry.method === 0) {
    if (data.length > maxBytes) {
      throw new DocumentExtractionError(`voce ZIP troppo grande: ${entry.name}`);
    }
    return Buffer.from(data);
  }
  if (entry.method === 8) {
    try {
      return zlib.inflateRawSync(data, { maxOutputLength: maxBytes });
    } catch {
      throw new DocumentExtractionError(`voce ZIP compressa illeggibile: ${entry.name}`);
    }
  }
  throw new DocumentExtractionError(
    `compressione ZIP non supportata (${entry.method}) in ${entry.name}`,
  );
}

function readZipText(buffer: Buffer, entries: readonly ZipEntry[], name: string): string {
  const entry = findZipEntry(entries, name);
  if (!entry) return "";
  return readZipEntry(buffer, entry).toString("utf8");
}

// ---------------------------------------------------------------------------
// PDF (unpdf)
// ---------------------------------------------------------------------------

async function extractPdf(filePath: string): Promise<ExtractedDocument> {
  let buffer: Buffer;
  try {
    buffer = fs.readFileSync(filePath);
  } catch (error) {
    throw new DocumentExtractionError(
      error instanceof Error ? error.message : "file non leggibile",
    );
  }
  if (buffer.length === 0) throw new DocumentExtractionError("file vuoto");
  let pages: number | null = null;
  let text = "";
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: true });
    pages = result.totalPages;
    text = result.text;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new DocumentExtractionError(
      `PDF non valido o danneggiato${reason ? ` (${reason.slice(0, 160)})` : ""}`,
    );
  }
  const warnings: string[] = [];
  if (text.replace(/\s+/g, "").length === 0) {
    warnings.push(
      "il PDF non contiene testo estraibile (probabilmente è una scansione: serve OCR o le immagini delle pagine)",
    );
  }
  return {
    family: "pdf",
    label: "PDF",
    text: clampExtracted(finalize(text), warnings),
    ...(pages !== null ? { details: `${pages} ${pages === 1 ? "pagina" : "pagine"}` } : {}),
    ...(warnings.length > 0 ? { warning: warnings.join("; ") } : {}),
  };
}

// ---------------------------------------------------------------------------
// XLSX / XLSM
// ---------------------------------------------------------------------------

const DATE_NUMFMT_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46,
  47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

function parseSharedStrings(xml: string): string[] {
  const result: string[] = [];
  for (const match of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const content = match[1]!.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
    let text = "";
    for (const run of content.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
      text += decodeXmlEntities(run[1]!);
    }
    result.push(text);
  }
  return result;
}

function looksLikeDateFormat(code: string): boolean {
  const cleaned = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, "");
  if (/^[#0.,% ]+$/.test(cleaned)) return false;
  return /[ymdhs]/i.test(cleaned);
}

function parseExcelDateStyles(xml: string): boolean[] {
  const custom = new Map<number, string>();
  for (const match of xml.matchAll(/<numFmt\b[^>]*>/g)) {
    const attrs = parseTagAttributes(match[0]);
    if (attrs.numFmtId && attrs.formatCode) {
      custom.set(Number(attrs.numFmtId), attrs.formatCode);
    }
  }
  const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? "";
  const result: boolean[] = [];
  for (const match of block.matchAll(/<xf\b[^>]*?\/?>/g)) {
    const attrs = parseTagAttributes(match[0]);
    const numFmtId = Number(attrs.numFmtId ?? 0);
    let isDate = DATE_NUMFMT_IDS.has(numFmtId);
    const code = custom.get(numFmtId);
    if (!isDate && code) isDate = looksLikeDateFormat(code);
    result.push(isDate);
  }
  return result;
}

function columnIndexFromRef(ref: string): number {
  const letters = /^([A-Za-z]+)/.exec(ref)?.[1];
  if (!letters) return -1;
  let index = 0;
  for (const ch of letters.toUpperCase()) {
    index = index * 26 + (ch.charCodeAt(0) - 64);
  }
  return index - 1;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatExcelSerial(serial: number): string {
  if (!Number.isFinite(serial) || serial < 0) return String(serial);
  const wholeDays = Math.floor(serial);
  const fraction = serial - wholeDays;
  const ms = Date.UTC(1899, 11, 30) + wholeDays * 86_400_000 + Math.round(fraction * 86_400_000);
  const date = new Date(ms);
  const day = `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  if (wholeDays === 0 && !Number.isInteger(serial)) {
    return `${pad2(hours)}:${pad2(minutes)}`;
  }
  if (hours === 0 && minutes === 0) return day;
  return `${day} ${pad2(hours)}:${pad2(minutes)}`;
}

function sanitizeTableCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\t/g, " ").trim();
}

function cellTextRuns(xml: string): string {
  let text = "";
  for (const run of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
    text += decodeXmlEntities(run[1]!);
  }
  return text;
}

function parseSheetRows(
  xml: string,
  sharedStrings: readonly string[],
  dateStyles: readonly boolean[],
): string[][] {
  const rows: string[][] = [];
  const sheetData = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
  for (const rowMatch of sheetData.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowXml = rowMatch[1]!;
    const cells = new Map<number, string>();
    let maxCol = -1;
    for (const cellMatch of rowXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = parseTagAttributes(cellMatch[1]!);
      const body = cellMatch[2] ?? "";
      const parsedCol = attrs.r ? columnIndexFromRef(attrs.r) : -1;
      const col = parsedCol >= 0 ? parsedCol : maxCol + 1;
      const type = attrs.t ?? "";
      const valueNode = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const inlineNode = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1];
      let value = "";
      if (type === "inlineStr" || (inlineNode !== undefined && valueNode === undefined)) {
        value = cellTextRuns(inlineNode ?? body);
      } else if (type === "s") {
        const index = Number(valueNode ?? "");
        value = Number.isInteger(index) ? (sharedStrings[index] ?? "") : "";
      } else if (type === "b") {
        value = valueNode === "1" ? "TRUE" : "FALSE";
      } else if (type === "str") {
        value = decodeXmlEntities(valueNode ?? "");
      } else if (type === "e") {
        value = decodeXmlEntities(valueNode ?? "");
      } else if (valueNode !== undefined) {
        const raw = decodeXmlEntities(valueNode.trim());
        const numeric = Number(raw);
        const styleIndex = attrs.s !== undefined ? Number(attrs.s) : -1;
        if (
          raw !== "" &&
          Number.isFinite(numeric) &&
          styleIndex >= 0 &&
          dateStyles[styleIndex] === true
        ) {
          value = formatExcelSerial(numeric);
        } else {
          value = raw;
        }
      }
      cells.set(col, sanitizeTableCell(value));
      if (col > maxCol) maxCol = col;
    }
    if (maxCol < 0) continue;
    const row: string[] = [];
    for (let i = 0; i <= maxCol; i += 1) row.push(cells.get(i) ?? "");
    while (row.length > 0 && row[row.length - 1] === "") row.pop();
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

function extractXlsx(buffer: Buffer): ExtractedDocument {
  const entries = readZipEntries(buffer);
  const workbook = readZipText(buffer, entries, "xl/workbook.xml");
  const relsXml = readZipText(buffer, entries, "xl/_rels/workbook.xml.rels");
  const rels = new Map<string, string>();
  for (const match of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const attrs = parseTagAttributes(match[0]);
    if (!attrs.Id || !attrs.Target) continue;
    const target = attrs.Target.replace(/^\/+/, "");
    rels.set(attrs.Id, target.startsWith("xl/") ? target : `xl/${target}`);
  }

  interface SheetRef {
    name: string;
    path: string;
    hidden: boolean;
  }
  const sheets: SheetRef[] = [];
  for (const match of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const attrs = parseTagAttributes(match[1]!);
    const name = attrs.name ?? `Foglio ${sheets.length + 1}`;
    const relId = attrs["r:id"] ?? attrs.id ?? "";
    const target = rels.get(relId);
    if (target) {
      sheets.push({
        name,
        path: target.replace(/\\/g, "/"),
        hidden: attrs.state === "hidden" || attrs.state === "veryHidden",
      });
    }
  }
  if (sheets.length === 0) {
    const fallback = entries
      .filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    fallback.forEach((entry, index) =>
      sheets.push({ name: `Foglio ${index + 1}`, path: entry.name, hidden: false }),
    );
  }
  if (sheets.length === 0) {
    throw new DocumentExtractionError("nessun foglio trovato nel file Excel");
  }

  const sharedStrings = parseSharedStrings(readZipText(buffer, entries, "xl/sharedStrings.xml"));
  const dateStyles = parseExcelDateStyles(readZipText(buffer, entries, "xl/styles.xml"));
  const warnings: string[] = [];
  const chunks: string[] = [];
  for (const sheet of sheets) {
    const xml = readZipText(buffer, entries, sheet.path);
    if (!xml) {
      chunks.push(`### Foglio: ${sheet.name}${sheet.hidden ? " (nascosto)" : ""}\n(foglio illeggibile o assente)`);
      continue;
    }
    const rows = parseSheetRows(xml, sharedStrings, dateStyles);
    const body = rows.length > 0 ? rows.map((row) => row.join("\t")).join("\n") : "(foglio vuoto)";
    chunks.push(`### Foglio: ${sheet.name}${sheet.hidden ? " (nascosto)" : ""}\n${body}`);
  }
  return {
    family: "xlsx",
    label: "foglio Excel",
    text: clampExtracted(chunks.join("\n\n"), warnings),
    details: `${sheets.length} ${sheets.length === 1 ? "foglio" : "fogli"}`,
    ...(warnings.length > 0 ? { warning: warnings.join("; ") } : {}),
  };
}

// ---------------------------------------------------------------------------
// DOCX / ODT / ODS / PPTX / EPUB
// ---------------------------------------------------------------------------

function stripTagsToText(xml: string): string {
  let text = xml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:br\b[^>]*\/>/g, "\n")
    .replace(/<w:cr\b[^>]*\/>/g, "\n")
    .replace(/<text:tab\b[^>]*\/>/g, "\t")
    .replace(/<text:line-break\b[^>]*\/>/g, "\n")
    .replace(/<text:s\b[^>]*\/>/g, " ")
    .replace(/<a:br\b[^>]*\/>/g, "\n")
    .replace(/<\/w:tc>/g, "\t")
    .replace(/<\/w:tr>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/text:p>/g, "\n")
    .replace(/<\/text:h>/g, "\n")
    .replace(/<\/a:p>/g, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n");
  // Via i tag, tenendo il testo: le entità si decodificano DOPO, così `<` scritto come
  // `&lt;` nel documento non viene scambiato per un tag.
  text = text.replace(/<[^>]*>/g, "");
  text = decodeXmlEntities(text);
  return finalize(text.replace(/\n+\t/g, "\t"));
}

function extractDocx(buffer: Buffer): ExtractedDocument {
  const entries = readZipEntries(buffer);
  const xml = readZipText(buffer, entries, "word/document.xml");
  if (!xml) throw new DocumentExtractionError("documento Word senza word/document.xml");
  const text = stripTagsToText(xml);
  return {
    family: "docx",
    label: "documento Word",
    text: clampExtracted(text, []),
    details: text.length > 0 ? undefined : "nessun testo",
  };
}

function extractOdt(buffer: Buffer): ExtractedDocument {
  const entries = readZipEntries(buffer);
  const xml = readZipText(buffer, entries, "content.xml");
  if (!xml) throw new DocumentExtractionError("documento OpenDocument senza content.xml");
  return {
    family: "odt",
    label: "documento OpenDocument",
    text: clampExtracted(stripTagsToText(xml), []),
  };
}

function odsCellText(cellBody: string, attrs: Record<string, string>): string {
  const paragraphs: string[] = [];
  for (const p of cellBody.matchAll(/<text:p\b[^>]*>([\s\S]*?)<\/text:p>/g)) {
    const inner = decodeXmlEntities(p[1]!.replace(/<[^>]*>/g, "")).trim();
    if (inner) paragraphs.push(inner);
  }
  if (paragraphs.length > 0) return paragraphs.join(" ");
  const value = attrs["office:value"] ?? attrs["office:date-value"] ?? attrs["office:time-value"];
  return value ? decodeXmlEntities(value) : "";
}

function extractOds(buffer: Buffer): ExtractedDocument {
  const entries = readZipEntries(buffer);
  const xml = readZipText(buffer, entries, "content.xml");
  if (!xml) throw new DocumentExtractionError("foglio OpenDocument senza content.xml");
  const chunks: string[] = [];
  let tableCount = 0;
  for (const table of xml.matchAll(/<table:table\b([^>]*)>([\s\S]*?)<\/table:table>/g)) {
    tableCount += 1;
    const tableAttrs = parseTagAttributes(table[1]!);
    const name = tableAttrs["table:name"] ?? `Foglio ${tableCount}`;
    const lines: string[] = [];
    for (const row of table[2]!.matchAll(/<table:table-row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-row>)/g)) {
      const rowAttrs = parseTagAttributes(row[1]!);
      const repeatRows = Math.max(1, Math.min(200, Number(rowAttrs["table:number-rows-repeated"] ?? 1) || 1));
      const rowBody = row[2] ?? "";
      const cells: string[] = [];
      for (const cell of rowBody.matchAll(/<table:(?:table-cell|covered-table-cell)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:table-cell|covered-table-cell)>)/g)) {
        const cellAttrs = parseTagAttributes(cell[1]!);
        const repeatCols = Math.max(1, Math.min(200, Number(cellAttrs["table:number-columns-repeated"] ?? 1) || 1));
        const value = sanitizeTableCell(odsCellText(cell[2] ?? "", cellAttrs));
        for (let i = 0; i < repeatCols; i += 1) cells.push(value);
      }
      while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
      if (cells.length > 0) {
        const line = cells.join("\t");
        for (let i = 0; i < repeatRows; i += 1) lines.push(line);
      }
    }
    chunks.push(`### Foglio: ${name}\n${lines.length > 0 ? lines.join("\n") : "(foglio vuoto)"}`);
  }
  if (tableCount === 0) throw new DocumentExtractionError("nessun foglio trovato nel file ODS");
  return {
    family: "ods",
    label: "foglio OpenDocument",
    text: clampExtracted(chunks.join("\n\n"), []),
    details: `${tableCount} ${tableCount === 1 ? "foglio" : "fogli"}`,
  };
}

function extractPptx(buffer: Buffer): ExtractedDocument {
  const entries = readZipEntries(buffer);
  const slides = entries
    .map((entry) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(entry.name);
      return match ? { entry, number: Number(match[1]) } : null;
    })
    .filter((item): item is { entry: ZipEntry; number: number } => item !== null)
    .sort((a, b) => a.number - b.number);
  if (slides.length === 0) {
    throw new DocumentExtractionError("nessuna diapositiva trovata nella presentazione");
  }
  const chunks: string[] = [];
  for (const slide of slides) {
    const xml = readZipEntry(buffer, slide.entry).toString("utf8");
    chunks.push(`### Slide ${slide.number}\n${stripTagsToText(xml) || "(vuota)"}`);
  }
  return {
    family: "pptx",
    label: "presentazione PowerPoint",
    text: clampExtracted(chunks.join("\n\n"), []),
    details: `${slides.length} ${slides.length === 1 ? "diapositiva" : "diapositive"}`,
  };
}

function extractEpub(buffer: Buffer): ExtractedDocument {
  const entries = readZipEntries(buffer);
  const container = readZipText(buffer, entries, "META-INF/container.xml");
  const rootfile = /<rootfile\b[^>]*full-path\s*=\s*"([^"]+)"/i.exec(container)?.[1];
  if (!rootfile) throw new DocumentExtractionError("EPUB senza OPF (META-INF/container.xml)");
  const opf = readZipText(buffer, entries, rootfile);
  const base = rootfile.includes("/") ? rootfile.slice(0, rootfile.lastIndexOf("/") + 1) : "";
  const manifest = new Map<string, string>();
  for (const item of opf.matchAll(/<item\b[^>]*>/g)) {
    const attrs = parseTagAttributes(item[0]);
    if (attrs.id && attrs.href) {
      manifest.set(attrs.id, base + decodeURIComponent(attrs.href));
    }
  }
  const spineIds = [...opf.matchAll(/<itemref\b[^>]*idref\s*=\s*"([^"]+)"/g)].map((m) => m[1]!);
  const chunks: string[] = [];
  for (const id of spineIds) {
    const href = manifest.get(id);
    if (!href) continue;
    const xml = readZipText(buffer, entries, href);
    if (!xml) continue;
    const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xml)?.[1] ?? xml;
    const text = stripTagsToText(body);
    if (text) chunks.push(text);
  }
  return {
    family: "epub",
    label: "libro EPUB",
    text: clampExtracted(chunks.join("\n\n"), []),
  };
}

function extractZipListing(buffer: Buffer): ExtractedDocument {
  const entries = readZipEntries(buffer);
  const files = entries.filter((entry) => !entry.name.endsWith("/"));
  const shown = files.slice(0, 500);
  const lines = shown.map(
    (entry) =>
      `${entry.name}\t${entry.uncompressedSize >= 0 ? `${Math.max(0, entry.uncompressedSize)} byte` : "?"}`,
  );
  const warnings: string[] = [];
  if (files.length > shown.length) {
    warnings.push(`mostrate ${shown.length} di ${files.length} voci`);
  }
  return {
    family: "zip",
    label: "archivio ZIP",
    text: `Contenuto dell'archivio (percorso\tdimensione):\n${lines.join("\n")}`,
    details: `${files.length} ${files.length === 1 ? "file" : "file"}`,
    ...(warnings.length > 0 ? { warning: warnings.join("; ") } : {}),
  };
}

// ---------------------------------------------------------------------------
// RTF (semplificato)
// ---------------------------------------------------------------------------

const RTF_SKIP_DESTINATIONS = new Set([
  "fonttbl",
  "colortbl",
  "stylesheet",
  "info",
  "pict",
  "object",
  "header",
  "footer",
  "headerl",
  "headerr",
  "footerl",
  "footerr",
  "listtable",
  "listoverridetable",
  "rsidtbl",
  "generator",
  "xmlnstbl",
  "themedata",
  "colorschememapping",
  "latentstyles",
  "datastore",
]);

export function extractRtfText(input: string): string {
  let out = "";
  let i = 0;
  const stack: Array<{ skip: boolean }> = [];
  let skip = false;
  const decodeCp1252 = (code: number): string => {
    try {
      return new TextDecoder("windows-1252").decode(new Uint8Array([code]));
    } catch {
      return String.fromCharCode(code);
    }
  };
  while (i < input.length) {
    const ch = input[i]!;
    if (ch === "{") {
      stack.push({ skip });
      i += 1;
      // Gruppo di destinazione: {\*\...} oppure {\fonttbl ...}
      if (input[i] === "\\") {
        const star = input[i + 1] === "*";
        const word = /^\\([a-zA-Z]+)/.exec(input.slice(i))?.[1]?.toLowerCase() ?? "";
        if (star || RTF_SKIP_DESTINATIONS.has(word)) skip = true;
      }
      continue;
    }
    if (ch === "}") {
      const prev = stack.pop();
      skip = prev?.skip ?? false;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      const rest = input.slice(i);
      const hex = /^\\'([0-9a-fA-F]{2})/.exec(rest);
      if (hex) {
        if (!skip) out += decodeCp1252(Number.parseInt(hex[1]!, 16));
        i += 4;
        continue;
      }
      const unicode = /^\\u(-?\d+)\??/.exec(rest);
      if (unicode) {
        if (!skip) {
          const code = (Number(unicode[1]) + 65536) % 65536;
          out += String.fromCharCode(code);
        }
        i += unicode[0].length;
        continue;
      }
      const word = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rest);
      if (word) {
        const name = word[1]!.toLowerCase();
        if (!skip) {
          if (name === "par" || name === "line") out += "\n";
          else if (name === "tab") out += "\t";
        }
        i += word[0].length;
        continue;
      }
      // Simbolo escapato (\\, \{, \}): si tiene il carattere.
      if (!skip && input[i + 1]) out += input[i + 1];
      i += 2;
      continue;
    }
    if (!skip) out += ch;
    i += 1;
  }
  return finalize(out);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function extractDocument(filePath: string): Promise<ExtractedDocument> {
  const kind = documentKindForPath(filePath);
  if (!kind) {
    throw new DocumentExtractionError("formato non riconosciuto");
  }
  const ext = path.extname(filePath).slice(1).toLowerCase();
  switch (kind.family) {
    case "pdf":
      return extractPdf(filePath);
    case "xlsx": {
      const buffer = fs.readFileSync(filePath);
      try {
        return extractXlsx(buffer);
      } catch (error) {
        if (error instanceof DocumentExtractionError) throw error;
        throw new DocumentExtractionError(
          error instanceof Error ? error.message : "foglio Excel illeggibile",
        );
      }
    }
    case "xls":
      throw new DocumentExtractionError(
        "il formato Excel legacy .xls non è supportato: chiedi di salvarlo come .xlsx o .csv",
      );
    case "ods": {
      const buffer = fs.readFileSync(filePath);
      try {
        return extractOds(buffer);
      } catch (error) {
        if (error instanceof DocumentExtractionError) throw error;
        throw new DocumentExtractionError(
          error instanceof Error ? error.message : "foglio OpenDocument illeggibile",
        );
      }
    }
    case "docx": {
      const buffer = fs.readFileSync(filePath);
      try {
        return extractDocx(buffer);
      } catch (error) {
        if (error instanceof DocumentExtractionError) throw error;
        throw new DocumentExtractionError(
          error instanceof Error ? error.message : "documento Word illeggibile",
        );
      }
    }
    case "doc":
      throw new DocumentExtractionError(
        "il formato Word legacy .doc non è supportato: chiedi di salvarlo come .docx o PDF",
      );
    case "odt": {
      const buffer = fs.readFileSync(filePath);
      try {
        return extractOdt(buffer);
      } catch (error) {
        if (error instanceof DocumentExtractionError) throw error;
        throw new DocumentExtractionError(
          error instanceof Error ? error.message : "documento OpenDocument illeggibile",
        );
      }
    }
    case "pptx": {
      const buffer = fs.readFileSync(filePath);
      try {
        return extractPptx(buffer);
      } catch (error) {
        if (error instanceof DocumentExtractionError) throw error;
        throw new DocumentExtractionError(
          error instanceof Error ? error.message : "presentazione PowerPoint illeggibile",
        );
      }
    }
    case "ppt":
      throw new DocumentExtractionError(
        "il formato PowerPoint legacy .ppt non è supportato: chiedi di salvarlo come .pptx o PDF",
      );
    case "zip": {
      const buffer = fs.readFileSync(filePath);
      try {
        return extractZipListing(buffer);
      } catch (error) {
        if (error instanceof DocumentExtractionError) throw error;
        throw new DocumentExtractionError(
          error instanceof Error ? error.message : "archivio ZIP illeggibile",
        );
      }
    }
    case "epub": {
      const buffer = fs.readFileSync(filePath);
      try {
        return extractEpub(buffer);
      } catch (error) {
        if (error instanceof DocumentExtractionError) throw error;
        throw new DocumentExtractionError(
          error instanceof Error ? error.message : "EPUB illeggibile",
        );
      }
    }
    case "csv":
    case "tsv": {
      const text = decodeTextBytes(fs.readFileSync(filePath));
      const delimiter = ext === "tsv" ? "\t" : detectCsvDelimiter(text);
      return {
        family: kind.family,
        label: kind.label,
        text: finalize(text),
        details: `delimitatore ${delimiter === "\t" ? "TAB" : `«${delimiter}»`}`,
      };
    }
    case "rtf": {
      const text = extractRtfText(decodeTextBytes(fs.readFileSync(filePath)));
      return { family: "rtf", label: kind.label, text };
    }
    case "text": {
      const text = decodeTextBytes(fs.readFileSync(filePath));
      return { family: "text", label: kind.label, text: finalize(text) };
    }
    default:
      throw new DocumentExtractionError("formato non riconosciuto");
  }
}
