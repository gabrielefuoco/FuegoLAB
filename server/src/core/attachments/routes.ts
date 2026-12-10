import fs from "node:fs";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { AttachmentDto } from "@personal-os/shared/apps";
import type { AppEnv } from "../auth/types";
import { db as defaultDb } from "../db/client";
import { attachments, chatSessions } from "../db/schema";
import { jsonError } from "../http/errors";
import { getBackendApp } from "../registry";
import { containerWorkspacePath } from "../workspace/paths";
import {
  AttachmentRejected,
  removeAttachmentFile,
  MAX_ATTACHMENT_BYTES,
  attachmentPathFor,
  validateUpload,
  writeAttachment,
} from "./storage";

export interface AttachmentRoutesDeps {
  db?: typeof defaultDb;
  dataDir?: string;
  /** Iniettabile: nei test non serve il registro reale. */
  getApp?: (appId: string) => { agents: Record<string, { toolbox?: { sandbox?: boolean } }> } | undefined;
}

export function serializeAttachment(row: {
  id: string;
  filename: string;
  mime: string;
  size: number;
}): AttachmentDto {
  return {
    id: row.id,
    filename: row.filename,
    mime: row.mime,
    size: row.size,
    url: `/api/attachments/${row.id}`,
  };
}

/**
 * Allegati: caricamento legato a una chat, download riservato al proprietario.
 *
 * Il file viaggia una volta sola (upload → disco) e si scarica con `Content-Disposition`
 * attachment, quindi il browser non prova mai a interpretarlo.
 */
export function createAttachmentRoutes(deps: AttachmentRoutesDeps = {}): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const router = new Hono<AppEnv>();

  // POST /api/chats/:chatId/attachments
  router.post("/chats/:chatId/attachments", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const [chat] = await db
      .select({
        id: chatSessions.id,
        appId: chatSessions.appId,
        agentId: chatSessions.agentId,
      })
      .from(chatSessions)
      .where(and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)));

    if (!chat) return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);

    // L'autorità sui tipi ammessi è qui, non nel browser: se l'agente ha la shell può
    // trattare qualsiasi formato, altrimenti vale la lista.
    const getApp = deps.getApp ?? getBackendApp;
    const agentDef = getApp(chat.appId)?.agents[chat.agentId];
    const allowAnyType = Boolean(agentDef?.toolbox?.sandbox);

    const declared = Number(c.req.header("content-length") ?? "0");
    // Un multipart ha un overhead: il margine evita falsi rifiuti.
    if (Number.isFinite(declared) && declared > MAX_ATTACHMENT_BYTES + 64 * 1024) {
      return jsonError(c, "VALIDATION", "File troppo grande", 413);
    }

    let body: Record<string, unknown>;
    try {
      body = await c.req.parseBody();
    } catch {
      return jsonError(c, "VALIDATION", "Richiesta non valida", 400);
    }

    const file = body["file"];
    if (!(file instanceof File)) {
      return jsonError(c, "VALIDATION", "Serve un file nel campo \"file\"", 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());

    let validated;
    try {
      validated = validateUpload(
        { filename: file.name, mime: file.type, bytes },
        { allowAnyType },
      );
    } catch (error) {
      if (error instanceof AttachmentRejected) {
        return jsonError(c, "VALIDATION", error.message, error.status);
      }
      throw error;
    }

    const id = crypto.randomUUID();
    writeAttachment(user.id, id, validated.bytes, deps.dataDir);

    await db.insert(attachments).values({
      id,
      userId: user.id,
      chatId,
      messageId: null,
      filename: validated.filename,
      mime: validated.mime,
      size: validated.bytes.byteLength,
      createdAt: new Date(),
    });

    return c.json(
      {
        attachment: serializeAttachment({
          id,
          filename: validated.filename,
          mime: validated.mime,
          size: validated.bytes.byteLength,
        }),
      },
      201,
    );
  });

  // GET /api/attachments/:id — solo il proprietario può scaricare
  router.get("/attachments/:id", async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");

    const [row] = await db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), eq(attachments.userId, user.id)));

    // 404 anche per gli allegati altrui: non si conferma che esistano.
    if (!row) return jsonError(c, "NOT_FOUND", "Allegato non trovato", 404);

    let filePath: string;
    try {
      filePath = attachmentPathFor(user.id, row.id, deps.dataDir);
    } catch {
      return jsonError(c, "NOT_FOUND", "Allegato non trovato", 404);
    }

    if (!fs.existsSync(filePath)) {
      return jsonError(c, "NOT_FOUND", "Allegato non trovato", 404);
    }

    const data = fs.readFileSync(filePath);
    const encoded = encodeURIComponent(row.filename);
    return c.body(data, 200, {
      "Content-Type": row.mime,
      "Content-Length": String(data.byteLength),
      "Content-Disposition": `attachment; filename*=UTF-8''${encoded}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
  });

  return router;
}

/**
 * Collega gli allegati al messaggio appena creato. Solo quelli dell'utente, di questa
 * chat e non ancora usati: un id inventato o già consumato viene ignorato.
 */
export async function bindAttachments(
  db: typeof defaultDb,
  params: {
    userId: string;
    chatId: string;
    messageId: string;
    attachmentIds: string[];
  },
): Promise<Array<{ id: string; filename: string; mime: string; size: number }>> {
  const ids = [...new Set(params.attachmentIds)].filter(Boolean);
  if (ids.length === 0) return [];

  const rows = await db
    .select()
    .from(attachments)
    .where(
      and(
        inArray(attachments.id, ids),
        eq(attachments.userId, params.userId),
        eq(attachments.chatId, params.chatId),
        isNull(attachments.messageId),
      ),
    );

  if (rows.length === 0) return [];

  await db
    .update(attachments)
    .set({ messageId: params.messageId })
    .where(
      inArray(
        attachments.id,
        rows.map((r) => r.id),
      ),
    );

  return rows.map((r) => ({
    id: r.id,
    filename: r.filename,
    mime: r.mime,
    size: r.size,
  }));
}

/** Allegati già legati a un messaggio, per la cronologia. */
export async function attachmentsForMessages(
  db: typeof defaultDb,
  messageIds: string[],
): Promise<Map<string, AttachmentDto[]>> {
  const result = new Map<string, AttachmentDto[]>();
  if (messageIds.length === 0) return result;

  const rows = await db
    .select()
    .from(attachments)
    .where(inArray(attachments.messageId, messageIds));

  for (const row of rows) {
    if (!row.messageId) continue;
    const list = result.get(row.messageId) ?? [];
    list.push(serializeAttachment(row));
    result.set(row.messageId, list);
  }
  return result;
}

/**
 * Copia i file nella sandbox della sessione, così l'agente li trova con i suoi strumenti,
 * e restituisce il testo da aggiungere al prompt con i path reali.
 */
/**
 * Copia gli allegati dove l'agente li vede con **entrambi** i canali: se ha un workspace,
 * finiscono in `<workspace>/inbox/` (percorso `/work/inbox/...` per bash, stesso file per
 * `read`); altrimenti nella vecchia cartella della sandbox condivisa.
 *
 * Un solo namespace nei path del prompt: prima `read` e `bash` guardavano posti diversi,
 * e il modello non trovava da shell ciò che aveva letto.
 */
export function stageAttachmentsForAgent(params: {
  userId: string;
  agentId: string;
  sandboxDir: string;
  workspaceDir?: string;
  files: Array<{ id: string; filename: string; mime: string }>;
  dataDir?: string;
}): string {
  if (params.files.length === 0) return "";

  const useWorkspace = Boolean(params.workspaceDir);
  const targetDir = useWorkspace
    ? `${params.workspaceDir}/inbox`
    : `${params.sandboxDir}/allegati/${params.userId}`;
  fs.mkdirSync(targetDir, { recursive: true });

  const lines: string[] = [];
  for (const file of params.files) {
    const source = attachmentPathFor(params.userId, file.id, params.dataDir);
    if (!fs.existsSync(source)) continue;
    const safeName = `${file.id.slice(0, 8)}-${file.filename}`.replace(/[^\w.\-]+/g, "_");
    const target = `${targetDir}/${safeName}`;
    fs.copyFileSync(source, target);
    const shown = useWorkspace
      ? containerWorkspacePath(params.userId, params.agentId, `inbox/${safeName}`)
      : target;
    lines.push(`- ${shown} (${file.mime})`);
  }

  if (lines.length === 0) return "";
  return `\n\nAllegati dell'utente, già presenti su disco (percorsi validi in read e in bash):\n${lines.join("\n")}`;
}

/** Cancella righe e file degli allegati di una chat (usato prima di eliminare la chat). */
export async function deleteChatAttachmentFiles(
  db: typeof defaultDb,
  params: { userId: string; chatId: string; dataDir?: string },
): Promise<void> {
  const rows = await db
    .select({ id: attachments.id })
    .from(attachments)
    .where(
      and(eq(attachments.userId, params.userId), eq(attachments.chatId, params.chatId)),
    );

  for (const row of rows) {
    removeAttachmentFile(params.userId, row.id, params.dataDir);
  }
}
