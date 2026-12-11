import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { reduceStreamParts, type SseEvent, type StreamPart } from "@fuegolab/shared/sse";
import { consumeSseChunk, flushSseBuffer } from "../../../../web/src/core/chat/sseParser";
import type { AppEnv } from "../auth/types";
import { createChatRoutes, parseToolSummaryJson } from "../chat/routes";
import { chatMessages, chatSessions } from "../db/schema";
import { errorHandler } from "../http/errors";
import { PiSessionHost } from "../pi/sessionHost";
import type { BackendAppDefinition, ToolContext } from "../registry/types";
import { createTempTestDb } from "../testing/db";
import { makeFakeSessionUser } from "../testing/fakeApp";
import {
  FakeAgentSession,
  fakeAgentSettledEvent,
  fakeCompactionEndEvent,
  fakeCompactionStartEvent,
  fakeMessageEndEvent,
  fakeTextDeltaEvent,
  fakeThinkingDeltaEvent,
  fakeThinkingEndEvent,
  fakeThinkingStartEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
  parseSseText,
  type FakeTurnConfig,
} from "../testing/pi";

/**
 * Golden transcript SSE (ticket 139, Q18 §2).
 *
 * Lo scenario (gli eventi SDK che il server riceve) è scritto in TypeScript qui sotto,
 * con gli helper `fake*Event`; l'**output atteso** — sequenza SSE esatta + righe DB
 * attese — è congelato in `fixtures/golden/<id>.json`, così un cambio di protocollo
 * produce un diff leggibile in review. Il confronto è esatto dopo la sola
 * normalizzazione degli id generati (`turnId`, `userMessageId`, `assistantMessageId`,
 * `chatId`), che sono casuali per definizione.
 *
 * ## Come si rigenera la fixture
 *
 * ```
 * cd server && GOLDEN_UPDATE=1 bun test src/core/__tests__/goldenTranscript.test.ts
 * ```
 *
 * Riscrive i JSON e il test passa. Il diff va **letto**: se l'output è cambiato per un
 * motivo voluto si committa, altrimenti si è trovata una regressione. Senza
 * `GOLDEN_UPDATE` il test non scrive mai su disco.
 *
 * ## Perché è rigido (e va bene così)
 *
 * Aggiungere un evento SSE, cambiarne il payload o cambiare quando si scrive la riga
 * dell'assistente rompe questo test: è il prezzo per accorgersene prima della PWA.
 */

const GOLDEN_DIR = path.join(import.meta.dir, "fixtures", "golden");
const UPDATE = process.env.GOLDEN_UPDATE === "1";

interface GoldenCase {
  id: string;
  description: string;
  prompt: string;
  /** Interrompe il turno con `POST /abort` dopo il primo delta. */
  abort?: boolean;
  turns: (toolCtx: ToolContext) => FakeTurnConfig[];
}

const GOLDEN_CASES: GoldenCase[] = [
  {
    id: "thinking-tool-text",
    description: "Caso standard: pensiero, un tool, poi testo in due delta.",
    prompt: "Che libri ho letto?",
    turns: () => [
      {
        events: [
          fakeThinkingStartEvent(),
          fakeThinkingDeltaEvent("Controllo la libreria. "),
          fakeThinkingDeltaEvent("Poi rispondo."),
          fakeThinkingEndEvent("Controllo la libreria. Poi rispondo."),
          fakeToolExecutionStartEvent("tc-1", "get_library", {}),
          fakeToolExecutionEndEvent("tc-1", "get_library", { ok: true }, false),
          fakeMessageEndEvent("", "toolUse"),
          fakeTextDeltaEvent("Hai letto 3 libri "),
          fakeTextDeltaEvent("quest'anno."),
          fakeMessageEndEvent("Hai letto 3 libri quest'anno.", "stop"),
          fakeAgentSettledEvent(false),
        ],
      },
    ],
  },
  {
    id: "attachment-delivered",
    description:
      "`deliver_file` annuncia il file durante il tool (attachment_delivered in mezzo agli eventi del tool).",
    prompt: "Preparami il report e consegnamelo.",
    turns: (toolCtx) => [
      {
        onPrompt: async ({ emit }) => {
          emit(fakeToolExecutionStartEvent("tc-file-1", "deliver_file", { path: "report.md" }));
          toolCtx.emitDelivered?.({
            id: "att-1",
            filename: "report.md",
            mime: "text/markdown",
            size: 42,
            url: "/api/attachments/att-1/content",
          });
          emit(fakeToolExecutionEndEvent("tc-file-1", "deliver_file"));
          emit(fakeTextDeltaEvent("Ecco il report."));
          emit(fakeMessageEndEvent("Ecco il report.", "stop"));
          emit(fakeAgentSettledEvent(false));
        },
      },
    ],
  },
  {
    id: "hitl-proposed",
    description:
      "Un tool propone un'azione HITL: `hitl_proposed` arriva fra `tool_start` e `tool_end`, con turnId/chatId del turno.",
    prompt: "Aggiungi Solaris alla libreria.",
    turns: (toolCtx) => [
      {
        onPrompt: async ({ emit }) => {
          emit(fakeToolExecutionStartEvent("tc-hitl-1", "propose_action", {}));
          toolCtx.emitHitlProposed({
            id: "act-1",
            appId: "golden",
            chatId: toolCtx.chatId,
            turnId: toolCtx.turnId,
            actionType: "golden.book.upsert",
            status: "pending",
            payload: { title: "Solaris", author: "Lem" },
            createdAt: "2026-01-01T00:00:00.000Z",
            resolvedAt: null,
          });
          emit(fakeToolExecutionEndEvent("tc-hitl-1", "propose_action"));
          emit(fakeTextDeltaEvent("Ho preparato la scheda: confermala tu."));
          emit(fakeMessageEndEvent("Ho preparato la scheda: confermala tu.", "stop"));
          emit(fakeAgentSettledEvent(false));
        },
      },
    ],
  },
  {
    id: "compaction-mid-turn",
    description:
      "Auto-compaction dentro il turno: divisore fra i delta di testo, turno che prosegue e un solo `turn_end` (anche con `willRetry`).",
    prompt: "Continua la ricerca.",
    turns: () => [
      {
        events: [
          fakeTextDeltaEvent("Ho riletto la libreria. "),
          fakeCompactionStartEvent("threshold"),
          fakeCompactionEndEvent({
            reason: "threshold",
            tokensBefore: 120_000,
            tokensAfter: 8_000,
            willRetry: false,
          }),
          fakeTextDeltaEvent("Riprendo da qui: hai letto 3 libri."),
          fakeMessageEndEvent("Riprendo da qui: hai letto 3 libri.", "stop"),
          fakeAgentSettledEvent(false),
        ],
      },
    ],
  },
  {
    id: "error",
    description:
      "Il turno muore: un `error` chiude lo stream e la bolla dell'assistente vuota viene rimossa (resta solo il messaggio utente).",
    prompt: "Rispondi qualcosa.",
    turns: () => [
      {
        onPrompt: async () => {
          throw new Error("Il provider ha chiuso la connessione (502)");
        },
      },
    ],
  },
  {
    id: "abort",
    description:
      "`POST /abort` a metà stream: parziale salvato con marcatore e `turn_end { aborted: true }`.",
    prompt: "Scrivi un saggio molto lungo.",
    abort: true,
    turns: () => [
      {
        events: [
          fakeTextDeltaEvent("Prima parte "),
          fakeTextDeltaEvent("della risposta."),
        ],
        hangUntilAbort: true,
      },
    ],
  },
];

function goldenApp(): BackendAppDefinition {
  return {
    id: "golden",
    agents: {
      writer: {
        id: "writer",
        name: "Scrittore",
        systemPrompt: "Test",
        toolLabels: {
          get_library: "Leggo la libreria...",
          deliver_file: "Consegno il file...",
          propose_action: "Preparo la scheda...",
        },
        createTools: () => [],
      },
    },
    hitlHandlers: {},
    mountRoutes: () => {},
  };
}

interface GoldenSnapshot {
  id: string;
  description: string;
  prompt: string;
  sse: Array<{ event: string; data: unknown }>;
  db: {
    messages: Array<{ role: string; content: string }>;
    assistantParts: StreamPart[] | null;
    chat: { title: string; lastContextTokens: number | null };
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

/** Sostituisce gli id casuali con segnaposto stabili, in profondità. */
function placeholderize(
  value: unknown,
  replacements: ReadonlyArray<readonly [string, string]>,
): unknown {
  if (typeof value === "string") {
    let out = value;
    for (const [from, to] of replacements) {
      out = out.split(from).join(to);
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => placeholderize(item, replacements));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      out[key] = placeholderize(nested, replacements);
    }
    return out;
  }
  return value;
}

function placeholdersFor(
  events: Array<{ event: string; data: unknown }>,
  chatId: string,
): Array<[string, string]> {
  const map: Array<[string, string]> = [];
  for (const { event, data } of events) {
    const payload = data as Record<string, unknown>;
    if (event === "turn_start") {
      if (typeof payload.turnId === "string") map.push([payload.turnId, "<turnId>"]);
      if (typeof payload.userMessageId === "string") {
        map.push([payload.userMessageId, "<userMessageId>"]);
      }
    }
    if (event === "turn_end" && typeof payload.assistantMessageId === "string") {
      map.push([payload.assistantMessageId, "<assistantMessageId>"]);
    }
  }
  map.push([chatId, "<chatId>"]);
  return map;
}

async function runGoldenCase(tc: GoldenCase): Promise<GoldenSnapshot> {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);

  const sessions: FakeAgentSession[] = [];
  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory: async ({ allowedToolNames, toolCtx }) => {
      const session = new FakeAgentSession({
        activeToolNames: allowedToolNames,
        turns: tc.turns(toolCtx),
      });
      sessions.push(session);
      return session;
    },
  });
  cleanups.push(() => host.disposeAll());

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
      getApp: (id) => (id === "golden" ? goldenApp() : undefined),
      dataDir: tdb.dataDir,
      // Heartbeat lungo: i `: ping` non entrano nella fixture (sono commenti SSE).
      heartbeatIntervalMs: 60_000,
    }),
  );

  const chat = (await (
    await app.request("/api/apps/golden/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "writer" }),
    })
  ).json()) as { id: string };

  const messageRequest = app.request(`/api/chats/${chat.id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: tc.prompt }),
  });

  if (tc.abort) {
    // Attende che il turno sia aperto e che il prompt sia partito (gli eventi del turno
    // sono emessi in modo sincrono prima dell'hang), poi interrompe.
    for (let i = 0; i < 200 && !sessions[0]?.promptHistory.length; i += 1) {
      await Bun.sleep(5);
    }
    expect(host.isBusy("u1", chat.id)).toBe(true);
    const abortRes = await app.request(`/api/chats/${chat.id}/abort`, { method: "POST" });
    const abortBody = (await abortRes.json()) as {
      aborted: boolean;
      turnId: string | null;
    };
    expect(abortBody.aborted).toBe(true);
    expect(typeof abortBody.turnId).toBe("string");
  }

  const response = await messageRequest;
  const rawSse = await response.text();
  const events = parseSseText(rawSse);

  // Parità server/client: il parser del client conosce tutti gli eventi emessi e il suo
  // reducer ricostruisce esattamente ciò che il server ha salvato.
  const clientParsed = consumeSseChunk("", rawSse);
  const clientFlushed = flushSseBuffer(clientParsed.rest);
  const clientEvents = [...clientParsed.events, ...clientFlushed.events];
  expect({
    unknown: clientParsed.unknownEvents,
    dropped: clientFlushed.unknownEvents,
  }).toEqual({ unknown: [], dropped: [] });
  let clientParts: StreamPart[] = [];
  for (const event of clientEvents) {
    clientParts = reduceStreamParts(clientParts, event as SseEvent);
  }

  const rows = await tdb.db.select().from(chatMessages).where(eq(chatMessages.chatId, chat.id));
  // L'ordine della cronologia è `seq` (ticket 122): `createdAt` non è più una chiave
  // d'ordine (la bolla dell'assistente nasce vuota e viene riempita a fine turno).
  rows.sort(
    (a, b) => (a.seq ?? -1) - (b.seq ?? -1) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
  const chatRows = await tdb.db
    .select()
    .from(chatSessions)
    .where(eq(chatSessions.id, chat.id));
  const chatRow = chatRows[0]!;
  const assistantRow = rows.find((row) => row.role === "assistant");
  const { parts: assistantParts } = parseToolSummaryJson(assistantRow?.toolSummaryJson ?? null);

  if (assistantParts) {
    expect(clientParts).toEqual(assistantParts);
  } else if (assistantRow) {
    expect(clientParts.filter((p) => p.kind === "text").map((p) => p.text).join("")).toBe(
      assistantRow.content,
    );
  }

  const replacements = placeholdersFor(events, chat.id);

  return {
    id: tc.id,
    description: tc.description,
    prompt: tc.prompt,
    sse: events.map(
      (ev) => placeholderize({ event: ev.event, data: ev.data }, replacements) as {
        event: string;
        data: unknown;
      },
    ),
    db: {
      messages: rows.map((row) => ({ role: row.role, content: row.content })),
      assistantParts,
      chat: {
        title: chatRow.title,
        lastContextTokens: chatRow.lastContextTokens ?? null,
      },
    },
  };
}

describe("golden transcript SSE (fixture esatte: SSE + righe DB)", () => {
  for (const tc of GOLDEN_CASES) {
    test(`golden: ${tc.id}`, async () => {
      const actual = await runGoldenCase(tc);
      const fixturePath = path.join(GOLDEN_DIR, `${tc.id}.json`);

      if (UPDATE) {
        fs.mkdirSync(GOLDEN_DIR, { recursive: true });
        fs.writeFileSync(fixturePath, `${JSON.stringify(actual, null, 2)}\n`, "utf8");
        console.log(`[golden] fixture riscritta: ${path.relative(process.cwd(), fixturePath)}`);
        return;
      }

      expect(fs.existsSync(fixturePath)).toBe(true);
      const expected = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as GoldenSnapshot;
      expect(actual).toEqual(expected);
    });
  }
});
