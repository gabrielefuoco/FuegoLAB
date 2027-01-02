/**
 * Con la shell attiva l'agente può leggere, convertire e manipolare qualsiasi cosa:
 * limitare i tipi in upload sarebbe solo un ostacolo. Senza shell resta la lista.
 */
export type AttachmentPolicy = "list" | "any";

/** Limite per singolo allegato: la stessa cifra vale lato server (che la impone). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/**
 * Tipi ammessi, con l'estensione usata per il nome. Sta qui perché la usano entrambi:
 * il server per rifiutare, il browser per filtrare il selettore di file. Una sola lista,
 * quindi nessuna deriva fra client e server.
 *
 * Oltre a immagini, PDF, testo e Office ci sono i formati che il lettore del Core sa
 * estrarre in testo (CSV/TSV, fogli e documenti OpenDocument, presentazioni, RTF, ZIP):
 * l'upload non rifiuta un file che l'agente saprebbe leggere.
 */
export const ALLOWED_ATTACHMENT_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "text/tab-separated-values": "tsv",
  "application/json": "json",
  "application/yaml": "yaml",
  "application/xml": "xml",
  "text/html": "html",
  "application/rtf": "rtf",
  "application/zip": "zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "doc",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel.sheet.macroenabled.12": "xlsm",
  "application/vnd.ms-excel": "xls",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/epub+zip": "epub",
  "text/calendar": "ics",
  "message/rfc822": "eml",
};

/**
 * Estensioni conosciute → MIME canonico. Serve perché il browser (e il sistema operativo)
 * a volte manda un tipo generico o sbagliato: un CSV di Excel arriva come
 * `application/vnd.ms-excel`, un `.xlsx` come `application/octet-stream`, un `.jpg` come
 * `image/jpg`. Decide l'estensione, che è quella del nome che l'utente vede.
 */
export const EXTENSION_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  avif: "image/avif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  txt: "text/plain",
  text: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  mdx: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  ndjson: "application/json",
  yml: "application/yaml",
  yaml: "application/yaml",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  rtf: "application/rtf",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  odt: "application/vnd.oasis.opendocument.text",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroenabled.12",
  xls: "application/vnd.ms-excel",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  epub: "application/epub+zip",
  ics: "text/calendar",
  eml: "message/rfc822",
};

/** Estensione (senza punto) del nome del file, minuscola; `""` se non c'è. */
export function extensionOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** MIME canonico dedotto dall'estensione, `null` se l'estensione non è nota. */
export function mimeFromExtension(filename: string): string | null {
  const ext = extensionOf(filename);
  return ext ? (EXTENSION_MIME[ext] ?? null) : null;
}

/**
 * Il MIME con cui **registrare** un file caricato: se l'estensione è nota vale il suo
 * canonico (corregge `octet-stream`, `image/jpg`, CSV come `vnd.ms-excel`, ecc.);
 * altrimenti resta quello dichiarato dal client.
 */
export function resolveAttachmentMime(filename: string, declaredMime: string): string {
  const declared = declaredMime.split(";")[0]?.trim().toLowerCase() ?? "";
  const byExtension = mimeFromExtension(filename);
  if (byExtension && ALLOWED_ATTACHMENT_MIME[byExtension]) return byExtension;
  return declared || "application/octet-stream";
}

/** `true` se il file è nella lista ammessa (per estensione o MIME dichiarato). */
export function isAllowedAttachment(filename: string, declaredMime: string): boolean {
  return Boolean(ALLOWED_ATTACHMENT_MIME[resolveAttachmentMime(filename, declaredMime)]);
}

/** Valore per l'attributo `accept` dell'input file: MIME e estensioni (i browser variano). */
export const ATTACHMENT_ACCEPT = [
  ...Object.keys(ALLOWED_ATTACHMENT_MIME),
  ...Object.entries(EXTENSION_MIME)
    .filter(([, mime]) => Boolean(ALLOWED_ATTACHMENT_MIME[mime]))
    .map(([ext]) => `.${ext}`),
].join(",");

export function extensionForMime(mime: string): string | null {
  const normalized = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  return ALLOWED_ATTACHMENT_MIME[normalized] ?? null;
}

/** Taglia leggibile: 990 B, 12 KB, 3,4 MB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb < 10 ? 1 : 0).replace(".", ",")} MB`;
}
