import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { errorHandler } from "../../http/errors";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createInstanceRoutes } from "../routes";

/**
 * API delle istanze e dei membri (ticket 172).
 *
 * Le rotte si montano sotto `/api`, come fa il core; l'autenticazione è finta
 * (`x-test-user`), perché qui si testa l'appartenenza, non Better Auth.
 */

let db: TempTestDb["db"];
let cleanup: () => void;

const apps: Record<string, { agents: Record<string, unknown> }> = {
  books: { agents: { librarian: {}, archivist: {} } },
  fitness: { agents: { "gym-coach": {}, dietitian: {} } },
};

function fakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

function makeApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });
  app.route(
    "/api",
    createInstanceRoutes({
      db,
      getApp: (appId) => apps[appId],
      now: () => new Date("2026-12-21T10:00:00.000Z"),
    }),
  );
  return app;
}

function call(
  app: Hono<AppEnv>,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: { user?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.user) headers["x-test-user"] = options.user;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return Promise.resolve(
    app.request(`/api${path}`, {
      method,
      headers,
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    }),
  );
}

interface InstanceBody {
  id: string;
  appId: string;
  name: string;
  role: string;
  agents: Array<{ agentId: string; name: string | null; sort: number }>;
  createdAt: string;
}

beforeEach(() => {
  const harness = createTempTestDb();
  db = harness.db;
  cleanup = harness.cleanup;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);
});

afterEach(() => cleanup?.());

async function createInstance(
  app: Hono<AppEnv>,
  body: Record<string, unknown>,
  user = "user-a",
): Promise<InstanceBody> {
  const res = await call(app, "POST", "/v1/instances", { user, body });
  expect(res.status).toBe(201);
  return (await res.json()) as InstanceBody;
}

describe("istanze — creazione ed elenco", () => {
  test("chi crea è il titolare; gli agenti di default sono tutti quelli dell'app", async () => {
    const app = makeApp();
    const created = await createInstance(app, { appId: "books", name: "  Viaggi  " });

    expect(created.name).toBe("Viaggi");
    expect(created.appId).toBe("books");
    expect(created.role).toBe("owner");
    expect(created.agents.map((a) => a.agentId)).toEqual(["librarian", "archivist"]);
    expect(created.agents.map((a) => a.sort)).toEqual([0, 1]);

    // L'elenco per app mostra la sua istanza a lui e a nessun altro.
    const mine = await call(app, "GET", "/v1/instances?app=books", { user: "user-a" });
    expect(mine.status).toBe(200);
    const mineBody = (await mine.json()) as { instances: InstanceBody[] };
    expect(mineBody.instances.map((i) => i.id)).toEqual([created.id]);

    const other = await call(app, "GET", "/v1/instances?app=books", { user: "user-c" });
    expect(((await other.json()) as { instances: unknown[] }).instances).toHaveLength(0);

    // Un'altra app non la vede.
    const otherApp = await call(app, "GET", "/v1/instances?app=fitness", { user: "user-a" });
    expect(((await otherApp.json()) as { instances: unknown[] }).instances).toHaveLength(0);
  });

  test("agentIds sceglie un sottoinsieme; vuoto o sconosciuto è 400; app sconosciuta 404", async () => {
    const app = makeApp();
    const created = await createInstance(app, {
      appId: "fitness",
      name: "Palestra mia",
      agentIds: ["dietitian"],
    });
    expect(created.agents.map((a) => a.agentId)).toEqual(["dietitian"]);

    for (const body of [
      { appId: "fitness", name: "X", agentIds: [] },
      { appId: "fitness", name: "X", agentIds: ["sconosciuto"] },
      { appId: "fitness", name: "   " },
      { appId: "fitness" },
    ]) {
      const res = await call(app, "POST", "/v1/instances", { user: "user-a", body });
      expect(res.status).toBe(400);
    }

    const unknownApp = await call(app, "POST", "/v1/instances", {
      user: "user-a",
      body: { appId: "non-esiste", name: "X" },
    });
    expect(unknownApp.status).toBe(404);
  });
});

describe("istanze — rinomina, titolo e cancellazione", () => {
  test("solo il titolare rinomina e cancella; il membro riceve 403, l'estraneo 404", async () => {
    const app = makeApp();
    const created = await createInstance(app, { appId: "books", name: "Prima" });
    await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-a",
      body: { userId: "user-b" },
    });

    // Il membro (non titolare) conosce l'istanza: 403, non 404.
    const memberRename = await call(app, "PATCH", `/v1/instances/${created.id}`, {
      user: "user-b",
      body: { name: "Rubata" },
    });
    expect(memberRename.status).toBe(403);

    const renamed = await call(app, "PATCH", `/v1/instances/${created.id}`, {
      user: "user-a",
      body: { name: "Seconda" },
    });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as InstanceBody).name).toBe("Seconda");

    // Estraneo: 404 su tutte le rotte dell'istanza (non deve indovinare gli id).
    for (const [method, path, body] of [
      ["PATCH", `/v1/instances/${created.id}`, { name: "X" }],
      ["DELETE", `/v1/instances/${created.id}`, undefined],
      ["GET", `/v1/instances/${created.id}/members`, undefined],
      ["POST", `/v1/instances/${created.id}/members`, { userId: "user-c" }],
      ["DELETE", `/v1/instances/${created.id}/members/user-b`, undefined],
      ["POST", `/v1/instances/${created.id}/agents`, { agentId: "librarian" }],
      ["DELETE", `/v1/instances/${created.id}/agents/librarian`, undefined],
    ] as Array<["PATCH" | "DELETE" | "GET" | "POST", string, unknown]>) {
      const res = await call(app, method, path, { user: "user-c", body });
      expect(res.status).toBe(404);
    }

    // Il membro non può cancellare.
    const memberDelete = await call(app, "DELETE", `/v1/instances/${created.id}`, {
      user: "user-b",
    });
    expect(memberDelete.status).toBe(403);

    const deleted = await call(app, "DELETE", `/v1/instances/${created.id}`, {
      user: "user-a",
    });
    expect(deleted.status).toBe(200);
    const list = await call(app, "GET", "/v1/instances?app=books", { user: "user-a" });
    expect(((await list.json()) as { instances: unknown[] }).instances).toHaveLength(0);
  });

  test("PATCH ownerId passa il titolo a un membro (o a un utente registrato)", async () => {
    const app = makeApp();
    const created = await createInstance(app, { appId: "books", name: "Condivisa" });
    await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-a",
      body: { userId: "user-b" },
    });

    const res = await call(app, "PATCH", `/v1/instances/${created.id}`, {
      user: "user-a",
      body: { ownerId: "user-b" },
    });
    expect(res.status).toBe(200);
    // Chi passa il titolo resta membro.
    expect(((await res.json()) as InstanceBody).role).toBe("member");

    // Ora user-b è titolare e può aggiungere membri; user-a no.
    const added = await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-b",
      body: { userId: "user-c" },
    });
    expect(added.status).toBe(201);
    const refused = await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-a",
      body: { userId: "user-a" },
    });
    expect(refused.status).toBe(403);

    // Trasferire a un utente non registrato: 404.
    const unknown = await call(app, "PATCH", `/v1/instances/${created.id}`, {
      user: "user-b",
      body: { ownerId: "user-sconosciuto" },
    });
    expect(unknown.status).toBe(404);
  });
});

describe("istanze — membri", () => {
  test("aggiunta e rimozione: solo il titolare; utenti già registrati; il titolare non si auto-rimuove", async () => {
    const app = makeApp();
    const created = await createInstance(app, { appId: "books", name: "Club" });

    const unknown = await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-a",
      body: { userId: "non-registrato" },
    });
    expect(unknown.status).toBe(404);

    const added = await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-a",
      body: { userId: "user-b" },
    });
    expect(added.status).toBe(201);
    const addedBody = (await added.json()) as {
      member: { userId: string; name: string; email: string; role: string };
    };
    expect(addedBody.member).toEqual({
      userId: "user-b",
      name: "Bob",
      email: "bob@example.com",
      role: "member",
    });

    // Aggiungere due volte è idempotente (200, stesso membro).
    const again = await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-a",
      body: { userId: "user-b" },
    });
    expect(again.status).toBe(200);

    // Il membro vede l'elenco (con il titolare in cima), ma non può aggiungere/togliere.
    const list = await call(app, "GET", `/v1/instances/${created.id}/members`, {
      user: "user-b",
    });
    expect(list.status).toBe(200);
    const members = ((await list.json()) as {
      members: Array<{ userId: string; role: string; name: string; email: string }>;
    }).members;
    expect(members.map((m) => [m.userId, m.role])).toEqual([
      ["user-a", "owner"],
      ["user-b", "member"],
    ]);

    const memberAdd = await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-b",
      body: { userId: "user-c" },
    });
    expect(memberAdd.status).toBe(403);
    const memberRemove = await call(
      app,
      "DELETE",
      `/v1/instances/${created.id}/members/user-a`,
      { user: "user-b" },
    );
    expect(memberRemove.status).toBe(403);

    // Il titolare non si rimuove da solo.
    const selfRemove = await call(
      app,
      "DELETE",
      `/v1/instances/${created.id}/members/user-a`,
      { user: "user-a" },
    );
    expect(selfRemove.status).toBe(400);

    // Rimozione di un membro: 200, poi non è più membro.
    const removed = await call(
      app,
      "DELETE",
      `/v1/instances/${created.id}/members/user-b`,
      { user: "user-a" },
    );
    expect(removed.status).toBe(200);
    const gone = await call(app, "GET", `/v1/instances/${created.id}/members`, {
      user: "user-b",
    });
    expect(gone.status).toBe(404);

    // Rimuovere un non-membro: 404.
    const missing = await call(
      app,
      "DELETE",
      `/v1/instances/${created.id}/members/user-c`,
      { user: "user-a" },
    );
    expect(missing.status).toBe(404);
  });
});

describe("istanze — agenti", () => {
  test("aggiunge e toglie agenti (minimo uno); solo il titolare", async () => {
    const app = makeApp();
    const created = await createInstance(app, {
      appId: "fitness",
      name: "Palestra",
      agentIds: ["gym-coach"],
    });
    await call(app, "POST", `/v1/instances/${created.id}/members`, {
      user: "user-a",
      body: { userId: "user-b" },
    });

    // Togliere l'unico agente: 400.
    const last = await call(
      app,
      "DELETE",
      `/v1/instances/${created.id}/agents/gym-coach`,
      { user: "user-a" },
    );
    expect(last.status).toBe(400);

    // Il membro non aggiunge agenti.
    const memberAdd = await call(app, "POST", `/v1/instances/${created.id}/agents`, {
      user: "user-b",
      body: { agentId: "dietitian" },
    });
    expect(memberAdd.status).toBe(403);

    const added = await call(app, "POST", `/v1/instances/${created.id}/agents`, {
      user: "user-a",
      body: { agentId: "dietitian" },
    });
    expect(added.status).toBe(201);
    expect(
      ((await added.json()) as { agents: Array<{ agentId: string }> }).agents.map(
        (a) => a.agentId,
      ),
    ).toEqual(["gym-coach", "dietitian"]);

    // Agente di un'altra app (o inesistente): 400.
    const wrongApp = await call(app, "POST", `/v1/instances/${created.id}/agents`, {
      user: "user-a",
      body: { agentId: "librarian" },
    });
    expect(wrongApp.status).toBe(400);

    // Ora si può togliere il primo: resta il secondo.
    const removed = await call(
      app,
      "DELETE",
      `/v1/instances/${created.id}/agents/gym-coach`,
      { user: "user-a" },
    );
    expect(removed.status).toBe(200);
    expect(
      ((await removed.json()) as { agents: Array<{ agentId: string }> }).agents.map(
        (a) => a.agentId,
      ),
    ).toEqual(["dietitian"]);

    // Agente non presente: 404.
    const missing = await call(
      app,
      "DELETE",
      `/v1/instances/${created.id}/agents/gym-coach`,
      { user: "user-a" },
    );
    expect(missing.status).toBe(404);
  });
});

describe("elenco utenti registrati", () => {
  test("GET /v1/users espone solo id, name, email", async () => {
    const app = makeApp();
    const res = await call(app, "GET", "/v1/users", { user: "user-c" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { users: Array<Record<string, unknown>> };
    expect(body.users).toHaveLength(3);
    for (const u of body.users) {
      expect(Object.keys(u).sort()).toEqual(["email", "id", "name"]);
    }
    expect(body.users.map((u) => u.id)).toEqual(["user-a", "user-b", "user-c"]);
  });
});
