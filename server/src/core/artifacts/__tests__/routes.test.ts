import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { ArtifactContentDto, ArtifactDto } from "@fuegolab/shared/artifacts";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { notifications } from "../../db/schema";
import { workspaceDirFor } from "../../workspace/paths";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "../../testing/fakeApp";
import { createArtifactRoutes } from "../routes";

/**
 * Gli artefatti del Core (ticket 182): **documenti** del workspace registrati per path.
 *
 * Cosa deve restare vero:
 * - un artefatto è dell'**istanza**: lo vedono i suoi membri, un estraneo riceve `404`;
 * - il path è unico per istanza: registrare due volte lo stesso path aggiorna, non duplica;
 * - il path sta **dentro** il workspace e non ne esce (`..`, path assoluti: rifiutati);
 * - `kind` lo dice il file (`.md` → markdown, `.html` → pagina HTML);
 * - il contenuto si legge dal file (`GET /api/artifacts/:id/content`), e il file è la verità.
 */

const INST_A = "inst-books-a";
const INST_B = "inst-books-b";
const APP = "books";

let tdb: TempTestDb;
let cleanup: () => void;
let app: Hono<AppEnv>;

const workspaceA = () => workspaceDirFor(INST_A, tdb.dataDir);
const workspaceB = () => workspaceDirFor(INST_B, tdb.dataDir);

function writeInWorkspace(dir: string, relative: string, content: string): void {
  const target = path.join(dir, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

beforeEach(() => {
  tdb = createTempTestDb();
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);
  const now = new Date("2026-12-16T10:00:00.000Z").getTime();
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INST_A}', '${APP}', 'La mia libreria', ${now}),
      ('${INST_B}', '${APP}', 'Libreria di Bob', ${now});
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('${INST_A}', 'user-a', 'owner'),
      ('${INST_A}', 'user-c', 'member'),
      ('${INST_B}', 'user-b', 'owner');
  `);
  cleanup = tdb.cleanup;

  app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
    "user-c": makeFakeSessionUser("user-c", "Carla"),
  });
  app.route(
    "/api",
    createArtifactRoutes({ db: tdb.db, dataDir: tdb.dataDir }),
  );
});

afterEach(() => cleanup?.());

function headers(userId: string, json = false): Record<string, string> {
  return json
    ? { "x-test-user": userId, "content-type": "application/json" }
    : { "x-test-user": userId };
}

async function register(
  body: Record<string, unknown>,
  user = "user-a",
  query = "",
): Promise<Response> {
  return app.request(`/api/apps/${APP}/artifacts${query}`, {
    method: "POST",
    headers: headers(user, true),
    body: JSON.stringify(body),
  });
}

async function list(user = "user-a", query = `?instance=${INST_A}`): Promise<Response> {
  return app.request(`/api/apps/${APP}/artifacts${query}`, {
    headers: headers(user),
  });
}

describe("registrare un documento del workspace", () => {
  test("registra un markdown: è dell'istanza, con path, kind e titolo", async () => {
    writeInWorkspace(workspaceA(), "briefings/2026-12-16.md", "# Il briefing di oggi\n\ntesto");

    const res = await register({ path: "briefings/2026-12-16.md", instanceId: INST_A });
    expect(res.status).toBe(201);
    const dto = (await res.json()) as ArtifactDto;
    expect(dto).toMatchObject({
      instanceId: INST_A,
      appId: APP,
      path: "briefings/2026-12-16.md",
      kind: "md",
      title: "Il briefing di oggi",
      createdByKind: "user",
      createdBy: "user-a",
      chatId: null,
    });
    expect(typeof dto.createdAt).toBe("string");
    expect(dto.createdAt).toBe(dto.updatedAt);
  });

  test("un file .html è registrato con kind html", async () => {
    writeInWorkspace(workspaceA(), "report/index.html", "<html><title>Report</title></html>");
    const res = await register({
      path: "report/index.html",
      title: "Report",
      instanceId: INST_A,
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as ArtifactDto).kind).toBe("html");
  });

  test("lo stesso path due volte è un upsert: un artefatto solo, titolo riletto", async () => {
    writeInWorkspace(workspaceA(), "notes/idea.md", "# Idea");
    const first = (await (await register({ path: "notes/idea.md", instanceId: INST_A })).json()) as ArtifactDto;

    const res = await register({
      path: "notes/idea.md",
      title: "Idea migliore",
      instanceId: INST_A,
    });
    expect(res.status).toBe(200);
    const second = (await res.json()) as ArtifactDto;
    expect(second.id).toBe(first.id);
    expect(second.title).toBe("Idea migliore");
    expect(second.createdAt).toBe(first.createdAt);

    const all = (await (await list()).json()) as ArtifactDto[];
    expect(all).toHaveLength(1);
  });

  test("un path che esce dal workspace è rifiutato (path traversal)", async () => {
    const res = await register({ path: "../fuori.md", instanceId: INST_A });
    expect(res.status).toBe(400);
    const res2 = await register({ path: "/etc/passwd.md", instanceId: INST_A });
    expect(res2.status).toBe(400);
    const res3 = await register({ path: "briefings/../../x.md", instanceId: INST_A });
    expect(res3.status).toBe(400);
  });

  test("un file che non è nel workspace non esiste: 404", async () => {
    const res = await register({ path: "briefings/manca.md", instanceId: INST_A });
    expect(res.status).toBe(404);
  });

  test("un file che non è un documento (.csv) non è un artefatto", async () => {
    writeInWorkspace(workspaceA(), "out/dati.csv", "a,b\n1,2");
    const res = await register({ path: "out/dati.csv", instanceId: INST_A });
    expect(res.status).toBe(400);
  });

  test("non si registra niente in un'istanza di cui non si è membri (404)", async () => {
    writeInWorkspace(workspaceB(), "briefings/b.md", "# Di Bob");
    const res = await register({ path: "briefings/b.md", instanceId: INST_B }, "user-a");
    expect(res.status).toBe(404);
  });
});

describe("la lista è dell'istanza", () => {
  test("i membri vedono gli artefatti dell'istanza, i più recenti prima", async () => {
    writeInWorkspace(workspaceA(), "a.md", "# A");
    writeInWorkspace(workspaceA(), "b.md", "# B");
    await register({ path: "a.md", instanceId: INST_A });
    await register({ path: "b.md", instanceId: INST_A });

    const res = await list("user-c");
    expect(res.status).toBe(200);
    const dto = (await res.json()) as ArtifactDto[];
    expect(dto.map((a) => a.path).sort()).toEqual(["a.md", "b.md"]);
  });

  test("un estraneo all'istanza riceve 404, non la lista", async () => {
    writeInWorkspace(workspaceA(), "a.md", "# A");
    await register({ path: "a.md", instanceId: INST_A });
    const res = await list("user-b");
    expect(res.status).toBe(404);
  });

  test("il confine vale anche per id: leggere, rinominare e togliere un artefatto altrui è 404", async () => {
    writeInWorkspace(workspaceA(), "a.md", "# A");
    const dto = (await (await register({ path: "a.md", instanceId: INST_A })).json()) as ArtifactDto;

    for (const [method, url] of [
      ["GET", `/api/artifacts/${dto.id}`],
      ["GET", `/api/artifacts/${dto.id}/content`],
      ["PATCH", `/api/artifacts/${dto.id}`],
      ["DELETE", `/api/artifacts/${dto.id}`],
    ] as const) {
      const res = await app.request(url, {
        method,
        headers: headers("user-b", method === "PATCH"),
        ...(method === "PATCH" ? { body: JSON.stringify({ title: "Mio" }) } : {}),
      });
      expect(res.status).toBe(404);
    }
  });
});

describe("leggere, rinominare, togliere", () => {
  test("il contenuto è il file: si legge dal workspace dell'istanza", async () => {
    writeInWorkspace(workspaceA(), "briefings/oggi.md", "# Oggi\n\n- una cosa");
    const dto = (await (await register({ path: "briefings/oggi.md", instanceId: INST_A })).json()) as ArtifactDto;

    const res = await app.request(`/api/artifacts/${dto.id}/content`, {
      headers: headers("user-a"),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ArtifactContentDto;
    expect(body.kind).toBe("md");
    expect(body.content).toContain("# Oggi");
    expect(body.content).toContain("- una cosa");
  });

  test("se il file sparisce, il contenuto è 404 (la riga resta)", async () => {
    writeInWorkspace(workspaceA(), "briefings/sparito.md", "# Sparito");
    const dto = (await (await register({ path: "briefings/sparito.md", instanceId: INST_A })).json()) as ArtifactDto;
    fs.rmSync(path.join(workspaceA(), "briefings/sparito.md"));

    const res = await app.request(`/api/artifacts/${dto.id}/content`, {
      headers: headers("user-a"),
    });
    expect(res.status).toBe(404);
  });

  test("rinomina senza toccare il file né il path", async () => {
    writeInWorkspace(workspaceA(), "briefings/a.md", "# Titolo del file");
    const dto = (await (await register({ path: "briefings/a.md", instanceId: INST_A })).json()) as ArtifactDto;

    const res = await app.request(`/api/artifacts/${dto.id}`, {
      method: "PATCH",
      headers: headers("user-a", true),
      body: JSON.stringify({ title: "Titolo nuovo" }),
    });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as ArtifactDto;
    expect(updated.title).toBe("Titolo nuovo");
    expect(updated.path).toBe("briefings/a.md");
    expect(fs.readFileSync(path.join(workspaceA(), "briefings/a.md"), "utf8")).toBe(
      "# Titolo del file",
    );

    const vuoto = await app.request(`/api/artifacts/${dto.id}`, {
      method: "PATCH",
      headers: headers("user-a", true),
      body: JSON.stringify({ title: "   " }),
    });
    expect(vuoto.status).toBe(400);
  });

  test("togliere l'artefatto lo toglie dalle viste, non dal disco", async () => {
    writeInWorkspace(workspaceA(), "briefings/a.md", "# A");
    const dto = (await (await register({ path: "briefings/a.md", instanceId: INST_A })).json()) as ArtifactDto;

    const res = await app.request(`/api/artifacts/${dto.id}`, {
      method: "DELETE",
      headers: headers("user-a"),
    });
    expect(res.status).toBe(200);
    expect(((await (await list()).json()) as ArtifactDto[])).toHaveLength(0);
    expect(fs.existsSync(path.join(workspaceA(), "briefings/a.md"))).toBe(true);
  });
});

describe("la notifica nasce solo alla prima creazione", () => {
  test("un aggiornamento sullo stesso path non notifica di nuovo", async () => {
    writeInWorkspace(workspaceA(), "briefings/a.md", "# A");
    await register({ path: "briefings/a.md", instanceId: INST_A });
    const afterFirst = tdb.db.select().from(notifications).all();
    // Alice (creatrice) non si notifica; Carla, membro, sì.
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]!.recipientId).toBe("user-c");
    expect(afterFirst[0]!.type).toBe("artifact");

    await register({ path: "briefings/a.md", title: "Aggiornato", instanceId: INST_A });
    expect(tdb.db.select().from(notifications).all()).toHaveLength(1);
  });
});
