import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSandboxReadTool } from "../../attachments/readTool";
import { createSandboxBashOperations } from "../../sandbox/exec";
import { ensureWorkspace } from "../../workspace/paths";
import { createWorkspaceWriteTool } from "../../workspace/tools";
import { createDeliverFileTool } from "../../workspace/deliverTool";
import type { BackendAgentDefinition } from "../../registry/types";
import { PiSessionHost } from "../sessionHost";
import {
  DEFAULT_DENIED_WRITE_DIRS,
  DEFAULT_MAX_WRITE_BYTES,
  DEFAULT_WRITABLE_DIRS,
  ToolPolicyViolationError,
  assertRealPathUnder,
  defaultToolPolicy,
  describeWritableAreas,
  guardWorkspaceWrite,
  isRealPathUnder,
  realPathOfNearestExisting,
  resolveAgentToolPolicy,
} from "../toolPolicy";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function tempDir(prefix = "pos-policy-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * Un link a una **cartella**: su Windows un symlink di file richiede Developer Mode, una
 * junction no. Serve solo a provare l'evasione, quindi va bene qualsiasi tipo di link.
 */
function linkDir(target: string, link: string): void {
  try {
    fs.symlinkSync(target, link, "junction");
  } catch {
    fs.symlinkSync(target, link);
  }
}

function agentDef(
  overrides: Partial<BackendAgentDefinition & { toolNames?: string[] }> = {},
): BackendAgentDefinition & { toolNames?: string[] } {
  return {
    id: "librarian",
    name: "Libraio",
    systemPrompt: "Sei il libraio.",
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    createTools: () => [],
    ...overrides,
  };
}

describe("assertRealPathUnder: i symlink non sono un dettaglio", () => {
  test("un file nuovo dentro un'area esistente passa, con il path reale", () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const real = assertRealPathUnder(ws, "notes/nuovo/file.md");
    expect(real).toBe(path.join(fs.realpathSync(ws), "notes", "nuovo", "file.md"));
    expect(isRealPathUnder(ws, "notes/nuovo/file.md")).toBe(true);
  });

  test("realpathSync non viene chiamato su path inesistenti (risale al parent)", () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const missing = path.join(ws, "notes", "a", "b", "c", "d.md");
    expect(realPathOfNearestExisting(missing)).toBe(missing);
  });

  test("rifiuta risalite e path assoluti fuori", () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    expect(() => assertRealPathUnder(ws, "../../pi-home/auth.json")).toThrow(
      ToolPolicyViolationError,
    );
    expect(() => assertRealPathUnder(ws, "/etc/passwd")).toThrow(
      ToolPolicyViolationError,
    );
    expect(() => assertRealPathUnder(ws, "")).toThrow(ToolPolicyViolationError);
  });

  test("un link dentro il workspace che punta fuori è rifiutato", () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const piHome = path.join(dataDir, "pi-home");
    fs.mkdirSync(piHome, { recursive: true });
    fs.writeFileSync(path.join(piHome, "auth.json"), '{"key":"SUPER_SECRET"}', "utf8");

    // `ln -s ../../pi-home notes/leak`, il vettore del prompt injection
    linkDir(piHome, path.join(ws, "notes", "leak"));
    expect(() => assertRealPathUnder(ws, "notes/leak/auth.json")).toThrow(
      /esce dal confine consentito/,
    );
    expect(isRealPathUnder(ws, "notes/leak/auth.json")).toBe(false);
  });

  test("un link che punta dentro il workspace resta lecito", () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    fs.writeFileSync(path.join(ws, "notes", "vero.md"), "ok", "utf8");
    linkDir(path.join(ws, "notes"), path.join(ws, "out", "scorciatoia"));
    expect(isRealPathUnder(ws, "out/scorciatoia/vero.md")).toBe(true);
  });
});

describe("policy risolta per agente", () => {
  test("default fail-closed: notes/scripts/out scrivibili, inbox/ e skills/ no", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef(),
      coreToolNames: ["read", "write", "deliver_file"],
      pluginToolNames: ["get_library"],
    });
    expect(policy.writableDirs).toEqual([...DEFAULT_WRITABLE_DIRS]);
    expect(policy.deniedWriteDirs).toContain("inbox");
    expect(policy.deniedWriteDirs).toContain("skills");
    expect(policy.writableDirs).not.toContain("skills");
    expect(policy.maxWriteBytes).toBe(DEFAULT_MAX_WRITE_BYTES);
    expect(policy.sandboxBashEnabled).toBe(false);
    expect(policy.allowedToolNames).toEqual([
      "get_library",
      "web_search",
      "source_check",
      "fetch_content",
      "get_search_content",
      "read",
      "write",
      "deliver_file",
    ]);
    expect(DEFAULT_DENIED_WRITE_DIRS).toContain("inbox");
  });

  test("skills readwrite le rende scrivibili (ticket 140: file-editor resta così)", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef({
        id: "file-editor",
        toolbox: { workspace: true, sandbox: true, skills: "readwrite" },
      }),
      coreToolNames: ["read", "write", "deliver_file", "bash"],
      bashGloballyEnabled: true,
    });
    expect(policy.skillsMode).toBe("readwrite");
    expect(policy.writableDirs).toContain("skills");
    expect(policy.deniedWriteDirs).not.toContain("skills");
    expect(policy.sandboxBashEnabled).toBe(true);
    // `inbox/` resta in sola lettura anche per l'agente più potente.
    expect(policy.deniedWriteDirs).toContain("inbox");
  });

  test("bash globale off toglie la shell anche a chi la dichiara", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef({
        toolbox: { workspace: true, sandbox: true, skills: "off" },
      }),
      bashGloballyEnabled: false,
    });
    expect(policy.sandboxBashEnabled).toBe(false);
  });

  test("spec dichiarata: aree, tetto di scrittura e tool HITL", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef({
        policy: {
          writableDirs: ["out", "inbox"],
          deniedWriteDirs: ["scripts"],
          maxWriteBytes: 2048,
          hitlToolNames: ["propose_book_actions"],
        },
      }),
    });
    // `inbox/` è negata sempre, quindi vince la negazione.
    expect(policy.writableDirs).toEqual(["out"]);
    expect(policy.deniedWriteDirs).toEqual(["scripts", "inbox", "skills"]);
    expect(policy.maxWriteBytes).toBe(2048);
    expect(policy.hitlToolNames).toEqual(["propose_book_actions"]);
  });

  test("un tetto non valido ricade sul default, non su infinito", () => {
    expect(
      resolveAgentToolPolicy({
        agent: agentDef({ policy: { maxWriteBytes: Number.NaN } }),
      }).maxWriteBytes,
    ).toBe(DEFAULT_MAX_WRITE_BYTES);
    expect(
      resolveAgentToolPolicy({
        agent: agentDef({ policy: { maxWriteBytes: -1 } }),
      }).maxWriteBytes,
    ).toBe(DEFAULT_MAX_WRITE_BYTES);
  });

  test("describeWritableAreas dice al modello cosa può fare", () => {
    const text = describeWritableAreas(defaultToolPolicy({ agentId: "librarian" }));
    expect(text).toContain("`notes/`");
    expect(text).toContain("`out/`");
    expect(text).toContain("5 MB");
    expect(text).toContain("`inbox/`");
  });
});

describe("guardWorkspaceWrite: dimensione e aree", () => {
  test("oltre il limite è un rifiuto esplicito, non un troncamento", () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const policy = defaultToolPolicy({ agentId: "librarian" });
    const big = { ...policy, maxWriteBytes: 1024 };

    expect(() =>
      guardWorkspaceWrite({
        policy: big,
        workspaceDir: ws,
        targetPath: "notes/big.txt",
        contentBytes: 2048,
      }),
    ).toThrow(/superano il limite di 1024 byte/);

    // e il file non esiste: nessuna scrittura parziale
    expect(fs.existsSync(path.join(ws, "notes", "big.txt"))).toBe(false);
  });

  test("inbox/ e skills/ sono aree in sola lettura", () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const policy = defaultToolPolicy({ agentId: "librarian" });

    expect(() =>
      guardWorkspaceWrite({ policy, workspaceDir: ws, targetPath: "inbox/x.txt" }),
    ).toThrow(/sola lettura/);
    expect(() =>
      guardWorkspaceWrite({ policy, workspaceDir: ws, targetPath: "skills/x/SKILL.md" }),
    ).toThrow(/sola lettura/);
    // la radice non è un'area scrivibile: fail-closed
    expect(() =>
      guardWorkspaceWrite({ policy, workspaceDir: ws, targetPath: "appunti.md" }),
    ).toThrow(/consentita solo in/);
  });
});

describe("write: guardiano completo", () => {
  test("rifiuta oltre maxWriteBytes senza scrivere nulla", async () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const policy = {
      ...defaultToolPolicy({ agentId: "librarian" }),
      maxWriteBytes: 1024,
    };
    const [tool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: false,
      policy,
    });

    await expect(
      tool.execute(
        "t",
        { path: "notes/enorme.txt", content: "A".repeat(4096) },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/superano il limite/);
    expect(fs.existsSync(path.join(ws, "notes", "enorme.txt"))).toBe(false);
  });

  test("rifiuta un path che passa da un symlink verso fuori", async () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const outside = path.join(dataDir, "pi-home");
    fs.mkdirSync(outside, { recursive: true });
    linkDir(outside, path.join(ws, "notes", "leak"));

    const [tool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: false,
    });

    await expect(
      tool.execute(
        "t",
        { path: "notes/leak/pwn.txt", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(ToolPolicyViolationError);
    expect(fs.existsSync(path.join(outside, "pwn.txt"))).toBe(false);
  });

  test("rifiuta inbox/ di default, accetta skills/ solo con toolbox readwrite", async () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);

    const readonlyPolicy = resolveAgentToolPolicy({
      agent: agentDef(),
      coreToolNames: ["read", "write"],
    });
    const [roTool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: false,
      policy: readonlyPolicy,
    });

    await expect(
      roTool.execute(
        "t",
        { path: "inbox/trojan.txt", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/sola lettura/);
    await expect(
      roTool.execute(
        "t",
        { path: "skills/pwn/SKILL.md", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/sola lettura/);

    // stesso workspace, toolbox `readwrite`: skills/ diventa scrivibile
    const readwritePolicy = resolveAgentToolPolicy({
      agent: agentDef({
        id: "file-editor",
        toolbox: { workspace: true, sandbox: true, skills: "readwrite" },
      }),
      coreToolNames: ["read", "write", "deliver_file", "bash"],
    });
    const [rwTool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "file-editor",
      allowSkillsWrite: true,
      policy: readwritePolicy,
    });

    await rwTool.execute(
      "t",
      { path: "skills/mia/SKILL.md", content: "# Skill" },
      undefined,
      undefined,
      {} as never,
    );
    expect(fs.readFileSync(path.join(ws, "skills", "mia", "SKILL.md"), "utf8")).toBe(
      "# Skill",
    );

    // e continua a non poter toccare inbox/
    await expect(
      rwTool.execute(
        "t",
        { path: "inbox/ancora.txt", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/sola lettura/);
  });
});

describe("read: symlink verso fuori rifiutato", () => {
  test("non legge pi-home/auth.json attraverso un link nel workspace", async () => {
    const dataDir = tempDir();
    const sandboxDir = path.join(dataDir, "sandbox");
    fs.mkdirSync(sandboxDir, { recursive: true });
    const ws = ensureWorkspace("inst-a", dataDir);
    const piHome = path.join(dataDir, "pi-home");
    fs.mkdirSync(piHome, { recursive: true });
    fs.writeFileSync(path.join(piHome, "auth.json"), '{"key":"SUPER_SECRET"}', "utf8");
    linkDir(piHome, path.join(ws, "notes", "leak"));

    const [tool] = createSandboxReadTool({
      sandboxDir,
      userId: "user-a",
      workspaceDir: ws,
    });

    await expect(
      tool.execute("t", { path: "notes/leak/auth.json" }, undefined, undefined, {
        cwd: sandboxDir,
      } as never),
    ).rejects.toThrow(/non consentito/);

    // il file vero nel workspace si legge ancora
    fs.writeFileSync(path.join(ws, "notes", "ok.md"), "# va bene", "utf8");
    const res = (await tool.execute(
      "t",
      { path: "notes/ok.md" },
      undefined,
      undefined,
      { cwd: sandboxDir } as never,
    )) as { content: Array<{ type: string; text?: string }> };
    expect(res.content[0].text).toContain("va bene");
  });

  test("gli allegati con un link verso fuori sono rifiutati", async () => {
    const dataDir = tempDir();
    const sandboxDir = path.join(dataDir, "sandbox");
    const attachmentsDir = path.join(sandboxDir, "allegati", "user-a");
    fs.mkdirSync(attachmentsDir, { recursive: true });
    const piHome = path.join(dataDir, "pi-home");
    fs.mkdirSync(piHome, { recursive: true });
    fs.writeFileSync(path.join(piHome, "auth.json"), '{"key":"SUPER_SECRET"}', "utf8");
    linkDir(piHome, path.join(attachmentsDir, "leak"));

    const [tool] = createSandboxReadTool({
      sandboxDir,
      userId: "user-a",
    });

    await expect(
      tool.execute("t", { path: "allegati/user-a/leak/auth.json" }, undefined, undefined, {
        cwd: sandboxDir,
      } as never),
    ).rejects.toThrow(/non consentito/);
  });
});

describe("deliver_file: symlink verso fuori non consegnato", () => {
  test("rifiuta la consegna di un file raggiunto via link", async () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const piHome = path.join(dataDir, "pi-home");
    fs.mkdirSync(piHome, { recursive: true });
    fs.writeFileSync(path.join(piHome, "auth.json"), '{"key":"SUPER_SECRET"}', "utf8");
    linkDir(piHome, path.join(ws, "out", "leak"));

    const [tool] = createDeliverFileTool({
      ctx: {
        userId: "user-a",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-1",
        turnId: "turn-1",
        assistantMessageId: undefined,
        emitHitlProposed: () => {},
      },
      workspaceDir: ws,
      assistantMessageId: () => undefined,
      dataDir,
    });

    const res = (await tool.execute(
      "t",
      { path: "out/leak/auth.json" },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ type: string; text?: string }> };

    const text = res.content.map((block) => block.text ?? "").join("\n");
    expect(text).toContain("fuori dal workspace");
    expect(text).toContain("0/1 file consegnati");
    expect(text).not.toContain("SUPER_SECRET");
  });
});

describe("bash: la cwd non esce dal workspace", () => {
  test("una cwd fuori workspace viene confinata alla radice", async () => {
    const sent: Array<{ cwd: string }> = [];
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t", mode: "agent", bashEnabled: true },
      instanceId: "inst-a",
      workspaceDir: "/data/workspaces/inst-a",
      fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(`${JSON.stringify({ type: "exit", code: 0 })}\n`, {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    // `/etc` e il workspace di un altro utente: sempre la radice del proprio
    await ops.exec("ls", "/etc", { onData: () => {} });
    await ops.exec("ls", "/data/workspaces/inst-b", { onData: () => {} });
    expect(sent.map((body) => body.cwd)).toEqual([
      "inst-a",
      "inst-a",
    ]);
  });

  test("una cwd raggiunta via symlink verso fuori viene confinata", async () => {
    const dataDir = tempDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const outside = path.join(dataDir, "pi-home");
    fs.mkdirSync(outside, { recursive: true });
    linkDir(outside, path.join(ws, "notes", "fuga"));

    const sent: Array<{ cwd: string }> = [];
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t", mode: "agent", bashEnabled: true },
      instanceId: "inst-a",
      workspaceDir: ws,
      fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(`${JSON.stringify({ type: "exit", code: 0 })}\n`, {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    await ops.exec("ls", path.join(ws, "notes", "fuga"), { onData: () => {} });
    expect(sent[0].cwd).toBe("inst-a");
  });
});

describe("diagnostica: tool effettivi e aree scrivibili per agente", () => {
  test("inspectAgentPolicy racconta la stessa policy che i tool applicano", () => {
    const dataDir = tempDir();
    const host = new PiSessionHost({
      dataDir,
      sandboxConfig: {
        url: "http://sandbox",
        token: "t",
        mode: "agent",
        bashEnabled: true,
      },
    });
    cleanups.push(() => host.disposeAll());

    const librarian = host.inspectAgentPolicy(agentDef());
    expect(librarian.agentId).toBe("librarian");
    expect(librarian.coreToolNames).toEqual([
      "read",
      "hitl_status",
      "hitl_wait",
      "propose_form",
      "notify_user",
      "enrich_places",
      "geocode_place",
      "google_maps_place",
            "write",
      "append_file",
      "move_file",
      "delete_file",
      "deliver_file",
      "save_artifact",
    ]);
    expect(librarian.allowedToolNames).not.toContain("bash");
    expect(librarian.writableDirs).toEqual(["notes", "scripts", "out"]);
    expect(librarian.deniedWriteDirs).toContain("inbox");
    expect(librarian.maxWriteBytes).toBe(DEFAULT_MAX_WRITE_BYTES);

    const fileEditor = host.inspectAgentPolicy(
      agentDef({
        id: "file-editor",
        toolbox: { workspace: true, sandbox: true, skills: "readwrite" },
      }),
    );
    expect(fileEditor.coreToolNames).toContain("bash");
    expect(fileEditor.writableDirs).toContain("skills");
    expect(fileEditor.skillsMode).toBe("readwrite");

    const noWorkspace = host.inspectAgentPolicy(
      agentDef({ id: "dietitian", toolbox: {} }),
    );
    expect(noWorkspace.coreToolNames).toEqual([
      "read",
      "hitl_status",
      "hitl_wait",
      "propose_form",
      "notify_user",
      "enrich_places",
      "geocode_place",
      "google_maps_place",
    ]);
    expect(noWorkspace.workspaceEnabled).toBe(false);
  });

  test("senza sandbox configurato nessun agente ha bash", () => {
    const host = new PiSessionHost({ dataDir: tempDir(), sandboxConfig: null });
    cleanups.push(() => host.disposeAll());
    const policy = host.inspectAgentPolicy(
      agentDef({
        id: "file-editor",
        toolbox: { workspace: true, sandbox: true, skills: "readwrite" },
      }),
    );
    expect(policy.coreToolNames).not.toContain("bash");
    expect(policy.sandboxBashEnabled).toBe(false);
  });
});
