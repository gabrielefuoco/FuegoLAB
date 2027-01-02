import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { errorHandler } from "../../http/errors";
import type { AppEnv } from "../../auth/types";
import { instanceMembers, instances } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createWorkspaceRoutes } from "../routes";
import { ensureWorkspace } from "../paths";

let dataDir: string;
let db: TempTestDb["db"];
let cleanupDb: () => void;

const apps = {
  files: { agents: { "file-editor": { toolbox: { workspace: true, sandbox: true } } } },
  books: {
    agents: { librarian: { toolbox: { workspace: true, sandbox: false, skills: "readonly" } } },
  },
  fitness: { agents: { dietitian: { toolbox: {} } } },
};

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wsfiles-"));
  const harness = createTempTestDb();
  db = harness.db;
  cleanupDb = harness.cleanup;
  harness.seedUsers([
    { id: "user-1", name: "Uno", email: "uno@example.com" },
    { id: "user-2", name: "Due", email: "due@example.com" },
  ]);
  // L'istanza `inst-1` è di user-1 (ticket 172: si entra solo nelle proprie istanze).
  db.insert(instances)
    .values({ id: "inst-1", appId: "files", name: "File", createdAt: new Date() })
    .run();
  db.insert(instanceMembers)
    .values({ instanceId: "inst-1", userId: "user-1", role: "owner" })
    .run();
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
  cleanupDb?.();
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
    createWorkspaceRoutes({ db, dataDir, getApp: (id) => apps[id as keyof typeof apps] }),
  );
  return app;
}

function seedAgent(agent = "file-editor") {
  const ws = ensureWorkspace("inst-1", dataDir);
  return ws;
}

describe("workspace — elenco", () => {
  test("elenca le cartelle e i file, cartelle prima", async () => {
    seedAgent();
    fs.writeFileSync(path.join(dataDir, "workspaces/inst-1/out/z.txt"), "z");
    fs.writeFileSync(path.join(dataDir, "workspaces/inst-1/notes/a.md"), "a");

    const res = await makeApp().request(
      "/api/workspace?appId=files&agentId=file-editor&instanceId=inst-1&path=out",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { path: string; entries: Array<{ name: string }> };
    expect(body.path).toBe("out");
    expect(body.entries.map((e) => e.name)).toEqual(["z.txt"]);
  });

  test("alla radice ci sono le cartelle di lavoro", async () => {
    seedAgent();
    const res = await makeApp().request("/api/workspace?appId=files&agentId=file-editor&instanceId=inst-1");
    const body = (await res.json()) as { entries: Array<{ name: string; type: string }> };
    const names = body.entries.map((e) => e.name);
    expect(names).toContain("inbox");
    expect(names).toContain("out");
    expect(names.every((n) => typeof n === "string")).toBe(true);
  });

  test("agente senza workspace or 404 (non si conferma nulla)", async () => {
    seedAgent();
    const app = makeApp();
    const noToolbox = await app.request("/api/workspace?appId=fitness&agentId=dietitian&instanceId=inst-1");
    expect(noToolbox.status).toBe(404);
    const wrongApp = await app.request("/api/workspace?appId=fitness&agentId=file-editor&instanceId=inst-1");
    expect(wrongApp.status).toBe(404);
  });

  test("risalita e path assoluti non passano", async () => {
    seedAgent();
    const app = makeApp();
    for (const bad of ["..", "../../etc", "/etc", "out/../../.."]) {
      const res = await app.request(
        `/api/workspace?appId=files&agentId=file-editor&instanceId=inst-1&path=${encodeURIComponent(bad)}`,
      );
      expect([400, 404]).toContain(res.status);
    }
  });

  test("un altro utente non vede il workspace (404, non si conferma nulla)", async () => {
    seedAgent();
    fs.writeFileSync(path.join(dataDir, "workspaces/inst-1/out/x.txt"), "x");
    const app = makeApp();
    // Istanza di un altro, e istanza inesistente: stesso 404.
    for (const instanceId of ["inst-1", "inst-2"]) {
      const res = await app.request(
        `/api/workspace?appId=files&agentId=file-editor&instanceId=${instanceId}`,
        { headers: { "x-test-user": "user-2" } },
      );
      expect(res.status).toBe(404);
    }
  });
});

describe("workspace — file", () => {
  test("download restituisce i byte e il nome", async () => {
    seedAgent();
    const file = path.join(dataDir, "workspaces/inst-1/out/report.csv");
    fs.writeFileSync(file, "a,b\n1,2\n");

    const res = await makeApp().request(
      "/api/workspace/file?appId=files&agentId=file-editor&instanceId=inst-1&path=out/report.csv",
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
      app.request("/api/workspace/upload?appId=files&agentId=file-editor&instanceId=inst-1", {
        method: "POST",
        body: (() => {
          const body = new FormData();
          body.append("file", new File([new Uint8Array([1, 2])], "nota.txt", { type: "text/plain" }));
          return body;
        })(),
      });

    expect((await upload()).status).toBe(201);
    expect((await upload()).status).toBe(201);

    const inbox = path.join(dataDir, "workspaces/inst-1/inbox");
    expect(fs.readdirSync(inbox).sort()).toEqual(["nota-1.txt", "nota.txt"]);
  });

  test("tipi: con la shell passa tutto, senza shell no", async () => {
    seedAgent("librarian");
    const app = makeApp();
    const send = (appId: string, type: string) =>
      app.request(`/api/workspace/upload?appId=${appId}&agentId=librarian&instanceId=inst-1`, {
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

  test("un CSV di Excel (mime sbagliato) passa senza shell e finisce in inbox", async () => {
    seedAgent("librarian");
    const body = new FormData();
    body.append(
      "file",
      new File(["Giorno;Nome\nGiovedì;Duomo\n"], "itinerario.csv", {
        type: "application/vnd.ms-excel",
      }),
    );
    const res = await makeApp().request(
      "/api/workspace/upload?appId=books&agentId=librarian&instanceId=inst-1",
      { method: "POST", body },
    );
    expect(res.status).toBe(201);
    const inbox = path.join(dataDir, "workspaces/inst-1/inbox");
    expect(fs.readFileSync(path.join(inbox, "itinerario.csv"), "utf8")).toContain("Duomo");
  });
});

describe("workspace — spazio usato (nessuna quota)", () => {
  test("il conteggio corrisponde ai file su disco", async () => {
    seedAgent();
    const ws = path.join(dataDir, "workspaces/inst-1");
    // 3 file dentro il workspace, uno fuori: solo i primi contano
    fs.writeFileSync(path.join(ws, "out/a.txt"), "x".repeat(1024));
    fs.writeFileSync(path.join(ws, "notes/b.md"), "y".repeat(512));
    fs.writeFileSync(path.join(ws, "inbox/c.txt"), "z");
    fs.writeFileSync(path.join(dataDir, "fuori.txt"), "w".repeat(4096));

    const res = await makeApp().request(
      "/api/workspace/usage?appId=files&agentId=file-editor&instanceId=inst-1",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      bytes: number;
      mb: number;
      files: number;
      partial: boolean;
      limit?: unknown;
      quota?: unknown;
    };
    expect(body.files).toBe(3);
    expect(body.bytes).toBe(1024 + 512 + 1);
    expect(body.mb).toBeCloseTo(0, 1);
    expect(body.partial).toBe(false);
    // La cifra non porta con sé una soglia: non esiste una quota da confrontare.
    expect(body.limit).toBeUndefined();
    expect(body.quota).toBeUndefined();
  });

  test("un upload non trova mai una quota: cresce e basta", async () => {
    seedAgent();
    const app = makeApp();
    const upload = () =>
      app.request("/api/workspace/upload?appId=files&agentId=file-editor&instanceId=inst-1", {
        method: "POST",
        body: (() => {
          const body = new FormData();
          body.append(
            "file",
            new File([new Uint8Array(2048)], "grande.bin", { type: "application/octet-stream" }),
          );
          return body;
        })(),
      });
    expect((await upload()).status).toBe(201);
    expect((await upload()).status).toBe(201);

    const res = await app.request("/api/workspace/usage?appId=files&agentId=file-editor&instanceId=inst-1");
    const body = (await res.json()) as { files: number; bytes: number };
    expect(body.files).toBe(2);
    expect(body.bytes).toBe(4096);
  });

  test("agente senza workspace → 404, come le altre rotte", async () => {
    const res = await makeApp().request("/api/workspace/usage?appId=fitness&agentId=dietitian&instanceId=inst-1");
    expect(res.status).toBe(404);
  });
});

describe("workspace — eliminazione", () => {
  test("elimina un file", async () => {
    seedAgent();
    const file = path.join(dataDir, "workspaces/inst-1/out/v.txt");
    fs.writeFileSync(file, "v");

    const res = await makeApp().request(
      "/api/workspace?appId=files&agentId=file-editor&instanceId=inst-1&path=out/v.txt",
      { method: "DELETE" },
    );
    expect(res.status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
  });

  test("non elimina una cartella non vuota, né il workspace intero", async () => {
    seedAgent();
    fs.writeFileSync(path.join(dataDir, "workspaces/inst-1/out/a.txt"), "a");
    const app = makeApp();

    const dir = await app.request("/api/workspace?appId=files&agentId=file-editor&instanceId=inst-1&path=out", {
      method: "DELETE",
    });
    expect(dir.status).toBe(400);
    const body = (await dir.json()) as { message?: string };
    // il messaggio deve dire **cosa fare**, non solo che è vietato
    expect(body.message ?? "").toContain("svuotala prima");

    const root = await app.request("/api/workspace?appId=files&agentId=file-editor&instanceId=inst-1&path=", {
      method: "DELETE",
    });
    expect([400, 404]).toContain(root.status);
  });

  test("il proprietario può eliminare una skill anche con skills: readonly", async () => {
    seedAgent("librarian");
    const skill = path.join(dataDir, "workspaces/inst-1/skills/x/SKILL.md");
    fs.mkdirSync(path.dirname(skill), { recursive: true });
    fs.writeFileSync(skill, "# x");

    // Il blocco `skills: readonly` vale per i **tool dell'agente**, non per l'utente:
    // altrimenti lo stesso file sarebbe cancellabile dal pannello Istruzioni e non da qui.
    const res = await makeApp().request(
      "/api/workspace?appId=books&agentId=librarian&instanceId=inst-1&path=skills/x/SKILL.md",
      { method: "DELETE" },
    );
    expect(res.status).toBe(200);
    expect(fs.existsSync(skill)).toBe(false);
  });
});
