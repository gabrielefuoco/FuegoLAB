import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { errorHandler } from "../../http/errors";
import type { AppEnv } from "../../auth/types";
import { instanceMembers, instances } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createSkillRoutes, validateSkillContent } from "../skillRoutes";
import { ensureWorkspace } from "../paths";

let dataDir: string;
let db: TempTestDb["db"];
let cleanupDb: () => void;

const apps = {
  files: { agents: { "file-editor": { toolbox: { workspace: true } } } },
  fitness: { agents: { dietitian: { toolbox: {} } } },
};

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-skills-"));
  const harness = createTempTestDb();
  db = harness.db;
  cleanupDb = harness.cleanup;
  harness.seedUsers([{ id: "user-1", name: "Uno", email: "uno@example.com" }]);
  // Il workspace è dell'istanza: `inst-1` è di user-1 (ticket 172).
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
    const now = new Date();
    c.set("user", {
      id: "user-1",
      name: "Uno",
      email: "uno@example.com",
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
    createSkillRoutes({ db, dataDir, getApp: (id) => apps[id as keyof typeof apps] }),
  );
  return app;
}

const skillMd = (name: string, description: string, body = "# Istruzioni\n") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;

describe("skill condivise (skillsDirsFor)", () => {
  test("la skill condivisa in _shared/skills si legge senza l'avviso «manca SKILL.md»", async () => {
    const app = makeApp();
    const workspace = ensureWorkspace("inst-1", dataDir);
    const shared = path.join(path.dirname(workspace), "_shared", "skills", "artefatti");
    fs.mkdirSync(shared, { recursive: true });
    fs.writeFileSync(
      path.join(shared, "SKILL.md"),
      skillMd("artefatti", "Come si scrivono e salvano gli artefatti di un'istanza"),
      "utf8",
    );

    const res = await app.request(
      "/api/skills?appId=files&agentId=file-editor&instanceId=inst-1",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      skills: Array<{ dirName: string; description: string }>;
      warnings: string[];
    };
    expect(body.warnings).toEqual([]);
    expect(body.skills.map((s) => s.dirName)).toContain("artefatti");
    expect(body.skills.find((s) => s.dirName === "artefatti")?.description).toContain(
      "artefatti",
    );
  });

  test("senza skill condivise non ci sono avvisi", async () => {
    const app = makeApp();
    ensureWorkspace("inst-1", dataDir);
    const res = await app.request(
      "/api/skills?appId=files&agentId=file-editor&instanceId=inst-1",
    );
    const body = (await res.json()) as { skills: unknown[]; warnings: string[] };
    expect(body.skills).toEqual([]);
    expect(body.warnings).toEqual([]);
  });
});

describe("skill — validazione del contenuto", () => {
  test("senza frontmatter è un errore esplicito", () => {
    const res = validateSkillContent("x", "# solo corpo");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("frontmatter");
  });

  test("senza description è un errore: senza, il modello non la sceglie mai", () => {
    const res = validateSkillContent("x", "---\nname: x\n---\n\ncorpo");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("description");
  });

  test("description breve produce un avviso, non un blocco", () => {
    const res = validateSkillContent("x", skillMd("x", "pdf"));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.warnings.join(" ")).toContain("breve");
  });

  test("name diverso dalla cartella è un avviso", () => {
    const res = validateSkillContent("cartella", skillMd("altro", "descrizione lunga abbastanza per passare"));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.warnings.join(" ")).toContain("diverso dalla cartella");
  });
});

describe("skill — API", () => {
  test("crea, elenca, aggiorna ed elimina", async () => {
    ensureWorkspace("inst-1", dataDir);
    const app = makeApp();
    const q = "appId=files&agentId=file-editor&instanceId=inst-1";

    const created = await app.request(`/api/skills/riordino?${q}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: skillMd("riordino", "Riordina la libreria quando l'utente lo chiede."),
      }),
    });
    expect(created.status).toBe(200);

    const listed = (await (await app.request(`/api/skills?${q}`)).json()) as {
      skills: Array<{ dirName: string; description: string; content: string }>;
    };
    expect(listed.skills).toHaveLength(1);
    expect(listed.skills[0].dirName).toBe("riordino");
    expect(listed.skills[0].content).toContain("Riordina la libreria");

    const updated = await app.request(`/api/skills/riordino?${q}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: skillMd("riordino", "Nuova descrizione, abbastanza lunga da non avvisare."),
      }),
    });
    expect(updated.status).toBe(200);

    const deleted = await app.request(`/api/skills/riordino?${q}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);

    const after = (await (await app.request(`/api/skills?${q}`)).json()) as { skills: unknown[] };
    expect(after.skills).toHaveLength(0);
  });

  test("rifiuta nomi non slug, contenuti senza description e agenti senza workspace", async () => {
    ensureWorkspace("inst-1", dataDir);
    const app = makeApp();
    const q = "appId=files&agentId=file-editor&instanceId=inst-1";

    const badName = await app.request(`/api/skills/Bad%20Name?${q}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: skillMd("x", "una descrizione abbastanza lunga") }),
    });
    expect(badName.status).toBe(400);

    const noDesc = await app.request(`/api/skills/senza?${q}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "---\nname: senza\n---\n\ncorpo" }),
    });
    expect(noDesc.status).toBe(400);

    const wrongApp = await app.request("/api/skills/x?appId=fitness&agentId=dietitian&instanceId=inst-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: skillMd("x", "una descrizione abbastanza lunga") }),
    });
    expect(wrongApp.status).toBe(404);
  });

  test("una cartella senza SKILL.md non rompe l'elenco, ma avvisa", async () => {
    const ws = ensureWorkspace("inst-1", dataDir);
    fs.mkdirSync(path.join(ws, "skills", "rotta"), { recursive: true });

    const body = (await (await makeApp().request(
      "/api/skills?appId=files&agentId=file-editor&instanceId=inst-1",
    )).json()) as { skills: unknown[]; warnings: string[] };

    expect(body.skills).toHaveLength(0);
    expect(body.warnings.join(" ")).toContain("rotta");
  });

  test("la skill non può uscire dalla cartella skills", async () => {
    ensureWorkspace("inst-1", dataDir);
    const res = await makeApp().request("/api/skills/..%2F..%2Fetc?appId=files&agentId=file-editor&instanceId=inst-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: skillMd("x", "una descrizione abbastanza lunga") }),
    });
    expect([400, 404]).toContain(res.status);
  });
});
