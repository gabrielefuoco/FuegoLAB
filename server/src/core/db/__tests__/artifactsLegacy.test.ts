import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { workspaceDirFor } from "../../workspace/paths";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  legacyArtifactDocument,
  legacyArtifactPath,
  migrateLegacyArtifacts,
  slugifyArtifactTitle,
} from "../artifactsLegacy";
import { listArtifactsForInstance } from "../../artifacts/store";

/**
 * Gli artefatti di prima del ticket 182 (spec di widget in tabella) diventano **documenti**
 * del workspace: un file markdown con la fence `openui-lang` dentro, registrato in
 * `artifacts`. Niente di ciò che era fissato va perso.
 */

const USER_A = "user-a";
const INST_A = "inst-books-a";
const INST_BOOKS_DEFAULT = "inst-books-user-a";

let tdb: TempTestDb;

const LEGACY_TABLE = `
  CREATE TABLE \`artifacts_legacy\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`user_id\` text NOT NULL,
    \`app_id\` text NOT NULL,
    \`chat_id\` text,
    \`message_id\` text,
    \`scope\` text DEFAULT 'user' NOT NULL,
    \`library\` text DEFAULT 'chat' NOT NULL,
    \`title\` text NOT NULL,
    \`spec\` text NOT NULL,
    \`data_bindings_json\` text,
    \`pinned_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL
  );
`;

const SPEC = 'root = Card([head])\nhead = CardHeader("Lettura", "3 mesi")';

beforeEach(() => {
  tdb = createTempTestDb();
  tdb.seedUsers([{ id: USER_A, name: "Alice", email: "alice@example.com" }]);
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INST_A}', 'books', 'La mia libreria', 1797900000000);
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('${INST_A}', '${USER_A}', 'owner');
  `);
});

afterEach(() => tdb.cleanup());

function seedLegacy(rows: Array<Partial<Record<string, unknown>>>): void {
  tdb.sqlite.exec(LEGACY_TABLE);
  for (const row of rows) {
    tdb.sqlite
      .query(
        `INSERT INTO artifacts_legacy
          (id, user_id, app_id, chat_id, message_id, scope, library, title, spec, data_bindings_json, pinned_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 'user', 'chat', ?, ?, NULL, ?, ?)`,
      )
      .run(
        String(row.id ?? "art-1"),
        String(row.user_id ?? USER_A),
        String(row.app_id ?? "books"),
        (row.chat_id as string | null) ?? null,
        String(row.title ?? "Lettura"),
        String(row.spec ?? SPEC),
        Number(row.pinned_at ?? 1797900000000),
        Number(row.updated_at ?? 1798000000000),
      );
  }
}

function legacyTableExists(): boolean {
  const row = tdb.sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'artifacts_legacy'")
    .get() as { name?: string } | null;
  return Boolean(row?.name);
}

describe("migrazione dei vecchi artefatti (spec di widget) in documenti", () => {
  test("un vecchio artefatto diventa un file markdown con la fence openui-lang, registrato in tabella", () => {
    seedLegacy([{ id: "art-1", title: "Lettura", spec: SPEC }]);

    const report = migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir);
    expect(report).toEqual({ migrated: 1, skipped: 0, instances: 1 });

    const rows = listArtifactsForInstance(tdb.db, INST_A);
    expect(rows).toHaveLength(1);
    const dto = rows[0]!;
    expect(dto).toMatchObject({
      instanceId: INST_A,
      appId: "books",
      kind: "md",
      title: "Lettura",
      createdByKind: "user",
      createdBy: USER_A,
      path: legacyArtifactPath({ id: "art-1", title: "Lettura" }),
    });
    expect(dto.path).toBe("widgets/lettura-art1.md");
    expect(new Date(dto.createdAt).getTime()).toBe(1797900000000);
    expect(new Date(dto.updatedAt).getTime()).toBe(1798000000000);

    const file = path.join(workspaceDirFor(INST_A, tdb.dataDir), dto.path);
    const content = fs.readFileSync(file, "utf8");
    expect(content).toContain('title: "Lettura"');
    expect(content).toContain("# Lettura");
    expect(content).toContain("```openui-lang");
    expect(content).toContain(SPEC);
  });

  test("la tabella parcheggiata sparisce quando non resta niente da convertire", () => {
    seedLegacy([{ id: "art-1" }]);
    migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir);
    expect(legacyTableExists()).toBe(false);
  });

  test("l'istanza si prende dalla chat che aveva generato l'artefatto", () => {
    tdb.sqlite.exec(`
      INSERT INTO chat_sessions (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at, instance_id)
      VALUES ('chat-1', '${USER_A}', 'books', 'librarian', 'Chat', 'p/chat-1', 0, 1797900000000, 1797900000000, '${INST_A}');
    `);
    seedLegacy([{ id: "art-1", app_id: "altro", chat_id: "chat-1" }]);

    migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir);
    const rows = listArtifactsForInstance(tdb.db, INST_A);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.chatId).toBe("chat-1");
  });

  test("senza istanza a cui appartenere la riga resta parcheggiata (niente si perde)", () => {
    seedLegacy([{ id: "art-solo", app_id: "app-senza-istanze" }]);

    const report = migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir);
    expect(report.migrated).toBe(0);
    expect(report.skipped).toBe(1);
    expect(legacyTableExists()).toBe(true);

    // La passata dopo non duplica né perde: riprova la stessa riga.
    const again = migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir);
    expect(again.skipped).toBe(1);
    expect(listArtifactsForInstance(tdb.db, INST_A)).toHaveLength(0);
  });

  test("è idempotente: due passate sullo stesso DB lasciano un artefatto solo", () => {
    seedLegacy([{ id: "art-1" }]);
    migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir);
    const second = migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir);
    expect(second).toEqual({ migrated: 0, skipped: 0, instances: 0 });
    expect(listArtifactsForInstance(tdb.db, INST_A)).toHaveLength(1);
  });

  test("su un DB nuovo (nessuna tabella parcheggiata) non fa nulla", () => {
    expect(migrateLegacyArtifacts(tdb.sqlite, tdb.dataDir)).toEqual({
      migrated: 0,
      skipped: 0,
      instances: 0,
    });
  });

  test("il documento markdown ha frontmatter, titolo e spec", () => {
    const doc = legacyArtifactDocument({
      title: 'Titolo "strano"',
      spec: SPEC,
      pinned_at: Date.UTC(2026, 11, 16),
    });
    expect(doc).toContain('title: "Titolo \\"strano\\""');
    expect(doc).toContain("date: 2026-12-16");
    expect(doc).toContain("```openui-lang\n" + SPEC + "\n```");
  });

  test("lo slug del nome file è sicuro per il disco", () => {
    expect(slugifyArtifactTitle("La mia libreria! (2026)")).toBe("la-mia-libreria-2026");
    expect(slugifyArtifactTitle("***")).toBe("artefatto");
    expect(slugifyArtifactPathSafe()).toBe(true);
  });

  function slugifyArtifactPathSafe(): boolean {
    const p = legacyArtifactPath({ id: "abc/../def", title: "../../etc/passwd" });
    return !p.includes("..") && p.startsWith("widgets/") && p.endsWith(".md");
  }
});

// Il tipo del DTO resta quello condiviso: qui si controlla solo che la forma combaci.
const _typeCheck: ArtifactDto | null = null;
void _typeCheck;
