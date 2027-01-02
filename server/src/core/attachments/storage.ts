import fs from "node:fs";
import path from "node:path";
import {
  ALLOWED_ATTACHMENT_MIME,
  MAX_ATTACHMENT_BYTES,
  extensionForMime,
  resolveAttachmentMime,
} from "@fuegolab/shared/attachments";
import { getDataDir, safeResolveUnder } from "../pi/paths";

export {
  MAX_ATTACHMENT_BYTES,
  ALLOWED_ATTACHMENT_MIME as ALLOWED_MIME,
};

export class AttachmentRejected extends Error {
  readonly code = "ATTACHMENT_REJECTED" as const;
  constructor(
    message: string,
    readonly status: 400 | 413 | 415,
  ) {
    super(message);
    this.name = "AttachmentRejected";
  }
}

/**
 * Nome da mostrare: tiene i caratteri leggibili, toglie separatori e caratteri di
 * controllo, limita la lunghezza. Non è un path: il file su disco ha un id.
 */
export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw || "").replace(/[\u0000-\u001f\u007f]/g, "");
  const cleaned = base
    .replace(/[\\/]+/g, "-")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : "allegato";
}

export function attachmentsRootDir(dataDir?: string): string {
  return safeResolveUnder(getDataDir(dataDir), "uploads");
}

/** `<DATA_DIR>/uploads/<userId>/<attachmentId>`: il nome su disco non viene dal client. */
export function attachmentPathFor(
  userId: string,
  attachmentId: string,
  dataDir?: string,
): string {
  return safeResolveUnder(attachmentsRootDir(dataDir), userId, attachmentId);
}

export interface ValidatedUpload {
  filename: string;
  mime: string;
  bytes: Uint8Array;
}

/**
 * Controlla tipo e dimensione **prima** di fidarsi del contenuto: `File.size` viene dal
 * client, quindi si verifica anche la lunghezza reale dei byte.
 */
export function validateUpload(
  input: {
    filename: string;
    mime: string;
    bytes: Uint8Array;
  },
  options: {
    /** Con la shell attiva l'agente sa trattare qualsiasi formato: niente filtro. */
    allowAnyType?: boolean;
  } = {},
): ValidatedUpload {
  // L'estensione corregge i MIME sbagliati/generici del browser (CSV come
  // `vnd.ms-excel`, `.xlsx` come `octet-stream`, `.jpg` come `image/jpg`).
  const mime = resolveAttachmentMime(input.filename, input.mime);
  if (!options.allowAnyType && !ALLOWED_ATTACHMENT_MIME[mime]) {
    throw new AttachmentRejected(
      `Tipo di file non ammesso (${mime === "application/octet-stream" ? "sconosciuto" : mime})`,
      415,
    );
  }
  if (input.bytes.byteLength === 0) {
    throw new AttachmentRejected("Il file è vuoto", 400);
  }
  if (input.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentRejected(
      `File troppo grande (massimo ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB)`,
      413,
    );
  }
  return {
    filename: sanitizeFilename(input.filename),
    mime,
    bytes: input.bytes,
  };
}

export function writeAttachment(
  userId: string,
  attachmentId: string,
  bytes: Uint8Array,
  dataDir?: string,
): string {
  const target = attachmentPathFor(userId, attachmentId, dataDir);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
  return target;
}

export function removeAttachmentFile(
  userId: string,
  attachmentId: string,
  dataDir?: string,
): void {
  try {
    fs.unlinkSync(attachmentPathFor(userId, attachmentId, dataDir));
  } catch {
    // già assente: niente da fare
  }
}
