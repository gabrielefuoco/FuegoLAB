import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { CORE_TOOL_LABELS } from "../../attachments/readTool";
import {
  ToolPolicyViolationError,
  defaultToolPolicy,
  resolveAgentToolPolicy,
} from "../../pi/toolPolicy";
import { PiSessionHost } from "../../providers/pi/adapter";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { containerWorkspacePath, ensureWorkspace } from "../paths";
import {
  APPEND_FILE_TOOL,
  ReadOnlyArea,
  createWorkspaceAppendFileTool,
} from "../tools";

const INSTANCE = "inst-append";

let tdb: TempTestDb;
let workspaceDir: string;

beforeEach(() => {
  tdb = createTempTestDb();
  workspaceDir = ensureWorkspace(INSTANCE, tdb.dataDir);
});

afterEach(() => tdb.cleanup());

function writeWsFile(relative: string, content: string): string {
  const target = path.join(workspaceDir, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
  return target;
}

describe("append_file", () => {
  test("crea il file nuovo e le cartelle intermedie", async () => {
    const [tool] = createWorkspaceAppendFileTool({
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
    });

    expect(tool!.name).toBe(APPEND_FILE_TOOL);
    expect(CORE_TOOL_LABELS[APPEND_FILE_TOOL]).toBeTruthy();

    const res = (await tool!.execute(
      "tc-1",
      { path: "notes/diario/2026-12.md", content: "- prima voce\n" },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ type: string; text: string }> };
    const body = JSON.parse(res.content[0]!.text);

    expect(body.status).toBe("ok");
    expect(body.path).toBe("notes/diario/2026-12.md");
    expect(body.created).toBe(true);
    expect(body.separatorAdded).toBe(false);
    expect(body.linesAdded).toBe(1);
    expect(body.bytesAdded).toBe(Buffer.byteLength("- prima voce\n", "utf8"));
    expect(
      fs.readFileSync(
        path.join(workspaceDir, "notes", "diario", "2026-12.md"),
        "utf8",
      ),
    ).toBe("- prima voce\n");
  });

  test("accoda con separatore newline solo quando serve", async () => {
    writeWsFile("notes/registro.md", "voce 1");
    const [tool] = createWorkspaceAppendFileTool({
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
    });

    // File senza newline finale + contenuto senza newline iniziale -> aggiunge \n
    const res1 = JSON.parse(
      (
        (await tool!.execute(
          "tc-2",
          { path: "notes/registro.md", content: "voce 2\n" },
          undefined,
          undefined,
          {} as never,
        )) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    );
    expect(res1.created).toBe(false);
    expect(res1.separatorAdded).toBe(true);
    expect(res1.linesAdded).toBe(1);
    expect(
      fs.readFileSync(path.join(workspaceDir, "notes", "registro.md"), "utf8"),
    ).toBe("voce 1\nvoce 2\n");

    // File già terminato con \n -> nessun separatore extra
    const res2 = JSON.parse(
      (
        (await tool!.execute(
          "tc-3",
          { path: "notes/registro.md", content: "voce 3" },
          undefined,
          undefined,
          {} as never,
        )) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    );
    expect(res2.separatorAdded).toBe(false);
    expect(
      fs.readFileSync(path.join(workspaceDir, "notes", "registro.md"), "utf8"),
    ).toBe("voce 1\nvoce 2\nvoce 3");

    // Contenuto che inizia già con \n -> nessun separatore extra
    const res3 = JSON.parse(
      (
        (await tool!.execute(
          "tc-4",
          { path: "notes/registro.md", content: "\nvoce 4" },
          undefined,
          undefined,
          {} as never,
        )) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    );
    expect(res3.separatorAdded).toBe(false);
    expect(
      fs.readFileSync(path.join(workspaceDir, "notes", "registro.md"), "utf8"),
    ).toBe("voce 1\nvoce 2\nvoce 3\nvoce 4");
  });

  test("traduce il path container /work/<instance>/... nel workspace", async () => {
    const policy = resolveAgentToolPolicy({
      agent: {
        id: "yaca",
        name: "YACA",
        systemPrompt: "YACA",
        toolbox: { workspace: true, sandbox: false, skills: "readonly" },
        policy: { writableDirs: ["notes", "persone"] },
        createTools: () => [],
      },
      coreToolNames: ["read", "write", APPEND_FILE_TOOL],
    });
    const [tool] = createWorkspaceAppendFileTool({
      workspaceDir,
      agentId: "yaca",
      allowSkillsWrite: false,
      policy,
    });

    const containerPath = `${containerWorkspacePath(INSTANCE)}/persone/generale/scelte.md`;
    const res = JSON.parse(
      (
        (await tool!.execute(
          "tc-ws",
          { path: containerPath, content: "## 2026-12-25\n- scelta A\n" },
          undefined,
          undefined,
          {} as never,
        )) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    );

    expect(res.status).toBe("ok");
    expect(res.path).toBe("persone/generale/scelte.md");
    expect(res.linesAdded).toBe(2);
    expect(
      fs.readFileSync(
        path.join(workspaceDir, "persone", "generale", "scelte.md"),
        "utf8",
      ),
    ).toBe("## 2026-12-25\n- scelta A\n");
  });

  test("rispetta aree vietate, aree blindate, confini e dimensione massima", async () => {
    writeWsFile("inbox/utente.txt", "non toccare");
    writeWsFile("skills/mia/SKILL.md", "sola lettura");
    writeWsFile("notes/quasi-pieno.md", "1234567890");
    fs.mkdirSync(path.join(workspaceDir, "notes", "cartella"), { recursive: true });

    const policy = defaultToolPolicy({
      agentId: "curatore",
      allowSkillsWrite: false,
    });
    const [tool] = createWorkspaceAppendFileTool({
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
      policy,
    });

    await expect(
      tool!.execute(
        "t1",
        { path: "inbox/utente.txt", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(ToolPolicyViolationError);

    await expect(
      tool!.execute(
        "t2",
        { path: "skills/mia/SKILL.md", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(ReadOnlyArea);

    await expect(
      tool!.execute(
        "t3",
        { path: "../fuori.md", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/non è dentro il workspace/);

    await expect(
      tool!.execute(
        "t4",
        { path: "notes/cartella", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/non è un file/);

    const smallPolicy = { ...policy, maxWriteBytes: 12 };
    const [smallTool] = createWorkspaceAppendFileTool({
      workspaceDir,
      agentId: "curatore",
      allowSkillsWrite: false,
      policy: smallPolicy,
    });
    // 10 byte esistenti + 1 separatore + 3 nuovi = 14 > 12
    await expect(
      smallTool!.execute(
        "t5",
        { path: "notes/quasi-pieno.md", content: "abc" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(ToolPolicyViolationError);
  });

  test("presente nella policy dei core tool con workspace e assente senza", () => {
    const host = new PiSessionHost({ dataDir: tdb.dataDir, sandboxConfig: null });
    try {
      const withWs = host.inspectAgentPolicy({
        id: "curatore",
        name: "Curatore",
        systemPrompt: "Curatore",
        toolbox: { workspace: true, sandbox: false, skills: "readonly" },
        createTools: () => [],
      });
      expect(withWs.coreToolNames).toContain(APPEND_FILE_TOOL);

      const withoutWs = host.inspectAgentPolicy({
        id: "chat-only",
        name: "Solo Chat",
        systemPrompt: "Chat",
        toolbox: {},
        createTools: () => [],
      });
      expect(withoutWs.coreToolNames).not.toContain(APPEND_FILE_TOOL);
    } finally {
      host.disposeAll();
    }
  });
});
