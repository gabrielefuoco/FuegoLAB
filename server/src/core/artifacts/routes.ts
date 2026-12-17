import fs from "node:fs";
import {
  ARTIFACT_CONTENT_MAX,
  ARTIFACT_TITLE_MAX,
  artifactKindFromPath,
  isArtifactKind,
  type ArtifactContentDto,
  type ArtifactKind,
} from "@fuegolab/shared/artifacts";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import { db as defaultDb } from "../db/client";
import { artifacts } from "../db/schema";
import { jsonError } from "../http/errors";
import { findAccessibleChat } from "../instances/access";
import { createInstanceResolver, requestInstanceId } from "../instances/request";
import { roleOf } from "../instances/membership";
import { workspaceDirFor } from "../workspace/paths";
import { deriveArtifactTitle, normalizeArtifactTitle } from "./document";
import { artifactAbsolutePath, normalizeArtifactPath } from "./paths";
import {
  findArtifactById,
  listArtifactsForInstance,
  notifyArtifactCreated,
  saveArtifact,
  serializeArtifact,
} from "./store";

export interface ArtifactRoutesDeps {
  db?: typeof defaultDb;
  /** Radice dei dati: i workspace delle istanze stanno lì (`<DATA>/workspaces/<istanza>`). */
  dataDir?: string;
  now?: () => Date;
  newId?: () => string;
  /** Per i test: il controllo di presenza passato a `notify()`. */
  presenceCheck?: Parameters<typeof notifyArtifactCreated>[1]["presenceCheck"];
}

/**
 * Gli artefatti (ticket 182): **documenti** del workspace dell'istanza, non più spec di
 * widget. Il file è la verità; la riga in `artifacts` è la voce d'indice che lo rende
 * visibile nelle viste.
 *
 * Confini: un artefatto è dell'**istanza** — lo vedono (e lo toccano) solo i suoi membri,
 * e chi non lo è riceve `404`, come se l'id non esistesse. Il path sta dentro il workspace
 * dell'istanza e non ne esce: `normalizeArtifactPath` rifiuta `..`, path assoluti e
 * segmenti vuoti prima di toccare il disco.
 */
export function createArtifactRoutes(deps: ArtifactRoutesDeps = {}) {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const resolveInstance = createInstanceResolver(db);
  const api = new Hono<AppEnv>();

  const canSee = (artifactId: string, userId: string) => {
    const row = findArtifactById(db, artifactId);
    if (!row) return null;
    return roleOf(db, row.instanceId, userId) ? row : null;
  };

  /** POST /api/apps/:appId/artifacts — registra un documento del workspace (la persona). */
  api.post("/apps/:appId/artifacts", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo non valido", 400);
    }
    const input = (body ?? {}) as {
      path?: unknown;
      title?: unknown;
      kind?: unknown;
      chatId?: unknown;
    };

    const instanceId = requestInstanceId(c, user, appId, resolveInstance, body);

    const path = normalizeArtifactPath(input.path);
    if (!path) {
      return jsonError(
        c,
        "VALIDATION",
        "Serve un percorso relativo dentro il workspace (es. briefings/2026-12-16.md)",
        400,
      );
    }

    const kind: ArtifactKind | null =
      input.kind === undefined
        ? artifactKindFromPath(path)
        : isArtifactKind(input.kind)
          ? input.kind
          : null;
    if (!kind) {
      return jsonError(c, "VALIDATION", "Un artefatto è un documento .md o .html", 400);
    }

    if (typeof input.title === "string" && input.title.trim().length > ARTIFACT_TITLE_MAX) {
      return jsonError(c, "VALIDATION", "Titolo troppo lungo", 400);
    }
    const requestedTitle = normalizeArtifactTitle(input.title);

    const workspaceDir = workspaceDirFor(instanceId, deps.dataDir);
    const absolute = artifactAbsolutePath(workspaceDir, path);
    if (!absolute) {
      return jsonError(c, "VALIDATION", "Il percorso esce dal workspace dell'istanza", 400);
    }
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      return jsonError(c, "NOT_FOUND", "File non trovato nel workspace", 404);
    }

    const derived = requestedTitle ?? deriveArtifactTitle(absolute, kind, path);

    // Provenienza: se arriva una chat, deve essere **sua** (una chat di cui è membro).
    const chatId = typeof input.chatId === "string" ? input.chatId : null;
    if (chatId && !findAccessibleChat(db, chatId, user.id)) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    const { artifact, created } = saveArtifact(db, {
      instanceId,
      appId,
      path,
      kind,
      title: derived,
      createdByKind: "user",
      createdBy: user.id,
      chatId,
      now,
      newId,
    });
    if (created) {
      notifyArtifactCreated(db, {
        artifact,
        actorId: user.id,
        now,
        ...(deps.presenceCheck ? { presenceCheck: deps.presenceCheck } : {}),
      });
    }
    return c.json(artifact, created ? 201 : 200);
  });

  /** GET /api/apps/:appId/artifacts?instance= — gli artefatti dell'istanza, dal più recente. */
  api.get("/apps/:appId/artifacts", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");

    const instanceId = requestInstanceId(c, user, appId, resolveInstance);

    const rows = listArtifactsForInstance(db, instanceId);
    return c.json(rows.map(serializeArtifact));
  });

  /** GET /api/artifacts/:id — uno solo, per riaprirlo. */
  api.get("/artifacts/:id", async (c) => {
    const user = c.get("user");
    const row = canSee(c.req.param("id"), user.id);
    if (!row) return jsonError(c, "NOT_FOUND", "Artefatto non trovato", 404);
    return c.json(serializeArtifact(row));
  });

  /**
   * GET /api/artifacts/:id/content — il documento così com'è su disco.
   *
   * Il file è la verità: se l'agente lo riscrive, la lettura mostra il testo nuovo anche
   * senza un nuovo `save_artifact`. Oltre `ARTIFACT_CONTENT_MAX` non si serve: un documento
   * di quella taglia non si legge in un pannello.
   */
  api.get("/artifacts/:id/content", async (c) => {
    const user = c.get("user");
    const row = canSee(c.req.param("id"), user.id);
    if (!row) return jsonError(c, "NOT_FOUND", "Artefatto non trovato", 404);

    const workspaceDir = workspaceDirFor(row.instanceId, deps.dataDir);
    const absolute = artifactAbsolutePath(workspaceDir, row.path);
    if (!absolute || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      return jsonError(c, "NOT_FOUND", "Il file dell'artefatto non c'è più", 404);
    }
    if (fs.statSync(absolute).size > ARTIFACT_CONTENT_MAX) {
      return jsonError(c, "VALIDATION", "Documento troppo grande da aprire qui", 413);
    }
    return c.json({
      id: row.id,
      kind: row.kind,
      content: fs.readFileSync(absolute, "utf8"),
    } satisfies ArtifactContentDto);
  });

  /** PATCH /api/artifacts/:id — rinomina. Il documento (il file) non si tocca. */
  api.patch("/artifacts/:id", async (c) => {
    const user = c.get("user");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo non valido", 400);
    }
    const title =
      typeof (body as { title?: unknown }).title === "string"
        ? (body as { title: string }).title.trim()
        : "";
    if (!title) return jsonError(c, "VALIDATION", "Serve un titolo", 400);
    if (title.length > ARTIFACT_TITLE_MAX) {
      return jsonError(c, "VALIDATION", "Titolo troppo lungo", 400);
    }

    const row = canSee(c.req.param("id"), user.id);
    if (!row) return jsonError(c, "NOT_FOUND", "Artefatto non trovato", 404);

    const [updated] = await db
      .update(artifacts)
      .set({ title, updatedAt: now() })
      .where(eq(artifacts.id, row.id))
      .returning();
    return c.json(serializeArtifact(updated ?? row));
  });

  /**
   * DELETE /api/artifacts/:id — lo toglie dalle viste. Il file resta nel workspace: la
   * riga è un indice, non il documento.
   */
  api.delete("/artifacts/:id", async (c) => {
    const user = c.get("user");
    const row = canSee(c.req.param("id"), user.id);
    if (!row) return jsonError(c, "NOT_FOUND", "Artefatto non trovato", 404);
    await db
      .delete(artifacts)
      .where(and(eq(artifacts.id, row.id), eq(artifacts.instanceId, row.instanceId)));
    return c.json({ ok: true as const });
  });

  return api;
}
