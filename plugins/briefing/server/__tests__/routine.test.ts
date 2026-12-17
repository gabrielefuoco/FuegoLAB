/**
 * La routine delle 06:00 del Briefing (ticket 186).
 *
 * Cosa deve restare vero:
 *
 * - il plugin **dichiara** la sua routine (`defaultRoutine`): `curator`, `0 6 * * *`,
 *   `Europe/Rome`, istruzione «Scrivi il briefing di oggi» — gli stessi parametri del
 *   catalogo server-side delle istanze di default (`instances/defaults.ts`);
 * - alla nascita dell'istanza Briefing (di default o creata a mano) la routine nasce da
 *   sola, con l'id deterministico, e l'ensure non la duplica;
 * - il tick delle 06:00 fa girare il **fetch** (passo deterministico, `beforeRun`) e poi
 *   accoda il turno del Curatore: il fetch è una strada sola (il tool `briefing_get_items`
 *   legge soltanto);
 * - il turno produce l'artefatto `briefings/AAAA-MM-GG.md`, anche a giornata vuota («Niente
 *   di rilevante oggi»); un secondo giro — o un «fammi il briefing di oggi» in chat — scrive
 *   lo stesso path: un artefatto, aggiornato, non duplicato.
 */
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { saveArtifact } from "@core/artifacts/store";
import { enqueueChatMessage } from "@core/chat/queue";
import { drainChatQueue } from "@core/chat/queueDrain";
import { artifacts, chatQueue, chatSessions, routineRuns, routines } from "@core/db/schema";
import { errorHandler } from "@core/http/errors";
import { defaultInstanceForApp } from "@core/instances/defaults";
import { createInstanceRoutes } from "@core/instances/routes";
import { ensureDefaultInstance } from "@core/instances/store";
import type { ProviderHost } from "@core/providers/types";
import { defaultRoutineId } from "@core/routines/defaults";
import {
  runRoutineNow,
  syncRuns,
  tickRoutines,
  type RoutineSchedulerDeps,
} from "@core/routines/scheduler";
import { makeFakeSessionUser } from "@core/testing/fakeApp";
import { BRIEFING_DEFAULT_ROUTINE, createBriefingBackendApp, type FetchLike } from "../index";
import { createBriefingService } from "../briefingService";
import { CURATOR_SYSTEM_PROMPT } from "../prompt";
import { briefingItems } from "../schema";
import { briefingSkillFiles } from "../skill";
import { createBriefingHarness, type BriefingHarness } from "./harness";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function harness(): BriefingHarness {
  const h = createBriefingHarness();
  cleanups.push(h.tdb.cleanup);
  return h;
}

function tmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Il tick delle 06:00 a Roma del 16 dicembre 2026 (CET): 05:00Z. */
const TICK_NOW = new Date("2026-12-16T05:00:00.000Z");
const BRIEFING_PATH = "briefings/2026-12-16.md";
const RSS_URL = "https://fixtures.test/routine.xml";

const ROUTINE_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Blog di prova</title>
    <link>https://example.com/</link>
    <description>Feed della routine</description>
    <item>
      <title>Notizia del giorno</title>
      <link>https://example.com/blog/notizia-del-giorno</link>
      <guid isPermaLink="false">routine-1</guid>
      <description>Il fatto importante della giornata.</description>
      <pubDate>Wed, 16 Dec 2026 04:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

const EMPTY_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Blog di prova</title>
    <link>https://example.com/</link>
    <description>Nessuna novità</description>
  </channel>
</rss>`;

function feedFetch(body: string, log?: string[]): FetchLike {
  return async (input) => {
    const url = String(input);
    log?.push(url);
    if (url !== RSS_URL) return new Response("not found", { status: 404 });
    return new Response(body, {
      status: 200,
      headers: { "content-type": "application/xml" },
    });
  };
}

interface TurnLog {
  /** Una voce per turno: `true` = l'artefatto è nato lì, `false` = aggiornato. */
  artifactCreated: boolean[];
  prompts: string[];
}

/**
 * Il turno **finto** del Curatore: legge gli item (come farebbe `briefing_get_items`),
 * scrive `briefings/2026-12-16.md` nel workspace e lo registra con `saveArtifact`.
 * Giornata vuota → il file esiste lo stesso e dice «Niente di rilevante oggi».
 */
function fakeHost(params: {
  h: BriefingHarness;
  instanceId: string;
  workspaceDir: string;
  log: TurnLog;
}): ProviderHost {
  return {
    getActiveTurnCount: () => 0,
    maxConcurrentTurns: 4,
    async openSession() {
      return {
        session: {
          assistantText: () => "Briefing scritto.",
          contextTokens: () => null,
        },
        turnRef: { current: { turnId: "", emitHitlProposed: () => {} } },
        measure: { finish: () => {} },
        release: () => {},
      };
    },
    async runTurn(_session: unknown, prompt: string) {
      params.log.prompts.push(prompt);
      const items = params.h.db
        .select()
        .from(briefingItems)
        .all()
        .filter((row) => row.instanceId === params.instanceId);

      const body =
        items.length > 0
          ? `# Briefing — 16 dicembre 2026\n\n## 🔥 In evidenza\n\n${items
              .map((item) => `- **${item.title}** — ${item.summary ?? ""}`)
              .join("\n")}\n`
          : "# Briefing — 16 dicembre 2026\n\nNiente di rilevante oggi.\n";

      const target = path.join(params.workspaceDir, ...BRIEFING_PATH.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, body, "utf8");

      const saved = saveArtifact(params.h.db, {
        instanceId: params.instanceId,
        appId: "briefing",
        path: BRIEFING_PATH,
        kind: "md",
        title: "Briefing — 16 dicembre 2026",
        createdByKind: "agent",
        createdBy: "curator",
        now: () => TICK_NOW,
      });
      params.log.artifactCreated.push(saved.created);

      return { aborted: false, timedOut: false };
    },
  } as unknown as ProviderHost;
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error("waitFor: condizione non raggiunta entro il timeout");
}

/** Istanza Briefing di default dell'utente `user-a`, con la sua routine. */
function seedBriefingInstance(h: BriefingHarness): string {
  const instance = ensureDefaultInstance(h.db, {
    userId: "user-a",
    appId: "briefing",
    now: new Date("2026-12-15T10:00:00.000Z"),
  })!;
  return instance.id;
}

function schedulerDeps(
  h: BriefingHarness,
  app: ReturnType<typeof createBriefingBackendApp>,
  sessionHost: ProviderHost,
): RoutineSchedulerDeps {
  return {
    db: h.db,
    sessionHost,
    getApp: (id) => (id === "briefing" ? app : undefined),
    dataDir: h.tdb.dataDir,
    now: () => TICK_NOW,
  };
}

describe("ticket 186 — la routine delle 06:00 dichiarata dal plugin", () => {
  test("i parametri: curator, 0 6 * * *, Europe/Rome, «Scrivi il briefing di oggi»", () => {
    expect(BRIEFING_DEFAULT_ROUTINE).toEqual({
      agentId: "curator",
      name: "Briefing delle 06:00",
      instruction: "Scrivi il briefing di oggi",
      triggerKind: "schedule",
      cron: "0 6 * * *",
      timezone: "Europe/Rome",
    });
    // La copia server-side (per l'ensure senza registro) non diverge dal contratto del plugin.
    expect(defaultInstanceForApp("briefing")?.routine).toEqual(BRIEFING_DEFAULT_ROUTINE);
  });

  test("il contratto è passato da defineBackendApp: il plugin vivo porta la sua routine", () => {
    const h = harness();
    const app = createBriefingBackendApp({ db: h.db });
    expect(app.defaultRoutine).toMatchObject(BRIEFING_DEFAULT_ROUTINE);
    expect(typeof app.defaultRoutine?.beforeRun).toBe("function");
  });

  test("la routine nasce con l'istanza di default, una sola volta", () => {
    const h = harness();
    const instanceId = seedBriefingInstance(h);
    expect(instanceId).toBe("inst-briefing-user-a");

    const rows = h.db.select().from(routines).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: defaultRoutineId(instanceId),
      instanceId,
      userId: "user-a",
      appId: "briefing",
      agentId: "curator",
      instruction: "Scrivi il briefing di oggi",
      triggerKind: "schedule",
      cron: "0 6 * * *",
      timezone: "Europe/Rome",
    });
    // Prossima occorrenza: 06:00 a Roma del 16 dicembre = 05:00Z.
    expect(rows[0]?.nextRunAt?.toISOString()).toBe(TICK_NOW.toISOString());

    // Un secondo ensure (a ogni uso dell'istanza) non duplica.
    ensureDefaultInstance(h.db, {
      userId: "user-a",
      appId: "briefing",
      now: new Date("2026-12-15T10:00:00.000Z"),
    });
    expect(h.db.select().from(routines).all()).toHaveLength(1);
  });

  test("anche un'istanza creata a mano ha la sua routine (POST /api/v1/instances)", async () => {
    const h = harness();
    const app = createBriefingBackendApp({ db: h.db });

    const api = new Hono<AppEnv>();
    api.onError(errorHandler);
    api.use("/api/*", async (c, next) => {
      c.set("user", makeFakeSessionUser("user-a"));
      await next();
    });
    api.route(
      "/api",
      createInstanceRoutes({
        db: h.db,
        getApp: (appId) =>
          appId === "briefing"
            ? (app as unknown as { agents: Record<string, unknown> })
            : undefined,
        now: () => new Date("2026-12-15T10:00:00.000Z"),
      }),
    );

    const res = await api.request("/api/v1/instances", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appId: "briefing", name: "Briefing di lavoro" }),
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: string };

    const rows = h.db
      .select()
      .from(routines)
      .where(eq(routines.instanceId, created.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: defaultRoutineId(created.id),
      agentId: "curator",
      cron: "0 6 * * *",
      timezone: "Europe/Rome",
      instruction: "Scrivi il briefing di oggi",
    });
  });
});

describe("ticket 186 — il tick delle 06:00: fetch, poi il turno del Curatore", () => {
  test("il fetch gira prima del messaggio, il turno accoda l'istruzione e l'artefatto esiste", async () => {
    const h = harness();
    const instanceId = seedBriefingInstance(h);
    const workspaceDir = tmpDir("briefing-routine-ws-");
    const fetches: string[] = [];
    const log: TurnLog = { artifactCreated: [], prompts: [] };

    const app = createBriefingBackendApp({
      db: h.db,
      fetchImpl: feedFetch(ROUTINE_FEED, fetches),
      now: () => TICK_NOW,
    });
    // La fonte dell'istanza (una sola, attiva).
    createBriefingService({ db: h.db, now: () => TICK_NOW }).createSource(instanceId, {
      name: "Blog di prova",
      url: RSS_URL,
      kind: "rss",
      tier: "important",
    });

    const sessionHost = fakeHost({ h, instanceId, workspaceDir, log });
    const deps = schedulerDeps(h, app, sessionHost);

    const tick = await tickRoutines(deps);
    expect(tick.enqueued).toBe(1);

    // 1. Il fetch è girato **prima** del messaggio: l'item nuovo è già in tabella.
    expect(fetches).toEqual([RSS_URL]);
    const items = h.db.select().from(briefingItems).all();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ instanceId, title: "Notizia del giorno" });

    // 2. Il run è un turno in coda nella chat del Curatore dell'istanza.
    const runs = h.db.select().from(routineRuns).all();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      routineId: defaultRoutineId(instanceId),
      source: "schedule",
    });
    const queued = h.db.select().from(chatQueue).all();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.text).toBe("Scrivi il briefing di oggi");
    const chat = h.db.select().from(chatSessions).get()!;
    expect(chat).toMatchObject({ instanceId, appId: "briefing", agentId: "curator" });

    // 3. Il turno finisce e l'artefatto del giorno esiste, con il contenuto del giorno.
    await waitFor(() => {
      syncRuns(deps);
      return (
        h.db.select().from(routineRuns).where(eq(routineRuns.id, runs[0]!.id)).get()
          ?.status === "completed"
      );
    });
    expect(log.artifactCreated).toEqual([true]);
    expect(log.prompts[0]).toBe("Scrivi il briefing di oggi");

    const saved = h.db.select().from(artifacts).all();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      instanceId,
      appId: "briefing",
      path: BRIEFING_PATH,
      kind: "md",
      title: "Briefing — 16 dicembre 2026",
    });
    const written = fs.readFileSync(
      path.join(workspaceDir, ...BRIEFING_PATH.split("/")),
      "utf8",
    );
    expect(written).toContain("Notizia del giorno");

    // 4. Il cron è avanzato a domani alle 06:00 (17 dicembre, 05:00Z).
    const routine = h.db
      .select()
      .from(routines)
      .where(eq(routines.id, defaultRoutineId(instanceId)))
      .get()!;
    expect(routine.nextRunAt?.toISOString()).toBe("2026-12-17T05:00:00.000Z");
  });

  test("giornata vuota: l'artefatto esiste lo stesso e dice «Niente di rilevante oggi»", async () => {
    const h = harness();
    const instanceId = seedBriefingInstance(h);
    const workspaceDir = tmpDir("briefing-routine-ws-");
    const log: TurnLog = { artifactCreated: [], prompts: [] };

    const app = createBriefingBackendApp({
      db: h.db,
      fetchImpl: feedFetch(EMPTY_FEED),
      now: () => TICK_NOW,
    });
    createBriefingService({ db: h.db, now: () => TICK_NOW }).createSource(instanceId, {
      name: "Blog di prova",
      url: RSS_URL,
      kind: "rss",
    });

    const deps = schedulerDeps(h, app, fakeHost({ h, instanceId, workspaceDir, log }));
    const tick = await tickRoutines(deps);
    expect(tick.enqueued).toBe(1);
    expect(h.db.select().from(briefingItems).all()).toHaveLength(0);

    await waitFor(() => {
      syncRuns(deps);
      return h.db.select().from(routineRuns).all()[0]?.status === "completed";
    });

    expect(h.db.select().from(artifacts).all()).toHaveLength(1);
    const written = fs.readFileSync(
      path.join(workspaceDir, ...BRIEFING_PATH.split("/")),
      "utf8",
    );
    expect(written).toContain("Niente di rilevante oggi");

    // E la regola è scritta dove il Curatore la legge davvero: prompt + skill.
    expect(CURATOR_SYSTEM_PROMPT).toContain("Niente di rilevante oggi");
    expect(briefingSkillFiles()["SKILL.md"]).toContain("Niente di rilevante oggi");
  });

  test("un secondo giro nello stesso giorno aggiorna lo stesso artefatto (nessun duplicato)", async () => {
    const h = harness();
    const instanceId = seedBriefingInstance(h);
    const workspaceDir = tmpDir("briefing-routine-ws-");
    const log: TurnLog = { artifactCreated: [], prompts: [] };

    const app = createBriefingBackendApp({
      db: h.db,
      fetchImpl: feedFetch(ROUTINE_FEED),
      now: () => TICK_NOW,
    });
    createBriefingService({ db: h.db, now: () => TICK_NOW }).createSource(instanceId, {
      name: "Blog di prova",
      url: RSS_URL,
      kind: "rss",
    });

    const sessionHost = fakeHost({ h, instanceId, workspaceDir, log });
    const deps = schedulerDeps(h, app, sessionHost);

    // Primo giro: il tick delle 06:00.
    await tickRoutines(deps);
    await waitFor(() => {
      syncRuns(deps);
      return h.db.select().from(routineRuns).all()[0]?.status === "completed";
    });

    // «Fammi il briefing di oggi» a mano in chat: stesso agente, stesso giorno, stesso path.
    const chat = h.db.select().from(chatSessions).get()!;
    const enqueued = enqueueChatMessage(h.db, {
      chatId: chat.id,
      userId: "user-a",
      text: "fammi il briefing di oggi",
      now: TICK_NOW,
    });
    expect(enqueued.ok).toBe(true);
    await drainChatQueue(
      {
        db: h.db,
        sessionHost,
        getApp: (id) => (id === "briefing" ? app : undefined),
        dataDir: h.tdb.dataDir,
        now: () => TICK_NOW,
      },
      chat.id,
    );
    await waitFor(() => log.artifactCreated.length >= 2);

    // Anche un «esegui adesso» della routine resta idempotente sul path.
    const routine = h.db
      .select()
      .from(routines)
      .where(eq(routines.id, defaultRoutineId(instanceId)))
      .get()!;
    const manual = await runRoutineNow(deps, { routine });
    expect(manual.ok).toBe(true);
    await waitFor(() => {
      syncRuns(deps);
      const all = h.db.select().from(routineRuns).all();
      return all.length === 2 && all.every((run) => run.status === "completed");
    });

    const saved = h.db.select().from(artifacts).all();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.path).toBe(BRIEFING_PATH);
    // Solo il primo salvataggio crea; gli altri aggiornano in silenzio.
    expect(log.artifactCreated[0]).toBe(true);
    expect(log.artifactCreated.slice(1).every((created) => created === false)).toBe(true);
    expect(log.prompts.slice(1)).toContain("fammi il briefing di oggi");
  });
});
