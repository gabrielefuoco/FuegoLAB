import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { createCore, DEFAULT_MIGRATIONS_FOLDER, type Core } from "../core";
import { db as legacyDb, openCoreDatabase } from "../db/client";
import { pendingMigrations } from "../db/migrationGuard";
import * as coreSchema from "../db/schema";
import { parseEnv, type Env } from "../env";

const tempDirs: string[] = [];
const cores: Core[] = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(dataDir: string): Env {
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
    GOOGLE_BOOKS_API_KEY: "test-books-key",
  });
  if (!parsed.ok) {
    throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
  }
  return parsed.value;
}

function buildCore(dataDir: string, installAsDefault = false): Core {
  const core = createCore({
    env: makeEnv(dataDir),
    plugins: [],
    sandboxConfig: null,
    installAsDefault,
  });
  cores.push(core);
  return core;
}

/** Elenco dei backup pre-migration nella cartella dati. */
function preMigrateBackups(dataDir: string): string[] {
  return fs
    .readdirSync(dataDir)
    .filter((name) => name.startsWith("pre-migrate-") && name.endsWith(".db"))
    .sort();
}

/**
 * Copia le migration reali e ne aggiunge una pendente (`t132_probe`): serve a
 * esercitare il percorso "DB non vuoto + migration pendente" su un core vero.
 */
function migrationsFolderWithPendingProbe(): string {
  const folder = tempDir("pos-core-migrations-");
  fs.cpSync(DEFAULT_MIGRATIONS_FOLDER, folder, { recursive: true });

  fs.writeFileSync(
    path.join(folder, "0005_t132_probe.sql"),
    'CREATE TABLE "t132_probe" ("id" integer PRIMARY KEY);\n',
  );

  const journalPath = path.join(folder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: Array<{
      idx: number;
      version: string;
      when: number;
      tag: string;
      breakpoints: boolean;
    }>;
  };
  const last = journal.entries[journal.entries.length - 1]!;
  journal.entries.push({
    idx: last.idx + 1,
    version: last.version,
    when: last.when + 1000,
    tag: "0005_t132_probe",
    breakpoints: true,
  });
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));

  return folder;
}

afterEach(async () => {
  while (cores.length > 0) {
    const core = cores.pop();
    await core?.shutdown();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("composition root: parseEnv + createCore", () => {
  test("parseEnv accumula tutti gli errori senza mai uscire dal processo", () => {
    const result = parseEnv({
      PORT: "-5",
      SIGNUP_MODE: "invite",
      BETTER_AUTH_SECRET: "corto",
      BETTER_AUTH_URL: "non-un-url",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.errors.some((e) => e.includes("PORT"))).toBe(true);
    expect(result.errors.some((e) => e.includes("BETTER_AUTH_SECRET"))).toBe(
      true,
    );
    expect(result.errors.some((e) => e.includes("INVITE_CODE"))).toBe(true);
    expect(result.errors.some((e) => e.includes("LLM_PROVIDER"))).toBe(true);
    // La chiave di Google Books è di un plugin e **non** deve bloccare il boot.
    expect(result.errors.some((e) => e.includes("GOOGLE_BOOKS_API_KEY"))).toBe(
      false,
    );
  });

  test("INVITE_CODE: sotto i 24 caratteri è rifiutato, 24 caratteri basta", () => {
    const base = {
      PORT: "3000",
      DATA_DIR: "/tmp/x",
      DB_PATH: "/tmp/x/app.db",
      BETTER_AUTH_URL: "https://lab.gabrielefuoco.dev",
      BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
      SIGNUP_MODE: "invite",
      LLM_PROVIDER: "pi",
      LLM_MODEL: "test-model",
      OPENCODE_API_KEY: "test-key",
    };
    const short = parseEnv({ ...base, INVITE_CODE: "a".repeat(23) });
    expect(short.ok).toBe(false);
    if (short.ok) return;
    expect(short.errors.some((e) => e.includes("INVITE_CODE"))).toBe(true);

    const exact = parseEnv({ ...base, INVITE_CODE: "a".repeat(24) });
    expect(exact.ok).toBe(true);
  });

  test("parseEnv valido restituisce un Env completo (publicDir incluso)", () => {
    const dir = tempDir("pos-core-env-");
    const env = makeEnv(dir);
    expect(env.dataDir).toBe(dir);
    expect(env.dbPath).toBe(path.join(dir, "app.db"));
    expect(env.publicDir).toBe(path.join(dir, "public"));
    expect(env.signupMode).toBe("open");
    // La porta locale (ticket 151) nasce **spenta**: il prodotto di default non cambia.
    expect(env.automation).toEqual({
      enabled: false,
      agents: null,
      requestsPerHour: 30,
    });
  });

  test("AUTOMATION e la sua allowlist si leggono dall'ambiente, con errori espliciti", () => {
    const dir = tempDir("pos-core-automation-env-");
    const base = {
      PORT: "3000",
      DATA_DIR: dir,
      DB_PATH: path.join(dir, "app.db"),
      BETTER_AUTH_URL: "http://127.0.0.1:3000",
      BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
      SIGNUP_MODE: "closed",
      LLM_PROVIDER: "opencode-go",
      LLM_MODEL: "deepseek-v4.1-flash",
      OPENCODE_API_KEY: "test-key",
    };

    const on = parseEnv({
      ...base,
      AUTOMATION: "on",
      AUTOMATION_AGENTS: "books/librarian, fitness/gym-coach",
      AUTOMATION_REQUESTS_PER_HOUR: "5",
    });
    expect(on.ok).toBe(true);
    if (on.ok) {
      expect(on.value.automation).toEqual({
        enabled: true,
        agents: ["books/librarian", "fitness/gym-coach"],
        requestsPerHour: 5,
      });
    }

    const bad = parseEnv({
      ...base,
      AUTOMATION: "forse",
      AUTOMATION_AGENTS: "librarian",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.some((e) => e.includes("AUTOMATION:"))).toBe(true);
      expect(
        bad.errors.some((e) => e.includes("AUTOMATION_AGENTS:")),
      ).toBe(true);
    }
  });

  test("AUTOMATION=off: le route della porta non esistono (404 JSON, non HTML)", async () => {
    const dir = tempDir("pos-core-off-");
    const core = buildCore(dir);

    // Default: la porta è spenta, e «spenta» significa 404 — come se non ci fosse.
    for (const routePath of ["/api/v1/pending", "/api/v1/deliveries/qualsiasi"]) {
      const res = await core.app.request(routePath, {
        headers: { host: "127.0.0.1:3000" },
      });
      expect(res.status).toBe(404);
      expect((await res.json()) as { code: string }).toMatchObject({
        code: "NOT_FOUND",
      });
    }
  });

  test("AUTOMATION=off non spegne le rotte delle istanze (ticket 172)", async () => {
    const dir = tempDir("pos-core-instances-");
    const core = buildCore(dir);

    // La guardia dell'automazione copre solo le rotte della porta: `/api/v1/instances`
    // esiste e chiede l'autenticazione (401), non risponde 404 come se non ci fosse.
    const res = await core.app.request("/api/v1/instances", {
      headers: { host: "127.0.0.1:3000" },
    });
    expect(res.status).toBe(401);
  });

  test("l'export legacy `db` è lazy: lancia un errore chiaro se nessuno ha registrato l'istanza", () => {
    expect(() => legacyDb.select()).toThrow(/Database di default non inizializzato/);
  });

  test("openCoreDatabase non apre nulla all'import e close() è idempotente", () => {
    const dir = tempDir("pos-core-open-");
    const dbPath = path.join(dir, "nested", "app.db");

    const handle = openCoreDatabase({ dbPath });
    expect(fs.existsSync(dbPath)).toBe(true);
    expect(handle.path).toBe(dbPath);

    handle.close();
    handle.close();
  });

  test("due core nello stesso processo sono isolati e rispondono entrambi a /api/health", async () => {
    const dirA = tempDir("pos-core-a-");
    const dirB = tempDir("pos-core-b-");

    const coreA = buildCore(dirA);
    const coreB = buildCore(dirB);

    expect(coreA.db).not.toBe(coreB.db);
    expect(coreA.database.path).toBe(path.join(dirA, "app.db"));
    expect(coreB.database.path).toBe(path.join(dirB, "app.db"));
    expect(fs.existsSync(path.join(dirA, "app.db"))).toBe(true);
    expect(fs.existsSync(path.join(dirB, "app.db"))).toBe(true);

    const healthA = await coreA.app.request("/api/health");
    const healthB = await coreB.app.request("/api/health");
    expect(healthA.status).toBe(200);
    expect(healthB.status).toBe(200);
    expect(await healthA.json()).toEqual({ ok: true });
    expect(await healthB.json()).toEqual({ ok: true });

    // Metriche (ticket 138): `GET /api/metrics` è montata nel router protetto, non nel
    // catch-all 404 né fuori dall'auth; ogni core ha il proprio registro.
    expect(coreA.metrics).not.toBe(coreB.metrics);
    const metricsAnon = await coreA.app.request("/api/metrics");
    expect(metricsAnon.status).toBe(401);
    expect((await metricsAnon.json()) as { code: string }).toMatchObject({
      code: "UNAUTHENTICATED",
    });

    // Signup su A: la riga esiste nel DB di A e non in quello di B.
    const signup = await coreA.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Alice",
        email: "alice@example.com",
        password: "password-sicura-123",
      }),
    });
    expect(signup.status).toBe(200);

    // Con la sessione la snapshot arriva: shape attesa e nessun turno ancora.
    const setCookie =
      (signup.headers as Headers & { getSetCookie?: () => string[] })
        .getSetCookie?.() ?? [];
    const cookie = setCookie.map((c) => c.split(";")[0]!).join("; ");
    const metricsAuthed = await coreA.app.request("/api/metrics", {
      headers: { cookie },
    });
    expect(metricsAuthed.status).toBe(200);
    const snapshot = (await metricsAuthed.json()) as {
      turns: { started: number };
      pool: { activeTurns: number; maxTurns: number; rssMb: number };
    };
    expect(snapshot.turns.started).toBe(0);
    expect(snapshot.pool.activeTurns).toBe(0);
    expect(snapshot.pool.maxTurns).toBe(coreA.sessionHost.maxConcurrentTurns);
    expect(snapshot.pool.rssMb).toBeGreaterThan(0);

    const usersA = coreA.db.select().from(coreSchema.user).all();
    const usersB = coreB.db.select().from(coreSchema.user).all();
    expect(usersA.map((u) => u.email)).toEqual(["alice@example.com"]);
    expect(usersB).toEqual([]);

    const loginOnB = await coreB.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "alice@example.com",
        password: "password-sicura-123",
      }),
    });
    expect(loginOnB.status).toBe(401);
  });

  test("createCore installa (e rimuove allo shutdown) il default legacy per i plugin", async () => {
    const dir = tempDir("pos-core-default-");
    const core = createCore({
      env: makeEnv(dir),
      plugins: [],
      sandboxConfig: null,
      installAsDefault: true,
    });

    // `db` legacy ora risolve l'istanza del core, quindi i plugin possono usarlo.
    expect(legacyDb.select().from(coreSchema.user).all()).toEqual([]);

    // shutdown() è idempotente e chiude sessioni + SQLite.
    await core.shutdown();
    await core.shutdown();

    expect(() => legacyDb.select()).toThrow(/Database di default non inizializzato/);
  });

  test("DB non vuoto + migration pendente: backup pre-migration creato PRIMA di applicare", async () => {
    const dataDir = tempDir("pos-core-premigrate-");

    // 1. Primo avvio: DB nuovo -> migration applicate, NESSUN backup (niente da perdere).
    const firstCore = buildCore(dataDir);
    await firstCore.shutdown();
    expect(preMigrateBackups(dataDir)).toEqual([]);

    // 2. Il DB ora ha tabelle; il folder di migration ha una voce in più (pendente).
    const pendingFolder = migrationsFolderWithPendingProbe();
    const dbPath = path.join(dataDir, "app.db");

    const reopened = openCoreDatabase({ dbPath });
    try {
      expect(pendingMigrations(reopened.sqlite, pendingFolder)).toHaveLength(1);
    } finally {
      reopened.close();
    }

    // 3. Secondo avvio con la migration pendente: backup prima, poi migrate.
    const secondCore = createCore({
      env: makeEnv(dataDir),
      plugins: [],
      sandboxConfig: null,
      migrationsFolder: pendingFolder,
    });
    cores.push(secondCore);

    const backups = preMigrateBackups(dataDir);
    expect(backups).toHaveLength(1);
    const backupPath = path.join(dataDir, backups[0]!);
    expect(fs.existsSync(backupPath)).toBe(true);

    // La migration è stata applicata al DB vivo.
    const applied = secondCore.sqlite
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 't132_probe'")
      .get() as { name?: string } | null;
    expect(applied?.name).toBe("t132_probe");

    // ...e il backup è lo snapshot PRIMA della migration: ha i dati vecchi, non `t132_probe`.
    const snapshot = new Database(backupPath, { readonly: true });
    try {
      const probeInBackup = snapshot
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 't132_probe'")
        .get() as { name?: string } | null;
      expect(probeInBackup).toBeNull();

      const usersTable = snapshot
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user'")
        .get() as { name?: string } | null;
      expect(usersTable?.name).toBe("user");
    } finally {
      snapshot.close();
    }
  });
});
