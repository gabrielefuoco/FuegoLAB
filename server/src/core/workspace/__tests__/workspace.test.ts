import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  containerWorkspacePath,
  ensureWorkspace,
  fromContainerWorkspacePath,
  isInsideWorkspace,
  isReadOnlyArea,
  workspaceDirFor,
  workspaceKeyForChat,
  workspaceRelativePath,
  workspacesRootDir,
} from "../paths";
import { createSandboxBashOperations, readSandboxConfig, toVolumePath } from "../../sandbox/exec";
import { createWorkspaceBashTool, createWorkspaceWriteTool } from "../tools";

function tempDataDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-ws-"));
  return dir;
}

describe("workspace — path e confini (per istanza)", () => {
  test("il workspace di un'istanza non è quello di un'altra", () => {
    const dataDir = tempDataDir();
    const a = workspaceDirFor("inst-a", dataDir);
    const b = workspaceDirFor("inst-b", dataDir);
    expect(a).not.toBe(b);
    expect(a.endsWith(path.join("workspaces", "inst-a"))).toBe(true);
    expect(workspacesRootDir(dataDir).endsWith("workspaces")).toBe(true);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("ensureWorkspace crea le sottocartelle ed è idempotente", () => {
    const dataDir = tempDataDir();
    const root = ensureWorkspace("inst-a", dataDir);
    for (const dir of ["notes", "scripts", "out", "skills"]) {
      expect(fs.existsSync(path.join(root, dir))).toBe(true);
    }
    expect(() => ensureWorkspace("inst-a", dataDir)).not.toThrow();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("rifiuta risalite e path assoluti fuori dal workspace", () => {
    const dataDir = tempDataDir();
    const ws = workspaceDirFor("inst-a", dataDir);

    expect(isInsideWorkspace(ws, path.join(ws, "notes", "a.md"))).toBe(true);
    expect(isInsideWorkspace(ws, "notes/a.md")).toBe(true);
    expect(isInsideWorkspace(ws, "../../inst-b/notes/a.md")).toBe(false);
    expect(isInsideWorkspace(ws, "/etc/passwd")).toBe(false);
    expect(isInsideWorkspace(ws, path.dirname(ws))).toBe(false);
    expect(isInsideWorkspace(ws, "")).toBe(false);

    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("un instanceId con separatori o risalita viene rifiutato", () => {
    const dataDir = tempDataDir();
    expect(() => workspaceDirFor("../altro", dataDir)).toThrow();
    expect(() => workspaceDirFor("a/b", dataDir)).toThrow();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("skills/ è l'area blindabile", () => {
    const dataDir = tempDataDir();
    const ws = workspaceDirFor("inst-a", dataDir);
    expect(isReadOnlyArea(ws, path.join(ws, "skills", "pdf", "SKILL.md"))).toBe(true);
    expect(isReadOnlyArea(ws, path.join(ws, "notes", "a.md"))).toBe(false);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("il path relativo per il sandbox è l'istanza, senza separatori iniziali", () => {
    expect(workspaceRelativePath("inst-a")).toBe("inst-a");
  });

  test("la chiave workspace di una chat è la sua istanza (o il fallback legacy)", () => {
    expect(
      workspaceKeyForChat({ instanceId: "inst-a", userId: "user-a", agentId: "librarian" }),
    ).toBe("inst-a");
    expect(
      workspaceKeyForChat({ instanceId: null, userId: "user-a", agentId: "librarian" }),
    ).toBe("legacy-user-a-librarian");
  });
});

describe("sandbox — client e confinamento", () => {
  test("senza url o token il sandbox è disattivato (nessun errore)", () => {
    expect(readSandboxConfig({})).toBeNull();
    expect(readSandboxConfig({ SANDBOX_URL: "http://x" })).toBeNull();
    expect(
      readSandboxConfig({ SANDBOX_URL: "http://x/", SANDBOX_TOKEN: "t" }),
    ).toEqual({ url: "http://x", token: "t", mode: "single", bashEnabled: true });
  });

  test("il cwd viene tradotto nel path del volume, mai fuori", () => {
    const ws = "/data/workspaces/inst-a";
    // relativo al workspace: la radice è vuota, il resto è un percorso interno
    expect(toVolumePath(ws, ws)).toBe("");
    expect(toVolumePath(ws, `${ws}/notes`)).toBe("notes");
    expect(toVolumePath(ws, "/data/workspaces/inst-b")).toBeNull();
    expect(toVolumePath(ws, "/etc")).toBeNull();
  });

  test("se la cwd non è nel workspace, si esegue nella radice del workspace", async () => {
    const sent: Array<{ url: string; body: string }> = [];
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t", mode: "agent", bashEnabled: true },
      instanceId: "inst-a",
      workspaceDir: "/data/workspaces/inst-a",
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        sent.push({ url: String(input), body: String(init?.body ?? "") });
        return new Response(JSON.stringify({ type: "exit", code: 0 }) + "\n", { status: 200 });
      }) as unknown as typeof fetch,
    });

    // la cwd della sessione Pi (fuori workspace) non fa fallire: si usa la radice
    await ops.exec("ls", "/data/sandbox", { onData: () => {} });
    expect(JSON.parse(sent[0].body).cwd).toBe("inst-a");

    // e nemmeno un path di un'altra istanza esce dal proprio
    await ops.exec("ls", "/data/workspaces/inst-b", { onData: () => {} });
    expect(JSON.parse(sent[1].body).cwd).toBe("inst-a");
  });

  test("lo stream NDJSON diventa output + exit code", async () => {
    const chunks: string[] = [];
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t", mode: "agent", bashEnabled: true },
      instanceId: "inst-a",
      workspaceDir: "/data/workspaces/inst-a",
      fetchImpl: (async () => {
        const body = [
          JSON.stringify({ type: "out", data: "hello " }),
          JSON.stringify({ type: "out", data: "mondo\n" }),
          JSON.stringify({ type: "exit", code: 0 }),
        ].join("\n") + "\n";
        return new Response(body, { status: 200 });
      }) as unknown as typeof fetch,
    });

    const res = await ops.exec("echo", "/data/workspaces/inst-a", {
      onData: (b) => chunks.push(b.toString()),
    });
    expect(res.exitCode).toBe(0);
    expect(chunks.join("")).toBe("hello mondo\n");
  });

  test("nessuna quota: un workspace pieno non blocca `bash`", async () => {
    // La soglia non esiste più (ticket 149). Se restasse un controllo, un ambiente con la
    // vecchia variabile a zero lo farebbe scattare subito: qui non deve succedere nulla.
    const previous = process.env.SANDBOX_QUOTA_MB;
    process.env.SANDBOX_QUOTA_MB = "0";
    try {
      const dataDir = tempDataDir();
      const ws = ensureWorkspace("inst-a", dataDir);
      fs.writeFileSync(path.join(ws, "out", "grosso.bin"), Buffer.alloc(4096));

      let called = 0;
      const ops = createSandboxBashOperations({
        config: { url: "http://sandbox", token: "t", mode: "agent", bashEnabled: true },
        instanceId: "inst-a",
        workspaceDir: ws,
        fetchImpl: (async () => {
          called += 1;
          return new Response(`${JSON.stringify({ type: "exit", code: 0 })}\n`, {
            status: 200,
          });
        }) as unknown as typeof fetch,
      });

      const result = await ops.exec("ls", ws, { onData: () => {} });
      expect(result.exitCode).toBe(0);
      expect(called).toBe(1);
    } finally {
      if (previous === undefined) delete process.env.SANDBOX_QUOTA_MB;
      else process.env.SANDBOX_QUOTA_MB = previous;
    }
  });

  test("se il sandbox non risponde, l'errore è esplicito", async () => {
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t", mode: "agent", bashEnabled: true },
      instanceId: "inst-a",
      workspaceDir: "/data/workspaces/inst-a",
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });

    await expect(
      ops.exec("ls", "/data/workspaces/inst-a", { onData: () => {} }),
    ).rejects.toThrow(/Officina non raggiungibile/);
  });
});

describe("sandbox — write confinato", () => {
  test("scrive dentro il workspace e rifiuta l'esterno", async () => {
    const dataDir = tempDataDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const [tool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: true,
    });
    expect(tool.name).toBe("write");

    await expect(
      tool.execute("t", { path: "/etc/passwd", content: "x" }, undefined, undefined, {} as never),
    ).rejects.toThrow(/non è dentro il workspace/);

    const target = path.join(ws, "notes", "oggi.md");
    await tool.execute(
      "t",
      { path: target, content: "# Oggi" },
      undefined,
      undefined,
      {} as never,
    );
    expect(fs.readFileSync(target, "utf8")).toBe("# Oggi");

    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("con skills blindate non può riscrivere SKILL.md", async () => {
    const dataDir = tempDataDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const [tool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: false,
    });

    await expect(
      tool.execute(
        "t",
        { path: path.join(ws, "skills", "x", "SKILL.md"), content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/sola lettura/);

    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});

describe("namespace unico: /work/<instanceId>", () => {
  test("il path del container è lo stesso nelle due modalità", () => {
    expect(containerWorkspacePath("inst-a")).toBe("/work/inst-a");
    expect(containerWorkspacePath("inst-a", "inbox/x.csv")).toBe(
      "/work/inst-a/inbox/x.csv",
    );
    expect(containerWorkspacePath("inst-a", "/notes/a.md")).toBe(
      "/work/inst-a/notes/a.md",
    );
  });

  test("la traduzione accetta solo il proprio workspace", () => {
    expect(fromContainerWorkspacePath("inst-a", "/work/inst-a")).toBe("");
    expect(
      fromContainerWorkspacePath("inst-a", "/work/inst-a/inbox/x.csv"),
    ).toBe("inbox/x.csv");
    expect(
      fromContainerWorkspacePath("inst-a", "/work/inst-b/inbox/x.csv"),
    ).toBeNull();
    expect(
      fromContainerWorkspacePath("inst-a", "/work/inst-a-altro/x"),
    ).toBeNull();
    expect(fromContainerWorkspacePath("inst-a", "/etc/passwd")).toBeNull();
  });

  test("write accetta il path /work e scrive il file giusto", async () => {
    const dataDir = tempDataDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const [tool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: true,
    });

    await tool.execute(
      "t",
      { path: "/work/inst-a/notes/via-container.md", content: "# scrittura" },
      undefined,
      undefined,
      {} as never,
    );
    expect(fs.readFileSync(path.join(ws, "notes", "via-container.md"), "utf8")).toBe("# scrittura");

    // e resta confinato
    await expect(
      tool.execute(
        "t",
        { path: "/work/inst-b/notes/x.md", content: "x" },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/non è dentro il workspace/);

    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});

describe("namespace unico: esito di write", () => {
  test("il messaggio non espone il path dell'host", async () => {
    const dataDir = tempDataDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const [tool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: true,
    });

    const result = (await tool.execute(
      "t",
      { path: "/work/inst-a/out/x.txt", content: "ciao" },
      undefined,
      undefined,
      {} as never,
    )) as { content?: Array<{ type: string; text?: string }> };

    // Su Windows il separatore è \\: qui interessa il namespace, non il separatore.
    const text = (result.content?.map((c) => c.text ?? "").join(" ") ?? "").replace(/\\/g, "/");
    expect(text).not.toContain(dataDir);
    expect(text).toContain("/work/inst-a/out/x.txt");

    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});

describe("interruttori: file sì, comandi no", () => {
  test("SANDBOX_BASH=off spegne bash ma lascia il config", () => {
    const on = readSandboxConfig({ SANDBOX_URL: "http://x", SANDBOX_TOKEN: "t" });
    expect(on?.bashEnabled).toBe(true);

    const off = readSandboxConfig({
      SANDBOX_URL: "http://x",
      SANDBOX_TOKEN: "t",
      SANDBOX_BASH: "off",
    });
    expect(off?.bashEnabled).toBe(false);
    expect(off?.url).toBe("http://x");
  });

  test("con bash spento i tool del workspace restano: read e write", async () => {
    const dataDir = tempDataDir();
    const ws = ensureWorkspace("inst-a", dataDir);

    // come in sessionHost: workspace sì, sandbox no → nessun tool bash
    const tools = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: false,
    });
    const names = tools.map((t) => t.name);
    expect(names).toContain("write");
    expect(names).not.toContain("bash");

    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("createWorkspaceBashTool non produce nulla senza config", () => {
    expect(
      createWorkspaceBashTool({
        config: null,
        instanceId: "inst-a",
        workspaceDir: "/tmp/ws",
      }),
    ).toEqual([]);
  });
});

describe("path relativi: mai sulla sandbox della sessione", () => {
  test("write con path relativo finisce nel workspace", async () => {
    const dataDir = tempDataDir();
    const ws = ensureWorkspace("inst-a", dataDir);
    const [tool] = createWorkspaceWriteTool({
      workspaceDir: ws,
      agentId: "librarian",
      allowSkillsWrite: true,
    });

    await tool.execute(
      "t",
      { path: "out/relativo.txt", content: "nel workspace" },
      undefined,
      undefined,
      // la cwd della sessione è altrove: non deve contare
      { cwd: path.join(dataDir, "sandbox") } as never,
    );

    expect(fs.readFileSync(path.join(ws, "out", "relativo.txt"), "utf8")).toBe("nel workspace");
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});
