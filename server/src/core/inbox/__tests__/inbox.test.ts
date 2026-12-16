/**
 * L'inbox del launcher (ticket 168). Cosa deve restare vero:
 *
 * - **un giro solo**: azioni HITL in attesa di tutte le app e ultimi run di routine, con i
 *   conteggi totali (che sono quelli dei badge);
 * - **solo i propri dati**: `userId` viene dalla sessione, mai dalla query;
 * - **paginata**: `limit` + offset per sezione, e i conteggi restano i totali;
 * - **dopo `confirm` (o `reject`) l'elemento non c'è più**: la rotta usa le stesse
 *   `pending_actions` della chat, quindi non c'è un secondo stato da tenere allineato.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  INBOX_DEFAULT_LIMIT,
  type InboxDto,
} from "@fuegolab/shared/inbox";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { chatSessions } from "../../db/schema";
import { createHitlRoutes, proposePendingAction } from "../../hitl";
import {
  createHeaderAuthHono,
  createFakeTestApp,
  FAKE_ACTION_TYPE,
  FAKE_APP_ID,
  makeFakeSessionUser,
} from "../../testing/fakeApp";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createRun, insertRoutine, updateRun } from "../../routines/store";
import { createInboxRoutes } from "../routes";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

interface Harness {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  get: (userId: string, path: string) => Promise<Response>;
  post: (userId: string, path: string, body?: unknown) => Promise<Response>;
}

function createHarness(): Harness {
  const tdb = track(createTempTestDb());
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);

  const now = new Date();
  tdb.db
    .insert(chatSessions)
    .values([
      {
        id: "chat-a",
        userId: "user-a",
        appId: FAKE_APP_ID,
        agentId: "tester",
        title: "Chat A",
        piSessionPath: "sessions/user-a/fake-app/tester/chat-a",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chat-a2",
        userId: "user-a",
        appId: "altra-app",
        agentId: "altro-agente",
        title: "Chat A2",
        piSessionPath: "sessions/user-a/altra-app/altro-agente/chat-a2",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chat-b",
        userId: "user-b",
        appId: FAKE_APP_ID,
        agentId: "tester",
        title: "Chat B",
        piSessionPath: "sessions/user-b/fake-app/tester/chat-b",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  const { appDef } = createFakeTestApp();
  const users = {
    "user-a": makeFakeSessionUser("user-a"),
    "user-b": makeFakeSessionUser("user-b"),
  };
  const app = createHeaderAuthHono(users);
  app.route(
    "/api",
    createInboxRoutes({ db: tdb.db }),
  );
  app.route(
    "/api",
    createHitlRoutes({
      database: tdb.db,
      getApp: (appId) => (appId === FAKE_APP_ID ? appDef : undefined),
    }),
  );

  const headers = (userId: string) => ({ "x-test-user": userId });

  return {
    tdb,
    app,
    get: async (userId, path) =>
      await app.request(path, { headers: headers(userId) }),
    post: async (userId, path, body) =>
      await app.request(path, {
        method: "POST",
        headers: { ...headers(userId), "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
  };
}

function propose(
  h: Harness,
  input: {
    userId: string;
    chatId?: string;
    appId?: string;
    title: string;
  },
) {
  const { action } = proposePendingAction(
    {
      userId: input.userId,
      appId: input.appId ?? FAKE_APP_ID,
      chatId: input.chatId ?? (input.userId === "user-a" ? "chat-a" : "chat-b"),
      turnId: `turn-${input.title}`,
      actionType: FAKE_ACTION_TYPE,
      payload: { title: input.title },
    },
    { database: h.tdb.hitlDb },
  );
  return action;
}

function seedRoutineRun(
  h: Harness,
  params: {
    userId: string;
    routineId: string;
    name: string;
    appId?: string;
    agentId?: string;
    status: "completed" | "failed";
    errorCode?: string;
    errorMessage?: string;
  },
): string {
  const now = new Date();
  insertRoutine(h.tdb.db, {
    id: params.routineId,
    userId: params.userId,
    appId: params.appId ?? FAKE_APP_ID,
    agentId: params.agentId ?? "tester",
    name: params.name,
    instruction: "Istruzione di prova",
    triggerKind: "schedule",
    cron: "0 9 * * 0",
    timezone: "Europe/Rome",
    limitPolicy: "wait",
    now,
  });
  const runId = `run-${params.routineId}`;
  createRun(h.tdb.db, {
    id: runId,
    routineId: params.routineId,
    source: "schedule",
    now,
  });
  updateRun(h.tdb.db, {
    id: runId,
    patch: {
      status: params.status,
      startedAt: now,
      endedAt: now,
      ...(params.errorCode ? { errorCode: params.errorCode } : {}),
      ...(params.errorMessage ? { errorMessage: params.errorMessage } : {}),
    },
  });
  return runId;
}

async function readInbox(res: Response): Promise<InboxDto> {
  expect(res.status).toBe(200);
  return (await res.json()) as InboxDto;
}

describe("GET /api/inbox", () => {
  test("aggrega HITL di tutte le app e run di routine, con i soli dati dell'utente", async () => {
    const h = createHarness();
    const first = propose(h, { userId: "user-a", title: "Primo" });
    // Seconda app, stesso utente: l'inbox non conosce i domini, li prende tutti.
    const second = propose(h, {
      userId: "user-a",
      chatId: "chat-a2",
      appId: "altra-app",
      title: "Secondo",
    });
    propose(h, { userId: "user-b", title: "Di Bob" });
    seedRoutineRun(h, {
      userId: "user-a",
      routineId: "r-a",
      name: "Feedback settimanale",
      status: "failed",
      errorCode: "PROCESS_RESTART",
      errorMessage: "Il processo è stato riavviato",
    });
    seedRoutineRun(h, {
      userId: "user-b",
      routineId: "r-b",
      name: "Routine di Bob",
      status: "completed",
    });

    const inbox = await readInbox(await h.get("user-a", "/api/inbox"));

    // Solo le proprie azioni (entrambe le app dell'utente), con l'agente della chat.
    expect(new Set(inbox.hitl.map((item) => item.id))).toEqual(
      new Set([first.id, second.id]),
    );
    expect(inbox.hitl.find((item) => item.id === first.id)).toMatchObject({
      appId: FAKE_APP_ID,
      agentId: "tester",
      chatId: "chat-a",
      actionType: FAKE_ACTION_TYPE,
      turnId: "turn-Primo",
      status: "pending",
      payload: { title: "Primo" },
    });
    expect(inbox.hitl.find((item) => item.id === second.id)).toMatchObject({
      appId: "altra-app",
      agentId: "altro-agente",
    });

    // Solo i propri run, con nome e proprietario per poter dire «cosa, dove, com'è andata».
    expect(inbox.routineRuns).toHaveLength(1);
    expect(inbox.routineRuns[0]).toMatchObject({
      routineId: "r-a",
      routineName: "Feedback settimanale",
      appId: FAKE_APP_ID,
      agentId: "tester",
      status: "failed",
      errorCode: "PROCESS_RESTART",
      errorMessage: "Il processo è stato riavviato",
    });

    expect(inbox.counts).toEqual({ hitl: 2, routineRuns: 1 });
    expect(inbox.page).toEqual({
      limit: INBOX_DEFAULT_LIMIT,
      hitlOffset: 0,
      routineRunsOffset: 0,
    });
  });

  test("paginata: limit e offset per sezione, i conteggi restano i totali", async () => {
    const h = createHarness();
    const uno = propose(h, { userId: "user-a", title: "Uno" });
    const due = propose(h, { userId: "user-a", title: "Due" });
    const tre = propose(h, { userId: "user-a", title: "Tre" });
    seedRoutineRun(h, { userId: "user-a", routineId: "r-1", name: "R1", status: "completed" });
    seedRoutineRun(h, { userId: "user-a", routineId: "r-2", name: "R2", status: "failed" });

    const page1 = await readInbox(await h.get("user-a", "/api/inbox?limit=2"));
    expect(page1.hitl).toHaveLength(2);
    expect(page1.routineRuns).toHaveLength(2);
    expect(page1.counts).toEqual({ hitl: 3, routineRuns: 2 });
    expect(page1.page).toEqual({ limit: 2, hitlOffset: 0, routineRunsOffset: 0 });

    const page2 = await readInbox(
      await h.get("user-a", "/api/inbox?limit=2&hitlOffset=2&routineRunsOffset=2"),
    );
    expect(page2.hitl).toHaveLength(1);
    // Le due pagine non si sovrappongono e insieme coprono tutte le azioni (fra proposte
    // create nello stesso millisecondo l'ordine lo decide l'id: non si fissa qui).
    const seen = [...page1.hitl, ...page2.hitl].map((item) => item.id);
    expect(seen).toHaveLength(3);
    expect(new Set(seen)).toEqual(new Set([uno.id, due.id, tre.id]));
    expect(page2.routineRuns).toHaveLength(0);
    expect(page2.counts).toEqual({ hitl: 3, routineRuns: 2 });

    // Valori scritti a mano: si ricade sul default, non si risponde 400 a un riepilogo.
    const odd = await readInbox(await h.get("user-a", "/api/inbox?limit=molti&hitlOffset=-3"));
    expect(odd.page).toEqual({
      limit: INBOX_DEFAULT_LIMIT,
      hitlOffset: 0,
      routineRunsOffset: 0,
    });
  });

  test("dopo confirm e reject l'elemento esce dall'inbox e il conteggio scende", async () => {
    const h = createHarness();
    const confirmed = propose(h, { userId: "user-a", title: "Da confermare" });
    const rejected = propose(h, { userId: "user-a", title: "Da scartare" });
    const untouched = propose(h, { userId: "user-a", title: "Resta" });

    const confirmRes = await h.post("user-a", `/api/actions/${confirmed.id}/confirm`, {
      payload: { title: "Da confermare" },
      requestId: "req-confirm",
    });
    expect(confirmRes.status).toBe(200);
    const rejectRes = await h.post("user-a", `/api/actions/${rejected.id}/reject`);
    expect(rejectRes.status).toBe(200);

    const inbox = await readInbox(await h.get("user-a", "/api/inbox"));
    expect(inbox.hitl.map((item) => item.id)).toEqual([untouched.id]);
    expect(inbox.counts.hitl).toBe(1);

    // Il pallino della sidebar legge la stessa riga: chi ha la chat vede lo stesso conteggio.
    const archived = await readInbox(await h.get("user-b", "/api/inbox"));
    expect(archived.counts.hitl).toBe(0);
    expect(archived.hitl).toEqual([]);
  });
});
