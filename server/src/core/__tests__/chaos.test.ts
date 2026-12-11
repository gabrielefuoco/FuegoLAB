import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { consumeSseChunk, flushSseBuffer } from "../../../../web/src/core/chat/sseParser";
import type { AppEnv } from "../auth/types";
import { createChatRoutes } from "../chat/routes";
import { chatMessages, chatTurns } from "../db/schema";
import { errorHandler } from "../http/errors";
import { FakeAgentSession, type FakeTurnConfig } from "../pi/fakeSession";
import { PiSessionHost } from "../pi/sessionHost";
import type { BackendAppDefinition } from "../registry/types";
import { createTempTestDb, type TempTestDb } from "../testing/db";
import { makeFakeSessionUser } from "../testing/fakeApp";
import {
  fakeAgentSettledEvent,
  fakeTextDeltaEvent,
  parseSseText,
} from "../testing/pi";

/**
 * Test di caos SSE (ticket 139, Q18 §2(c)).
 *
 * Tre modi in cui un turno LLM reale finisce male, e cosa deve restare in piedi:
 *
 *  a. **disconnessione** a metà stream (tab chiusa, tunnel che cade): il turno prosegue
 *     e il messaggio è completo al refetch (`detach`, non `abort`);
 *  b. **timeout** con provider muto: la sessione viene abortita, il parziale salvato,
 *     `isBusy` torna `false` e la chat è subito riusabile;
 *  c. **crash/restart** con un turno orfano: `chat_turns(status='running')` come fonte di
 *     verità e `recoverOrphanedTurns()` all'avvio (ticket 123). La fixture SSE di questo
 *     file non ha un DB condiviso fra due processi, quindi il caso vive in
 *     `server/src/core/chat/__tests__/durableTurns.test.ts`.
 *
 * Restano fuori da qui (e dai vincoli di questo ticket) le metriche: arrivano con il
 * ticket 138.
 */

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

interface ChaosHarness {
  app: Hono<AppEnv>;
  db: TempTestDb["db"];
  tdb: TempTestDb;
  host: PiSessionHost;
  sessions: FakeAgentSession[];
  newChat: () => Promise<string>;
  cleanup: () => void;
}

function createChaosHarness(options: {
  turnTimeoutMs?: number;
  turns: (call: number) => FakeTurnConfig;
}): ChaosHarness {
  const tdb = createTempTestDb();
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);

  const sessions: FakeAgentSession[] = [];
  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: options.turnTimeoutMs ?? 5_000,
    sessionFactory: async ({ allowedToolNames }) => {
      const session = new FakeAgentSession({
        activeToolNames: allowedToolNames,
        turns: [options.turns(sessions.length)],
      });
      sessions.push(session);
      return session;
    },
  });

  const appDef: BackendAppDefinition = {
    id: "chaos",
    agents: {
      worker: {
        id: "worker",
        name: "Worker",
        systemPrompt: "Test",
        createTools: () => [],
      },
    },
    hitlHandlers: {},
    mountRoutes: () => {},
  };

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", makeFakeSessionUser("u1"));
    await next();
  });
  app.route(
    "/api",
    createChatRoutes({
      db: tdb.db,
      sessionHost: host,
      getApp: (id) => (id === "chaos" ? appDef : undefined),
      dataDir: tdb.dataDir,
      heartbeatIntervalMs: 60_000,
    }),
  );

  const newChat = async (): Promise<string> => {
    const res = await app.request("/api/apps/chaos/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "worker" }),
    });
    return ((await res.json()) as { id: string }).id;
  };

  return {
    app,
    db: tdb.db,
    tdb,
    host,
    sessions,
    newChat,
    cleanup: () => {
      host.disposeAll();
      tdb.cleanup();
    },
  };
}

async function waitWhile(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (predicate() && Date.now() < deadline) {
    await Bun.sleep(5);
  }
}

async function readHistory(
  h: ChaosHarness,
  chatId: string,
): Promise<{ messages: Array<{ role: string; content: string; parts?: unknown }> }> {
  const res = await h.app.request(`/api/chats/${chatId}/messages`);
  expect(res.status).toBe(200);
  return (await res.json()) as {
    messages: Array<{ role: string; content: string; parts?: unknown }>;
  };
}

describe("caos SSE: il turno sopravvive alle disgrazie del client", () => {
  test("(a) disconnessione a metà stream: il turno prosegue e il refetch ha il messaggio intero", async () => {
    let releaseSecondDelta!: () => void;
    const secondDeltaGate = new Promise<void>((resolve) => {
      releaseSecondDelta = resolve;
    });

    const h = createChaosHarness({
      turns: () => ({
        onPrompt: async ({ emit }) => {
          emit(fakeTextDeltaEvent("Parte 1 "));
          await secondDeltaGate;
          emit(fakeTextDeltaEvent("Parte 2 "));
          emit(fakeTextDeltaEvent("Parte 3."));
          emit(fakeAgentSettledEvent(false));
        },
      }),
    });
    cleanups.push(h.cleanup);

    const chatId = await h.newChat();
    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Dimmi tutto" }),
    });
    expect(res.status).toBe(200);

    // Legge lo stream a pezzi e si disconnette dopo il **primo** text_delta (metà stream:
    // la generazione è ancora in corso, la seconda metà non esiste ancora).
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let textDeltas = 0;
    while (textDeltas < 1) {
      const { value, done } = await reader.read();
      if (done) break;
      const parsed = consumeSseChunk(buffer, decoder.decode(value, { stream: true }));
      buffer = parsed.rest;
      textDeltas += parsed.events.filter((ev) => ev.event === "text_delta").length;
    }
    expect(textDeltas).toBeGreaterThanOrEqual(1);
    await reader.cancel(); // tab chiusa

    // Il server non deve abortire: il turno continua e finisce da solo.
    releaseSecondDelta();
    await waitWhile(() => h.host.isBusy("u1", chatId));
    expect(h.host.isBusy("u1", chatId)).toBe(false);
    expect(h.sessions[0]!.abortCount).toBe(0);

    // Al refetch il messaggio è intero, con tutte le parti e nessuna bolla vuota.
    const history = await readHistory(h, chatId);
    expect(history.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(history.messages[1]!.content).toBe("Parte 1 Parte 2 Parte 3.");
    expect(history.messages[1]!.parts).toBeUndefined();

    // Anche le righe DB sono esattamente due: nessun messaggio orfano o doppio.
    const rows = await h.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.chatId, chatId));
    expect(rows).toHaveLength(2);
  });

  test("(b) provider muto: timeout breve → parziale salvato, turn_end aborted, isBusy false, chat riusabile", async () => {
    const h = createChaosHarness({
      turnTimeoutMs: 40,
      turns: (call) =>
        call === 0
          ? {
              events: [fakeTextDeltaEvent("Sto pensando...")],
              hangUntilAbort: true,
            }
          : {
              events: [fakeTextDeltaEvent("Risposta veloce."), fakeAgentSettledEvent(false)],
            },
    });
    cleanups.push(h.cleanup);

    const chatId = await h.newChat();
    const startedAt = Date.now();
    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Rispondi" }),
    });
    const elapsedMs = Date.now() - startedAt;
    expect(res.status).toBe(200);

    const events = parseSseText(await res.text());
    const turnEnd = events.find((ev) => ev.event === "turn_end");
    expect(turnEnd).toBeDefined();
    expect((turnEnd!.data as { aborted: boolean }).aborted).toBe(true);
    // Il timeout è stato rispettato: non si aspetta il default di 90 s.
    expect(elapsedMs).toBeLessThan(2_000);

    // La sessione è stata abortita davvero e il mutex è libero.
    expect(h.sessions[0]!.abortCount).toBe(1);
    expect(h.host.isBusy("u1", chatId)).toBe(false);

    const history = await readHistory(h, chatId);
    expect(history.messages[1]!.content).toBe("Sto pensando...\n\n⚠︎ interrotto");

    // La chat è riusabile subito: il turno successivo non trova CHAT_BUSY.
    const second = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Riprova" }),
    });
    expect(second.status).toBe(200);
    const secondEvents = parseSseText(await second.text());
    expect((secondEvents.at(-1)!.data as { aborted: boolean }).aborted).toBe(false);
  });

  /**
   * (b2) — ticket 125: il timeout è un **esito dichiarato**, non solo un `turn_end`
   * silenzioso. La sequenza è `… → error { code: "TURN_TIMEOUT" } → turn_end { aborted:
   * true }`, con la riga `chat_turns` chiusa `aborted`/`TURN_TIMEOUT`. La metrica
   * `turns.timedOut` resta del ticket 138: qui non c'è ancora un registro metriche.
   */
  test("(b2) timeout: evento `error { code: TURN_TIMEOUT }` + turn_end aborted + row durevole", async () => {
    const h = createChaosHarness({
      turnTimeoutMs: 40,
      turns: () => ({
        events: [fakeTextDeltaEvent("Sto pensando...")],
        hangUntilAbort: true,
      }),
    });
    cleanups.push(h.cleanup);

    const chatId = await h.newChat();
    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Rispondi" }),
    });
    expect(res.status).toBe(200);

    const events = parseSseText(await res.text());
    const names = events.map((ev) => ev.event);
    const errorIdx = names.indexOf("error");
    const turnEndIdx = names.indexOf("turn_end");
    expect(errorIdx).toBeGreaterThanOrEqual(0);
    expect(turnEndIdx).toBeGreaterThan(errorIdx);
    expect(events[errorIdx]!.data).toMatchObject({ code: "TURN_TIMEOUT" });
    expect((events[turnEndIdx]!.data as { aborted: boolean }).aborted).toBe(true);

    // La sessione è stata abortita davvero e il mutex è libero subito.
    expect(h.sessions[0]!.abortCount).toBe(1);
    expect(h.host.isBusy("u1", chatId)).toBe(false);

    const turns = await h.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chatId));
    expect(turns).toHaveLength(1);
    expect(turns[0]!.status).toBe("aborted");
    expect(turns[0]!.errorCode).toBe("TURN_TIMEOUT");
  });

  /**
   * Il caso (c) della review — `chat_turns(status='running')` come fonte di verità e
   * `recoverOrphanedTurns()` all'avvio — è **implementato** dal ticket 123 e vive, con il
   * crash simulato e il riavvio su file-backed DB, in
   * `server/src/core/chat/__tests__/durableTurns.test.ts` ("crash simulato" e "POST dopo il
   * recovery"). Qui resta solo il rimando: la fixture SSE di questo file non ha un DB
   * condiviso fra due processi.
   */
});

describe("caos SSE: fixture di refetch", () => {
  test("flushSseBuffer chiude il frame quando la socket cade fra il data e la riga vuota", () => {
    // Il parser del client (P4) chiude il buffer a mano: è il caso limite che si vede in
    // produzione quando la connessione cade nell'ultimo chunk di un frame.
    const truncated = 'event: text_delta\ndata: {"delta":"ciao"}\n';
    const first = consumeSseChunk("", truncated);
    expect(first.events).toHaveLength(0);
    const flushed = flushSseBuffer(first.rest);
    expect(flushed.events.map((ev) => ev.event)).toEqual(["text_delta"]);
    expect(flushed.unknownEvents).toEqual([]);
  });
});
