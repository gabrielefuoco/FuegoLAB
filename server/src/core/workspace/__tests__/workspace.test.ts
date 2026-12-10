import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ensureWorkspace,
  isInsideWorkspace,
  isReadOnlyArea,
  workspaceDirFor,
  workspaceRelativePath,
  workspacesRootDir,
} from "../paths";
import { createSandboxBashOperations, readSandboxConfig, toVolumePath } from "../../sandbox/exec";
import { createWorkspaceWriteTool } from "../tools";

function tempDataDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-ws-"));
  return dir;
}

describe("workspace — path e confini", () => {
  test("il workspace di un utente non è quello di un altro", () => {
    const dataDir = tempDataDir();
    const a = workspaceDirFor("user-a", "librarian", dataDir);
    const b = workspaceDirFor("user-b", "librarian", dataDir);
    expect(a).not.toBe(b);
    expect(a.endsWith(path.join("workspaces", "user-a", "librarian"))).toBe(true);
    expect(workspacesRootDir(dataDir).endsWith("workspaces")).toBe(true);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("ensureWorkspace crea le sottocartelle ed è idempotente", () => {
    const dataDir = tempDataDir();
    const root = ensureWorkspace("user-a", "librarian", dataDir);
    for (const dir of ["notes", "scripts", "out", "skills"]) {
      expect(fs.existsSync(path.join(root, dir))).toBe(true);
    }
    expect(() => ensureWorkspace("user-a", "librarian", dataDir)).not.toThrow();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("rifiuta risalite e path assoluti fuori dal workspace", () => {
    const dataDir = tempDataDir();
    const ws = workspaceDirFor("user-a", "librarian", dataDir);

    expect(isInsideWorkspace(ws, path.join(ws, "notes", "a.md"))).toBe(true);
    expect(isInsideWorkspace(ws, "notes/a.md")).toBe(true);
    expect(isInsideWorkspace(ws, "../../user-b/librarian/notes/a.md")).toBe(false);
    expect(isInsideWorkspace(ws, "/etc/passwd")).toBe(false);
    expect(isInsideWorkspace(ws, path.dirname(ws))).toBe(false);
    expect(isInsideWorkspace(ws, "")).toBe(false);

    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("skills/ è l'area blindabile", () => {
    const dataDir = tempDataDir();
    const ws = workspaceDirFor("user-a", "librarian", dataDir);
    expect(isReadOnlyArea(ws, path.join(ws, "skills", "pdf", "SKILL.md"))).toBe(true);
    expect(isReadOnlyArea(ws, path.join(ws, "notes", "a.md"))).toBe(false);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("il path relativo per il sandbox non contiene separatori iniziali", () => {
    expect(workspaceRelativePath("user-a", "librarian")).toBe("user-a/librarian");
  });
});

describe("sandbox — client e confinamento", () => {
  test("senza url o token il sandbox è disattivato (nessun errore)", () => {
    expect(readSandboxConfig({})).toBeNull();
    expect(readSandboxConfig({ SANDBOX_URL: "http://x" })).toBeNull();
    expect(
      readSandboxConfig({ SANDBOX_URL: "http://x/", SANDBOX_TOKEN: "t" }),
    ).toEqual({ url: "http://x", token: "t" });
  });

  test("il cwd viene tradotto nel path del volume, mai fuori", () => {
    const ws = "/data/workspaces/user-a/librarian";
    // relativo al workspace: la radice è vuota, il resto è un percorso interno
    expect(toVolumePath(ws, ws)).toBe("");
    expect(toVolumePath(ws, `${ws}/notes`)).toBe("notes");
    expect(toVolumePath(ws, "/data/workspaces/user-b/librarian")).toBeNull();
    expect(toVolumePath(ws, "/etc")).toBeNull();
  });

  test("un comando fuori dal workspace non parte nemmeno", async () => {
    const calls: string[] = [];
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t" },
      userId: "user-a",
      agentId: "librarian",
      workspaceDir: "/data/workspaces/user-a/librarian",
      fetchImpl: (async (input: string | URL | Request) => {
        calls.push(String(input));
        return new Response("", { status: 200 });
      }) as unknown as typeof fetch,
    });

    await expect(
      ops.exec("ls", "/data/workspaces/user-b/librarian", { onData: () => {} }),
    ).rejects.toThrow(/non è dentro il workspace/);
    expect(calls).toHaveLength(0);
  });

  test("lo stream NDJSON diventa output + exit code", async () => {
    const chunks: string[] = [];
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t" },
      userId: "user-a",
      agentId: "librarian",
      workspaceDir: "/data/workspaces/user-a/librarian",
      fetchImpl: (async () => {
        const body = [
          JSON.stringify({ type: "out", data: "hello " }),
          JSON.stringify({ type: "out", data: "mondo\n" }),
          JSON.stringify({ type: "exit", code: 0 }),
        ].join("\n") + "\n";
        return new Response(body, { status: 200 });
      }) as unknown as typeof fetch,
    });

    const res = await ops.exec("echo", "/data/workspaces/user-a/librarian", {
      onData: (b) => chunks.push(b.toString()),
    });
    expect(res.exitCode).toBe(0);
    expect(chunks.join("")).toBe("hello mondo\n");
  });

  test("se il sandbox non risponde, l'errore è esplicito", async () => {
    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox", token: "t" },
      userId: "user-a",
      agentId: "librarian",
      workspaceDir: "/data/workspaces/user-a/librarian",
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });

    await expect(
      ops.exec("ls", "/data/workspaces/user-a/librarian", { onData: () => {} }),
    ).rejects.toThrow(/Officina non raggiungibile/);
  });
});

describe("sandbox — write confinato", () => {
  test("scrive dentro il workspace e rifiuta l'esterno", async () => {
    const dataDir = tempDataDir();
    const ws = ensureWorkspace("user-a", "librarian", dataDir);
    const [tool] = createWorkspaceWriteTool({ workspaceDir: ws, allowSkillsWrite: true });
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
    const ws = ensureWorkspace("user-a", "librarian", dataDir);
    const [tool] = createWorkspaceWriteTool({ workspaceDir: ws, allowSkillsWrite: false });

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
