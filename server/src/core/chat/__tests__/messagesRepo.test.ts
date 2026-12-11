/**
 * Repository di scrittura e paginazione per `seq` (ticket 122).
 *
 * La chiave d'ordine dei messaggi è `seq`, assegnato dal contatore
 * `chat_sessions.last_seq` in transazione `IMMEDIATE`. Questi test coprono le proprietà che
 * rendono il cursore affidabile:
 *
 * - due messaggi con lo stesso millisecondo restano ordinati (e il loro ordine non dipende
 *   dal clock né dall'`id`);
 * - il delete dell'ultimo messaggio non ricicla `seq` (niente `MAX(seq)+1`);
 * - due inserimenti concorrenti (processi separati sullo stesso file DB) ottengono `seq`
 *   distinti: la lettura+incremento del contatore è atomica;
 * - paginare mentre un turno è attivo non salta e non duplica: la bolla dell'assistente
 *   senza `seq` non entra nel cursore e, quando riceve il suo `seq`, resta l'ultima;
 * - il cursore legacy `<iso>|<id>` continua a funzionare (rollout della PWA).
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { chatMessages, chatSessions } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  fetchMessagesPage,
  finalizeChatMessageWithSeq,
  insertChatMessageWithSeq,
  parseMessageCursor,
  type ParsedCursor,
} from "../messagesRepo";
import { startDurableTurn } from "../turns";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function setupChat(chatId = "c1", options: { fileBacked?: boolean } = {}): TempTestDb {
  const tdb = createTempTestDb(
    options.fileBacked ? { fileBacked: true, prefix: "pos-seq-" } : {},
  );
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "a@example.com" }]);
  tdb.db
    .insert(chatSessions)
    .values({
      id: chatId,
      userId: "u1",
      appId: "books",
      agentId: "librarian",
      title: "Seq test",
      piSessionPath: `u1/books/librarian/${chatId}`,
      archived: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  return tdb;
}

function insertUser(tdb: TempTestDb, id: string, chatId = "c1", createdAt?: Date) {
  return insertChatMessageWithSeq(tdb.db, {
    id,
    chatId,
    turnId: "t-1",
    role: "user",
    content: `contenuto ${id}`,
    ...(createdAt ? { createdAt } : {}),
  });
}

function seqsOf(rows: Array<{ seq: number | null }>): Array<number | null> {
  return rows.map((row) => row.seq);
}

describe("insertChatMessageWithSeq: contatore monotono per chat", () => {
  test("due messaggi con lo stesso millisecondo restano ordinati dal seq", () => {
    const tdb = setupChat();
    const sameMs = new Date(1_765_400_000_000);

    // `id` volutamente in ordine inverso rispetto all'inserimento: non deve contare.
    const first = insertUser(tdb, "z-msg", "c1", sameMs);
    const second = insertUser(tdb, "a-msg", "c1", sameMs);

    expect([first.seq, second.seq]).toEqual([1, 2]);
    expect(first.createdAt.getTime()).toBe(second.createdAt.getTime());

    const page = fetchMessagesPage(tdb.db, "c1", { kind: "none" }, 10);
    expect(page.rows.map((row) => row.id)).toEqual(["z-msg", "a-msg"]);
  });

  test("cancellare l'ultimo messaggio non ricicla il seq", () => {
    const tdb = setupChat();
    expect(insertUser(tdb, "m-1").seq).toBe(1);
    expect(insertUser(tdb, "m-2").seq).toBe(2);
    expect(insertUser(tdb, "m-3").seq).toBe(3);

    tdb.db.delete(chatMessages).where(eq(chatMessages.id, "m-3")).run();

    // Non `MAX(seq)+1` (che darebbe 3 di nuovo): il contatore vive sulla sessione.
    expect(insertUser(tdb, "m-4").seq).toBe(4);

    const session = tdb.db
      .select({ lastSeq: chatSessions.lastSeq })
      .from(chatSessions)
      .where(eq(chatSessions.id, "c1"))
      .get();
    expect(session?.lastSeq).toBe(4);
  });

  test("chat inesistente: errore esplicito, nessuna riga scritta", () => {
    const tdb = setupChat();
    expect(() =>
      insertChatMessageWithSeq(tdb.db, {
        id: "m-x",
        chatId: "chat-che-non-esiste",
        turnId: "t-1",
        role: "user",
        content: "x",
      }),
    ).toThrow(/non trovata durante l'allocazione di seq/);
    expect(tdb.db.select().from(chatMessages).all()).toEqual([]);
  });

  test("clientMessageId è unico per chat (indice parziale), anche dopo un retry", () => {
    const tdb = setupChat();
    insertChatMessageWithSeq(tdb.db, {
      id: "m-1",
      chatId: "c1",
      turnId: "t-1",
      role: "user",
      content: "primo",
      clientMessageId: "client-abc",
    });

    expect(() =>
      insertChatMessageWithSeq(tdb.db, {
        id: "m-2",
        chatId: "c1",
        turnId: "t-1",
        role: "user",
        content: "retry",
        clientMessageId: "client-abc",
      }),
    ).toThrow(/UNIQUE constraint failed/);

    // Due messaggi senza clientMessageId non collidono (indice parziale su NOT NULL).
    insertUser(tdb, "m-3");
    insertUser(tdb, "m-4");
    expect(tdb.db.select().from(chatMessages).all()).toHaveLength(3);
  });

  test("due inserimenti concorrenti su processi distinti ottengono seq distinti", async () => {
    const tdb = setupChat("c1", { fileBacked: true });
    const repoPath = path.resolve(import.meta.dir, "..", "messagesRepo.ts");
    const schemaPath = path.resolve(import.meta.dir, "..", "..", "db", "schema.ts");
    // Il worker gira in una directory temporanea: risolve i moduli con URL assoluti,
    // altrimenti `drizzle-orm` non si trova.
    const drizzleUrl = import.meta.resolve("drizzle-orm/bun-sqlite");

    const script = `
import { Database } from "bun:sqlite";
import { drizzle } from ${JSON.stringify(drizzleUrl)};
import { insertChatMessageWithSeq } from ${JSON.stringify(pathToFileURL(repoPath).href)};
import * as schema from ${JSON.stringify(pathToFileURL(schemaPath).href)};

const [dbPath, id] = process.argv.slice(2);
const sqlite = new Database(dbPath, { create: false });
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec("PRAGMA busy_timeout = 10000;");
const db = drizzle(sqlite, { schema });
const row = insertChatMessageWithSeq(db, {
  id,
  chatId: "c1",
  turnId: "t-1",
  role: "user",
  content: id,
  createdAt: new Date(1_765_400_000_000),
});
sqlite.close(false);
console.log(JSON.stringify({ id, seq: row.seq }));
`;
    const scriptPath = path.join(tdb.tempDir, "concurrent-seq.ts");
    fs.writeFileSync(scriptPath, script);

    // Due processi avviati insieme: se l'allocazione non fosse atomica (MAX(seq)+1) o non
    // fosse in transazione IMMEDIATE, l'indice unico spaccherebbe uno dei due.
    const runs = ["w-1", "w-2"].map((id) =>
      Bun.spawn([process.execPath, scriptPath, tdb.dbPath, id], {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, NODE_ENV: "test" },
      }),
    );
    const results = await Promise.all(
      runs.map(async (proc) => {
        const [stdout, stderr, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
        return JSON.parse(stdout.trim().split("\n").pop()!) as {
          id: string;
          seq: number;
        };
      }),
    );

    expect(results.map((r) => r.seq).sort()).toEqual([1, 2]);
    expect(
      tdb.db
        .select({ seq: chatMessages.seq })
        .from(chatMessages)
        .all()
        .map((r) => r.seq)
        .sort(),
    ).toEqual([1, 2]);
  }, 20_000);
});

describe("fetchMessagesPage: cursore su seq", () => {
  test("pagina all'indietro senza salti né duplicati, cursore numerico", () => {
    const tdb = setupChat();
    for (let i = 1; i <= 5; i += 1) insertUser(tdb, `m-${i}`);

    const page1 = fetchMessagesPage(tdb.db, "c1", { kind: "none" }, 2);
    expect(seqsOf(page1.rows)).toEqual([4, 5]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe("4");

    const parsed = parseMessageCursor(page1.nextCursor!);
    expect(parsed.ok).toBe(true);
    const page2 = fetchMessagesPage(
      tdb.db,
      "c1",
      parsed.ok ? parsed.cursor : { kind: "none" },
      2,
    );
    expect(seqsOf(page2.rows)).toEqual([2, 3]);
    expect(page2.nextCursor).toBe("2");

    const page3 = fetchMessagesPage(tdb.db, "c1", { kind: "seq", beforeSeq: 2 }, 2);
    expect(seqsOf(page3.rows)).toEqual([1]);
    expect(page3.hasMore).toBe(false);
    expect(page3.nextCursor).toBeNull();
  });

  test("paginazione durante un turno attivo: la chiusura del turno non salta e non duplica", () => {
    const tdb = setupChat();
    for (let i = 1; i <= 4; i += 1) {
      insertChatMessageWithSeq(tdb.db, {
        id: `m-${i}`,
        chatId: "c1",
        turnId: `t-${Math.ceil(i / 2)}`,
        role: i % 2 === 1 ? "user" : "assistant",
        content: `msg ${i}`,
      });
    }

    // Turno 3: la bolla dell'assistente esiste già (FK di `deliver_file`) ma senza `seq`.
    insertUser(tdb, "m-5");
    const assistantMessageId = "m-6";
    tdb.db
      .insert(chatMessages)
      .values({
        id: assistantMessageId,
        chatId: "c1",
        turnId: "t-3",
        role: "assistant",
        content: "",
        createdAt: new Date(),
      })
      .run();

    // Il client carica la prima pagina: la bolla senza seq sta in coda, dove il client
    // mostra lo streaming.
    const page1 = fetchMessagesPage(tdb.db, "c1", { kind: "none" }, 2);
    // La bolla senza `seq` non è una riga di cronologia: non ha una posizione, quindi non
    // entra nella pagina (il client la conosce da `turn_end`, che porta il `seq`).
    expect(seqsOf(page1.rows)).toEqual([4, 5]);
    expect(page1.nextCursor).toBe("4");

    // Il turno finisce mentre l'utente sta per paginare indietro.
    const finalized = finalizeChatMessageWithSeq(tdb.db, {
      chatId: "c1",
      messageId: assistantMessageId,
      content: "risposta live",
    });
    expect(finalized.seq).toBe(6);

    // La pagina vecchia non contiene la risposta del turno appena chiuso (seq 6 > 4).
    const page2 = fetchMessagesPage(tdb.db, "c1", { kind: "seq", beforeSeq: 4 }, 2);
    expect(seqsOf(page2.rows)).toEqual([2, 3]);
    const page3 = fetchMessagesPage(tdb.db, "c1", { kind: "seq", beforeSeq: 2 }, 2);
    expect(seqsOf(page3.rows)).toEqual([1]);

    // La bolla in attesa non compare in nessuna pagina: né come salto né come duplicato.
    const seen = [...page1.rows, ...page2.rows, ...page3.rows].map((r) => r.id);
    expect(seen).not.toContain(assistantMessageId);
    expect(new Set(seen).size).toBe(seen.length);

    // Rifetch della prima pagina: la risposta è ultima e compare una volta sola.
    const page1Again = fetchMessagesPage(tdb.db, "c1", { kind: "none" }, 10);
    expect(seqsOf(page1Again.rows)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(page1Again.rows.at(-1)!.id).toBe(assistantMessageId);
  });

  test("finalize assegna il seq dopo un eventuale steer: la risposta resta ultima", () => {
    const tdb = setupChat();
    insertUser(tdb, "u-1");
    const assistantMessageId = "a-1";
    tdb.db
      .insert(chatMessages)
      .values({
        id: assistantMessageId,
        chatId: "c1",
        turnId: "t-1",
        role: "assistant",
        content: "",
        createdAt: new Date(),
      })
      .run();

    // Steer mentre il turno gira: il messaggio utente entra subito in cronologia.
    expect(insertUser(tdb, "u-2").seq).toBe(2);

    expect(
      finalizeChatMessageWithSeq(tdb.db, {
        chatId: "c1",
        messageId: assistantMessageId,
        content: "risposta che tiene conto anche dello steer",
      }).seq,
    ).toBe(3);

    expect(
      fetchMessagesPage(tdb.db, "c1", { kind: "none" }, 10).rows.map((r) => r.id),
    ).toEqual(["u-1", "u-2", assistantMessageId]);
  });

  test("cursore legacy con àncora numerata: si traduce nel `seq`, senza salti né duplicati", () => {
    const tdb = setupChat();
    // Cinque messaggi nello **stesso** millisecondo: con il solo ordine storico
    // `(createdAt, id)` la pagina dipenderebbe dagli UUID casuali (era il test flaky).
    const sameMs = new Date(1_765_500_000_000);
    const ids = ["z-1", "a-2", "m-3", "b-4", "y-5"];
    ids.forEach((id, index) => {
      insertChatMessageWithSeq(tdb.db, {
        id,
        chatId: "c1",
        turnId: "t-1",
        role: index % 2 === 0 ? "user" : "assistant",
        content: id,
        createdAt: sameMs,
      });
    });

    // Un client vecchio ha in mano `<iso>|<id>` dell'ultimo messaggio che conosce.
    let cursor: ParsedCursor = {
      kind: "legacy",
      beforeDate: sameMs,
      beforeId: "y-5",
    };
    const collected: Array<number | null> = [];
    for (let page = 0; page < 3; page += 1) {
      const result = fetchMessagesPage(tdb.db, "c1", cursor, 2);
      collected.unshift(...seqsOf(result.rows));
      if (!result.nextCursor) break;
      // L'àncora esiste ed è numerata: il cursore in uscita è già numerico.
      expect(Number.isInteger(Number(result.nextCursor))).toBe(true);
      const parsed = parseMessageCursor(result.nextCursor);
      cursor = parsed.ok ? parsed.cursor : { kind: "none" };
    }

    expect(collected).toEqual([1, 2, 3, 4]);
  });

  test("cursore legacy senza àncora: l'ordine resta deterministico (tiebreak su `seq`)", () => {
    const tdb = setupChat();
    const sameMs = new Date(1_765_500_000_000);
    // `id` in ordine inverso rispetto alla cronologia: senza il tiebreak su `seq` la
    // pagina tornerebbe `[2, 1]` e il test sarebbe flaky per costruzione.
    insertUser(tdb, "z-user", "c1", sameMs);
    insertChatMessageWithSeq(tdb.db, {
      id: "a-assistant",
      chatId: "c1",
      turnId: "t-1",
      role: "assistant",
      content: "risposta",
      createdAt: sameMs,
    });

    const page = fetchMessagesPage(
      tdb.db,
      "c1",
      {
        kind: "legacy",
        beforeDate: new Date(2_000_000_000_000),
        beforeId: "sparito",
      },
      10,
    );
    expect(page.rows.map((row) => row.seq)).toEqual([1, 2]);
    expect(page.rows.map((row) => row.role)).toEqual(["user", "assistant"]);
  });

  test("cursore legacy `<iso>|<id>`: righe senza seq continuano a paginare", () => {
    const tdb = setupChat();
    // Righe storiche inserite a mano (nessun `seq`): è lo scenario di un DB vecchio o di
    // un client che ha ancora in mano il cursore precedente al deploy. Il cursore legacy
    // è l'unico percorso che le restituisce, ed è per questo che resta in piedi.
    const t1 = new Date(1_700_000_000_000);
    const tSame = new Date(1_700_000_001_000);
    tdb.db
      .insert(chatMessages)
      .values([
        { id: "l-1", chatId: "c1", turnId: "t-1", role: "user", content: "uno", createdAt: t1 },
        { id: "l-2", chatId: "c1", turnId: "t-1", role: "assistant", content: "due", createdAt: tSame },
        { id: "l-3", chatId: "c1", turnId: "t-2", role: "user", content: "tre", createdAt: tSame },
      ])
      .run();

    const page1 = fetchMessagesPage(
      tdb.db,
      "c1",
      { kind: "legacy", beforeDate: new Date(2_000_000_000_000), beforeId: null },
      2,
    );
    expect(page1.rows.map((r) => r.id)).toEqual(["l-2", "l-3"]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe(`${tSame.toISOString()}|l-2`);

    const parsed = parseMessageCursor(page1.nextCursor!);
    expect(parsed.ok).toBe(true);
    const page2 = fetchMessagesPage(
      tdb.db,
      "c1",
      parsed.ok ? parsed.cursor : { kind: "none" },
      2,
    );
    expect(page2.rows.map((r) => r.id)).toEqual(["l-1"]);
    expect(page2.hasMore).toBe(false);
  });

  test("parseMessageCursor accetta seq nudo, seq: e rifiuta il resto", () => {
    expect(parseMessageCursor("42")).toEqual({
      ok: true,
      cursor: { kind: "seq", beforeSeq: 42 },
    });
    expect(parseMessageCursor("seq:7")).toEqual({
      ok: true,
      cursor: { kind: "seq", beforeSeq: 7 },
    });
    expect(parseMessageCursor(undefined)).toEqual({
      ok: true,
      cursor: { kind: "none" },
    });
    expect(parseMessageCursor("0").ok).toBe(false);
    expect(parseMessageCursor("non-una-data").ok).toBe(false);
    expect(parseMessageCursor("2026-12-11T10:00:00.000Z|").ok).toBe(false);
  });

  test("startDurableTurn rende la chat la più recente e imposta il titolo al primo messaggio", () => {
    const tdb = setupChat("c-title");
    const before = tdb.db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, "c-title"))
      .get()!;
    const now = new Date(before.updatedAt.getTime() + 5_000);

    const started = startDurableTurn(tdb.db, {
      turnId: "t-title",
      chatId: "c-title",
      userId: "u1",
      messageId: "m-title",
      content: "ciao",
      title: "ciao",
      now,
    });
    expect(started.ok).toBe(true);

    const after = tdb.db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, "c-title"))
      .get()!;
    expect(after.title).toBe("ciao");
    expect(after.updatedAt.getTime()).toBe(now.getTime());
  });
});
