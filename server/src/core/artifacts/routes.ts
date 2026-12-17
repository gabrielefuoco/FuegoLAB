import fs from "node:fs";
import {
  ARTIFACT_CONTENT_MAX,
  ARTIFACT_TITLE_MAX,
  artifactKindFromPath,
  isArtifactKind,
  isArtifactStatus,
  type ArtifactContentDto,
  type ArtifactKind,
  type ArtifactStatus,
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
import { normalizeArtifactTitle } from "./document";
import {
  InvalidArtifactFrontmatterError,
  resolveArtifactProperties,
} from "./frontmatter";
import { artifactAbsolutePath, normalizeArtifactPath } from "./paths";
import {
  findArtifactById,
  listArtifactsForInstance,
  notifyArtifactCreated,
  saveArtifact,
  serializeArtifact,
  type ArtifactListQuery,
  type ArtifactSortDirection,
  type ArtifactSortField,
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

    // Le proprietà si leggono **dal file** (frontmatter YAML): un frontmatter rotto ferma
    // tutto qui, prima di scrivere una riga a metà.
    let resolved;
    try {
      resolved = resolveArtifactProperties({
        absolutePath: absolute,
        kind,
        relativePath: path,
        requestedTitle: requestedTitle,
        now: now(),
      });
    } catch (error) {
      if (error instanceof InvalidArtifactFrontmatterError) {
        return jsonError(
          c,
          "VALIDATION",
          `Frontmatter non valido in ${path}: ${error.message}`,
          400,
        );
      }
      throw error;
    }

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
      title: resolved.title,
      date: resolved.date,
      tags: resolved.tags,
      status: resolved.status,
      order: resolved.order,
      frontmatter: resolved.raw,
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

  /**
   * GET /api/apps/:appId/artifacts?instance=&status=&tag=&folder=&sort=&dir=&limit= — gli
   * artefatti dell'istanza, filtrati per proprietà e ordinati (ticket 202).
   *
   * I filtri sono in SQL sulle colonne indicizzate: `status` (`bozza` | `pubblicata`),
   * `tag` (ripetibile: il documento deve averli **tutti**), `folder` (la cartella del path,
   * `briefings` comprende le sottocartelle). Ordinamento: `date` (default, dal più recente),
   * `order` (le serie, crescente, i senza numero in fondo) o `updated`.
   */
  api.get("/apps/:appId/artifacts", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");

    const instanceId = requestInstanceId(c, user, appId, resolveInstance);

    const query: ArtifactListQuery = {};
    const statusRaw = c.req.query("status");
    if (statusRaw !== undefined && statusRaw !== "") {
      if (!isArtifactStatus(statusRaw)) {
        return jsonError(c, "VALIDATION", "status deve essere `bozza` o `pubblicata`", 400);
      }
      query.status = statusRaw as ArtifactStatus;
    }
    const tags = (c.req.queries("tag") ?? []).map((tag) => tag.trim()).filter(Boolean);
    if (tags.length > 0) query.tags = tags;
    const folder = c.req.query("folder");
    if (folder) query.folder = folder;
    const sortRaw = c.req.query("sort");
    if (sortRaw !== undefined && sortRaw !== "") {
      if (sortRaw !== "date" && sortRaw !== "order" && sortRaw !== "updated") {
        return jsonError(c, "VALIDATION", "sort deve essere `date`, `order` o `updated`", 400);
      }
      query.sort = sortRaw as ArtifactSortField;
    }
    const dirRaw = c.req.query("dir");
    if (dirRaw !== undefined && dirRaw !== "") {
      if (dirRaw !== "asc" && dirRaw !== "desc") {
        return jsonError(c, "VALIDATION", "dir deve essere `asc` o `desc`", 400);
      }
      query.dir = dirRaw as ArtifactSortDirection;
    }
    const limitRaw = c.req.query("limit");
    if (limitRaw !== undefined && limitRaw !== "") {
      const limit = Number(limitRaw);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        return jsonError(c, "VALIDATION", "limit deve essere un intero fra 1 e 500", 400);
      }
      query.limit = limit;
    }

    const rows = listArtifactsForInstance(db, instanceId, query);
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
