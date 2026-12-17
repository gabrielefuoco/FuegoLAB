import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createTripsBackendApp } from "@fuegolab/plugin-trips/server";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { runPluginMigrations } from "../../db/pluginMigrations";
import { createChatRoutes } from "../../chat/routes";
import { errorHandler } from "../../http/errors";
import { createHitlRoutes } from "../../hitl";
import { FakeAgentSession, fakeTextDeltaEvent, fakeToolExecutionEndEvent, fakeToolExecutionStartEvent } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createWorkspaceRoutes } from "../../workspace/routes";
import { workspaceDirFor } from "../../workspace/paths";
import { createInstanceResolver } from "../request";
import { createInstanceRoutes } from "../routes";

/**
 * Condivisione end-to-end (ticket 180): **due persone, un viaggio, un agente, gli stessi
 * dati**.
 *
 * Lo scenario del ticket, tutto dalle rotte vere (Core + plugin Viaggi), senza rete e
 * senza chiavi LLM: il Pianificatore è un `FakeAgentSession` che al messaggio «aggiungi
 * una tappa a Roma» chiama il tool `generate_full_itinerary` (coordinate esplicite: zero
 * chiamate a Places) e propone la card HITL.
 *
 * 1. A crea l'istanza «Cracovia con Marco» dall'app Viaggi;
 * 2. A aggiunge B; B vede l'istanza in `GET /api/v1/instances?app=trips`;
 * 3. A e B scrivono nella stessa chat: ogni bolla porta il suo `author` (nome, username,
 *    avatar) — è quel DTO che la cornice usa per mettere le proprie a destra e le altre a
 *    sinistra;
 * 4. A chiede «aggiungi una tappa a Roma»: il Pianificatore propone, **B conferma**, la
 *    tappa è visibile a entrambi e la card dice `proposedBy` A → `decidedBy` B;
 * 5. B non può cancellare l'istanza né togliere A (403); C non vede nulla e non può
 *    chiamare le rotte indovinando gli id (404), nemmeno dalla **sua** istanza;
 * 6. A toglie B: per B spariscono istanza, chat, giorni, tappe, documenti e file.
 */

let dataDir: string;
let db: TempTestDb["db"];
let cleanupDb: () => void;
let sessionHost: PiSessionHost;
let app: Hono<AppEnv>;

function fakeUser(id: string): SessionUser {
  const now = new Date();
  const name = id === "user-a" ? "Alice" : id === "user-b" ? "Bob" : "Carla";
  return {
    id,
    name,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

beforeEach(() => {
  const harness = createTempTestDb();
  db = harness.db;
  cleanupDb = harness.cleanup;
  dataDir = harness.dataDir;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);

  const resolveInstance = createInstanceResolver(db);
  const tripsApp = createTripsBackendApp({
    db: db as never,
    dataDir,
    resolveInstance,
    // Il test non tocca la rete: qualunque fetch (Places, meteo, Wikipedia) fallisce.
    fetchImpl: async () => {
      throw new Error("rete vietata nello scenario e2e");
    },
  });
  const getApp = (appId: string) => (appId === "trips" ? tripsApp : undefined);
  // Le tabelle del plugin Viaggi (trips_days/stages/documents) nascono dalla sua
  // migration, come fa `createCore` all'avvio.
  runPluginMigrations(harness.sqlite, [
    {
      id: tripsApp.id,
      tableNames: tripsApp.tableNames,
      migrationsDir: tripsApp.migrationsDir!,
    },
  ]);

  sessionHost = new PiSessionHost({
    dataDir,
    turnTimeoutMs: 10_000,
    sessionFactory: async ({ allowedToolNames, customTools }) => {
      const proposeTool = customTools.find(
        (tool) => tool.name === "generate_full_itinerary",
      );
      return new FakeAgentSession({
        activeToolNames: allowedToolNames,
        onPrompt: async ({ text, emit }) => {
          if (
            proposeTool &&
            text.toLowerCase().includes("aggiungi una tappa a roma")
          ) {
            const args = {
              itinerary: [
                {
                  title: "Giorno 1",
                  dateStr: "12 Agosto",
                  stages: [
                    {
                      activityTitle: "Passeggiata a Roma",
                      timeSlot: "10:00",
                      locationAddress: "Roma",
                      // Coordinate esplicite: nessuna geocodifica, nessuna rete.
                      lat: 41.9028,
                      lng: 12.4964,
                    },
                  ],
                },
              ],
            };
            emit(
              fakeToolExecutionStartEvent("tc-plan", "generate_full_itinerary", args),
            );
            const result = await proposeTool.execute(
              "tc-plan",
              args,
              undefined,
              undefined,
              {} as never,
            );
            emit(
              fakeToolExecutionEndEvent("tc-plan", "generate_full_itinerary", result),
            );
            emit(
              fakeTextDeltaEvent(
                "Ho preparato la proposta: una tappa a Roma. Manca solo la conferma.",
              ),
            );
            return;
          }
          emit(fakeTextDeltaEvent(`Ricevuto: ${text}`));
        },
      });
    },
  });

  app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });

  const api = new Hono<AppEnv>();
  api.route("/", createInstanceRoutes({ db, getApp }));
  api.route("/", createChatRoutes({ db, sessionHost, getApp, dataDir }));
  api.route("/", createHitlRoutes({ database: harness.hitlDb, getApp }));
  api.route("/", createWorkspaceRoutes({ db, dataDir, getApp }));
  tripsApp.mountRoutes(api);
  app.route("/api", api);
});

afterEach(() => {
  sessionHost.disposeAll();
  cleanupDb?.();
});

function req(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  urlPath: string,
  options: { user?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.user) headers["x-test-user"] = options.user;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return Promise.resolve(
    app.request(`/api${urlPath}`, {
      method,
      headers,
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    }),
  );
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

interface AuthorDto {
  id: string;
  name: string;
  username: string;
  image: string | null;
}

interface MessageDto {
  id: string;
  role: "user" | "assistant";
  content: string;
  author?: AuthorDto;
  seq: number | null;
}

interface ActionDto {
  id: string;
  actionType: string;
  status: string;
  payload: {
    summary: string;
    operations: Array<Record<string, unknown>>;
  };
  proposedBy?: { id: string; name: string };
  decidedBy?: { id: string; name: string };
  decidedAt: string | null;
}

interface MessagesPage {
  messages: MessageDto[];
  actions: ActionDto[];
}

async function messagesOf(
  user: string,
  chatId: string,
): Promise<MessagesPage> {
  const res = await req("GET", `/chats/${chatId}/messages`, { user });
  expect(res.status).toBe(200);
  return json<MessagesPage>(res);
}

/** Manda un messaggio in chat e consuma tutto lo stream SSE (il turno si chiude). */
async function sendMessage(
  user: string,
  chatId: string,
  content: string,
): Promise<void> {
  const res = await req("POST", `/chats/${chatId}/messages`, {
    user,
    body: { content },
  });
  expect(res.status).toBe(200);
  await res.text();
}

describe("condivisione end-to-end: due membri sullo stesso viaggio (180)", () => {
  test("scenario 1–6: istanza, membri, chat con autore, HITL proposto da A e confermato da B, isolamento, uscita", async () => {
    // ── 1. A crea l'istanza «Cracovia con Marco» dall'app Viaggi ─────────────
    // Viaggi non dichiara un'istanza di default: il rail di A parte vuoto.
    const beforeCreate = await req("GET", "/v1/instances?app=trips", {
      user: "user-a",
    });
    expect(beforeCreate.status).toBe(200);
    expect((await json<{ instances: unknown[] }>(beforeCreate)).instances).toEqual(
      [],
    );

    const created = await req("POST", "/v1/instances", {
      user: "user-a",
      body: {
        appId: "trips",
        name: "Cracovia con Marco",
        agentIds: ["planner"],
      },
    });
    expect(created.status).toBe(201);
    const instance = await json<{
      id: string;
      appId: string;
      name: string;
      role: string;
      agents: Array<{ agentId: string }>;
    }>(created);
    const instanceId = instance.id;
    expect(instance).toMatchObject({
      appId: "trips",
      name: "Cracovia con Marco",
      role: "owner",
    });
    expect(instance.agents.map((agent) => agent.agentId)).toEqual(["planner"]);

    // ── 2. A aggiunge B (utente già registrato); B vede l'istanza ────────────
    const strangerToList = await req("GET", "/v1/users", { user: "user-c" });
    expect(strangerToList.status).toBe(200);
    const users = await json<{ users: Array<{ id: string; name: string }> }>(
      strangerToList,
    );
    expect(users.users.map((u) => u.id)).toEqual(
      expect.arrayContaining(["user-a", "user-b", "user-c"]),
    );

    const added = await req("POST", `/v1/instances/${instanceId}/members`, {
      user: "user-a",
      body: { userId: "user-b" },
    });
    expect(added.status).toBe(201);
    expect(
      (await json<{ member: { userId: string; role: string } }>(added)).member,
    ).toMatchObject({ userId: "user-b", role: "member" });

    const bList = await req("GET", "/v1/instances?app=trips", { user: "user-b" });
    expect(bList.status).toBe(200);
    const bInstances = await json<{
      instances: Array<{ id: string; name: string; role: string }>;
    }>(bList);
    expect(bInstances.instances).toHaveLength(1);
    expect(bInstances.instances[0]).toMatchObject({
      id: instanceId,
      name: "Cracovia con Marco",
      role: "member",
    });

    // ── 3. A e B scrivono nella stessa chat dell'istanza ─────────────────────
    const chatRes = await req("POST", "/apps/trips/chats", {
      user: "user-a",
      body: { instanceId, agentId: "planner" },
    });
    expect(chatRes.status).toBe(201);
    const chatId = (await json<{ id: string }>(chatRes)).id;

    // La chat è dell'istanza: anche B la vede (nello stesso elenco).
    const bChats = await req("GET", `/apps/trips/chats?instance=${instanceId}`, {
      user: "user-b",
    });
    expect(bChats.status).toBe(200);
    expect((await json<Array<{ id: string }>>(bChats)).map((c) => c.id)).toEqual([
      chatId,
    ]);

    await sendMessage("user-a", chatId, "Ciao Marco, organizziamo Cracovia?");
    await sendMessage("user-b", chatId, "Perfetto, ci sto!");

    // Ogni bolla utente ha il suo autore risolto dal server (nome, username, avatar).
    const forA = await messagesOf("user-a", chatId);
    const userBubbles = forA.messages.filter((m) => m.role === "user");
    expect(userBubbles.map((m) => m.content)).toEqual([
      "Ciao Marco, organizziamo Cracovia?",
      "Perfetto, ci sto!",
    ]);
    expect(userBubbles[0]!.author).toEqual({
      id: "user-a",
      name: "Alice",
      username: "alice",
      image: null,
    });
    expect(userBubbles[1]!.author).toEqual({
      id: "user-b",
      name: "Bob",
      username: "bob",
      image: null,
    });
    // Le bolle dell'agente non hanno autore.
    const assistantBubbles = forA.messages.filter((m) => m.role === "assistant");
    expect(assistantBubbles.length).toBe(2);
    for (const bubble of assistantBubbles) {
      expect(bubble.author).toBeUndefined();
    }

    // La stessa pagina vista da B: la regola con cui la cornice decide destra/sinistra
    // (`author.id === userId`) dà le sue bolle a destra e quelle di Alice a sinistra,
    // col nome e l'avatar di lei.
    const forB = await messagesOf("user-b", chatId);
    const bView = forB.messages.filter((m) => m.role === "user");
    const own = bView.filter((m) => m.author?.id === "user-b");
    const others = bView.filter((m) => m.author && m.author.id !== "user-b");
    expect(own.map((m) => m.content)).toEqual(["Perfetto, ci sto!"]);
    expect(others.map((m) => m.content)).toEqual([
      "Ciao Marco, organizziamo Cracovia?",
    ]);
    expect(others[0]!.author).toMatchObject({
      id: "user-a",
      name: "Alice",
      image: null,
    });

    // ── 4. A chiede una tappa a Roma: il Pianificatore propone, B conferma ───
    await sendMessage("user-a", chatId, "aggiungi una tappa a Roma");

    const afterProposal = await messagesOf("user-a", chatId);
    const pending = afterProposal.actions.find((a) => a.status === "pending");
    expect(pending).toBeDefined();
    expect(pending!.actionType).toBe("trips.itinerary");
    // La card dice chi l'ha proposta: Alice. Nessuno ha ancora deciso.
    expect(pending!.proposedBy).toEqual({ id: "user-a", name: "Alice" });
    expect(pending!.decidedBy).toBeUndefined();
    expect(pending!.decidedAt).toBeNull();
    // Niente è stato scritto prima della conferma.
    const daysBefore = await req("GET", `/trips/days?instance=${instanceId}`, {
      user: "user-a",
    });
    expect(daysBefore.status).toBe(200);
    expect(await json<unknown[]>(daysBefore)).toEqual([]);

    // C (terzo utente, non membro) non può confermare né annullare: 404.
    const cConfirm = await req("POST", `/actions/${pending!.id}/confirm`, {
      user: "user-c",
      body: { payload: pending!.payload },
    });
    expect(cConfirm.status).toBe(404);
    const cReject = await req("POST", `/actions/${pending!.id}/reject`, {
      user: "user-c",
    });
    expect(cReject.status).toBe(404);
    // La proposta è ancora lì, intatta.
    expect(
      (await messagesOf("user-a", chatId)).actions.find((a) => a.id === pending!.id)
        ?.status,
    ).toBe("pending");

    // **B** (membro, non l'autrice della proposta) conferma dalla card.
    const confirmed = await req("POST", `/actions/${pending!.id}/confirm`, {
      user: "user-b",
      body: { payload: pending!.payload, requestId: "req-b-180" },
    });
    expect(confirmed.status).toBe(200);
    const confirmedAction = await json<ActionDto>(confirmed);
    expect(confirmedAction.status).toBe("confirmed");
    expect(confirmedAction.proposedBy).toEqual({ id: "user-a", name: "Alice" });
    expect(confirmedAction.decidedBy).toEqual({ id: "user-b", name: "Bob" });
    expect(confirmedAction.decidedAt).toBeTruthy();

    // La card, riletta in chat da A (e da B), porta entrambi i nomi: proposto da A ·
    // confermato da B.
    for (const user of ["user-a", "user-b"]) {
      const page = await messagesOf(user, chatId);
      const decided = page.actions.find((a) => a.id === pending!.id);
      expect(decided?.status).toBe("confirmed");
      expect(decided?.proposedBy).toEqual({ id: "user-a", name: "Alice" });
      expect(decided?.decidedBy).toEqual({ id: "user-b", name: "Bob" });
    }

    // La tappa è visibile a **entrambi** con lo stesso scope dell'istanza.
    for (const user of ["user-a", "user-b"]) {
      const daysRes = await req("GET", `/trips/days?instance=${instanceId}`, {
        user,
      });
      expect(daysRes.status).toBe(200);
      const days = await json<Array<{ id: string; title: string }>>(daysRes);
      expect(days.map((d) => d.title)).toEqual(["Giorno 1"]);

      const stagesRes = await req(
        "GET",
        `/trips/stages?instance=${instanceId}&dayId=${days[0]!.id}`,
        { user },
      );
      expect(stagesRes.status).toBe(200);
      const stages = await json<
        Array<{
          id: string;
          activityTitle: string;
          lat: number | null;
          lng: number | null;
        }>
      >(stagesRes);
      expect(stages).toHaveLength(1);
      expect(stages[0]).toMatchObject({
        activityTitle: "Passeggiata a Roma",
        lat: 41.9028,
        lng: 12.4964,
      });
    }

    const dayId = (
      await json<Array<{ id: string }>>(
        await req("GET", `/trips/days?instance=${instanceId}`, {
          user: "user-a",
        }),
      )
    )[0]!.id;
    const stageId = (
      await json<Array<{ id: string }>>(
        await req("GET", `/trips/stages?instance=${instanceId}`, {
          user: "user-a",
        }),
      )
    )[0]!.id;

    // Un documento del viaggio: il riferimento a un file del workspace dell'istanza.
    const workspaceDir = workspaceDirFor(instanceId, dataDir);
    fs.mkdirSync(path.join(workspaceDir, "inbox"), { recursive: true });
    fs.writeFileSync(
      path.join(workspaceDir, "inbox", "cracovia.pdf"),
      "biglietto aereo condiviso",
    );
    const docRes = await req("POST", `/trips/documents?instance=${instanceId}`, {
      user: "user-a",
      body: {
        stageId,
        file: "inbox/cracovia.pdf",
        fileName: "cracovia.pdf",
        fileType: "application/pdf",
      },
    });
    expect(docRes.status).toBe(201);
    const documentId = (await json<{ id: string }>(docRes)).id;

    // B (membro) vede il documento e scarica il file.
    const bDocs = await req("GET", `/trips/documents?instance=${instanceId}`, {
      user: "user-b",
    });
    expect(bDocs.status).toBe(200);
    expect((await json<Array<{ id: string }>>(bDocs)).map((d) => d.id)).toEqual([
      documentId,
    ]);
    const bFile = await req(
      "GET",
      `/trips/documents/${documentId}/file?instance=${instanceId}`,
      { user: "user-b" },
    );
    expect(bFile.status).toBe(200);
    expect(await bFile.text()).toBe("biglietto aereo condiviso");
    const bWorkspaceFile = await req(
      "GET",
      `/workspace/file?appId=trips&agentId=planner&instanceId=${instanceId}&path=inbox/cracovia.pdf`,
      { user: "user-b" },
    );
    expect(bWorkspaceFile.status).toBe(200);

    // ── 5. B non può cancellare l'istanza né togliere A (403) ────────────────
    const bCannotDelete = await req("DELETE", `/v1/instances/${instanceId}`, {
      user: "user-b",
    });
    expect(bCannotDelete.status).toBe(403);
    const bCannotRemoveOwner = await req(
      "DELETE",
      `/v1/instances/${instanceId}/members/user-a`,
      { user: "user-b" },
    );
    expect(bCannotRemoveOwner.status).toBe(403);
    const bCannotRename = await req("PATCH", `/v1/instances/${instanceId}`, {
      user: "user-b",
      body: { name: "Viaggio di Bob" },
    });
    expect(bCannotRename.status).toBe(403);
    const bCannotAdd = await req("POST", `/v1/instances/${instanceId}/members`, {
      user: "user-b",
      body: { userId: "user-c" },
    });
    expect(bCannotAdd.status).toBe(403);
    const bCannotDropAgent = await req(
      "DELETE",
      `/v1/instances/${instanceId}/agents/planner`,
      { user: "user-b" },
    );
    expect(bCannotDropAgent.status).toBe(403);

    // L'istanza è ancora di Alice, col suo nome e i suoi due membri.
    const stillThere = await req("GET", `/v1/instances/${instanceId}/members`, {
      user: "user-a",
    });
    expect(stillThere.status).toBe(200);
    expect(
      (await json<{ members: Array<{ userId: string }> }>(stillThere)).members.map(
        (m) => m.userId,
      ),
    ).toEqual(["user-a", "user-b"]);
    expect(
      (
        await json<{ instances: Array<{ id: string; name: string }> }>(
          await req("GET", "/v1/instances?app=trips", { user: "user-a" }),
        )
      ).instances,
    ).toEqual([
      expect.objectContaining({ id: instanceId, name: "Cracovia con Marco" }),
    ]);

    // ── 5b. C non vede nulla e non può indovinare gli id (404) ───────────────
    const cInstances = await req("GET", "/v1/instances", { user: "user-c" });
    expect(cInstances.status).toBe(200);
    expect((await json<{ instances: unknown[] }>(cInstances)).instances).toEqual(
      [],
    );

    const strangerCalls: Array<
      ["GET" | "POST" | "PATCH" | "DELETE", string, unknown?]
    > = [
      ["GET", `/v1/instances/${instanceId}/members`],
      ["POST", `/v1/instances/${instanceId}/members`, { userId: "user-c" }],
      ["PATCH", `/v1/instances/${instanceId}`, { name: "rubata" }],
      ["DELETE", `/v1/instances/${instanceId}`],
      ["DELETE", `/v1/instances/${instanceId}/members/user-b`],
      ["POST", `/v1/instances/${instanceId}/agents`, { agentId: "planner" }],
      ["DELETE", `/v1/instances/${instanceId}/agents/planner`],
      ["GET", `/apps/trips/chats?instance=${instanceId}`],
      ["POST", "/apps/trips/chats", { instanceId, agentId: "planner" }],
      ["GET", `/chats/${chatId}/messages`],
      ["POST", `/chats/${chatId}/messages`, { content: "intruso" }],
      ["PATCH", `/chats/${chatId}`, { title: "rubata" }],
      ["DELETE", `/chats/${chatId}`],
      ["PATCH", `/chats/${chatId}`, { archived: true }],
      ["GET", `/trips/days?instance=${instanceId}`],
      ["POST", `/trips/days?instance=${instanceId}`, { title: "Intruso" }],
      ["PATCH", `/trips/days/${dayId}?instance=${instanceId}`, { title: "x" }],
      ["DELETE", `/trips/days/${dayId}?instance=${instanceId}`],
      ["GET", `/trips/stages?instance=${instanceId}`],
      [
        "POST",
        `/trips/stages?instance=${instanceId}`,
        { dayId, activityTitle: "Intrusa" },
      ],
      ["PATCH", `/trips/stages/${stageId}?instance=${instanceId}`, { activityTitle: "x" }],
      ["DELETE", `/trips/stages/${stageId}?instance=${instanceId}`],
      ["GET", `/trips/documents?instance=${instanceId}`],
      [
        "POST",
        `/trips/documents?instance=${instanceId}`,
        { stageId, file: "inbox/cracovia.pdf", fileName: "x", fileType: "text/plain" },
      ],
      ["GET", `/trips/documents/${documentId}/file?instance=${instanceId}`],
      ["DELETE", `/trips/documents/${documentId}?instance=${instanceId}`],
      [
        "GET",
        `/workspace?appId=trips&agentId=planner&instanceId=${instanceId}`,
      ],
      [
        "GET",
        `/workspace/file?appId=trips&agentId=planner&instanceId=${instanceId}&path=inbox/cracovia.pdf`,
      ],
      ["POST", `/actions/${pending!.id}/reject`],
    ];
    for (const [method, urlPath, body] of strangerCalls) {
      const res = await req(method, urlPath, { user: "user-c", body });
      expect({ method, urlPath, status: res.status }).toEqual({
        method,
        urlPath,
        status: 404,
      });
    }

    // Nemmeno dalla **sua** istanza C arriva ai dati di A indovinando gli id: il viaggio
    // di C è un altro contenitore, gli id di A non esistono là dentro (404).
    const cInstanceRes = await req("POST", "/v1/instances", {
      user: "user-c",
      body: { appId: "trips", name: "Lisbona di Carla", agentIds: ["planner"] },
    });
    expect(cInstanceRes.status).toBe(201);
    const cInstanceId = (await json<{ id: string }>(cInstanceRes)).id;
    expect(
      await json<unknown[]>(
        await req("GET", `/trips/stages?instance=${cInstanceId}`, {
          user: "user-c",
        }),
      ),
    ).toEqual([]);
    const crossInstance: Array<
      ["GET" | "PATCH" | "DELETE", string, unknown?]
    > = [
      ["PATCH", `/trips/stages/${stageId}?instance=${cInstanceId}`, { activityTitle: "x" }],
      ["DELETE", `/trips/stages/${stageId}?instance=${cInstanceId}`],
      ["PATCH", `/trips/days/${dayId}?instance=${cInstanceId}`, { title: "x" }],
      ["DELETE", `/trips/days/${dayId}?instance=${cInstanceId}`],
      ["GET", `/trips/documents/${documentId}/file?instance=${cInstanceId}`],
      ["DELETE", `/trips/documents/${documentId}?instance=${cInstanceId}`],
    ];
    for (const [method, urlPath, body] of crossInstance) {
      const res = await req(method, urlPath, { user: "user-c", body });
      expect({ method, urlPath, status: res.status }).toEqual({
        method,
        urlPath,
        status: 404,
      });
    }
    // E la chat di A non si apre nemmeno conoscendone l'id.
    expect(
      (await req("GET", `/chats/${chatId}/messages`, { user: "user-c" })).status,
    ).toBe(404);

    // ── 6. A toglie B: per B spariscono istanza, dati e file ────────────────
    const removed = await req(
      "DELETE",
      `/v1/instances/${instanceId}/members/user-b`,
      { user: "user-a" },
    );
    expect(removed.status).toBe(200);

    const bAfter: Array<["GET" | "POST" | "PATCH", string, unknown?]> = [
      ["GET", `/v1/instances/${instanceId}/members`],
      ["POST", `/v1/instances/${instanceId}/members`, { userId: "user-b" }],
      ["GET", `/apps/trips/chats?instance=${instanceId}`],
      ["GET", `/chats/${chatId}/messages`],
      ["POST", `/chats/${chatId}/messages`, { content: "ci sono ancora?" }],
      ["PATCH", `/chats/${chatId}`, { title: "mia" }],
      ["GET", `/trips/days?instance=${instanceId}`],
      ["GET", `/trips/stages?instance=${instanceId}`],
      ["GET", `/trips/documents?instance=${instanceId}`],
      ["GET", `/trips/documents/${documentId}/file?instance=${instanceId}`],
      ["GET", `/workspace?appId=trips&agentId=planner&instanceId=${instanceId}`],
      [
        "GET",
        `/workspace/file?appId=trips&agentId=planner&instanceId=${instanceId}&path=inbox/cracovia.pdf`,
      ],
      ["POST", `/actions/${pending!.id}/reject`],
    ];
    for (const [method, urlPath, body] of bAfter) {
      const res = await req(method, urlPath, { user: "user-b", body });
      expect({ method, urlPath, status: res.status }).toEqual({
        method,
        urlPath,
        status: 404,
      });
    }
    const bInstancesAfter = await req("GET", "/v1/instances", { user: "user-b" });
    expect(bInstancesAfter.status).toBe(200);
    expect(
      (await json<{ instances: unknown[] }>(bInstancesAfter)).instances,
    ).toEqual([]);

    // Per A il viaggio resta intero: chat, tappa, documento e file ci sono ancora, e i
    // messaggi di Bob restano col suo nome (tolto dall'istanza, non cancellato).
    const finalPage = await messagesOf("user-a", chatId);
    const bobBubble = finalPage.messages.find(
      (m) => m.content === "Perfetto, ci sto!",
    );
    expect(bobBubble?.author).toEqual({
      id: "user-b",
      name: "Bob",
      username: "bob",
      image: null,
    });
    const aStages = await json<Array<{ id: string }>>(
      await req("GET", `/trips/stages?instance=${instanceId}`, {
        user: "user-a",
      }),
    );
    expect(aStages.map((s) => s.id)).toEqual([stageId]);
    const aFile = await req(
      "GET",
      `/trips/documents/${documentId}/file?instance=${instanceId}`,
      { user: "user-a" },
    );
    expect(aFile.status).toBe(200);
    expect(await aFile.text()).toBe("biglietto aereo condiviso");

    // Il membro tolto non lascia l'istanza orfana: A è ancora titolare e unico membro.
    const membersAfter = await req("GET", `/v1/instances/${instanceId}/members`, {
      user: "user-a",
    });
    expect(membersAfter.status).toBe(200);
    expect(
      (await json<{ members: Array<{ userId: string; role: string }> }>(membersAfter))
        .members,
    ).toEqual([
      expect.objectContaining({ userId: "user-a", role: "owner" }),
    ]);
  });
});
