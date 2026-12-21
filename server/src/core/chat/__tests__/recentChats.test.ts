/**
 * `GET /api/chats/recent` (D11 / T09). Cosa deve restare vero:
 *
 * - solo chat **non archiviate** delle istanze di cui l'utente è membro (più le storiche
 *   senza istanza di cui è autore), ordinate per `updated_at` desc;
 * - stessa serializzazione di `serializeChatSummary` (`ChatSummary`) + `instanceId`;
 * - `limit` di default 10, cap a 50, non valido → 400;
 * - `pendingCount` conta le proposte HITL in attesa della chat.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { ProviderHost } from "../../providers/types";
import type { AppEnv } from "../../auth/types";
import {
  chatSessions,
  instanceMembers,
  instances,
  pendingActions,
} from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createHeaderAuthHono, makeFakeSessionUser } from "../../testing/fakeApp";
import { createChatRoutes } from "../routes";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

const getApp = (appId: string) =>
  appId === "books"
    ? ({
        id: "books",
        agents: {
          librarian: {
            id: "librarian",
            name: "Libraio",
            systemPrompt: "",
            toolLabels: {},
            createTools: () => [],
          },
        },
        hitlHandlers: {},
        mountRoutes: () => {},
      } as never)
    : undefined;

function createHarness(): { tdb: TempTestDb; app: Hono<AppEnv> } {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);

  const app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
    "user-c": makeFakeSessionUser("user-c", "Carla"),
  });
  app.route(
    "/api",
    createChatRoutes({
      db: tdb.db,
      // Il GET delle recenti non tocca l'host delle sessioni.
      sessionHost: {} as ProviderHost,
      getApp,
    }),
  );
  return { tdb, app };
}

function seedChat(
  tdb: TempTestDb,
  input: {
    id: string;
    userId?: string;
    instanceId?: string | null;
    archived?: boolean;
    updatedAt: number;
    title?: string;
  },
) {
  tdb.db
    .insert(chatSessions)
    .values({
      id: input.id,
      userId: input.userId ?? "user-a",
      appId: "books",
      agentId: "librarian",
      instanceId: input.instanceId ?? null,
      title: input.title ?? input.id,
      piSessionPath: `user-a/books/librarian/${input.id}.jsonl`,
      archived: input.archived ?? false,
      createdAt: new Date(input.updatedAt),
      updatedAt: new Date(input.updatedAt),
    })
    .run();
}

describe("GET /api/chats/recent", () => {
  test("non archiviate, solo istanze mie, per updated_at desc, con instanceId", async () => {
    const { tdb, app } = createHarness();
    tdb.db
      .insert(instances)
      .values([
        { id: "inst-a", appId: "books", name: "Club", createdAt: new Date(1) },
        { id: "inst-b", appId: "books", name: "Di Carla", createdAt: new Date(1) },
      ])
      .run();
    tdb.db
      .insert(instanceMembers)
      .values([
        { instanceId: "inst-a", userId: "user-a", role: "owner" },
        { instanceId: "inst-a", userId: "user-b", role: "member" },
        { instanceId: "inst-b", userId: "user-c", role: "owner" },
      ])
      .run();

    seedChat(tdb, { id: "c1", instanceId: "inst-a", updatedAt: 100 });
    seedChat(tdb, { id: "c2", instanceId: "inst-a", updatedAt: 300 });
    seedChat(tdb, {
      id: "c3-archived",
      instanceId: "inst-a",
      archived: true,
      updatedAt: 400,
    });
    seedChat(tdb, { id: "c4-altrui", instanceId: "inst-b", userId: "user-c", updatedAt: 500 });
    seedChat(tdb, { id: "c5-legacy", instanceId: null, updatedAt: 200 });
    seedChat(tdb, { id: "c6", instanceId: "inst-a", updatedAt: 250 });

    // Una proposta in attesa su c6: `pendingCount` deve contarla.
    tdb.db
      .insert(pendingActions)
      .values({
        id: "pa-1",
        userId: "user-a",
        appId: "books",
        chatId: "c6",
        turnId: "t-1",
        actionType: "book.upsert",
        payloadJson: "{}",
        status: "pending",
        createdAt: new Date(250),
      })
      .run();

    const res = await app.request("/api/chats/recent", {
      headers: { "x-test-user": "user-a" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<Record<string, unknown>>;
    expect(body.map((chat) => chat.id)).toEqual([
      "c2",
      "c6",
      "c5-legacy",
      "c1",
    ]);
    expect(body.map((chat) => chat.instanceId)).toEqual([
      "inst-a",
      "inst-a",
      null,
      "inst-a",
    ]);

    // Stessa forma di `serializeChatSummary`, più `instanceId`.
    const c6 = body[1]!;
    expect(Object.keys(c6).sort()).toEqual(
      [
        "agentId",
        "appId",
        "archived",
        "id",
        "instanceId",
        "lastContextTokens",
        "pendingCount",
        "title",
        "updatedAt",
      ].sort(),
    );
    expect(c6.pendingCount).toBe(1);
    expect(c6.lastContextTokens).toBeNull();
    expect(c6.updatedAt).toBe(new Date(250).toISOString());
    expect(body[0]!.pendingCount).toBe(0);

    // Bob è membro di inst-a: vede le stesse chat di Alice (tranne la legacy di Alice).
    const bob = (await (
      await app.request("/api/chats/recent", { headers: { "x-test-user": "user-b" } })
    ).json()) as Array<{ id: string }>;
    expect(bob.map((chat) => chat.id)).toEqual(["c2", "c6", "c1"]);

    // Carla vede solo la propria istanza.
    const carla = (await (
      await app.request("/api/chats/recent", { headers: { "x-test-user": "user-c" } })
    ).json()) as Array<{ id: string }>;
    expect(carla.map((chat) => chat.id)).toEqual(["c4-altrui"]);
  });

  test("limit: default 10, cap 50, non valido → 400", async () => {
    const { tdb, app } = createHarness();
    tdb.db
      .insert(instances)
      .values({ id: "inst-a", appId: "books", name: "Club", createdAt: new Date(1) })
      .run();
    tdb.db
      .insert(instanceMembers)
      .values({ instanceId: "inst-a", userId: "user-a", role: "owner" })
      .run();
    for (let i = 0; i < 55; i += 1) {
      seedChat(tdb, { id: `c-${String(i).padStart(2, "0")}`, instanceId: "inst-a", updatedAt: 1_000 + i });
    }

    const get = async (query = "") => {
      const res = await app.request(`/api/chats/recent${query}`, {
        headers: { "x-test-user": "user-a" },
      });
      return { status: res.status, body: res.status === 200 ? ((await res.json()) as Array<{ id: string }>) : [] };
    };

    expect((await get()).body).toHaveLength(10);
    expect((await get("?limit=3")).body.map((c) => c.id)).toEqual(["c-54", "c-53", "c-52"]);
    expect((await get("?limit=999")).body).toHaveLength(50);
    expect((await get("?limit=0")).status).toBe(400);
    expect((await get("?limit=abc")).status).toBe(400);
  });
});
