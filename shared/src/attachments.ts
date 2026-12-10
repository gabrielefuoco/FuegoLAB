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
 */
export const ALLOWED_ATTACHMENT_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
  "application/zip": "zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

/** Valore per l'attributo `accept` dell'input file. */
export const ATTACHMENT_ACCEPT = Object.keys(ALLOWED_ATTACHMENT_MIME).join(",");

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
