import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import type { SkillDto, SkillListDto } from "@fuegolab/shared/skills";
import type { AppEnv } from "../auth/types";
import { db as defaultDb } from "../db/client";
import { jsonError } from "../http/errors";
import { roleOf } from "../instances/membership";
import { getBackendApp as defaultGetBackendApp } from "../registry";
import { workspaceDirFor, isInsideWorkspace } from "./paths";
import { skillsDirsFor } from "./skills";

export interface SkillRoutesDeps {
  db?: typeof defaultDb;
  dataDir?: string;
  getApp?: (
    appId: string,
  ) => { agents: Record<string, { toolbox?: { workspace?: boolean } }> } | undefined;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
const MAX_FILE_CHARS = 200_000;

/**
 * Frontmatter minimo: `---`, righe `chiave: valore`, `---`. Volutamente tollerante —
 * serve a dare un avviso, non a fare il parser di YAML.
 */
export function parseFrontmatter(content: string): {
  fields: Record<string, string>;
  body: string;
  valid: boolean;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  if (!match) return { fields: {}, body: content, valid: false };
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return { fields, body: content.slice(match[0].length), valid: true };
}

/** Controlli che il pannello fa **prima** di salvare: meglio un avviso che una skill muta. */
export function validateSkillContent(
  name: string,
  content: string,
): { ok: true; warnings: string[] } | { ok: false; error: string } {
  const { fields, valid } = parseFrontmatter(content);
  if (!valid) {
    return {
      ok: false,
      error:
        "Manca il frontmatter: il file deve iniziare con ---, contenere name e description, e chiudere con ---.",
    };
  }
  const warnings: string[] = [];
  if (!fields.name) warnings.push("Manca `name`: il modello userà il nome della cartella.");
  if (fields.name && fields.name !== name) {
    warnings.push(`\`name\` (${fields.name}) diverso dalla cartella (${name}).`);
  }
  if (!fields.description) {
    return {
      ok: false,
      error:
        "Manca `description`: è ciò che decide **quando** il modello usa la skill. Senza, non viene mai scelta.",
    };
  }
  if (fields.description && fields.description.length < 20) {
    warnings.push(
      "`description` molto breve: descrivi cosa fa **e** quando usarla, altrimenti il modello non la riconosce.",
    );
  }
  return { ok: true, warnings };
}

export function createSkillRoutes(deps: SkillRoutesDeps = {}): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const db = deps.db ?? defaultDb;
  const getApp = deps.getApp ?? defaultGetBackendApp;

  /**
   * Il workspace è dell'istanza: lo vedono solo i suoi membri (ticket 172). `null` = 404,
   * sia per un agente senza workspace sia per un estraneo.
   */
  const resolveWorkspace = (
    userId: string,
    appId: string,
    agentId: string,
    instanceId: string,
  ) => {
    const agent = getApp(appId)?.agents[agentId];
    if (!agent?.toolbox?.workspace || !instanceId) return null;
    if (!roleOf(db, instanceId, userId)) return null;
    try {
      return workspaceDirFor(instanceId, deps.dataDir);
    } catch {
      return null;
    }
  };

  const skillDir = (workspaceDir: string, name: string): string | null => {
    if (!NAME_RE.test(name)) return null;
    const dir = path.join(workspaceDir, "skills", name);
    return isInsideWorkspace(workspaceDir, dir) ? dir : null;
  };

  /**
   * Legge una skill dalla cartella in cui sta davvero: le skill condivise vivono in
   * `<DATA>/workspaces/_shared/skills/<nome>`, non in `<workspace>/skills/<nome>`
   * (cercarle lì dava «artefatti: manca SKILL.md» in ogni workspace — QA UI g2).
   */
  const readSkill = (
    workspaceDir: string,
    dir: string,
    name: string,
  ): SkillDto | null => {
    const filePath = path.join(dir, "SKILL.md");
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, "utf8");
    const { fields } = parseFrontmatter(content);
    const stat = fs.statSync(filePath);
    return {
      name: fields.name || name,
      dirName: name,
      description: fields.description ?? "",
      content,
      path: path.relative(workspaceDir, filePath).split(path.sep).join("/"),
      updatedAt: stat.mtime.toISOString(),
      modelInvocation: fields["disable-model-invocation"] === "true" ? false : true,
    };
  };

  // GET /api/skills?appId&agentId
  router.get("/skills", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";
    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);

    const dirs = skillsDirsFor(workspaceDir).filter((dir) => fs.existsSync(dir));
    const skills: SkillDto[] = [];
    const warnings: string[] = [];

    for (const dir of dirs) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (!NAME_RE.test(entry.name)) continue;
        const skill = readSkill(workspaceDir, path.join(dir, entry.name), entry.name);
        if (skill) {
          skills.push(skill);
        } else {
          warnings.push(`${entry.name}: manca SKILL.md`);
        }
      }
    }

    return c.json({
      skills: skills.sort((a, b) => a.dirName.localeCompare(b.dirName, "it")),
      warnings,
    } satisfies SkillListDto);
  });

  // PUT /api/skills/:name?appId&agentId — crea o aggiorna
  router.put("/skills/:name", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";
    const name = c.req.param("name");

    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);

    if (!NAME_RE.test(name)) {
      return jsonError(
        c,
        "VALIDATION",
        "Il nome deve essere uno slug (a-z, 0-9, -) e coincide con la cartella",
        400,
      );
    }

    const body = (await c.req.json().catch(() => null)) as { content?: unknown } | null;
    const content = typeof body?.content === "string" ? body.content : "";
    if (!content.trim()) return jsonError(c, "VALIDATION", "Contenuto vuoto", 400);
    if (content.length > MAX_FILE_CHARS) {
      return jsonError(c, "VALIDATION", "Contenuto troppo lungo", 413);
    }

    const check = validateSkillContent(name, content);
    if (!check.ok) return jsonError(c, "VALIDATION", check.error, 400);

    const dir = skillDir(workspaceDir, name);
    if (!dir) return jsonError(c, "VALIDATION", "Percorso non valido", 400);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), content, "utf8");

    return c.json({
      skill: readSkill(workspaceDir, path.join(workspaceDir, "skills", name), name),
      warnings: check.warnings,
    });
  });

  // DELETE /api/skills/:name?appId&agentId
  router.delete("/skills/:name", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId") ?? "";
    const agentId = c.req.query("agentId") ?? "";
    const instanceId =
      c.req.query("instanceId") ?? c.req.query("instance") ?? "";
    const name = c.req.param("name");

    const workspaceDir = resolveWorkspace(user.id, appId, agentId, instanceId);
    if (!workspaceDir) return jsonError(c, "NOT_FOUND", "Workspace non disponibile", 404);

    const dir = skillDir(workspaceDir, name);
    if (!dir || !fs.existsSync(dir)) {
      return jsonError(c, "NOT_FOUND", "Skill non trovata", 404);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    return c.json({ ok: true });
  });

  return router;
}
