import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import { db as defaultDb } from "../db/client";
import { attachments } from "../db/schema";
import type { ToolContext } from "../registry/types";
import type { CustomToolDefinition } from "../registry/types";
import {
  MAX_ATTACHMENT_BYTES,
  attachmentPathFor,
  sanitizeFilename,
} from "../attachments/storage";
import { fromContainerWorkspacePath, isInsideWorkspace } from "./paths";

export const DELIVER_FILE_TOOL = "deliver_file";

/**
 * Consegna un file all'utente: lo copia dallo storage degli allegati (così sopravvive al
 * reset del workspace) e lo lega al messaggio dell'assistente, dove compare come
 * allegato scaricabile.
 *
 * Senza questo, l'agente può produrre file in `out/` ma non hai modo di prenderli: la
 * metà in uscita del giro.
 */
export function createDeliverFileTool(params: {
  ctx: ToolContext;
  workspaceDir: string;
  /** Id del messaggio dell'assistente a cui legare i file. */
  assistantMessageId: () => string | undefined;
  dataDir?: string;
  database?: typeof defaultDb;
}): CustomToolDefinition[] {
  const db = params.database ?? defaultDb;

  return [
    {
      name: DELIVER_FILE_TOOL,
      label: "Consegno il file...",
      description:
        "Consegna all'utente un file del suo workspace, che comparirà come allegato scaricabile sotto la risposta. Usa un percorso del workspace (es. out/report.pdf); il file non viene spostato né cancellato, solo copiato. Massimo 20 MB.",
      parameters: Type.Object({
        path: Type.String({ description: "Percorso del file nel workspace, es. out/report.pdf" }),
        filename: Type.Optional(
          Type.String({ description: "Nome da mostrare (default: nome del file)" }),
        ),
      }),
      async execute(
        _toolCallId: string,
        input: { path?: string; filename?: string },
      ) {
        const raw = typeof input?.path === "string" ? input.path : "";
        const fromContainer = fromContainerWorkspacePath(
          params.ctx.userId,
          params.ctx.agentId,
          raw,
        );
        const resolved =
          fromContainer !== null
            ? fromContainer === ""
              ? params.workspaceDir
              : path.join(params.workspaceDir, fromContainer)
            : path.isAbsolute(raw)
              ? raw
              : path.join(params.workspaceDir, raw);

        if (!isInsideWorkspace(params.workspaceDir, resolved)) {
          return text(
            `Non posso consegnare "${raw}": è fuori dal workspace dell'agente.`,
          );
        }
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          return text(`File non trovato: ${raw}. Controlla il percorso nel workspace.`);
        }

        const size = fs.statSync(resolved).size;
        if (size === 0) return text(`"${raw}" è vuoto: non lo consegno.`);
        if (size > MAX_ATTACHMENT_BYTES) {
          return text(
            `"${raw}" è ${Math.round(size / 1024 / 1024)} MB: oltre il limite di ${Math.round(
              MAX_ATTACHMENT_BYTES / 1024 / 1024,
            )} MB. Riducilo o spezzalo.`,
          );
        }

        const messageId = params.assistantMessageId();
        if (!messageId) {
          return text("Non riesco a legare il file alla risposta: nessun messaggio attivo.");
        }

        const shownName = sanitizeFilename(
          typeof input?.filename === "string" && input.filename.trim()
            ? input.filename
            : path.basename(resolved),
        );
        // Alla rovescia: qui l'estensione dice il mime, non il contrario.
        const mime = guessMimeFromExtension(path.extname(resolved).toLowerCase());

        const id = crypto.randomUUID();
        const target = attachmentPathFor(params.ctx.userId, id, params.dataDir);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(resolved, target);

        await db.insert(attachments).values({
          id,
          userId: params.ctx.userId,
          chatId: params.ctx.chatId,
          messageId,
          filename: shownName,
          mime,
          size,
          createdAt: new Date(),
        });

        return text(
          `Consegnato "${shownName}" (${size} byte): l'utente lo vede come allegato scaricabile sotto la risposta. Il file resta anche in ${raw}.`,
        );
      },
    } as CustomToolDefinition,
  ];
}

function text(value: string) {
  return {
    content: [{ type: "text" as const, text: value }],
    details: {},
  };
}

const EXTENSION_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".zip": "application/zip",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function guessMimeFromExtension(ext: string): string {
  return EXTENSION_MIME[ext] ?? "application/octet-stream";
}
