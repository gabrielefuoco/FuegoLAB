/**
 * La presenza del Core (ticket 190). Cosa deve restare vero:
 *
 * - **l'ultimo battito vince**, per utente, e la presenza **scade da sola** dopo il TTL
 *   (nessun timer: si legge e si butta via);
 * - la soppressione di `notify()` confronta il **bersaglio giusto**: stessa chat per
 *   menzione/HITL, stesso artefatto per l'artefatto, stessa istanza per i membri — mai
 *   «stessa app» per un link che punta all'app;
 * - `POST /api/presence` è **protetta** e aggiorna solo il battito di chi la chiama;
 * - il Core monta la rotta e collega il controllo (`setPresenceCheck`) una volta sola.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { NotificationLink } from "@fuegolab/shared/notifications";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { createCore, type Core } from "../../core";
import { notifications } from "../../db/schema";
import { parseEnv, type Env } from "../../env";
import { getPresenceCheck, notify, setPresenceCheck } from "../../notifications/notify";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "../../testing/fakeApp";
import { createPresenceRoutes } from "../routes";
import {
  PRESENCE_TTL_MS,
  PresenceStore,
  beatCoversTarget,
  type PresenceBeat,
} from "../store";

const cleanups: Array<() => void> = [];

afterEach(() => {
  // La presenza è stato di modulo (la legge `notify()`): ogni test la riporta al default.
  setPresenceCheck(null);
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const INST_A = "inst-libri-a";
const INST_A2 = "inst-libri-a2";

// ── lo store, da solo ────────────────────────────────────────────────────────

describe("PresenceStore", () => {
  function clocked(start = new Date(2026, 11, 16, 10, 0, 0)) {
    const clock = { now: start };
    const presence = new PresenceStore({ now: () => clock.now });
    return {
      presence,
      advance: (ms: number) => {
        clock.now = new Date(clock.now.getTime() + ms);
      },
      at: (date: Date) => {
        clock.now = date;
      },
    };
  }

  test("nessun battito = nessuno è presente (e la notifica nasce)", () => {
    const { presence } = clocked();
    expect(presence.get("user-a")).toBeNull();
    expect(
      presence.isPresent({
        recipientId: "user-a",
        instanceId: INST_A,
        link: { kind: "chat", appId: "books", chatId: "chat-1" },
      }),
    ).toBe(false);
  });

  test("l'ultimo battito vince: il secondo sostituisce il primo", () => {
    const { presence } = clocked();
    presence.beat("user-a", { appId: "books", chatId: "chat-1" });
    presence.beat("user-a", { appId: "books", instanceId: INST_A, chatId: "chat-2" });

    const entry = presence.get("user-a");
    expect(entry?.beat).toEqual({
      appId: "books",
      instanceId: INST_A,
      chatId: "chat-2",
    });
    // Una voce sola per utente.
    expect(presence.size()).toBe(1);
    expect(
      presence.isPresent({
        recipientId: "user-a",
        instanceId: INST_A,
        link: { kind: "chat", appId: "books", chatId: "chat-1" },
      }),
    ).toBe(false);
  });

  test("i campi vuoti non entrano nel battito", () => {
    const { presence } = clocked();
    presence.beat("user-a", {
      appId: "books",
      instanceId: "",
      chatId: "",
      artifactId: "",
    });
    expect(presence.get("user-a")?.beat).toEqual({ appId: "books" });
  });

  test("la presenza scade da sola dopo il TTL (e il battito scaduto si butta via)", () => {
    const { presence, advance } = clocked();
    presence.beat("user-a", { appId: "books", chatId: "chat-1" });
    const target = {
      recipientId: "user-a",
      instanceId: INST_A,
      link: { kind: "chat", appId: "books", chatId: "chat-1" } as const,
    };

    advance(PRESENCE_TTL_MS - 1);
    expect(presence.isPresent(target)).toBe(true);

    // Al TTL esatto la presenza non c'è più: un istante dopo l'ultimo momento valido.
    advance(1);
    expect(presence.get("user-a")).toBeNull();
    expect(presence.isPresent(target)).toBe(false);
    // La voce scaduta è stata rimossa mentre si leggeva.
    expect(presence.size()).toBe(0);

    // Un battito nuovo la riaccende.
    presence.beat("user-a", { appId: "books", chatId: "chat-1" });
    expect(presence.isPresent(target)).toBe(true);
  });

  test("due utenti non si mescolano", () => {
    const { presence } = clocked();
    presence.beat("user-a", { appId: "books", chatId: "chat-1" });
    expect(presence.get("user-b")).toBeNull();
    expect(
      presence.isPresent({
        recipientId: "user-b",
        instanceId: INST_A,
        link: { kind: "chat", appId: "books", chatId: "chat-1" },
      }),
    ).toBe(false);
  });
});

// ── la regola: il battito copre il bersaglio? ────────────────────────────────

describe("beatCoversTarget", () => {
  const beat = (overrides: Partial<PresenceBeat> = {}): PresenceBeat => ({
    appId: "books",
    instanceId: INST_A,
    chatId: "chat-1",
    artifactId: "art-1",
    ...overrides,
  });
  const target = (link: NotificationLink, instanceId = INST_A) => ({
    recipientId: "user-a",
    instanceId,
    link,
  });

  test("chat: stessa chat sì, un'altra chat no", () => {
    expect(
      beatCoversTarget(beat(), target({ kind: "chat", appId: "books", chatId: "chat-1" })),
    ).toBe(true);
    expect(
      beatCoversTarget(beat(), target({ kind: "chat", appId: "books", chatId: "chat-2" })),
    ).toBe(false);
  });

  test("artefatto: stesso artefatto sì, un altro no", () => {
    expect(
      beatCoversTarget(
        beat(),
        target({ kind: "artifact", appId: "books", artifactId: "art-1" }),
      ),
    ).toBe(true);
    expect(
      beatCoversTarget(
        beat(),
        target({ kind: "artifact", appId: "books", artifactId: "art-2" }),
      ),
    ).toBe(false);
  });

  test("istanza: stessa istanza sì, un'altra no — anche stando in una chat", () => {
    expect(beatCoversTarget(beat(), target({ kind: "instance", appId: "books" }))).toBe(
      true,
    );
    expect(
      beatCoversTarget(beat(), target({ kind: "instance", appId: "books" }, INST_A2)),
    ).toBe(false);
  });

  test("stessa app ma un altro bersaglio non basta, e la chat di un'altra app non conta", () => {
    // Battito sulla chat soltanto (nessun artefatto).
    const soloChat = beat({ artifactId: undefined });
    expect(
      beatCoversTarget(
        soloChat,
        target({ kind: "artifact", appId: "books", artifactId: "art-1" }),
      ),
    ).toBe(false);
    // Stesso id di chat ma un'altra app: non è la stessa chat.
    expect(
      beatCoversTarget(
        beat({ appId: "fitness" }),
        target({ kind: "chat", appId: "books", chatId: "chat-1" }),
      ),
    ).toBe(false);
  });

  test("link che punta all'app: non si sopprime mai", () => {
    expect(beatCoversTarget(beat(), target({ kind: "app", appId: "books" }))).toBe(false);
  });
});

// ── la rotta POST /api/presence ──────────────────────────────────────────────

interface Harness {
  presence: PresenceStore;
  clock: { now: Date };
  app: Hono<AppEnv>;
  post: (userId: string | null, body: unknown) => Promise<Response>;
}

function createHarness(ttlMs?: number): Harness {
  const clock = { now: new Date(2026, 11, 16, 10, 0, 0) };
  const presence = new PresenceStore({
    now: () => clock.now,
    ...(ttlMs === undefined ? {} : { ttlMs }),
  });
  const app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
  });
  app.route("/api", createPresenceRoutes({ presence }));

  return {
    presence,
    clock,
    app,
    post: async (userId, body) =>
      await app.request("/api/presence", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(userId ? { "x-test-user": userId } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
  };
}

describe("POST /api/presence", () => {
  test("senza sessione è un 401: la rotta è protetta", async () => {
    const h = createHarness();
    const res = await h.post(null, { appId: "books", chatId: "chat-1" });
    expect(res.status).toBe(401);
    expect(h.presence.size()).toBe(0);
  });

  test("registra il battito di chi chiama e risponde { ok, ttlMs }", async () => {
    const h = createHarness();
    const res = await h.post("user-a", {
      appId: "books",
      instanceId: INST_A,
      chatId: "chat-1",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ttlMs: PRESENCE_TTL_MS });
    expect(h.presence.get("user-a")?.beat).toEqual({
      appId: "books",
      instanceId: INST_A,
      chatId: "chat-1",
    });
    // Il battito di Alice non tocca Bob.
    expect(h.presence.get("user-b")).toBeNull();
  });

  test("il payload minimo è { appId }: i campi opzionali possono mancare o essere null", async () => {
    const h = createHarness();
    const res = await h.post("user-a", {
      appId: "books",
      instanceId: null,
      chatId: "",
    });
    expect(res.status).toBe(200);
    expect(h.presence.get("user-a")?.beat).toEqual({ appId: "books" });
  });

  test("corpo malformato → 400 VALIDATION, e nessun battito registrato", async () => {
    const h = createHarness();
    const invalid: unknown[] = [
      {},
      { appId: "" },
      { appId: "   " },
      { appId: 42 },
      { appId: "books", chatId: 7 },
      { appId: "books", artifactId: { id: "art-1" } },
      ["books"],
      "books",
      null,
    ];
    for (const body of invalid) {
      const res = await h.post("user-a", body);
      expect(res.status).toBe(400);
      const error = (await res.json()) as { code: string };
      expect(error.code).toBe("VALIDATION");
    }
    // JSON che non si legge.
    const res = await h.app.request("/api/presence", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: "{non-json",
    });
    expect(res.status).toBe(400);
    expect(h.presence.size()).toBe(0);
  });
});

// ── la regola collegata a notify() ───────────────────────────────────────────

function seedDb(): TempTestDb {
  const tdb = track(createTempTestDb());
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);
  const createdAt = new Date(2026, 11, 16, 9, 0, 0).getTime();
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INST_A}', 'books', 'La mia libreria', ${createdAt}),
      ('${INST_A2}', 'books', 'Prestiti', ${createdAt});
  `);
  return tdb;
}

describe("presenza + notify(): la soppressione", () => {
  const CHAT_1: NotificationLink = { kind: "chat", appId: "books", chatId: "chat-1" };
  const CHAT_2: NotificationLink = { kind: "chat", appId: "books", chatId: "chat-2" };

  function setup() {
    const tdb = seedDb();
    const clock = { now: new Date(2026, 11, 16, 10, 0, 0) };
    const presence = new PresenceStore({ now: () => clock.now });
    // Come fa il Core all'avvio: il controllo globale è la presenza in memoria.
    setPresenceCheck(presence.isPresent);
    const countRows = () =>
      tdb.db.select().from(notifications).all().length;
    const notifyMention = (link: NotificationLink, instanceId = INST_A) =>
      notify(
        tdb.db,
        {
          instanceId,
          recipientId: "user-a",
          type: "mention",
          title: "Marta ti ha menzionato in «Libri del mese»",
          link,
          actorId: "user-b",
        },
        { now: () => clock.now },
      );
    return { tdb, clock, presence, countRows, notifyMention };
  }

  test("battito sulla stessa chat → nessuna riga", () => {
    const s = setup();
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A, chatId: "chat-1" });
    expect(s.notifyMention(CHAT_1)).toBeNull();
    expect(s.countRows()).toBe(0);
  });

  test("battito su un'altra chat → la riga nasce", () => {
    const s = setup();
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A, chatId: "chat-1" });
    expect(s.notifyMention(CHAT_2)).not.toBeNull();
    expect(s.countRows()).toBe(1);
  });

  test("battito sulla sola istanza (o su un'altra) → la menzione in chat nasce", () => {
    const s = setup();
    // Presente nell'istanza ma non in quella chat: la menzione deve arrivare.
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A });
    expect(s.notifyMention(CHAT_1, INST_A)).not.toBeNull();
    expect(s.countRows()).toBe(1);

    // Presente in un'altra istanza: nemmeno lì.
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A2, chatId: "chat-2" });
    expect(s.notifyMention(CHAT_1, INST_A)).not.toBeNull();
    expect(s.countRows()).toBe(2);
  });

  test("battito scaduto (dopo il TTL) → la notifica riprende a nascere", () => {
    const s = setup();
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A, chatId: "chat-1" });
    // Ancora dentro il TTL: zittita.
    s.clock.now = new Date(s.clock.now.getTime() + PRESENCE_TTL_MS - 1);
    expect(s.notifyMention(CHAT_1)).toBeNull();
    expect(s.countRows()).toBe(0);

    // Passato il TTL senza nuovi battiti: la presenza è scaduta, la riga nasce.
    s.clock.now = new Date(s.clock.now.getTime() + 1);
    expect(s.notifyMention(CHAT_1)).not.toBeNull();
    expect(s.countRows()).toBe(1);
  });

  test("artefatto: presente su quell'artefatto → niente riga; su un altro → riga", () => {
    const s = setup();
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A, artifactId: "art-1" });
    const notifyArtifact = (artifactId: string) =>
      notify(
        s.tdb.db,
        {
          instanceId: INST_A,
          recipientId: "user-a",
          type: "artifact",
          title: "Nuovo artefatto: «Il briefing di oggi»",
          link: { kind: "artifact", appId: "books", artifactId },
        },
        { now: () => s.clock.now },
      );

    expect(notifyArtifact("art-1")).toBeNull();
    expect(s.countRows()).toBe(0);
    expect(notifyArtifact("art-2")).not.toBeNull();
    expect(s.countRows()).toBe(1);
  });

  test("membro: presente in quell'istanza → niente riga; assente → riga", () => {
    const s = setup();
    const notifyMember = () =>
      notify(
        s.tdb.db,
        {
          instanceId: INST_A,
          recipientId: "user-a",
          type: "member",
          title: "Ti ha aggiunto a «La mia libreria»",
          link: { kind: "instance", appId: "books" },
        },
        { now: () => s.clock.now },
      );

    // Nessun battito: la notifica nasce.
    expect(notifyMember()).not.toBeNull();
    expect(s.countRows()).toBe(1);

    // Presente nell'istanza (anche stando in una chat, senza `chatId` nel link): zittita.
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A, chatId: "chat-1" });
    expect(notifyMember()).toBeNull();
    expect(s.countRows()).toBe(1);
  });

  test("nessun battito = la notifica nasce sempre (default del 189 intatto)", () => {
    const s = setup();
    expect(s.notifyMention(CHAT_1)).not.toBeNull();
    expect(s.countRows()).toBe(1);
  });

  test("preferenza spenta resta più forte della presenza: niente riga in ogni caso", () => {
    const s = setup();
    s.tdb.sqlite.exec(
      "INSERT INTO notification_preferences (user_id, type, enabled) VALUES ('user-a', 'mention', 0)",
    );
    // Nessun battito: è la preferenza a zittire.
    expect(s.notifyMention(CHAT_1)).toBeNull();
    // Con la presenza sul bersaglio, comunque niente riga.
    s.presence.beat("user-a", { appId: "books", instanceId: INST_A, chatId: "chat-1" });
    expect(s.notifyMention(CHAT_1)).toBeNull();
    expect(s.countRows()).toBe(0);
  });
});

// ── il Core monta rotta e controllo ──────────────────────────────────────────

function makeCoreEnv(dataDir: string): Env {
  const parsed = parseEnv({
    PORT: "3000",
    DATA_DIR: dataDir,
    DB_PATH: path.join(dataDir, "app.db"),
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
  if (!parsed.ok) {
    throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
  }
  return parsed.value;
}

describe("Core: rotta e gancio della presenza", () => {
  test("createCore monta /api/presence (protetta) e collega notify() alla sua presenza", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pres-core-"));
    const core: Core = createCore({
      env: makeCoreEnv(dataDir),
      plugins: [],
      sandboxConfig: null,
      installAsDefault: false,
    });
    try {
      // Il controllo globale di `notify()` è la presenza di questo core.
      expect(getPresenceCheck()).toBe(core.presence.isPresent);

      // La rotta c'è, sta sotto l'auth: senza sessione risponde 401, non 404.
      const res = await core.app.request("/api/presence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ appId: "books", chatId: "chat-1" }),
      });
      expect(res.status).toBe(401);
    } finally {
      await core.shutdown();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }

    // Spegnendosi, il core non lascia il proprio controllo appeso nel modulo.
    expect(getPresenceCheck()).not.toBe(core.presence.isPresent);
  });
});
