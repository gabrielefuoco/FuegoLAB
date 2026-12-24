import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { createCore } from "../../core";
import { routines, user as userTable } from "../../db/schema";
import { parseEnv } from "../../env";
import { defineBackendApp } from "../../registry/defineBackendApp";
import type { PluginDefaultRoutine } from "../../registry/types";
import { defaultRoutineId } from "../../routines/defaults";
import { createTempTestDb } from "../../testing/db";
import {
  DEFAULT_INSTANCE_DEFINITIONS,
  defaultInstanceForApp,
  defaultInstanceId,
  registerPluginDefaultInstances,
} from "../defaults";
import { createInstanceResolver } from "../request";
import { ensureDefaultInstance } from "../store";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..", "..", "..");

function manifest(plugin: string): string {
  return fs.readFileSync(
    path.join(REPO_ROOT, "plugins", plugin, "web", "manifest.ts"),
    "utf8",
  );
}

describe("istanze di default dichiarate dalle app", () => {
  test("Libri e Fitness le dichiarano nel manifest; le app senza default no", () => {
    expect(manifest("books")).toContain('defaultInstanceName: "La mia libreria"');
    expect(manifest("fitness")).toContain('defaultInstanceName: "Palestra"');
    // Files (e le app nuove Viaggi/Studio) non dichiarano un'istanza di default.
    expect(manifest("files")).not.toContain("defaultInstanceName");
  });

  test("il catalogo server usa gli stessi nomi e gli agenti del manifest", () => {
    expect(defaultInstanceForApp("books")).toMatchObject({
      name: "La mia libreria",
      agents: [{ agentId: "librarian", sort: 0 }],
    });
    expect(defaultInstanceForApp("fitness")).toMatchObject({
      name: "Palestra",
      agents: [
        { agentId: "gym-coach", sort: 0 },
        { agentId: "dietitian", sort: 1 },
      ],
    });
    expect(manifest("briefing")).toContain('defaultInstanceName: "Il mio briefing"');
    expect(manifest("media")).toContain('defaultInstanceName: "I miei media"');
    expect(defaultInstanceForApp("briefing")).toMatchObject({
      name: "Il mio briefing",
      agents: [{ agentId: "curator", sort: 0 }],
    });
    expect(defaultInstanceForApp("media")).toMatchObject({
      name: "I miei media",
      agents: [
        { agentId: "musica", sort: 0 },
        { agentId: "video", sort: 1 },
      ],
    });
    expect(defaultInstanceForApp("files")).toBeUndefined();
    expect(defaultInstanceForApp("viaggi")).toBeUndefined();
    expect(defaultInstanceForApp("studio")).toBeUndefined();
    expect(DEFAULT_INSTANCE_DEFINITIONS.map((d) => d.appId)).toEqual([
      "books",
      "fitness",
      "briefing",
      "media",
    ]);
  });

  test("l'id dell'istanza di default è deterministico e compatibile con la migration", () => {
    expect(defaultInstanceId("books", "user-a")).toBe("inst-books-user-a");
  });
});

describe("istanza di default dichiarata da un plugin nuovo (ticket 180)", () => {
  const makePlugin = (
    defaultInstanceName?: string,
    defaultRoutine?: PluginDefaultRoutine,
  ) =>
    defineBackendApp({
      id: "journal",
      capabilities: { tablePrefix: "journal_", routePrefix: "/journal" },
      ...(defaultInstanceName !== undefined ? { defaultInstanceName } : {}),
      ...(defaultRoutine !== undefined ? { defaultRoutine } : {}),
      agents: {
        writer: {
          id: "writer",
          name: "Scrittore",
          systemPrompt: "Scrivi il diario.",
          createTools: () => [],
        },
        editor: {
          id: "editor",
          name: "Editor",
          systemPrompt: "Sistema il diario.",
          createTools: () => [],
        },
      },
      hitlHandlers: {},
      mountRoutes: () => {},
    });

  const JOURNAL_ROUTINE: PluginDefaultRoutine = {
    agentId: "writer",
    name: "Riepilogo serale",
    instruction: "Riassumi il diario di oggi",
    triggerKind: "schedule",
    cron: "0 21 * * *",
    timezone: "Europe/Rome",
    beforeRun: () => {},
  };

  test("defineBackendApp valida defaultInstanceName e lo espone sulla dichiarazione", () => {
    const app = makePlugin("Il mio diario");
    expect(app.defaultInstanceName).toBe("Il mio diario");
    expect(makePlugin().defaultInstanceName).toBeUndefined();
    expect(() => makePlugin("   ")).toThrow(/defaultInstanceName/);
    expect(() => makePlugin("x".repeat(81))).toThrow(/defaultInstanceName/);
  });

  test("il core la registra: ensureDefaultInstance e il resolver la usano al primo uso", () => {
    const harness = createTempTestDb();
    try {
      harness.seedUsers([
        { id: "user-a", name: "Alice", email: "alice@example.com" },
      ]);

      // Senza registrazione, il plugin non ha un'istanza di default (comportamento di
      // prima del ticket 180: un'app nuova doveva toccare `server/src/core/instances/defaults.ts`).
      expect(defaultInstanceForApp("journal", harness.db)).toBeUndefined();
      expect(
        ensureDefaultInstance(harness.db, { userId: "user-a", appId: "journal" }),
      ).toBeNull();

      registerPluginDefaultInstances(harness.db, [makePlugin("Il mio diario")]);

      // Nome e agenti arrivano dalla dichiarazione del plugin, non da una lista nel core.
      expect(defaultInstanceForApp("journal", harness.db)).toMatchObject({
        appId: "journal",
        name: "Il mio diario",
        agents: [
          { agentId: "writer", sort: 0 },
          { agentId: "editor", sort: 1 },
        ],
      });

      // Il catalogo è per-database: un altro db non vede la dichiarazione, e i built-in
      // restano quelli di sempre.
      const other = createTempTestDb();
      try {
        expect(defaultInstanceForApp("journal", other.db)).toBeUndefined();
      } finally {
        other.cleanup();
      }
      expect(defaultInstanceForApp("books", harness.db)?.name).toBe("La mia libreria");

      const created = ensureDefaultInstance(harness.db, {
        userId: "user-a",
        appId: "journal",
      });
      expect(created).toMatchObject({
        id: "inst-journal-user-a",
        appId: "journal",
        name: "Il mio diario",
      });
      // Idempotente: la seconda volta è la stessa istanza.
      const again = ensureDefaultInstance(harness.db, {
        userId: "user-a",
        appId: "journal",
      });
      expect(again?.id).toBe(created!.id);

      // Il resolver delle rotte, senza `?instance=`, risolve l'istanza di default del plugin.
      const resolve = createInstanceResolver(harness.db);
      expect(resolve({ appId: "journal", userId: "user-a" })).toBe(
        "inst-journal-user-a",
      );
      expect(
        resolve({ appId: "journal", userId: "user-a", requested: null }),
      ).toBe("inst-journal-user-a");

      // Plugin senza `defaultRoutine`: nessuna routine creata.
      expect(harness.db.select().from(routines).all()).toHaveLength(0);
    } finally {
      harness.cleanup();
    }
  });

  test("plugin con defaultRoutine: la routine nasce con ensureDefaultInstance senza beforeRun", () => {
    const harness = createTempTestDb();
    try {
      harness.seedUsers([
        { id: "user-a", name: "Alice", email: "alice@example.com" },
      ]);

      registerPluginDefaultInstances(harness.db, [
        makePlugin("Il mio diario", JOURNAL_ROUTINE),
      ]);

      const stored = defaultInstanceForApp("journal", harness.db);
      expect(stored?.routine).toEqual({
        agentId: "writer",
        name: "Riepilogo serale",
        instruction: "Riassumi il diario di oggi",
        triggerKind: "schedule",
        cron: "0 21 * * *",
        timezone: "Europe/Rome",
      });
      // `beforeRun` è un callback non serializzabile e non deve restare nel catalogo in memoria.
      expect("beforeRun" in (stored?.routine ?? {})).toBe(false);

      const now = new Date("2026-12-15T10:00:00.000Z");
      const created = ensureDefaultInstance(harness.db, {
        userId: "user-a",
        appId: "journal",
        now,
      });
      expect(created?.id).toBe("inst-journal-user-a");

      const rows = harness.db.select().from(routines).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: defaultRoutineId("inst-journal-user-a"),
        instanceId: "inst-journal-user-a",
        appId: "journal",
        agentId: "writer",
        name: "Riepilogo serale",
        instruction: "Riassumi il diario di oggi",
        triggerKind: "schedule",
        cron: "0 21 * * *",
        timezone: "Europe/Rome",
      });

      // Idempotenza: richiamare ensureDefaultInstance non duplica la routine.
      ensureDefaultInstance(harness.db, {
        userId: "user-a",
        appId: "journal",
        now,
      });
      expect(harness.db.select().from(routines).all()).toHaveLength(1);

      // Il default storico di Briefing continua a nascere normalmente.
      ensureDefaultInstance(harness.db, {
        userId: "user-a",
        appId: "briefing",
        now,
      });
      const briefingRoutine = harness.db
        .select()
        .from(routines)
        .all()
        .find((row) => row.appId === "briefing");
      expect(briefingRoutine).toMatchObject({
        id: defaultRoutineId("inst-briefing-user-a"),
        agentId: "curator",
        cron: "0 6 * * *",
        timezone: "Europe/Rome",
      });
    } finally {
      harness.cleanup();
    }
  });

  test("createCore registra la dichiarazione del plugin sul proprio db (cablaggio)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-180-defaults-"));
    const parsed = parseEnv({
      PORT: "3000",
      DATA_DIR: dir,
      DB_PATH: path.join(dir, "app.db"),
      PUBLIC_DIR: path.join(dir, "public"),
      PUID: "1000",
      PGID: "1000",
      BETTER_AUTH_URL: "http://127.0.0.1:3000",
      TRUSTED_ORIGINS: "http://127.0.0.1:3000",
      BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
      SIGNUP_MODE: "open",
      LLM_PROVIDER: "opencode-go",
      LLM_MODEL: "deepseek-v4.1-flash",
      OPENCODE_API_KEY: "test-key",
      GOOGLE_BOOKS_API_KEY: "test-books-key",
    });
    if (!parsed.ok) {
      throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
    }

    const app = makePlugin("Il mio diario", JOURNAL_ROUTINE);
    const core = createCore({
      env: parsed.value,
      plugins: [{ declaration: app, create: () => app }],
      sandboxConfig: null,
      installAsDefault: false,
    });
    try {
      const now = new Date();
      core.db
        .insert(userTable)
        .values({
          id: "user-a",
          name: "Alice",
          email: "alice@example.com",
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      expect(defaultInstanceForApp("journal", core.db)).toMatchObject({
        name: "Il mio diario",
        agents: [
          { agentId: "writer", sort: 0 },
          { agentId: "editor", sort: 1 },
        ],
      });
      const created = ensureDefaultInstance(core.db, {
        userId: "user-a",
        appId: "journal",
      });
      expect(created).toMatchObject({
        id: "inst-journal-user-a",
        name: "Il mio diario",
        appId: "journal",
      });
      const rows = core.db.select().from(routines).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: defaultRoutineId("inst-journal-user-a"),
        appId: "journal",
        agentId: "writer",
        cron: "0 21 * * *",
        timezone: "Europe/Rome",
      });
    } finally {
      await core.shutdown();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
