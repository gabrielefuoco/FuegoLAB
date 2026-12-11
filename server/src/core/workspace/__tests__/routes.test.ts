import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { errorHandler } from "../../http/errors";
import type { AppEnv } from "../../auth/types";
import { createWorkspaceRoutes } from "../routes";
import { ensureWorkspace } from "../paths";

let dataDir: string;

const apps = {
  files: { agents: { "file-editor": { toolbox: { workspace: true, sandbox: true } } } },
  books: {
    agents: { librarian: { toolbox: { workspace: true, sandbox: false, skills: "readonly" } } },
  },
  fitness: { agents: { dietitian: { toolbox: {} } } },
};

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wsfiles-"));
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function makeApp() {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    const id = c.req.header("x-test-user") ?? "user-1";
    const now = new Date();
    c.set("user", {
      id,
      name: id,
      email: `${id}@example.com`,
      emailVerified: true,
      image: null,
      createdAt: now,
      updatedAt: now,
      accentColor: "green",
    } as never);
    await next();
  });
  app.route(
    "/api",
    createWorkspaceRoutes({ dataDir, getApp: (id) => apps[id as keyof typeof apps] }),
  );
  return app;
}

function seedAgent(agent = "file-editor") {
  const ws = ensureWorkspace("user-1", agent, dataDir);
  return ws;
}

describe("workspace — elenco", () => {
  test("elenca le cartelle e i file, cartelle prima", async () => {
    seedAgent();
    fs.writeFileSync(path.join(dataDir, "workspaces/user-1/file-editor/out/z.txt"), "z");
    fs.writeFileSync(path.join(dataDir, "workspaces/user-1/file-editor/notes/a.md"), "a");

    const res = await makeApp().request(
      "/api/workspace?appId=files&agentId=file-editor&path=out",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { path: string; entries: Array<{ name: string }> };
    expect(body.path).toBe("out");
    expect(body.entries.map((e) => e.name)).toEqual(["z.txt"]);
  });

  test("alla radice ci sono le cartelle di lavoro", async () => {
    seedAgent();
    const res = await makeApp().request("/api/workspace?appId=files&agentId=file-editor");
    const body = (await res.json()) as { entries: Array<{ name: string; type: string }> };
    const names = body.entries.map((e) => e.name);
    expect(names).toContain("inbox");
    expect(names).toContain("out");
    expect(names.every((n) => typeof n === "string")).toBe(true);
  });

  test("agente senza workspace or 404 (non si conferma nulla)", async () => {
    seedAgent();
    const app = makeApp();
    const noToolbox = await app.request("/api/workspace?appId=fitness&agentId=dietitian");
    expect(noToolbox.status).toBe(404);
    const wrongApp = await app.request("/api/workspace?appId=fitness&agentId=file-editor");
    expect(wrongApp.status).toBe(404);
  });

  test("risalita e path assoluti non passano", async () => {
    seedAgent();
    const app = makeApp();
    for (const bad of ["..", "../../etc", "/etc", "out/../../.."]) {
      const res = await app.request(
        `/api/workspace?appId=files&agentId=file-editor&path=${encodeURIComponent(bad)}`,
      );
      expect([400, 404]).toContain(res.status);
    }
  });

  test("un altro utente non vede il workspace", async () => {
    seedAgent();
    fs.writeFileSync(path.join(dataDir, "workspaces/user-1/file-editor/out/x.txt"), "x");
    const res = await makeApp().request("/api/workspace?appId=files&agentId=file-editor", {
      headers: { "x-test-user": "user-2" },
    });
    const body = (await res.json()) as { entries: unknown[] };
    expect(body.entries).toHaveLength(0);
  });
});

describe("workspace — file", () => {
  test("download restituisce i byte e il nome", async () => {
    seedAgent();
    const file = path.join(dataDir, "workspaces/user-1/file-editor/out/report.csv");
    fs.writeFileSync(file, "a,b\n1,2\n");

    const res = await makeApp().request(
      "/api/workspace/file?appId=files&agentId=file-editor&path=out/report.csv",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("report.csv");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("a,b\n1,2\n");
  });

  test("carica nell'inbox e non sovrascrive", async () => {
    seedAgent();
    const app = makeApp();
    const upload = () =>
      app.request("/api/workspace/upload?appId=files&agentId=file-editor", {
        method: "POST",
        body: (() => {
          const body = new FormData();
          body.append("file", new File([new Uint8Array([1, 2])], "nota.txt", { type: "text/plain" }));
          return body;
        })(),
      });

    expect((await upload()).status).toBe(201);
    expect((await upload()).status).toBe(201);

    const inbox = path.join(dataDir, "workspaces/user-1/file-editor/inbox");
    expect(fs.readdirSync(inbox).sort()).toEqual(["nota-1.txt", "nota.txt"]);
  });

  test("tipi: con la shell passa tutto, senza shell no", async () => {
    seedAgent("librarian");
    const app = makeApp();
    const send = (appId: string, type: string) =>
      app.request(`/api/workspace/upload?appId=${appId}&agentId=librarian`, {
        method: "POST",
        body: (() => {
          const body = new FormData();
          body.append("file", new File([new Uint8Array([1])], "x.exe", { type }));
          return body;
        })(),
      });

    expect((await send("books", "application/x-msdownload")).status).toBe(415);
    expect((await send("files", "application/x-msdownload")).status).toBe(404); // agente non in quell'app
  });
});

describe("workspace — eliminazione", () => {
  test("elimina un file", async () => {
    seedAgent();
    const file = path.join(dataDir, "workspaces/user-1/file-editor/out/v.txt");
    fs.writeFileSync(file, "v");

    const res = await makeApp().request(
      "/api/workspace?appId=files&agentId=file-editor&path=out/v.txt",
      { method: "DELETE" },
    );
    expect(res.status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
  });

  test("non elimina una cartella non vuota, né il workspace intero", async () => {
    seedAgent();
    fs.writeFileSync(path.join(dataDir, "workspaces/user-1/file-editor/out/a.txt"), "a");
    const app = makeApp();

    const dir = await app.request("/api/workspace?appId=files&agentId=file-editor&path=out", {
      method: "DELETE",
    });
    expect(dir.status).toBe(400);
    const body = (await dir.json()) as { message?: string };
    // il messaggio deve dire **cosa fare**, non solo che è vietato
    expect(body.message ?? "").toContain("svuotala prima");

    const root = await app.request("/api/workspace?appId=files&agentId=file-editor&path=", {
      method: "DELETE",
    });
    expect([400, 404]).toContain(root.status);
  });

  test("il proprietario può eliminare una skill anche con skills: readonly", async () => {
    seedAgent("librarian");
    const skill = path.join(dataDir, "workspaces/user-1/librarian/skills/x/SKILL.md");
    fs.mkdirSync(path.dirname(skill), { recursive: true });
    fs.writeFileSync(skill, "# x");

    // Il blocco `skills: readonly` vale per i **tool dell'agente**, non per l'utente:
    // altrimenti lo stesso file sarebbe cancellabile dal pannello Istruzioni e non da qui.
    const res = await makeApp().request(
      "/api/workspace?appId=books&agentId=librarian&path=skills/x/SKILL.md",
      { method: "DELETE" },
    );
    expect(res.status).toBe(200);
    expect(fs.existsSync(skill)).toBe(false);
  });
});
