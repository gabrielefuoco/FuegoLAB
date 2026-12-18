import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { findArtifactById, findArtifactByPath } from "../../artifacts/store";
import { createSaveArtifactTool } from "../../artifacts/saveArtifactTool";
import { CORE_TOOL_LABELS } from "../../attachments/readTool";
import { PiSessionHost } from "../../providers/pi/adapter";
import { ToolPolicyViolationError, defaultToolPolicy, resolveAgentToolPolicy } from "../../pi/toolPolicy";
import type { ToolContext } from "../../registry/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { ensureWorkspace, workspaceDirFor } from "../paths";
import {
  DELETE_FILE_TOOL,
  MOVE_FILE_TOOL,
  ReadOnlyArea,
  createWorkspaceDeleteFileTool,
  createWorkspaceMoveFileTool,
} from "../tools";

const USER_A = "user-a";
const INSTANCE = "inst-move-del";

let tdb: TempTestDb;
let workspaceDir: string;

beforeEach(() => {
  tdb = createTempTestDb();
  tdb.seedUsers([{ id: USER_A, name: "Alice", email: "alice@example.com" }]);
  const now = new Date("2026-12-18T08:00:00.000Z").getTime();
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INSTANCE}', 'briefing', 'Briefing', ${now});
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('${INSTANCE}', '${USER_A}', 'owner');
    INSERT INTO chat_sessions (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at, instance_id)
      VALUES ('chat-1', '${USER_A}', 'briefing', 'curatore', 'Chat', 'p/chat-1', 0, ${now}, ${now}, '${INSTANCE}');
  `);
  workspaceDir = ensureWorkspace(INSTANCE, tdb.dataDir);
});

afterEach(() => tdb.cleanup());

function toolContext(): ToolContext {
  return {
    userId: USER_A,
    instanceId: INSTANCE,
    chatInstanceId: INSTANCE,
    appId: "briefing",
    agentId: "curatore",
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: () => {},
  };
}

function writeWsFile(relative: string, content: string): string {
  const target = path.join(workspaceDir, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
  return target;
}

describe("move_file e delete_file", () => {
  test("sposta un file semplice creando le cartelle di destinazione", async () => {
    writeWsFile("notes/bozza.md", "contenuto bozza");
    const [moveTool] = createWorkspaceMoveFileTool({
      ctx: toolContext(),
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
      database: tdb.db,
    });

    expect(moveTool!.name).toBe(MOVE_FILE_TOOL);
    expect(CORE_TOOL_LABELS[MOVE_FILE_TOOL]).toBeTruthy();

    const res = (await moveTool!.execute(
      "tc-move",
      { from: "notes/bozza.md", to: "out/archivio/bozza-finale.md" },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ type: string; text: string }> };
    const body = JSON.parse(res.content[0]!.text);

    expect(body.status).toBe("ok");
    expect(body.from).toBe("notes/bozza.md");
    expect(body.to).toBe("out/archivio/bozza-finale.md");
    expect(fs.existsSync(path.join(workspaceDir, "notes", "bozza.md"))).toBe(false);
    expect(
      fs.readFileSync(path.join(workspaceDir, "out", "archivio", "bozza-finale.md"), "utf8"),
    ).toBe("contenuto bozza");
  });

  test("sposta un artefatto registrato: stessa riga (id invariato), path aggiornato", async () => {
    const policy = resolveAgentToolPolicy({
      agent: {
        id: "curatore",
        name: "Curatore",
        systemPrompt: "Curatore",
        toolbox: { workspace: true, sandbox: false, skills: "readonly" },
        policy: { writableDirs: ["notes", "scripts", "out", "briefings"] },
        createTools: () => [],
      },
      coreToolNames: ["read", "write", MOVE_FILE_TOOL, DELETE_FILE_TOOL, "save_artifact"],
    });

    const ctx = toolContext();
    writeWsFile("briefings/2026-12-16.md", "# Rassegna del 16\n\nTesto");
    const [saveTool] = createSaveArtifactTool({ ctx, workspaceDir, database: tdb.db });
    const saved = JSON.parse(
      (
        (await saveTool!.execute("tc-save", { path: "briefings/2026-12-16.md" }, undefined, undefined, {} as never)) as {
          content: Array<{ text: string }>;
        }
      ).content[0]!.text,
    );
    const originalId = saved.artifact.id as string;

    const [moveTool] = createWorkspaceMoveFileTool({
      ctx,
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
      policy,
      database: tdb.db,
    });

    // Anche con destinazione directory con slash finale
    const res = (await moveTool!.execute(
      "tc-move-art",
      { from: "briefings/2026-12-16.md", to: "out/briefings-qa3/" },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ text: string }> };
    const moved = JSON.parse(res.content[0]!.text);

    expect(moved.status).toBe("ok");
    expect(moved.artifactUpdated).toBe(true);
    expect(moved.artifact.id).toBe(originalId);
    expect(moved.artifact.path).toBe("out/briefings-qa3/2026-12-16.md");
    expect(moved.artifact.title).toBe("Rassegna del 16");

    expect(fs.existsSync(path.join(workspaceDir, "briefings", "2026-12-16.md"))).toBe(false);
    expect(fs.existsSync(path.join(workspaceDir, "out", "briefings-qa3", "2026-12-16.md"))).toBe(true);
    expect(findArtifactByPath(tdb.db, INSTANCE, "briefings/2026-12-16.md")).toBeNull();
    expect(findArtifactById(tdb.db, originalId)?.path).toBe("out/briefings-qa3/2026-12-16.md");
  });

  test("delete_file elimina il file e deregistra l'artefatto", async () => {
    const ctx = toolContext();
    writeWsFile("out/da-togliere.md", "# Da togliere\n\nContenuto");
    const [saveTool] = createSaveArtifactTool({ ctx, workspaceDir, database: tdb.db });
    await saveTool!.execute("tc-save", { path: "out/da-togliere.md" }, undefined, undefined, {} as never);
    expect(findArtifactByPath(tdb.db, INSTANCE, "out/da-togliere.md")).not.toBeNull();

    const [delTool] = createWorkspaceDeleteFileTool({
      ctx,
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
      database: tdb.db,
    });
    expect(delTool!.name).toBe(DELETE_FILE_TOOL);
    expect(CORE_TOOL_LABELS[DELETE_FILE_TOOL]).toBeTruthy();

    const res = (await delTool!.execute(
      "tc-del",
      { path: "out/da-togliere.md" },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ text: string }> };
    const body = JSON.parse(res.content[0]!.text);

    expect(body.status).toBe("ok");
    expect(body.artifactDeleted).toBe(true);
    expect(fs.existsSync(path.join(workspaceDir, "out", "da-togliere.md"))).toBe(false);
    expect(findArtifactByPath(tdb.db, INSTANCE, "out/da-togliere.md")).toBeNull();
  });

  test("rifiuta operazioni fuori dalle aree scrivibili e file inesistenti", async () => {
    writeWsFile("inbox/utente.txt", "non toccare");
    writeWsFile("skills/mia/SKILL.md", "sola lettura");
    writeWsFile("notes/ok.md", "ok");

    const policy = defaultToolPolicy({ agentId: "curatore", allowSkillsWrite: false });
    const [moveTool] = createWorkspaceMoveFileTool({
      ctx: toolContext(),
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
      policy,
      database: tdb.db,
    });
    const [delTool] = createWorkspaceDeleteFileTool({
      ctx: toolContext(),
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
      policy,
      database: tdb.db,
    });

    await expect(
      moveTool!.execute("t1", { from: "inbox/utente.txt", to: "out/utente.txt" }, undefined, undefined, {} as never),
    ).rejects.toThrow(ToolPolicyViolationError);

    await expect(
      moveTool!.execute("t2", { from: "notes/ok.md", to: "inbox/ok.md" }, undefined, undefined, {} as never),
    ).rejects.toThrow(ToolPolicyViolationError);

    await expect(
      moveTool!.execute("t3", { from: "notes/ok.md", to: "../fuori.md" }, undefined, undefined, {} as never),
    ).rejects.toThrow(/non è dentro il workspace/);

    await expect(
      delTool!.execute("t4", { path: "inbox/utente.txt" }, undefined, undefined, {} as never),
    ).rejects.toThrow(ToolPolicyViolationError);

    await expect(
      delTool!.execute("t5", { path: "skills/mia/SKILL.md" }, undefined, undefined, {} as never),
    ).rejects.toThrow(ReadOnlyArea);

    await expect(
      delTool!.execute("t6", { path: "out/inesistente.md" }, undefined, undefined, {} as never),
    ).rejects.toThrow(/non esiste/);
  });

  test("presenti nella policy dei core tool con workspace e assenti senza", () => {
    const host = new PiSessionHost({ dataDir: tdb.dataDir, sandboxConfig: null });
    try {
      const withWs = host.inspectAgentPolicy({
        id: "curatore",
        name: "Curatore",
        systemPrompt: "Curatore",
        toolbox: { workspace: true, sandbox: false, skills: "readonly" },
        createTools: () => [],
      });
      expect(withWs.coreToolNames).toContain(MOVE_FILE_TOOL);
      expect(withWs.coreToolNames).toContain(DELETE_FILE_TOOL);

      const withoutWs = host.inspectAgentPolicy({
        id: "chat-only",
        name: "Solo Chat",
        systemPrompt: "Chat",
        toolbox: {},
        createTools: () => [],
      });
      expect(withoutWs.coreToolNames).not.toContain(MOVE_FILE_TOOL);
      expect(withoutWs.coreToolNames).not.toContain(DELETE_FILE_TOOL);
    } finally {
      host.disposeAll();
    }
  });
});
