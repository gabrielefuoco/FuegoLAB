import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import type {
  WorkspaceEntryDto,
  WorkspaceListingDto,
  WorkspaceUsageDto,
} from "@fuegolab/shared/workspace";
import type { AppEnv } from "../auth/types";
import { db as defaultDb } from "../db/client";
import { jsonError } from "../http/errors";
import { roleOf } from "../instances/membership";
import { getBackendApp as defaultGetBackendApp } from "../registry";
import { workspaceDirFor, isInsideWorkspace } from "./paths";
import { workspaceUsage } from "./usage";
import { ALLOWED_MIME, MAX_ATTACHMENT_BYTES, sanitizeFilename } from "../attachments/storage";

export interface WorkspaceRoutesDeps {
  db?: typeof defaultDb;
  dataDir?: string;
  getApp?: (appId: string) =>
    | {
        agents: Record<
          string,
          { toolbox?: { sandbox?: boolean; workspace?: boolean; skills?: string } }
        >;
      }
    | undefined;
}

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db"]);

/** Sottocartelle di primo livello che il pannello mostra sempre, anche vuote. */
const ROOT_DIRS = ["inbox", "out", "notes", "scripts", "skills"];

export function createWorkspaceRoutes(deps: WorkspaceRoutesDeps = {}): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const db = deps.db ?? defaultDb;
  const getApp = deps.getApp ?? defaultGetBackendApp;

  /**
   * Risolve il workspace di un agente **che ha diritto ad averlo**. Restituisce 404 anche
   * quando il workspace esiste ma l'agente non è abilitato, o l'utente non è membro
   * dell'istanza (ticket 172): non si conferma nulla.
   */
  const resolveWorkspace = (
    userId: string,
    appId: string,
    agentId: string,
    instanceId: string,
  ): string | null => {
    const agent = getApp(appId)?.agents[agentId];
    if (!agent?.toolbox?.workspace || !instanceId) return null;
    // Il workspace è dell'istanza: solo i suoi membri (titolare o membro) lo vedono.
    if (!roleOf(db, instanceId, userId)) return null;
    try {
      return workspaceDirFor(instanceId, deps.dataDir);
    } catch {
      return null;
    }
  };

  const resolveEntry = (workspaceDir: string, relative: string): string | null => {
    const cleaned = relative.replace(/^\/+/, "");
    if (!cleaned) return null;
    const target = path.join(workspaceDir, cleaned);
    return isInsideWorkspace(workspaceDir, target) ? target : null;
  };

  const toEntry = (workspaceDir: string, absolute: string): WorkspaceEntryDto | null => {
    try {
      const stat = fs.statSync(absolute);
      const name = path.basename(absolute);
      if (IGNORED_NAMES.has(name)) return null;
      return {
        name,
        path: path.relative(workspaceDir, absolute).split(path.sep).join("/"),
        type: stat.isDirectory() ? "dir" : "file",
        size: stat.isDirectory() ? 0 : stat.size,
        modifiedAt: stat.mtime.toISOString(),
      };
    } catch {
      return null;
    }
  };

  // GET /api/workspace/usage?appId&agentId — spazio usato, **senza** quota
  //
  // Asincrono e con un tetto di nodi (`workspaceUsage`): è una cifra da mostrare, non un
  // controllo da fare a ogni scrittura. `partial` dice che il numero è per difetto.
  router.get("/workspace/usage", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";

    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);

    const usage = await workspaceUsage(workspaceDir);
    return c.json({
      bytes: usage.bytes,
      mb: usage.mb,
      files: usage.files,
      partial: usage.partial,
    } satisfies WorkspaceUsageDto);
  });

  // GET /api/workspace?appId&agentId&path=... — elenco di una cartella
  router.get("/workspace", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";
    const relative = c.req.query("path") ?? "";

    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) {
      return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);
    }
    if (!fs.existsSync(workspaceDir)) {
      return c.json({ path: "", entries: [] } satisfies WorkspaceListingDto);
    }

    const dir =
      relative.trim().length === 0
        ? workspaceDir
        : resolveEntry(workspaceDir, relative);
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      return jsonError(c, "NOT_FOUND", "Cartella non trovata", 404);
    }

    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return jsonError(c, "NOT_FOUND", "Cartella non leggibile", 404);
    }

    // Alla radice le cartelle di lavoro compaiono anche se vuote: sono la mappa del posto.
    if (relative.trim().length === 0) {
      for (const known of ROOT_DIRS) {
        if (!names.includes(known) && fs.existsSync(path.join(workspaceDir, known))) {
          names.push(known);
        }
      }
    }

    const entries = names
      .map((name) => toEntry(workspaceDir, path.join(dir, name)))
      .filter((entry): entry is WorkspaceEntryDto => entry !== null)
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name, "it");
      });

    return c.json({
      path: path.relative(workspaceDir, dir).split(path.sep).join("/"),
      entries,
    } satisfies WorkspaceListingDto);
  });

  // GET /api/workspace/file?appId&agentId&path=... — download
  router.get("/workspace/file", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";
    const relative = c.req.query("path") ?? "";

    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);

    const file = resolveEntry(workspaceDir, relative);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return jsonError(c, "NOT_FOUND", "File non trovato", 404);
    }

    const data = fs.readFileSync(file);
    const encoded = encodeURIComponent(path.basename(file));
    return c.body(data, 200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(data.byteLength),
      "Content-Disposition": `attachment; filename*=UTF-8''${encoded}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
  });

  // POST /api/workspace/upload?appId&agentId — carica nell'inbox
  router.post("/workspace/upload", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";

    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);

    const agent = getApp(appId)?.agents[agentId];
    const allowAnyType = Boolean(agent?.toolbox?.sandbox);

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
    if (bytes.byteLength === 0) return jsonError(c, "VALIDATION", "Il file è vuoto", 400);
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      return jsonError(c, "VALIDATION", "File troppo grande", 413);
    }

    const declared = file.type.split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
    if (!allowAnyType && declared !== "application/octet-stream" && !ALLOWED_MIME[declared]) {
      return jsonError(c, "VALIDATION", `Tipo di file non ammesso (${declared})`, 415);
    }

    const inbox = path.join(workspaceDir, "inbox");
    fs.mkdirSync(inbox, { recursive: true });
    const name = sanitizeFilename(file.name);
    // Mai sovrascrivere un file esistente: si aggiunge un suffisso.
    let target = path.join(inbox, name);
    let counter = 1;
    while (fs.existsSync(target)) {
      const ext = path.extname(name);
      const base = path.basename(name, ext);
      target = path.join(inbox, `${base}-${counter++}${ext}`);
    }
    fs.writeFileSync(target, bytes);

    return c.json(
      { entry: toEntry(workspaceDir, target) },
      201,
    );
  });

  // DELETE /api/workspace?appId&agentId&path=... — elimina un file (o cartella vuota)
  router.delete("/workspace", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";
    const relative = c.req.query("path") ?? "";

    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);

    const target = resolveEntry(workspaceDir, relative);
    if (!target) return jsonError(c, "VALIDATION", "Percorso non valido", 400);
    if (path.resolve(target) === path.resolve(workspaceDir)) {
      return jsonError(c, "VALIDATION", "Il workspace intero non si cancella da qui", 400);
    }

    if (!fs.existsSync(target)) return jsonError(c, "NOT_FOUND", "Non trovato", 404);

    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      const children = fs.readdirSync(target);
      if (children.length > 0) {
        return jsonError(
          c,
          "VALIDATION",
          `La cartella contiene ${children.length} element${children.length === 1 ? "o" : "i"}: svuotala prima di eliminarla.`,
          400,
        );
      }
      fs.rmdirSync(target);
    } else {
      fs.unlinkSync(target);
    }

    return c.json({ ok: true });
  });

  return router;
}
