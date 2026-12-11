import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import { db as defaultDb } from "../db/client";
import { attachments } from "../db/schema";
import type { CustomToolDefinition, ToolContext } from "../registry/types";
import {
  MAX_ATTACHMENT_BYTES,
  attachmentPathFor,
  sanitizeFilename,
} from "../attachments/storage";
import {
  ToolPolicyViolationError,
  assertRealPathUnder,
  type ResolvedToolPolicy,
} from "../pi/toolPolicy";
import { fromContainerWorkspacePath, isInsideWorkspace } from "./paths";

export const DELIVER_FILE_TOOL = "deliver_file";

/**
 * Consegna uno o più file all'utente: li copia nello storage degli allegati (così
 * sopravvivono al reset del workspace) e li lega al messaggio dell'assistente, dove
 * compaiono come allegati scaricabili.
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
  /** Policy del turno (ticket 130): serve per il guardiano symlink-safe. */
  policy?: ResolvedToolPolicy;
}): CustomToolDefinition[] {
  const db = params.database ?? defaultDb;

  /** Consegna un singolo file e restituisce la riga da riportare al modello. */
  const deliverOne = async (
    raw: string,
    shownNameOverride?: string,
  ): Promise<{ ok: boolean; line: string }> => {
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
      return {
        ok: false,
        line: `- "${raw}": fuori dal workspace dell'agente, non consegnato.`,
      };
    }

    // Symlink risolti (ticket 130): un link dentro il workspace che punta a
    // `pi-home/auth.json` non deve trasformare la consegna in un'esfiltrazione.
    let realPath: string;
    try {
      realPath = assertRealPathUnder(params.workspaceDir, resolved);
    } catch (error) {
      if (error instanceof ToolPolicyViolationError) {
        return {
          ok: false,
          line: `- "${raw}": fuori dal workspace dell'agente, non consegnato.`,
        };
      }
      throw error;
    }

    if (!fs.existsSync(realPath) || !fs.statSync(realPath).isFile()) {
      return {
        ok: false,
        line: `- "${raw}": file non trovato. Controlla il percorso nel workspace.`,
      };
    }

    const size = fs.statSync(realPath).size;
    if (size === 0) {
      return { ok: false, line: `- "${raw}": file vuoto, non consegnato.` };
    }
    if (size > MAX_ATTACHMENT_BYTES) {
      return {
        ok: false,
        line: `- "${raw}": ${Math.round(size / 1024 / 1024)} MB, oltre il limite di ${Math.round(
          MAX_ATTACHMENT_BYTES / 1024 / 1024,
        )} MB. Riducilo o spezzalo.`,
      };
    }

    const messageId = params.assistantMessageId();
    if (!messageId) {
      return {
        ok: false,
        line: `- "${raw}": nessun messaggio attivo a cui legarlo.`,
      };
    }

    const shownName = sanitizeFilename(
      shownNameOverride?.trim() ? shownNameOverride : path.basename(realPath),
    );
    const mime = guessMimeFromExtension(path.extname(realPath).toLowerCase());

    const id = crypto.randomUUID();
    const target = attachmentPathFor(params.ctx.userId, id, params.dataDir);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(realPath, target);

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

    // Annuncio immediato: senza questo la UI scopre l'allegato solo ricaricando.
    params.ctx.emitDelivered?.({
      id,
      filename: shownName,
      mime,
      size,
      url: `/api/attachments/${id}`,
    });

    return {
      ok: true,
      line: `- "${shownName}" (${size} byte) consegnato: l'utente lo vede sotto la risposta. Resta anche in ${raw}.`,
    };
  };

  return [
    {
      name: DELIVER_FILE_TOOL,
      label: "Consegno il file...",
      description:
        "Consegna all'utente uno o più file del suo workspace: compaiono come allegati scaricabili sotto la risposta. Passa `paths` per più file in una volta, oppure `path` per uno solo. I file non vengono spostati né cancellati, solo copiati. Massimo 20 MB per file.",
      parameters: Type.Object({
        path: Type.Optional(
          Type.String({ description: "Percorso del file nel workspace, es. out/report.pdf" }),
        ),
        paths: Type.Optional(
          Type.Array(Type.String(), {
            description: "Più percorsi insieme, es. [\"out/a.pdf\", \"out/b.csv\"]",
          }),
        ),
        filename: Type.Optional(
          Type.String({ description: "Nome da mostrare (solo con un file; default: nome del file)" }),
        ),
      }),
      async execute(
        _toolCallId: string,
        input: { path?: string; paths?: string[]; filename?: string },
      ) {
        const targets = [
          ...(typeof input?.path === "string" && input.path.trim() ? [input.path] : []),
          ...(Array.isArray(input?.paths)
            ? input.paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
            : []),
        ];

        if (targets.length === 0) {
          return text(
            "Serve almeno un percorso: usa `path` (un file) o `paths` (più file).",
          );
        }

        const results: string[] = [];
        let delivered = 0;
        for (const target of targets.slice(0, 10)) {
          const single =
            targets.length === 1 && typeof input?.filename === "string"
              ? input.filename
              : undefined;
          const outcome = await deliverOne(target, single);
          if (outcome.ok) delivered += 1;
          results.push(outcome.line);
        }

        return text(
          `${delivered}/${targets.length} file consegnati.\n${results.join("\n")}`,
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
