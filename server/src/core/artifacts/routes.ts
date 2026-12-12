import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  ARTIFACT_LIBRARIES,
  ARTIFACT_SPEC_MAX,
  ARTIFACT_TITLE_MAX,
  type ArtifactDto,
  type ArtifactLibrary,
} from "@fuegolab/shared/artifacts";
import type { AppEnv } from "../auth/types";
import { db as defaultDb } from "../db/client";
import { artifacts, chatMessages, chatSessions } from "../db/schema";
import { jsonError } from "../http/errors";
import type { PluginGlobalView } from "../registry/defineBackendApp";

export interface ArtifactRoutesDeps {
  db?: typeof defaultDb;
  now?: () => Date;
  newId?: () => string;
  /** Le viste generali vivono nel pacchetto del plugin, non nel database. */
  getApp?: (appId: string) => unknown;
}

type ArtifactRow = typeof artifacts.$inferSelect;

export function serializeArtifact(row: ArtifactRow): ArtifactDto {
  return {
    id: row.id,
    appId: row.appId,
    chatId: row.chatId ?? null,
    messageId: row.messageId ?? null,
    scope: row.scope,
    library: row.library,
    title: row.title,
    spec: row.spec,
    hasLiveData: Boolean(row.dataBindingsJson),
    pinnedAt: new Date(row.pinnedAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

/**
 * Artefatti personali: fissare un widget, elencarli per app, rinominarli, toglierli.
 *
 * Confini: **solo il proprietario** vede e tocca le proprie righe (il filtro su `userId`
 * è in ogni query, non un controllo successivo). `appId` è un parametro del percorso e non
 * viene validato contro il registro: un artefatto di un'app disinstallata resta leggibile
 * invece di sparire.
 */
export function createArtifactRoutes(deps: ArtifactRoutesDeps = {}) {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const api = new Hono<AppEnv>();

  /** POST /api/apps/:appId/artifacts — fissa un widget. */
  api.post("/api/apps/:appId/artifacts", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo non valido", 400);
    }

    const input = body as {
      title?: unknown;
      spec?: unknown;
      library?: unknown;
      chatId?: unknown;
      messageId?: unknown;
    };

    const title = typeof input.title === "string" ? input.title.trim() : "";
    const spec = typeof input.spec === "string" ? input.spec : "";
    if (!title) return jsonError(c, "VALIDATION", "Serve un titolo", 400);
    if (title.length > ARTIFACT_TITLE_MAX) {
      return jsonError(c, "VALIDATION", "Titolo troppo lungo", 400);
    }
    if (!spec.trim()) return jsonError(c, "VALIDATION", "Serve la spec del widget", 400);
    if (spec.length > ARTIFACT_SPEC_MAX) {
      return jsonError(c, "VALIDATION", "Widget troppo grande", 400);
    }

    const library = (input.library ?? "chat") as ArtifactLibrary;
    if (!ARTIFACT_LIBRARIES.includes(library)) {
      return jsonError(c, "VALIDATION", "Libreria sconosciuta", 400);
    }

    // Provenienza: se arriva una chat, deve essere **sua** e di quell'app. Se arriva un
    // messaggio, deve appartenere a quella chat (nessun riferimento a righe altrui).
    const chatId = typeof input.chatId === "string" ? input.chatId : null;
    const messageId = typeof input.messageId === "string" ? input.messageId : null;

    if (chatId) {
      const [chat] = await db
        .select({ id: chatSessions.id, appId: chatSessions.appId })
        .from(chatSessions)
        .where(and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)));
      if (!chat || chat.appId !== appId) {
        return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
      }
      if (messageId) {
        const [message] = await db
          .select({ id: chatMessages.id })
          .from(chatMessages)
          .where(and(eq(chatMessages.id, messageId), eq(chatMessages.chatId, chatId)));
        if (!message) return jsonError(c, "NOT_FOUND", "Messaggio non trovato", 404);
      }
    }

    const at = now();
    const row: typeof artifacts.$inferInsert = {
      id: newId(),
      userId: user.id,
      appId,
      chatId,
      messageId: chatId ? messageId : null,
      scope: "user",
      library,
      title,
      spec,
      pinnedAt: at,
      updatedAt: at,
    };
    await db.insert(artifacts).values(row);

    return c.json(serializeArtifact({ ...row, dataBindingsJson: null } as ArtifactRow), 201);
  });

  /** GET /api/apps/:appId/artifacts — i suoi artefatti per quell'app, dal più recente. */
  api.get("/api/apps/:appId/artifacts", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");

    const rows = await db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.userId, user.id), eq(artifacts.appId, appId)))
      .orderBy(desc(artifacts.pinnedAt))
      .limit(100);

    // Terzo livello: le viste **generali** del plugin. Non sono righe e non hanno un
    // proprietario: stanno nel suo pacchetto, valgono per tutti, e non si toccano da qui.
    const app = deps.getApp?.(appId) as { views?: readonly PluginGlobalView[] } | undefined;
    const globali = (app?.views ?? []).map<ArtifactDto>((view) => ({
      id: `global:${appId}:${view.id}`,
      appId,
      chatId: null,
      messageId: null,
      scope: "global",
      library: view.library,
      title: view.title,
      spec: view.spec,
      hasLiveData: false,
      pinnedAt: null,
      updatedAt: null,
    }));

    return c.json([...globali, ...rows.map(serializeArtifact)]);
  });

  /** GET /api/artifacts/:id — uno solo, per riaprirlo. */
  api.get("/api/artifacts/:id", async (c) => {
    const user = c.get("user");
    const [row] = await db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.id, c.req.param("id")), eq(artifacts.userId, user.id)));
    if (!row) return jsonError(c, "NOT_FOUND", "Artefatto non trovato", 404);
    return c.json(serializeArtifact(row));
  });

  /** PATCH /api/artifacts/:id — rinomina. La spec non si modifica a mano: si rigenera. */
  api.patch("/api/artifacts/:id", async (c) => {
    const user = c.get("user");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo non valido", 400);
    }
    const title = typeof (body as { title?: unknown }).title === "string"
      ? (body as { title: string }).title.trim()
      : "";
    if (!title) return jsonError(c, "VALIDATION", "Serve un titolo", 400);
    if (title.length > ARTIFACT_TITLE_MAX) {
      return jsonError(c, "VALIDATION", "Titolo troppo lungo", 400);
    }

    const [row] = await db
      .update(artifacts)
      .set({ title, updatedAt: now() })
      .where(and(eq(artifacts.id, c.req.param("id")), eq(artifacts.userId, user.id)))
      .returning();
    if (!row) return jsonError(c, "NOT_FOUND", "Artefatto non trovato", 404);
    return c.json(serializeArtifact(row));
  });

  /** DELETE /api/artifacts/:id — lo toglie dal pannello. La chat resta com'era. */
  api.delete("/api/artifacts/:id", async (c) => {
    const user = c.get("user");
    const [row] = await db
      .delete(artifacts)
      .where(and(eq(artifacts.id, c.req.param("id")), eq(artifacts.userId, user.id)))
      .returning({ id: artifacts.id });
    if (!row) return jsonError(c, "NOT_FOUND", "Artefatto non trovato", 404);
    return c.json({ ok: true });
  });

  return api;
}
