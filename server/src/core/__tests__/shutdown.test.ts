/**
 * Spegnimento (ticket `156`, metà «processi»): cosa resta vivo quando il server riceve
 * `SIGTERM`.
 *
 * Tre cose che devono essere vere, e che una riga di log non dimostra:
 *
 * 1. un turno attivo si chiude `failed`/`PROCESS_RESTART` **prima** che il DB si chiuda,
 *    così la chat non resta occupata e il riavvio non deve recuperare niente;
 * 2. i processi che quel turno aveva avviato sono morti quando `core.shutdown()` ritorna;
 * 3. tutto questo sta **entro 5 secondi** (`SHUTDOWN_DEADLINE_MS`), non «di solito».
 */
import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { isProcessAlive } from "@fuegolab/shared/process";
import { createCore, SHUTDOWN_DEADLINE_MS, type Core } from "../core";
import { chatSessions, chatTurns } from "../db/schema";
import { parseEnv, type Env } from "../env";
import { FakeAgentSession } from "../pi/fakeSession";
import type { PiProviderSession } from "../providers/pi/adapter";
import type { BackendAgentDefinition } from "../registry/types";
import { createTempTestDb, type TempTestDb } from "../testing/db";
import {
  PROCESS_SHUTDOWN_MESSAGE,
  closeRunningTurnsForShutdown,
  startDurableTurn,
} from "../chat/turns";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const APP_ID = "shutdown-app";
const AGENT_ID = "worker";

const agent: BackendAgentDefinition & { toolNames?: string[] } = {
  id: AGENT_ID,
  name: "Worker",
  systemPrompt: "Test",
  createTools: () => [],
};

function makeEnv(dataDir: string, dbPath: string): Env {
  const parsed = parseEnv({
    PORT: "3000",
    DATA_DIR: dataDir,
    DB_PATH: dbPath,
    PUBLIC_DIR: path.join(dataDir, "public"),
    PUID: "1000",
    PGID: "1000",
    BETTER_AUTH_URL: "http://127.0.0.1:3000",
    TRUSTED_ORIGINS: "http://127.0.0.1:3000",
    BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
    SIGNUP_MODE: "open",
    LLM_PROVIDER: "opencode-go",
    LLM_MODEL: "deepseek-v4.1-flash",
    OPENCODE_API_KEY: "test-key",
  });
  if (!parsed.ok) throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
  return parsed.value;
}

/** Un core vero, con una sessione finta: qui si prova lo spegnimento, non il modello. */
function makeCore(tdb: TempTestDb): Core {
  const core = createCore({
    env: makeEnv(tdb.dataDir, tdb.dbPath),
    plugins: [],
    sandboxConfig: null,
    installAsDefault: false,
    sessionFactory: async ({ allowedToolNames }) =>
      new FakeAgentSession({ activeToolNames: allowedToolNames }),
  });
  return core;
}

/** Un processo che vive cinque minuti: se lo spegnimento è giusto, non arriva a scadenza. */
function longLived(): { command: string; args: string[] } {
  return { command: process.execPath, args: ["-e", "setTimeout(() => {}, 300000)"] };
}

describe("spegnimento: i turni attivi e i loro processi", () => {
  test("un turno attivo si chiude PROCESS_RESTART, i suoi processi muoiono, e tutto sta in 5 s", async () => {
    const tdb = track(createTempTestDb({ fileBacked: true }));
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);

    // Il core nasce **prima** del turno: se nascesse dopo, il recovery all'avvio
    // troverebbe la riga `running` e la chiuderebbe lui (giusto, ma è un altro test).
    const core = makeCore(tdb);

    tdb.db
      .insert(chatSessions)
      .values({
        id: "c-1",
        userId: "u1",
        appId: APP_ID,
        agentId: AGENT_ID,
        title: "T",
        piSessionPath: "u1/shutdown/worker/c-1",
        archived: false,
        lastSeq: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    startDurableTurn(tdb.db, {
      turnId: "t-1",
      chatId: "c-1",
      userId: "u1",
      messageId: "m-1",
      content: "fai un lavoro lungo",
    });

    const opened = await core.sessionHost.openSession({
      userId: "u1",
      appId: APP_ID,
      agent,
      chatId: "c-2",
      turnRuntime: { turnId: "t-1", emitHitlProposed: () => {} },
    });

    // Il turno avvia un processo lungo, come farebbe un `bash` dell'agente.
    const sleep = longLived();
    const child = (opened.session as PiProviderSession).processes.start(
      sleep.command,
      sleep.args,
    );
    expect(isProcessAlive(child.pid)).toBe(true);

    const startedAt = Date.now();
    const report = await core.shutdown();
    const elapsedMs = Date.now() - startedAt;

    // 1. Il processo del turno non c'è più.
    expect(isProcessAlive(child.pid)).toBe(false);
    expect(report.processes.remaining).toBe(0);
    expect(report.processes.closed + report.processes.killed).toBeGreaterThanOrEqual(1);

    // 2. Il turno durevole è chiuso come un'interruzione da riavvio.
    expect(report.interruptedTurns).toBe(1);

    // 3. Il budget dello spegnimento regge.
    expect(elapsedMs).toBeLessThan(SHUTDOWN_DEADLINE_MS);

    // Il DB è chiuso: si riapre il file per leggere l'esito, come farebbe il processo dopo.
    const after = new Database(tdb.dbPath, { readonly: true });
    try {
      const turn = after
        .query("SELECT status, error_code FROM chat_turns WHERE id = ?")
        .get("t-1") as { status: string; error_code: string | null } | null;
      expect(turn).toEqual({ status: "failed", error_code: "PROCESS_RESTART" });

      const assistant = after
        .query(
          "SELECT content FROM chat_messages WHERE chat_id = ? AND role = 'assistant'",
        )
        .all("c-1") as Array<{ content: string }>;
      expect(assistant.map((row) => row.content)).toContain(PROCESS_SHUTDOWN_MESSAGE);
    } finally {
      after.close();
    }
  });

  test("chiamare due volte lo shutdown non fa un secondo giro (idempotente)", async () => {
    const tdb = track(createTempTestDb());
    const core = makeCore(tdb);

    const first = await core.shutdown();
    const second = await core.shutdown();

    expect(second).toEqual({
      interruptedTurns: 0,
      processes: { closed: 0, killed: 0, remaining: 0, ms: 0 },
      ms: 0,
    });
    expect(first.interruptedTurns).toBe(0);
  });

  test("i turni chiusi dallo spegnimento sono `interrupted`, non `failed`", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    tdb.db
      .insert(chatSessions)
      .values({
        id: "c-9",
        userId: "u1",
        appId: APP_ID,
        agentId: AGENT_ID,
        title: "T",
        piSessionPath: "u1/shutdown/worker/c-9",
        archived: false,
        lastSeq: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    startDurableTurn(tdb.db, {
      turnId: "t-9",
      chatId: "c-9",
      userId: "u1",
      messageId: "m-9",
      content: "ciao",
    });

    const closed = closeRunningTurnsForShutdown(tdb.db);

    expect(closed).toHaveLength(1);
    const row = tdb.db.select().from(chatTurns).where(eq(chatTurns.id, "t-9")).get();
    expect(row?.status).toBe("failed");
    // `PROCESS_RESTART` è ciò che il report conta come `interrupted`: un deploy non è un
    // errore del modello (ticket 156, metà «misura»).
    expect(row?.errorCode).toBe("PROCESS_RESTART");
    // Idempotente: la seconda chiamata non trova più niente da chiudere.
    expect(closeRunningTurnsForShutdown(tdb.db)).toHaveLength(0);
  });
});
