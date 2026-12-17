import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSaveArtifactTool } from "../../artifacts/saveArtifactTool";
import type { ToolContext } from "../../registry/types";
import { createTempTestDb } from "../../testing/db";
import {
  ARTEFATTI_SKILL_DIRNAME,
  ARTEFATTI_SKILL_FILE_PATHS,
  artefattiSkillFiles,
  seedArtefattiSkill,
  sharedSkillsDir,
} from "../artefattiSkill";
import { ensureWorkspace, workspaceDirFor } from "../paths";
import { loadAgentSkills, skillsDirsFor } from "../skills";

const dirs: string[] = [];

function tempDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-artefatti-skill-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("skill condivisa artefatti (ticket 204)", () => {
  test("si semina in <DATA>/workspaces/_shared/skills/artefatti con le sue reference", () => {
    const dataDir = tempDataDir();
    const result = seedArtefattiSkill(dataDir);

    expect(result.error).toBeUndefined();
    expect(result.written).toBe(ARTEFATTI_SKILL_FILE_PATHS.length);
    expect(Object.keys(artefattiSkillFiles()).sort()).toEqual(
      [...ARTEFATTI_SKILL_FILE_PATHS].sort(),
    );

    const skillFile = path.join(
      sharedSkillsDir(dataDir),
      ARTEFATTI_SKILL_DIRNAME,
      "SKILL.md",
    );
    expect(fs.existsSync(skillFile)).toBe(true);
    const content = fs.readFileSync(skillFile, "utf8");
    // Il frontmatter è ciò che il Pi SDK legge: nome unico e descrizione che dice quando serve.
    expect(content.startsWith("---\nname: artefatti\ndescription:")).toBe(true);
    expect(content).toContain("save_artifact");
    expect(content).toContain("studio/<materia>/");
    expect(content).toContain("briefings/2026-12-16.md");

    for (const relative of ARTEFATTI_SKILL_FILE_PATHS.filter((p) => p !== "SKILL.md")) {
      expect(
        fs.existsSync(path.join(sharedSkillsDir(dataDir), ARTEFATTI_SKILL_DIRNAME, relative)),
      ).toBe(true);
    }
  });

  test("è idempotente e non tocca i file dell'utente", () => {
    const dataDir = tempDataDir();
    const mine = path.join(sharedSkillsDir(dataDir), "altro", "SKILL.md");
    fs.mkdirSync(path.dirname(mine), { recursive: true });
    fs.writeFileSync(mine, "---\nname: altro\ndescription: mia\n---\n\nmio");

    seedArtefattiSkill(dataDir);
    const second = seedArtefattiSkill(dataDir);
    expect(second).toEqual({ written: 0, unchanged: ARTEFATTI_SKILL_FILE_PATHS.length });
    expect(fs.readFileSync(mine, "utf8")).toBe(
      "---\nname: altro\ndescription: mia\n---\n\nmio",
    );
  });

  test("è letta da un workspace d'istanza: nome e descrizione nel prompt, corpo su disco", () => {
    const dataDir = tempDataDir();
    seedArtefattiSkill(dataDir);
    const workspaceDir = ensureWorkspace("inst-studio-a", dataDir);

    // Il workspace dell'istanza sta in `<DATA>/workspaces/<instanceId>`: la condivisa è
    // la sorella `_shared/skills`, la stessa per tutte le istanze.
    const dirsForAgent = skillsDirsFor(workspaceDir);
    expect(dirsForAgent).toContain(sharedSkillsDir(dataDir));

    const loaded = loadAgentSkills({
      workspaceDir,
      sandboxDir: path.join(dataDir, "sandbox"),
      agentDir: path.join(dataDir, "pi-home"),
    });

    expect(loaded.warnings).toEqual([]);
    const skill = loaded.skills.find((entry) => entry.name === "artefatti");
    expect(skill).toBeDefined();
    expect(skill?.description).toContain("save_artifact");
    // Disclosure progressiva: nel prompt solo nome e descrizione, non il corpo.
    expect(loaded.prompt).toContain("artefatti");
    expect(loaded.prompt).not.toContain("Il giro è sempre lo stesso");
    expect(loaded.prompt.length).toBeLessThan(1000);
    // Il corpo si legge col tool `read` dal file su disco.
    expect(fs.readFileSync(skill!.filePath, "utf8")).toContain("Una cartella per obiettivo");
  });

  test("un agente che la segue produce un artefatto conforme e lo registra", async () => {
    const tdb = createTempTestDb();
    try {
      tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);
      const instanceId = "inst-studio-a";
      const now = new Date("2026-12-16T08:00:00.000Z").getTime();
      tdb.sqlite.exec(`
        INSERT INTO instances (id, app_id, name, created_at)
          VALUES ('${instanceId}', 'studio', 'Studio', ${now});
        INSERT INTO instance_members (instance_id, user_id, role)
          VALUES ('${instanceId}', 'user-a', 'owner');
        INSERT INTO chat_sessions (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at, instance_id)
          VALUES ('chat-studio', 'user-a', 'studio', 'insegnante', 'Chat', 'p/chat-studio', 0, ${now}, ${now}, '${instanceId}');
      `);

      seedArtefattiSkill(tdb.dataDir);
      const workspaceDir = ensureWorkspace(instanceId, tdb.dataDir);
      const loaded = loadAgentSkills({
        workspaceDir,
        sandboxDir: path.join(tdb.dataDir, "sandbox"),
        agentDir: path.join(tdb.dataDir, "pi-home"),
      });
      expect(loaded.skills.some((entry) => entry.name === "artefatti")).toBe(true);

      // Cartella per obiettivo, prefisso d'ordine nel nome, frontmatter con le cinque proprietà.
      const relative = "studio/python/01-tipi.md";
      const absolute = path.join(workspaceDir, ...relative.split("/"));
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(
        absolute,
        [
          "---",
          'title: "I tipi in Python"',
          "date: 2026-12-16",
          "tags: [python, basi]",
          "status: bozza",
          "order: 1",
          "---",
          "",
          "# I tipi in Python",
          "",
          "In Python ogni valore ha un tipo.",
        ].join("\n"),
      );

      const ctx: ToolContext = {
        userId: "user-a",
        instanceId,
        chatInstanceId: instanceId,
        appId: "studio",
        agentId: "insegnante",
        chatId: "chat-studio",
        turnId: "turn-1",
        emitHitlProposed: () => {},
      };
      const [tool] = createSaveArtifactTool({ ctx, workspaceDir, database: tdb.db });
      const result = (await tool!.execute(
        "tc-save",
        { path: relative },
        undefined,
        undefined,
        {} as never,
      )) as { content: Array<{ type: string; text: string }> };
      const out = JSON.parse(result.content[0]!.text);

      expect(out.status).toBe("ok");
      expect(out.artifact).toMatchObject({
        instanceId,
        appId: "studio",
        path: relative,
        kind: "md",
        title: "I tipi in Python",
        tags: ["python", "basi"],
        status: "bozza",
        order: 1,
        createdByKind: "agent",
        createdBy: "insegnante",
      });
      expect(new Date(out.artifact.date).toISOString()).toBe("2026-12-16T00:00:00.000Z");
      expect(workspaceDir).toBe(workspaceDirFor(instanceId, tdb.dataDir));
    } finally {
      tdb.cleanup();
    }
  });
});
